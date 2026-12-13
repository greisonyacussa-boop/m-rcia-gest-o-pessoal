import { describe, expect, test } from "bun:test";
import {
  DEFAULT_AI_MODEL,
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
  });

  test("nunca resolve para modelo pago", () => {
    expect(DEFAULT_AI_MODEL).toBe("meta/muse-ember-1.1:free");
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
