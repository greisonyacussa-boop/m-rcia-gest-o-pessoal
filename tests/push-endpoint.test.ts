import { describe, expect, test } from "bun:test";
import { isTrustedPushEndpoint } from "../src/lib/push-endpoint";
describe("trusted push endpoints", () => {
  test("allows known browser push providers", () => {
    for (const host of [
      "fcm.googleapis.com",
      "updates.push.services.mozilla.com",
      "web.push.apple.com",
      "wns2-par02p.notify.windows.com",
    ])
      expect(isTrustedPushEndpoint("https://" + host + "/push")).toBe(true);
  });
  test("rejects SSRF and hostname tricks", () => {
    for (const url of [
      "http://fcm.googleapis.com/push",
      "https://localhost/",
      "https://127.0.0.1/",
      "https://169.254.169.254/",
      "https://fcm.googleapis.com.attacker.com/",
      "https://fcm.googleapis.com@attacker.com/",
      "https://fcm.googleapis.com:444/",
      "https://user@fcm.googleapis.com/",
    ])
      expect(isTrustedPushEndpoint(url)).toBe(false);
  });
});
