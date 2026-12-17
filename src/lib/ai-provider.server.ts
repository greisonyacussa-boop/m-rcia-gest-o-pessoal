/* eslint-disable @typescript-eslint/no-explicit-any */
// Seleção do provedor de IA: OpenRouter Free gratuito no OpenRouter (padrão)
// ou BYOK pago OpenAI/Anthropic,
// um único ativo por vez. A chave nunca sai do servidor.
import type { ChatMsg } from "./marcia-ai.server";
import {
  DEFAULT_AI_MODEL,
  GEMINI_FLASH_MODEL,
  isOpenRouterFreeModel,
  normalizeAiMode,
  openRouterFailureMessage,
  parseChatCompletionText,
  type AiMode,
} from "./ai-model-config";
import { fetchAiProvider } from "./ai-request.server";

export type { AiMode };

export const AI_MODEL_OPTIONS: Record<AiMode, { id: string; label: string; hint: string }[]> = {
  // Somente o modelo gratuito: nenhum modelo pago do OpenRouter é oferecido,
  // para não gerar cobrança acidental.
  gemini: [{ id: GEMINI_FLASH_MODEL, label: "Gemini 2.5 Flash", hint: "Disponibilidade e cobrança dependem do projeto Google" }],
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
  gemini: "ai_gemini",
  openrouter: "ai_openrouter",
  openai: "ai_openai",
  anthropic: "ai_anthropic",
} as const;

let cache: { at: number; value: any } | null = null;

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
            model:
              normalizeAiMode(data.mode) === "openrouter"
                ? isOpenRouterFreeModel(data.model)
                  ? data.model
                  : DEFAULT_AI_MODEL
                : AI_MODEL_OPTIONS[normalizeAiMode(data.mode)].some(
                      (option) => option.id === data.model,
                    )
                  ? data.model
                  : AI_MODEL_OPTIONS[normalizeAiMode(data.mode)][0].id,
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

/**
 * Retorna a resposta BYOK apenas quando OpenAI/Anthropic estão ativos,
 * validados e com chave; nos demais casos retorna null e a entrada única
 * segue para o OpenRouter Free gratuito no OpenRouter.
 */
export async function maybeByokChat(messages: ChatMsg[]): Promise<string | null> {
  const cfg = await getAiProviderConfig();
  const mode = normalizeAiMode(cfg?.mode);
  if (!cfg || (mode === "openrouter" || mode === "gemini") || cfg.test_ok !== true) return null;
  const key = await aiProviderKey(mode);
  if (!key) return null;
  const model =
    cfg.optimized === false && AI_MODEL_OPTIONS[mode].some((option) => option.id === cfg.model)
      ? cfg.model
      : AI_MODEL_OPTIONS[mode][0].id;
  return mode === "openai" ? openAiChat(key, model, messages) : anthropicChat(key, model, messages);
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

// Probe only: never send financial context to the free API.
export async function probeGemini(key: string) {
  const res = await fetchAiProvider("Gemini", "https://generativelanguage.googleapis.com/v1beta/models/" + GEMINI_FLASH_MODEL + ":generateContent", {
    method: "POST", headers: {"x-goog-api-key": key, "Content-Type": "application/json"},
    body: JSON.stringify({contents:[{parts:[{text:"Reply OK"}]}],generationConfig:{maxOutputTokens:128,thinkingConfig:{thinkingBudget:0}}}),
  }, {nonRetryableStatuses:new Set([429])});
  if (!res.ok) { await res.body?.cancel().catch(()=>undefined); throw new Error("Gemini recusou o teste ("+res.status+")."); }
  const data = await res.json().catch(()=>null);
  if (!data?.candidates?.[0]?.content?.parts?.some((p:any)=>typeof p.text==="string" && p.text.trim())) throw new Error("Gemini não retornou texto no teste.");
}
