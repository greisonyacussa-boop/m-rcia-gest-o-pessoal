/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, describe, expect, test } from "bun:test";
import { cloudflareChat, groqChat, resolveConfiguredModel } from "../src/lib/ai-provider.server";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  }) as typeof fetch;
  return calls;
}

const ok = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("provedores gratuitos Cloudflare/Groq", () => {
  test("Cloudflare chama endpoint da conta, sem AI Gateway", async () => {
    const calls = mockFetch(() => ok('{"intent":"create_bill"}'));
    const text = await cloudflareChat("conta123", "token-teste", "@cf/google/gemma-4-26b-a4b-it", [
      { role: "user", content: "conta de luz 180 dia 25" },
    ]);
    expect(text).toContain("create_bill");
    expect(calls[0].url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/conta123/ai/v1/chat/completions",
    );
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe("@cf/google/gemma-4-26b-a4b-it");
    expect(body.temperature).toBe(0);
  });

  test("Groq JSON usa json_object e reasoning baixo", async () => {
    const calls = mockFetch(() => ok('{"intent":"create_bill"}'));
    await groqChat("chave-teste", "openai/gpt-oss-120b", [{ role: "user", content: "x" }], {
      json: true,
    });
    expect(calls[0].url).toBe("https://api.groq.com/openai/v1/chat/completions");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.reasoning_effort).toBe("low");
  });

  test("429 não repete no mesmo provedor e mensagem é clara", async () => {
    const calls = mockFetch(() => new Response("limite", { status: 429 }));
    await expect(
      cloudflareChat("conta123", "token-teste", "@cf/google/gemma-4-26b-a4b-it", [
        { role: "user", content: "x" },
      ]),
    ).rejects.toThrow("10.000 Neurons/dia");
    expect(calls.length).toBe(1);
  });

  test("modelo configurado: editável nos gratuitos, travado nos demais", () => {
    expect(resolveConfiguredModel("cloudflare", "@cf/meta/llama-3.3-70b-instruct-fp8-fast")).toBe(
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    );
    expect(resolveConfiguredModel("cloudflare", "gpt-5")).toBe("@cf/google/gemma-4-26b-a4b-it");
    expect(resolveConfiguredModel("groq", "openai/gpt-oss-20b")).toBe("openai/gpt-oss-20b");
    expect(resolveConfiguredModel("openrouter", "openai/gpt-5")).toBe("openrouter/free");
  });
});

describe("comprovante por visão", () => {
  const imageMessages = [
    { role: "system" as const, content: "Leia o valor e responda JSON." },
    { role: "user" as const, content: [
      { type: "text" as const, text: "Leia o comprovante." },
      { type: "image_url" as const, image_url: { url: "data:image/png;base64,iVBORw0KGgo=", detail: "high" as const } },
    ] },
  ];
  const draft = '{"intent":"record_expense","amountCents":2500,"paymentMethod":"pix"}';

  test("Cloudflare lê choices dentro do envelope REST result", async () => {
    const calls = mockFetch(() => new Response(JSON.stringify({
      success: true, result: { choices: [{ message: { content: draft } }] },
    })));
    expect(await cloudflareChat("conta", "token", "@cf/meta/llama-3.3-70b-instruct-fp8-fast", imageMessages)).toBe(draft);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe("@cf/google/gemma-4-26b-a4b-it");
    expect(body.chat_template_kwargs.enable_thinking).toBe(false);
    expect(body.messages[1].content[1].image_url).toEqual({ url: "data:image/png;base64,iVBORw0KGgo=" });
  });

  test("Groq usa Qwen multimodal e não GPT-OSS de texto", async () => {
    const calls = mockFetch(() => ok(draft));
    expect(await groqChat("token", "openai/gpt-oss-120b", imageMessages, { json: true })).toBe(draft);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe("qwen/qwen3.8-27b");
    expect(body.reasoning_effort).toBe("none");
    expect(body.response_format).toEqual({type: "json_object"});
    expect(body.messages[1].content[1].image_url.url).toContain("data:image/png");
  });

  test("Cloudflare mantém erro claro se a resposta realmente estiver vazia", async () => {
    mockFetch(() => new Response(JSON.stringify({ success: true, result: { choices: [{message: {content: null}}] } })));
    await expect(cloudflareChat("conta", "token", "@cf/google/gemma-4-26b-a4b-it", imageMessages)).rejects.toThrow("resposta vazia");
  });
});
