// Configuração padrão da IA da MárcIA. Client-safe: nenhum segredo aqui.
//
// Padrão gratuito: roteador oficial openrouter/free, sem fallback pago.
export const DEFAULT_AI_PROVIDER = "openrouter" as const;
export const DEFAULT_AI_MODEL = "openrouter/free" as const;

export const GEMINI_FLASH_MODEL = "gemini-2.5-flash" as const;

export type AiMode = "gemini" | "openrouter" | "openai" | "anthropic";

export const OPENROUTER_FREE_MODEL_IDS = [DEFAULT_AI_MODEL] as const;

/**
 * Normaliza configurações antigas: "lovable", "meta" (trabalho parcial
 * descartado) e qualquer valor desconhecido passam a significar OpenRouter,
 * para a troca funcionar antes e depois da migration de ai_provider_config.
 */
export function normalizeAiMode(mode: unknown): AiMode {
  return mode === "gemini" || mode === "openai" || mode === "anthropic" ? mode : DEFAULT_AI_PROVIDER;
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
