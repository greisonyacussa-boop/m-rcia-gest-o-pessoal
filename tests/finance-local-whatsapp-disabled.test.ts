import { describe, expect, it } from "bun:test";
import { handleLocalWhatsapp } from "../src/lib/local-whatsapp.server";

describe("retired private WhatsApp bridge", () => {
  it("rejects every request independently of credentials and payload", async () => {
    const cases: HeadersInit[] = [
      {},
      { "x-marcia-local-worker": "x".repeat(80), "x-marcia-local-check": "1" },
      { "x-marcia-local-worker": "old-token" },
    ];
    for (const headers of cases) {
      const response = await handleLocalWhatsapp(new Request("https://example.com", {
        method: "POST", headers, body: JSON.stringify({ instance: "MarciaFinance" }),
      }));
      expect(response.status).toBe(410);
      expect(await response.json()).toEqual({ status: "disabled" });
    }
  });
});
