// Entrada única de IA da MárcIA.
//
// Padrão gratuito: OpenRouter Free via OpenRouter (chave gratuita do
// proprietário, salva criptografada no Master ou via OPENROUTER_API_KEY no
// servidor), com limite de 50 chamadas/dia no total sem compra de créditos.
// OpenAI e Anthropic continuam como alternativas BYOK pagas quando ativadas
// e validadas no Master. Não há fallback para a Lovable AI nem fallback pago
// automático a partir do modelo gratuito.
import { DEFAULT_AI_MODEL, normalizeAiMode, resolveOpenRouterModel } from "./ai-model-config";

export interface ChatMsg {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } }
        | { type: "file"; file: { filename: string; file_data: string } }
      >;
}

export interface MarciaAiConfig {
  model?: string;
}

export async function marciaAiChat(
  messages: ChatMsg[],
  modelOrConfig: string | MarciaAiConfig = DEFAULT_AI_MODEL,
): Promise<string> {
  const cfg: MarciaAiConfig =
    typeof modelOrConfig === "string" ? { model: modelOrConfig } : modelOrConfig;

  const { getAiProviderConfig, maybeByokChat, openRouterChat, aiProviderKey } =
    await import("./ai-provider.server");

  // OpenAI/Anthropic só assumem quando ativados, validados e com chave.
  const byok = await maybeByokChat(messages);
  if (byok !== null) return byok;

  const providerCfg = await getAiProviderConfig();
  const mode = normalizeAiMode(providerCfg?.mode);
  if (mode === "gemini") {
    throw new Error("Gemini simples: este recurso ainda não suporta o envio de contexto ou anexos. Use comandos financeiros simples quando disponíveis.");
  }
  if (mode !== "openrouter") {
    throw new Error(
      "O provedor de IA ativo não está validado ou está sem chave. Confira em Master → IA e créditos e tente novamente.",
    );
  }

  const model = resolveOpenRouterModel({
    optimized: providerCfg?.optimized,
    configuredModel: providerCfg?.model,
    requestedModel: cfg.model,
  });

  const key = await aiProviderKey("openrouter");
  if (!key) {
    throw new Error(
      "IA ainda não configurada: crie uma chave gratuita no OpenRouter (sem cartão) e salve em Master → IA e créditos, ou configure OPENROUTER_API_KEY no servidor da Vercel.",
    );
  }
  return openRouterChat(key, model, messages);
}
