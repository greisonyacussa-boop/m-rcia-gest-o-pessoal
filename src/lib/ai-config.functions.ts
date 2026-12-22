/* eslint-disable @typescript-eslint/no-explicit-any */
// Superadmin: "IA e créditos". Nenhuma chave é reexibida; apenas estado e máscara.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  DEFAULT_AI_MODEL,
  isValidAiModelId,
  normalizeAiMode,
  type AiMode,
} from "./ai-model-config";

const AI_MODES: Mode[] = ["cloudflare", "groq", "openrouter", "openai", "anthropic"];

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
  cloudflare: "ai_cloudflare",
  groq: "ai_groq",
  openrouter: "ai_openrouter",
  openai: "ai_openai",
  anthropic: "ai_anthropic",
} as const;

async function probeAiProvider(
  provider: Mode,
  provided?: { apiKey?: string; accountId?: string; model?: string | null },
) {
  const { resolveIntegration } = await import("./integration-secrets.server");
  const saved = await resolveIntegration(INTEGRATION_BY_MODE[provider]);
  const key = String(provided?.apiKey || saved.api_key || "").trim();
  const accountId = String(provided?.accountId || saved.account_id || "").trim();
  if (!key) throw new Error("Nenhuma chave salva para este provedor.");
  if (provider === "cloudflare" && !accountId)
    throw new Error("Informe o Account ID do Cloudflare.");

  if (provider === "openrouter") {
    // GET /api/v1/key valida sem consumir uma das 50 chamadas gratuitas/dia.
    const { validateOpenRouterKey } = await import("./ai-provider.server");
    await validateOpenRouterKey(key);
    return;
  }

  // Cloudflare/Groq/OpenAI/Anthropic: chamada mínima real (consome uma
  // fração mínima da cota gratuita) valida credencial, conta e modelo.
  const probe = [{ role: "user" as const, content: "Responda apenas: ok" }];
  const { openAiChat, anthropicChat, cloudflareChat, groqChat, AI_MODEL_OPTIONS, resolveConfiguredModel } =
    await import("./ai-provider.server");
  const model = resolveConfiguredModel(provider, provided?.model ?? AI_MODEL_OPTIONS[provider][0].id);
  if (provider === "cloudflare") await cloudflareChat(accountId, key, model, probe);
  else if (provider === "groq") await groqChat(key, model, probe);
  else if (provider === "openai") await openAiChat(key, model, probe);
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
    const { AI_MODEL_OPTIONS, resolveConfiguredModel } = await import("./ai-provider.server");
    const { describeIntegration } = await import("./integration-secrets.server");
    const since = new Date(Date.now() - data.days * 86400_000).toISOString();
    const [config, cloudflare, groq, openrouter, openai, anthropic, ledger, companies] = await Promise.all([
      db.from("ai_provider_config").select("*").eq("id", true).maybeSingle(),
      describeIntegration("ai_cloudflare"),
      describeIntegration("ai_groq"),
      describeIntegration("ai_openrouter"),
      describeIntegration("ai_openai"),
      describeIntegration("ai_anthropic"),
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
      model: resolveConfiguredModel(cfgMode, rawCfg.model),
    };
    const mask = (item: any) => ({
      configured: item.configured ?? false,
      last4: item.fields.find((f: any) => f.field === "api_key")?.last4 ?? null,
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
      byok: { cloudflare: mask(cloudflare), groq: mask(groq), openrouter: mask(openrouter), openai: mask(openai), anthropic: mask(anthropic) },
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
    if (!AI_MODES.includes(data?.mode))
      throw new Error("Modo inválido.");
    return {
      mode: data.mode,
      model: data?.model ? String(data.model).trim().slice(0, 120) : null,
      optimized: Boolean(data?.optimized),
    };
  })
  .handler(async ({ context, data }) => {
    await assertSuperAdmin(context.supabase);
    const { AI_MODEL_OPTIONS, clearAiProviderCache, resolveConfiguredModel } =
      await import("./ai-provider.server");
    if (
      data.model &&
      !AI_MODEL_OPTIONS[data.mode].some((m) => m.id === data.model) &&
      !isValidAiModelId(data.mode, data.model)
    )
      throw new Error("Modelo não disponível para este provedor.");
    const db = await adminDb();
    const { describeIntegration, recordIntegrationTest } =
      await import("./integration-secrets.server");
    const integration = INTEGRATION_BY_MODE[data.mode];
    const item = await describeIntegration(integration);
    if (!item.configured) throw new Error("Salve a chave deste provedor antes de ativá-lo.");
    if (item.testOk !== true) {
      try {
        await probeAiProvider(data.mode, { model: data.model });
        await recordIntegrationTest(integration, true, null);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Provedor indisponível.";
        await recordIntegrationTest(integration, false, message);
        throw new Error(`Não foi possível ativar automaticamente: ${message}`);
      }
    }
    const testOk = true;
    const model =
      data.mode === "openrouter"
        ? DEFAULT_AI_MODEL
        : resolveConfiguredModel(data.mode, data.model ?? AI_MODEL_OPTIONS[data.mode][0].id);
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
  .inputValidator((data: { provider: Mode; apiKey: string; accountId?: string }) => {
    if (!AI_MODES.includes(data?.provider)) throw new Error("Provedor inválido.");
    const apiKey = String(data?.apiKey || "").trim();
    if (apiKey.length < 20 || apiKey.length > 300 || /\s/.test(apiKey))
      throw new Error("Chave em formato inválido.");
    const accountId = String(data?.accountId || "").trim();
    if (accountId && (accountId.length < 16 || accountId.length > 64 || /[^A-Za-z0-9-]/.test(accountId)))
      throw new Error("Account ID em formato inválido.");
    return { provider: data.provider, apiKey, accountId };
  })
  .handler(async ({ context, data }) => {
    await assertSuperAdmin(context.supabase);
    const { saveIntegrationValues, recordIntegrationTest } =
      await import("./integration-secrets.server");
    try {
      await probeAiProvider(data.provider, { apiKey: data.apiKey, accountId: data.accountId });
    } catch {
      // Não propague mensagens externas que possam conter a credencial enviada.
      throw new Error("Não foi possível validar a chave. Confira a credencial e a disponibilidade do provedor.");
    }
    await saveIntegrationValues(
      INTEGRATION_BY_MODE[data.provider],
      data.provider === "cloudflare"
        ? { api_key: data.apiKey, account_id: data.accountId }
        : { api_key: data.apiKey },
      context.userId,
    );
    await recordIntegrationTest(INTEGRATION_BY_MODE[data.provider], true, null);
    return { ok: true, message: "Chave validada e salva com segurança." };
  });

export const deleteByokKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { provider: Mode }) => {
    if (!AI_MODES.includes(data?.provider))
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
    if (!AI_MODES.includes(data?.provider))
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
