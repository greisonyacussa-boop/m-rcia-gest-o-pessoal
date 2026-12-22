import { describe, expect, test } from "bun:test";
import {
  DEFAULT_AI_MODEL,
  freeAiFailureMessage,
  isValidAiModelId,
  normalizeAiMode,
  openRouterFailureMessage,
  parseChatCompletionText,
  resolveOpenRouterModel,
} from "../src/lib/ai-model-config";

describe("IA gratuita padrão", () => {
  test("legado Lovable/Meta normaliza para OpenRouter", () => {
    expect(normalizeAiMode("lovable")).toBe("openrouter");
    expect(normalizeAiMode("meta")).toBe("openrouter");
    expect(normalizeAiMode("openrouter")).toBe("openrouter");
    expect(normalizeAiMode("openai")).toBe("openai");
    expect(normalizeAiMode("anthropic")).toBe("anthropic");
    expect(normalizeAiMode("desconhecido")).toBe("openrouter");
    expect(normalizeAiMode("cloudflare")).toBe("cloudflare");
    expect(normalizeAiMode("groq")).toBe("groq");
  });

  test("nunca resolve para modelo pago", () => {
    expect(DEFAULT_AI_MODEL).toBe("openrouter/free");
    expect(
      resolveOpenRouterModel({ optimized: false, configuredModel: "meta/muse-ember-1.1" }),
    ).toBe(DEFAULT_AI_MODEL);
    expect(resolveOpenRouterModel({ requestedModel: "openai/gpt-5" })).toBe(DEFAULT_AI_MODEL);
    expect(resolveOpenRouterModel({ configuredModel: DEFAULT_AI_MODEL })).toBe(DEFAULT_AI_MODEL);
  });

  test("parse de resposta string e em partes", () => {
    expect(parseChatCompletionText({ choices: [{ message: { content: " ok " } }] })).toBe("ok");
    expect(
      parseChatCompletionText({
        choices: [{ message: { content: [{ text: "a" }, { content: "b" }] } }],
      }),
    ).toBe("ab");
    expect(parseChatCompletionText({})).toBe("");
  });

  test("429 explica limite gratuito e devolução do crédito", () => {
    const message = openRouterFailureMessage(429);
    expect(message).toContain("50 chamadas por dia");
    expect(message).toContain("20 por minuto");
    expect(message).toContain("crédito será devolvido");
  });
});

describe("Cloudflare/Groq gratuitos", () => {
  test("modelo editável só nos gratuitos, com formato validado", () => {
    expect(isValidAiModelId("cloudflare", "@cf/google/gemma-4-26b-a4b-it")).toBe(true);
    expect(isValidAiModelId("cloudflare", "gpt-5")).toBe(false);
    expect(isValidAiModelId("groq", "openai/gpt-oss-120b")).toBe(true);
    expect(isValidAiModelId("groq", "../segredo")).toBe(false);
    expect(isValidAiModelId("openrouter", "openai/gpt-5")).toBe(false);
    expect(isValidAiModelId("openai", "gpt-5")).toBe(false);
  });

  test("429 gratuito explica limite e devolução do crédito", () => {
    expect(freeAiFailureMessage("Cloudflare", 429)).toContain("10.000 Neurons/dia");
    expect(freeAiFailureMessage("Cloudflare", 429)).toContain("crédito será devolvido");
    expect(freeAiFailureMessage("Groq", 429)).toContain("crédito será devolvido");
  });
});
