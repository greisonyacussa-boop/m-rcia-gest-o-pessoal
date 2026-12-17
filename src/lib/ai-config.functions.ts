/* eslint-disable @typescript-eslint/no-explicit-any */
// Superadmin: "IA e créditos". Nenhuma chave é reexibida; apenas estado e máscara.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  DEFAULT_AI_MODEL,
  isOpenRouterFreeModel,
  normalizeAiMode,
  type AiMode,
} from "./ai-model-config";

async function assertSuperAdmin(supabase: any) {
  const { assertUserPasswordReady } = await import("./company-admin-access.server");
  await assertUserPasswordReady(supabase);
  const { data, error } = await supabase.rpc("is_super_admin");
  if (error || data !== true) throw new Error("Acesso restrito ao proprietário da instalação.");
}

async function adminDb() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as any;
}

type Mode = AiMode;

const INTEGRATION_BY_MODE = {
  gemini: "ai_gemini",
  openrouter: "ai_openrouter",
  openai: "ai_openai",
  anthropic: "ai_anthropic",
} as const;

async function probeAiProvider(provider: Mode, providedKey?: string) {
  let key = String(providedKey || "").trim();
  if (!key) {
    const { resolveIntegration } = await import("./integration-secrets.server");
    key = (await resolveIntegration(INTEGRATION_BY_MODE[provider])).api_key;
  }
  if (!key) throw new Error("Nenhuma chave salva para este provedor.");

  if (provider === "gemini") {
    const { probeGemini } = await import("./ai-provider.server");
    await probeGemini(key);
    return;
  }
  if (provider === "openrouter") {
    // GET /api/v1/key valida sem consumir uma das 50 chamadas gratuitas/dia.
    const { validateOpenRouterKey } = await import("./ai-provider.server");
    await validateOpenRouterKey(key);
    return;
  }

  const probe = [{ role: "user" as const, content: "Responda apenas: ok" }];
  const { openAiChat, anthropicChat, AI_MODEL_OPTIONS } = await import("./ai-provider.server");
  const model = AI_MODEL_OPTIONS[provider][0].id;
  if (provider === "openai") await openAiChat(key, model, probe);
  else await anthropicChat(key, model, probe);
}

export const getAiOverview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { days?: number }) => ({
    days: [7, 30, 90].includes(Number(data?.days)) ? Number(data.days) : 30,
  }))
  .handler(async ({ context, data }) => {
    await assertSuperAdmin(context.supabase);
    const db = await adminDb();
    const { AI_MODEL_OPTIONS } = await import("./ai-provider.server");
    const { describeIntegration } = await import("./integration-secrets.server");
    const since = new Date(Date.now() - data.days * 86400_000).toISOString();
    const [config, openrouter, openai, anthropic, gemini, ledger, companies] = await Promise.all([
      db.from("ai_provider_config").select("*").eq("id", true).maybeSingle(),
      describeIntegration("ai_openrouter"),
      describeIntegration("ai_openai"),
      describeIntegration("ai_anthropic"),
      describeIntegration("ai_gemini"),
      db
        .from("credit_ledger")
        .select("company_id,delta,motivo,created_at")
        .gte("created_at", since)
        .limit(20000),
      db.from("company").select("id,nome,nome_fantasia,creditos_saldo,trial_ate").limit(5000),
    ]);
    const rows = ledger.data ?? [];
    const consumed = rows.filter((r: any) => r.delta < 0);
    const refunds = rows.filter(
      (r: any) => r.delta > 0 && /reembolso|refund|estorno/i.test(String(r.motivo || "")),
    );
    const granted = rows.filter((r: any) => r.delta > 0 && !refunds.includes(r));
    const perCompany = new Map<string, number>();
    for (const r of consumed)
      perCompany.set(r.company_id, (perCompany.get(r.company_id) || 0) + Math.abs(r.delta));
    const companyRows = companies.data ?? [];
    const top = Array.from(perCompany.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([id, used]) => {
        const c = companyRows.find((x: any) => x.id === id);
        return {
          id,
          name: c ? c.nome_fantasia || c.nome : "Assinante",
          used,
          balance: Number(c?.creditos_saldo || 0),
        };
      });
    const days = new Map<string, number>();
    for (const r of consumed) {
      const d = String(r.created_at).slice(0, 10);
      days.set(d, (days.get(d) || 0) + Math.abs(r.delta));
    }
    const rawCfg = config.data ?? { mode: "openrouter", model: DEFAULT_AI_MODEL, optimized: true };
    const cfgMode = normalizeAiMode(rawCfg.mode);
    const cfg = {
      ...rawCfg,
      mode: cfgMode,
      model:
        cfgMode === "openrouter"
          ? isOpenRouterFreeModel(rawCfg.model)
            ? rawCfg.model
            : DEFAULT_AI_MODEL
          : AI_MODEL_OPTIONS[cfgMode].some((option) => option.id === rawCfg.model)
            ? rawCfg.model
            : AI_MODEL_OPTIONS[cfgMode][0].id,
    };
    const mask = (item: any) => ({
      configured: item.fields[0]?.configured ?? false,
      last4: item.fields[0]?.last4 ?? null,
      testedAt: item.testedAt,
      testOk: item.testOk,
    });
    return {
      config: {
        mode: cfg.mode as Mode,
        model: (cfg.model ?? null) as string | null,
        optimized: cfg.optimized !== false,
        testedAt: cfg.tested_at ?? null,
        testOk: cfg.test_ok ?? null,
        lastError: cfg.last_error ?? null,
      },
      models: AI_MODEL_OPTIONS,
      byok: { gemini: mask(gemini), openrouter: mask(openrouter), openai: mask(openai), anthropic: mask(anthropic) },
      metrics: {
        days: data.days,
        aiActions: consumed.length,
        creditsConsumed: consumed.reduce((s: number, r: any) => s + Math.abs(r.delta), 0),
        refunds: refunds.length,
        creditsGranted: granted.reduce((s: number, r: any) => s + r.delta, 0),
        totalBalance: companyRows.reduce(
          (s: number, c: any) => s + Number(c.creditos_saldo || 0),
          0,
        ),
        subscribersInTrial: companyRows.filter(
          (c: any) => c.trial_ate && new Date(c.trial_ate).getTime() > Date.now(),
        ).length,
        top,
        daily: Array.from(days.entries())
          .sort()
          .map(([day, used]) => ({ day, used })),
      },
    };
  });

export const saveAiMode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { mode: Mode; model?: string | null; optimized: boolean }) => {
    if (!["gemini", "openrouter", "openai", "anthropic"].includes(data?.mode))
      throw new Error("Modo inválido.");
    return {
      mode: data.mode,
      model: data?.model ? String(data.model).slice(0, 80) : null,
      optimized: Boolean(data?.optimized),
    };
  })
  .handler(async ({ context, data }) => {
    await assertSuperAdmin(context.supabase);
    const { AI_MODEL_OPTIONS, clearAiProviderCache } = await import("./ai-provider.server");
    if (data.model && !AI_MODEL_OPTIONS[data.mode].some((m) => m.id === data.model))
      throw new Error("Modelo não disponível para este provedor.");
    const db = await adminDb();
    const { describeIntegration, recordIntegrationTest } =
      await import("./integration-secrets.server");
    const integration = INTEGRATION_BY_MODE[data.mode];
    const item = await describeIntegration(integration);
    if (!item.configured) throw new Error("Salve a chave deste provedor antes de ativá-lo.");
    if (item.testOk !== true) {
      try {
        await probeAiProvider(data.mode);
        await recordIntegrationTest(integration, true, null);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Provedor indisponível.";
        await recordIntegrationTest(integration, false, message);
        throw new Error(`Não foi possível ativar automaticamente: ${message}`);
      }
    }
    if (data.mode === "gemini") throw new Error("Ativação indisponível até concluir a proteção de dados financeiros.");
    const testOk = true;
    const model =
      data.mode === "openrouter"
        ? DEFAULT_AI_MODEL
        : data.model && AI_MODEL_OPTIONS[data.mode].some((option) => option.id === data.model)
          ? data.model
          : AI_MODEL_OPTIONS[data.mode][0].id;
    const { error } = await db.from("ai_provider_config").upsert({
      id: true,
      mode: data.mode,
      model,
      optimized: data.optimized,
      test_ok: testOk,
      updated_by: context.userId,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
    clearAiProviderCache();
    return { ok: true };
  });

export const saveByokKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { provider: Mode; apiKey: string }) => {
    if (!["gemini", "openrouter", "openai", "anthropic"].includes(data?.provider))
      throw new Error("Provedor inválido.");
    const apiKey = String(data?.apiKey || "").trim();
    if (apiKey.length < 20 || apiKey.length > 300 || /\s/.test(apiKey))
      throw new Error("Chave em formato inválido.");
    return { provider: data.provider, apiKey };
  })
  .handler(async ({ context, data }) => {
    await assertSuperAdmin(context.supabase);
    const { saveIntegrationValues, recordIntegrationTest } =
      await import("./integration-secrets.server");
    try {
      await probeAiProvider(data.provider, data.apiKey);
    } catch {
      // Não propague mensagens externas que possam conter a credencial enviada.
      throw new Error("Não foi possível validar a chave. Confira a credencial e a disponibilidade do provedor.");
    }
    await saveIntegrationValues(
      INTEGRATION_BY_MODE[data.provider],
      { api_key: data.apiKey },
      context.userId,
    );
    await recordIntegrationTest(INTEGRATION_BY_MODE[data.provider], true, null);
    return { ok: true, message: "Chave validada e salva com segurança." };
  });

export const deleteByokKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { provider: Mode }) => {
    if (!["gemini", "openrouter", "openai", "anthropic"].includes(data?.provider))
      throw new Error("Provedor inválido.");
    return { provider: data.provider };
  })
  .handler(async ({ context, data }) => {
    await assertSuperAdmin(context.supabase);
    const db = await adminDb();
    const { data: cfg } = await db
      .from("ai_provider_config")
      .select("mode")
      .eq("id", true)
      .maybeSingle();
    if (normalizeAiMode(cfg?.mode) === data.provider)
      throw new Error("Ative outro provedor antes de remover a chave do provedor ativo.");
    const { deleteIntegrationValues } = await import("./integration-secrets.server");
    await deleteIntegrationValues(INTEGRATION_BY_MODE[data.provider]);
    return { ok: true };
  });

export const testAiProvider = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { provider: Mode }) => {
    if (!["gemini", "openrouter", "openai", "anthropic"].includes(data?.provider))
      throw new Error("Provedor inválido.");
    return { provider: data.provider };
  })
  .handler(async ({ context, data }) => {
    await assertSuperAdmin(context.supabase);
    const started = Date.now();
    try {
      await probeAiProvider(data.provider);
      const { recordIntegrationTest } = await import("./integration-secrets.server");
      await recordIntegrationTest(INTEGRATION_BY_MODE[data.provider], true, null);
      return { ok: true, ms: Date.now() - started, message: "Provedor respondeu corretamente." };
    } catch (error) {
      const { recordIntegrationTest } = await import("./integration-secrets.server");
      await recordIntegrationTest(
        INTEGRATION_BY_MODE[data.provider],
        false,
        error instanceof Error ? error.message : "falha",
      ).catch(() => undefined);
      return {
        ok: false,
        ms: Date.now() - started,
        message: error instanceof Error ? error.message : "Falha no teste.",
      };
    }
  });
