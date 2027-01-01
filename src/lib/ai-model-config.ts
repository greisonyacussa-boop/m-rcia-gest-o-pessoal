// Configuração padrão da IA da MárcIA. Client-safe: nenhum segredo aqui.
//
// Padrão gratuito: roteador oficial openrouter/free, sem fallback pago.
export const DEFAULT_AI_PROVIDER = "openrouter" as const;
export const DEFAULT_AI_MODEL = "openrouter/free" as const;

export type AiMode = "cloudflare" | "groq" | "openrouter" | "openai" | "anthropic";

/** Modos gratuitos: fallback só acontece entre eles, nunca para pago. */
export const FREE_AI_MODES = ["cloudflare", "groq", "openrouter"] as const;

export const DEFAULT_CLOUDFLARE_MODEL = "@cf/google/gemma-4-26b-a4b-it" as const;
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b" as const;
// Rota dedicada a imagens, sem trocar a configuração do chat de texto.
export const CLOUDFLARE_VISION_MODEL = DEFAULT_CLOUDFLARE_MODEL;
export const GROQ_VISION_MODEL = "qwen/qwen3.8-27b" as const;

export const OPENROUTER_FREE_MODEL_IDS = [DEFAULT_AI_MODEL] as const;

/**
 * Normaliza configurações antigas: "lovable", "meta" (trabalho parcial
 * descartado) e qualquer valor desconhecido passam a significar OpenRouter,
 * para a troca funcionar antes e depois da migration de ai_provider_config.
 */
export function normalizeAiMode(mode: unknown): AiMode {
  return mode === "cloudflare" || mode === "groq" || mode === "openai" || mode === "anthropic"
    ? mode
    : DEFAULT_AI_PROVIDER;
}

/**
 * Modelo editável no Master só nos gratuitos Cloudflare/Groq (IDs mudam com
 * o tempo). OpenRouter continua travado no gratuito e pago só da lista.
 */
export function isValidAiModelId(mode: AiMode, model: unknown): model is string {
  if (typeof model !== "string") return false;
  const value = model.trim();
  if (value.length < 3 || value.length > 120 || /\s|\.\./.test(value)) return false;
  if (mode === "cloudflare") return /^@cf\/[A-Za-z0-9._/-]+$/.test(value);
  if (mode === "groq") return /^[A-Za-z0-9._/-]+$/.test(value);
  return false;
}

export function freeAiFailureMessage(provider: "Cloudflare" | "Groq", status: number): string {
  if (status === 401 || status === 403)
    return `O ${provider} recusou a credencial configurada. Confira em Master → IA e créditos. Nada foi salvo e seu crédito será devolvido.`;
  if (status === 429)
    return provider === "Cloudflare"
      ? "Limite gratuito do Cloudflare Workers AI atingido (10.000 Neurons/dia). A IA pausa até a reserva responder ou o próximo dia (UTC); seu crédito será devolvido. Nada foi salvo."
      : "Limite gratuito do Groq atingido no momento. A IA pausa por alguns minutos; seu crédito será devolvido. Nada foi salvo.";
  if (status === 404)
    return `O modelo configurado não existe no ${provider}. Confira o ID do modelo em Master → IA e créditos. Nada foi salvo e seu crédito será devolvido.`;
  return `${provider} indisponível no momento (${status}). Tente novamente; seu crédito será devolvido se a chamada falhar. Nada foi salvo.`;
}

export function isOpenRouterFreeModel(
  model: unknown,
): model is (typeof OPENROUTER_FREE_MODEL_IDS)[number] {
  return (
    typeof model === "string" && (OPENROUTER_FREE_MODEL_IDS as readonly string[]).includes(model)
  );
}

/**
 * Modelo OpenRouter efetivo. Só existe a opção gratuita: otimizado ou não,
 * configurado ou pedido pelo chamador, qualquer ID fora da lista gratuita
 * volta para o roteador gratuito. Nunca há fallback pago automático.
 */
export function resolveOpenRouterModel(input: {
  optimized?: boolean | null;
  configuredModel?: string | null;
  requestedModel?: string | null;
}): string {
  void input;
  return DEFAULT_AI_MODEL;
}

/** Mensagens claras, sem propagar o corpo da resposta do provedor. */
export function openRouterFailureMessage(status: number): string {
  if (status === 401 || status === 403)
    return "O OpenRouter recusou a chave configurada. Confira a chave gratuita em Master → IA e créditos.";
  if (status === 402)
    return "O OpenRouter recusou a chamada por créditos/limite da chave. O modelo gratuito não deveria gerar cobrança; confira o limite da chave e da conta. Nenhum fallback pago foi usado.";
  if (status === 404)
    return "Nenhum modelo gratuito compatível está disponível no OpenRouter no momento. A IA ficou pausada sem cobrança e sem fallback pago automático.";
  if (status === 429)
    return "Limite gratuito do OpenRouter Free atingido (50 chamadas por dia no total ou 20 por minuto). A IA pausa até alguns minutos ou o próximo dia (UTC); seu crédito será devolvido. Nada foi salvo.";
  return `OpenRouter indisponível no momento (${status}). Tente novamente; seu crédito será devolvido se a chamada falhar.`;
}

/** Extrai o texto de uma resposta Chat Completions (string ou partes). */
export function parseChatCompletionText(data: unknown): string {
  const content = (
    data as { choices?: Array<{ message?: { content?: unknown } }> } | null | undefined
  )?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part: { text?: unknown; content?: unknown } | null) =>
        typeof part?.text === "string"
          ? part.text
          : typeof part?.content === "string"
            ? part.content
            : "",
      )
      .join("")
      .trim();
  }
  return "";
}
