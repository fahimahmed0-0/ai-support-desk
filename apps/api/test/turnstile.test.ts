import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifyTurnstile } from "../src/lib/turnstile.ts";
import { createBusiness, createTestContext, type TestContext, WidgetClient } from "./context.ts";

describe("Turnstile spam protection", () => {
  let t: TestContext;

  beforeAll(async () => {
    t = await createTestContext({
      TURNSTILE_SITE_KEY: "site-key",
      TURNSTILE_SECRET_KEY: "secret-key",
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it("when switched on, the widget gets the site key and a chat needs a passed check", async () => {
    const business = await createBusiness(t, "guarded");
    const widget = new WidgetClient(t.app, business.publicKey);
    expect((await widget.config()).body.turnstileSiteKey).toBe("site-key");
    const res = await widget.start();
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("bot_check_failed");
  });

  it("reads Cloudflare's answer", async () => {
    const answer = (success: boolean) =>
      (async () => Response.json({ success })) as unknown as typeof fetch;
    expect(await verifyTurnstile("s", "token", "1.2.3.4", answer(true))).toBe(true);
    expect(await verifyTurnstile("s", "token", undefined, answer(false))).toBe(false);
    expect(await verifyTurnstile("s", undefined, undefined, answer(true))).toBe(false);
  });
});
