import { describe, expect, test } from "bun:test";
import { fetchAiProvider } from "../src/lib/ai-request.server";

describe("retry de provedor de IA", () => {
  test("429 do OpenRouter gratuito não é repetido", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response("rate limited", { status: 429 });
    }) as typeof fetch;
    try {
      const response = await fetchAiProvider(
        "OpenRouter",
        "https://openrouter.ai/api/v1/chat/completions",
        { method: "POST" },
        { nonRetryableStatuses: new Set([429]) },
      );
      expect(response.status).toBe(429);
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
