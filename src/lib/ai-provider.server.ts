/* eslint-disable @typescript-eslint/no-explicit-any */
// Seleção do provedor de IA: OpenRouter Free gratuito no OpenRouter (padrão)
// ou BYOK pago OpenAI/Anthropic,
// um único ativo por vez. A chave nunca sai do servidor.
import type { ChatMsg } from "./marcia-ai.server";
import {
  DEFAULT_AI_MODEL,
  DEFAULT_CLOUDFLARE_MODEL,
  DEFAULT_GROQ_MODEL,
  CLOUDFLARE_VISION_MODEL,
  GROQ_VISION_MODEL,
  freeAiFailureMessage,
  isOpenRouterFreeModel,
  isValidAiModelId,
  normalizeAiMode,
  openRouterFailureMessage,
  parseChatCompletionText,
  type AiMode,
} from "./ai-model-config";
import { fetchAiProvider } from "./ai-request.server";

export type { AiMode };

export const AI_MODEL_OPTIONS: Record<AiMode, { id: string; label: string; hint: string }[]> = {
  cloudflare: [
    {
      id: DEFAULT_CLOUDFLARE_MODEL,
      label: "Gemma 4 26B (grátis)",
      hint: "Principal gratuito · 10.000 Neurons/dia, sem cartão",
    },
    {
      id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      label: "Llama 3.3 70B (grátis)",
      hint: "Alternativa gratuita no mesmo limite diário",
    },
  ],
  groq: [
    {
      id: DEFAULT_GROQ_MODEL,
      label: "GPT-OSS 120B (grátis)",
      hint: "Reserva gratuita · rápido, limite por minuto/dia",
    },
    {
      id: "openai/gpt-oss-20b",
      label: "GPT-OSS 20B (grátis)",
      hint: "Reserva gratuita · mais leve",
    },
  ],
  // Somente o modelo gratuito: nenhum modelo pago do OpenRouter é oferecido,
  // para não gerar cobrança acidental.
  openrouter: [
    {
      id: DEFAULT_AI_MODEL,
      label: "OpenRouter Free (grátis)",
      hint: "50 chamadas/dia no total, 20/min, sem cartão ou créditos",
    },
  ],
  openai: [
    { id: "gpt-5-mini", label: "GPT-5 Mini", hint: "Opção paga futura · custo médio" },
    { id: "gpt-5", label: "GPT-5", hint: "Opção paga futura · mais qualidade, mais custo" },
  ],
  anthropic: [
    {
      id: "claude-haiku-4-5",
      label: "Claude Haiku 4.5",
      hint: "Opção paga futura · rápido e econômico",
    },
    {
      id: "claude-sonnet-4-5",
      label: "Claude Sonnet 4.5",
      hint: "Opção paga futura · mais qualidade, mais custo",
    },
  ],
};

export const AI_INTEGRATION_BY_MODE = {
  cloudflare: "ai_cloudflare",
  groq: "ai_groq",
  openrouter: "ai_openrouter",
  openai: "ai_openai",
  anthropic: "ai_anthropic",
} as const;

let cache: { at: number; value: any } | null = null;

export function resolveConfiguredModel(mode: AiMode, model: unknown): string {
  if (mode === "openrouter")
    return isOpenRouterFreeModel(model) ? model : DEFAULT_AI_MODEL;
  if (mode === "cloudflare" || mode === "groq")
    return isValidAiModelId(mode, model) ? model.trim() : AI_MODEL_OPTIONS[mode][0].id;
  return AI_MODEL_OPTIONS[mode].some((option) => option.id === model)
    ? (model as string)
    : AI_MODEL_OPTIONS[mode][0].id;
}

export async function getAiProviderConfig(fresh = false) {
  if (!fresh && cache && Date.now() - cache.at < 60_000) return cache.value;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await (supabaseAdmin as any)
      .from("ai_provider_config")
      .select("mode,model,optimized,test_ok")
      .eq("id", true)
      .maybeSingle();
    cache = {
      at: Date.now(),
      value: data
        ? {
            ...data,
            mode: normalizeAiMode(data.mode),
            // Legado "lovable"/"meta" e qualquer modelo fora da lista do modo
            // voltam ao padrão gratuito; nunca herdam um modelo pago.
            model: resolveConfiguredModel(normalizeAiMode(data.mode), data.model),
          }
        : { mode: "openrouter", model: DEFAULT_AI_MODEL, optimized: true },
    };
  } catch {
    cache = {
      at: Date.now(),
      value: { mode: "openrouter", model: DEFAULT_AI_MODEL, optimized: true },
    };
  }
  return cache.value;
}

export function clearAiProviderCache() {
  cache = null;
}

export async function aiProviderKey(mode: AiMode) {
  const { resolveIntegration } = await import("./integration-secrets.server");
  return (await resolveIntegration(AI_INTEGRATION_BY_MODE[mode])).api_key || "";
}

export async function aiProviderCredentials(mode: AiMode) {
  const { resolveIntegration } = await import("./integration-secrets.server");
  const values = await resolveIntegration(AI_INTEGRATION_BY_MODE[mode]);
  return { accountId: values.account_id || "", apiKey: values.api_key || "" };
}

/** Modelos de texto não recebem anexos de imagem. */
export function hasImageInput(messages: ChatMsg[]): boolean {
  return messages.some((message) =>
    Array.isArray(message.content) && message.content.some((part) => part.type === "image_url"),
  );
}

function visionMessages(messages: ChatMsg[]): ChatMsg[] {
  // Formato comum documentado pelos provedores; não envia a extensão "detail"
  // de OpenAI para os modelos de visão gratuitos.
  return messages.map((message) => ({
    ...message,
    content: typeof message.content === "string" ? message.content : message.content.map((part) =>
      part.type === "image_url"
        ? { type: "image_url" as const, image_url: { url: part.image_url.url } }
        : part,
    ),
  }));
}

function requireVisionJson(text: string, json: boolean | undefined): string {
  if (!json) return text;
  try {
    const object = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, ""));
    if (object && typeof object === "object" && !Array.isArray(object)) return text;
  } catch {
    // Uma resposta truncada, em branco ou não estruturada aciona a reserva.
  }
  throw new Error("A IA não conseguiu ler a imagem com segurança. Nada foi salvo.");
}

function hasFreeCredentials(mode: "cloudflare" | "groq", creds: { accountId: string; apiKey: string }) {
  return mode === "cloudflare" ? Boolean(creds.accountId && creds.apiKey) : Boolean(creds.apiKey);
}

/**
 * Provedor ativo diferente do OpenRouter: Cloudflare/Groq gratuitos com
 * fallback só entre eles (principal -> reserva, modelo padrão da reserva),
 * ou BYOK pago OpenAI/Anthropic quando ativado explicitamente. Retorna
 * null apenas no modo OpenRouter, para a entrada única seguir por ele.
 */
export async function maybeByokChat(
  messages: ChatMsg[],
  options: { json?: boolean; freeOnly?: boolean } = {},
): Promise<string | null> {
  const cfg = await getAiProviderConfig();
  const mode = normalizeAiMode(cfg?.mode);
  if (!cfg || mode === "openrouter") return null;
  if (options.freeOnly && (mode === "openai" || mode === "anthropic")) return null;
  if (cfg.test_ok !== true)
    throw new Error(
      "O provedor de IA ativo não está validado. Confira em Master \u2192 IA e créditos e tente novamente.",
    );
  if (mode === "cloudflare" || mode === "groq") {
    const reserve = mode === "cloudflare" ? "groq" : "cloudflare";
    const primaryModel = resolveConfiguredModel(mode, cfg.model);
    const primaryCreds = await aiProviderCredentials(mode);
    if (!hasFreeCredentials(mode, primaryCreds))
      throw new Error(
        "O provedor gratuito ativo está sem credencial salva. Confira em Master \u2192 IA e créditos. Nada foi salvo.",
      );
    try {
      return await freeProviderChat(mode, primaryCreds, primaryModel, messages, options);
    } catch (primaryError) {
      const reserveCreds = await aiProviderCredentials(reserve);
      if (!hasFreeCredentials(reserve, reserveCreds)) throw primaryError;
      try {
        return await freeProviderChat(
          reserve,
          reserveCreds,
          AI_MODEL_OPTIONS[reserve][0].id,
          messages,
          options,
        );
      } catch {
        const primaryMessage =
          primaryError instanceof Error ? primaryError.message : "provedor principal indisponível";
        throw new Error(
          `${primaryMessage} A reserva gratuita também não respondeu; nenhum fallback pago foi usado.`,
        );
      }
    }
  }
  const key = await aiProviderKey(mode);
  if (!key)
    throw new Error(
      "O provedor de IA ativo está sem chave. Confira em Master \u2192 IA e créditos e tente novamente.",
    );
  const model =
    cfg.optimized === false && AI_MODEL_OPTIONS[mode].some((option) => option.id === cfg.model)
      ? cfg.model
      : AI_MODEL_OPTIONS[mode][0].id;
  return mode === "openai" ? openAiChat(key, model, messages) : anthropicChat(key, model, messages);
}

async function freeProviderChat(
  mode: "cloudflare" | "groq",
  creds: { accountId: string; apiKey: string },
  model: string,
  messages: ChatMsg[],
  options: { json?: boolean },
) {
  const text = await (mode === "cloudflare"
    ? cloudflareChat(creds.accountId, creds.apiKey, model, messages)
    : groqChat(creds.apiKey, model, messages, options));
  return hasImageInput(messages) ? requireVisionJson(text, options.json) : text;
}

/**
 * Cloudflare Workers AI direto (sem AI Gateway/logging): endpoint
 * OpenAI-compatível da conta. JSON é pedido no prompt e validado no app;
 * o JSON mode do Workers AI varia por modelo, então não é forçado aqui.
 */
export async function cloudflareChat(
  accountId: string,
  token: string,
  model: string,
  messages: ChatMsg[],
) {
  const vision = hasImageInput(messages);
  const safeModel = vision ? CLOUDFLARE_VISION_MODEL :
    isValidAiModelId("cloudflare", model) ? model : DEFAULT_CLOUDFLARE_MODEL;
  const res = await fetchAiProvider(
    "Cloudflare",
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1/chat/completions`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: safeModel,
        messages: vision ? visionMessages(messages) : messages,
        ...(vision
          ? { max_completion_tokens: 1500, chat_template_kwargs: { enable_thinking: false } }
          : { max_tokens: 700 }),
        temperature: 0,
      }),
    },
    { nonRetryableStatuses: new Set([429]), maxAttempts: 1 },
  );
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(freeAiFailureMessage("Cloudflare", res.status));
  }
  let data: any;
  try {
    data = await res.json();
  } catch {
    throw new Error("O Cloudflare retornou uma resposta inválida. Tente novamente; nada foi salvo.");
  }
  if (data?.success === false || data?.errors?.length)
    throw new Error(freeAiFailureMessage("Cloudflare", 502));
  // A API REST pode devolver as choices dentro do envelope result.
  const text = parseChatCompletionText(data) || parseChatCompletionText(data?.result) ||
    (typeof data?.result?.response === "string" ? data.result.response.trim() : "");
  if (!text) throw new Error("O Cloudflare retornou uma resposta vazia. Tente novamente; nada foi salvo.");
  return text;
}

/**
 * Groq reserva gratuita. Em pedido JSON usa json_object (GPT-OSS também
 * aceita schema strict, mas o formato do rascunho é validado no app) e
 * reasoning baixo para caber no limite de tokens/minuto do plano grátis.
 */
export async function groqChat(
  key: string,
  model: string,
  messages: ChatMsg[],
  options: { json?: boolean } = {},
) {
  const vision = hasImageInput(messages);
  const safeModel = vision ? GROQ_VISION_MODEL :
    isValidAiModelId("groq", model) ? model : DEFAULT_GROQ_MODEL;
  const res = await fetchAiProvider(
    "Groq",
    "https://api.groq.com/openai/v1/chat/completions",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: safeModel,
        messages: vision ? visionMessages(messages) : messages,
        max_completion_tokens: vision ? 1500 : 700,
        temperature: 0,
        reasoning_effort: vision ? "none" : "low",
        ...(options.json ? { response_format: { type: "json_object" } } : {}),
      }),
    },
    { nonRetryableStatuses: new Set([429]), maxAttempts: 1 },
  );
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(freeAiFailureMessage("Groq", res.status));
  }
  let data: any;
  try {
    data = await res.json();
  } catch {
    throw new Error("O Groq retornou uma resposta inválida. Tente novamente; nada foi salvo.");
  }
  const text = parseChatCompletionText(data);
  if (!text) throw new Error("O Groq retornou uma resposta vazia. Tente novamente; nada foi salvo.");
  return text;
}

export async function openRouterChat(key: string, model: string, messages: ChatMsg[]) {
  // Defesa em profundidade: mesmo se um chamador/configuração antiga pedir
  // outro ID, só o modelo gratuito sai daqui.
  const safeModel = isOpenRouterFreeModel(model) ? model : DEFAULT_AI_MODEL;
  const res = await fetchAiProvider(
    "OpenRouter",
    "https://openrouter.ai/api/v1/chat/completions",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "X-Title": "MárcIA",
      },
      body: JSON.stringify({
        model: safeModel,
        messages,
        // A resposta esperada é um JSON curto: limitar a saída e zerar a
        // temperatura evita modelo de raciocínio "pensando" por dezenas de
        // segundos e reduz variação na extração.
        max_tokens: 500,
        temperature: 0,
        // Exclui provedores que coletam dados. Sem zdr=true: ele pode
        // inviabilizar o endpoint gratuito; o proprietário também deve
        // desativar treinamento de modelos gratuitos no OpenRouter.
        provider: { data_collection: "deny" },
      }),
    },
    { nonRetryableStatuses: new Set([429]) },
  );
  if (!res.ok) {
    // Não propagar o corpo da resposta: pode conter detalhe sensível da conta.
    await res.body?.cancel().catch(() => undefined);
    throw new Error(openRouterFailureMessage(res.status));
  }
  let data: any;
  try {
    data = await res.json();
  } catch {
    throw new Error("O OpenRouter não concluiu a resposta a tempo ou retornou uma resposta inválida. Tente novamente; nenhum fallback pago foi usado.");
  }
  // O OpenRouter pode devolver erro dentro de um HTTP 200.
  if (data?.error) {
    const code = Number(data.error.code ?? data.error.status ?? 502);
    throw new Error(openRouterFailureMessage(Number.isFinite(code) ? code : 502));
  }
  return parseChatCompletionText(data);
}

/**
 * Valida a chave sem chamar modelo: GET /api/v1/key não consome nenhuma das
 * 50 chamadas gratuitas do dia.
 */
export async function validateOpenRouterKey(key: string) {
  const res = await fetchAiProvider("OpenRouter", "https://openrouter.ai/api/v1/key", {
    method: "GET",
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(openRouterFailureMessage(res.status));
  }
  await res.body?.cancel().catch(() => undefined);
}

export async function openAiChat(key: string, model: string, messages: ChatMsg[]) {
  const res = await fetchAiProvider("OpenAI", "https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages }),
  });
  if (!res.ok) throw new Error(`OpenAI recusou a chamada (${res.status}).`);
  return parseChatCompletionText(await res.json());
}

function toAnthropicContent(content: ChatMsg["content"]) {
  if (typeof content === "string") return content;
  return content.map((part: any) => {
    if (part.type === "text") return { type: "text", text: part.text };
    const url = part.type === "image_url" ? part.image_url.url : part.file?.file_data || "";
    const match = String(url).match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return { type: "text", text: "[anexo não suportado]" };
    return match[1] === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: match[1], data: match[2] } }
      : { type: "image", source: { type: "base64", media_type: match[1], data: match[2] } };
  });
}

export async function anthropicChat(key: string, model: string, messages: ChatMsg[]) {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => (typeof m.content === "string" ? m.content : ""))
    .join("\n\n");
  const res = await fetchAiProvider("Anthropic", "https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: 1500,
      system: system || undefined,
      messages: messages
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role, content: toAnthropicContent(m.content) })),
    }),
  });
  if (!res.ok) throw new Error(`Anthropic recusou a chamada (${res.status}).`);
  const data: any = await res.json();
  return String((data?.content ?? []).find((c: any) => c.type === "text")?.text || "").trim();
}
