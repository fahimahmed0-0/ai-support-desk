import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  APP_URL,
  createBusiness,
  createTestContext,
  signUp,
  type TestContext,
} from "./context.ts";

describe("sign-up, business and roles", () => {
  let t: TestContext;
  let business: Awaited<ReturnType<typeof createBusiness>>;

  beforeAll(async () => {
    t = await createTestContext();
    business = await createBusiness(t, "sunrise");
  });

  afterAll(async () => {
    await t.close();
  });

  it("a new user can sign up, create a business and gets a bot with it", async () => {
    const me = await business.owner.get("/api/v1/me");
    expect(me.status).toBe(200);
    expect(me.body.business).toMatchObject({ name: "sunrise", slug: "sunrise", isDemo: false });
    expect(me.body.role).toBe("owner");

    const bot = await business.owner.get("/api/v1/bot");
    expect(bot.body.publicKey).toMatch(/^pk_[A-Za-z0-9]{24}$/);
    expect(bot.body.retentionDays).toBe(90);
  });

  it("saves bot settings and rejects bad ones", async () => {
    const ok = await business.owner.patch("/api/v1/bot", {
      welcomeMessage: "Hello from Sunrise!",
      brandColor: "#d97706",
      businessHours: { timezone: "Asia/Kolkata", days: { mon: { open: "09:00", close: "17:00" } } },
      allowedOrigins: ["https://shop.example.com/contact"],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.allowedOrigins).toEqual(["https://shop.example.com"]);

    const bad = await business.owner.patch("/api/v1/bot", { brandColor: "orange" });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("validation_error");
  });

  it("allows one business per account", async () => {
    const res = await business.owner.post("/api/auth/organization/create", {
      name: "second",
      slug: "second",
    });
    expect(res.status).toBe(403);
  });

  it("a user without a business is sent to onboarding", async () => {
    const loner = await signUp(t, "loner@example.com");
    expect((await loner.get("/api/v1/me")).body.business).toBeNull();
    const res = await loner.get("/api/v1/conversations");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("no_business");
  });

  it("rejects passwords under 10 characters", async () => {
    const client = await signUp(t, "strong@example.com").catch(() => null);
    expect(client).not.toBeNull();
    const res = await client!.post("/api/auth/sign-up/email", {
      email: "weak@example.com",
      password: "short",
      name: "Weak",
    });
    expect(res.status).toBe(400);
  });

  it("checks roles on the server for every dashboard route", async () => {
    const agent = await addMember(t, business.orgId, "agent@sunrise.test", "agent");
    const admin = await addMember(t, business.orgId, "admin@sunrise.test", "admin");

    expect((await agent.get("/api/v1/conversations")).status).toBe(200);
    expect((await agent.get("/api/v1/leads")).status).toBe(200);
    expect((await agent.get("/api/v1/bot")).status).toBe(403);
    expect((await agent.get("/api/v1/sources")).status).toBe(403);
    expect((await agent.get("/api/v1/reports/summary")).status).toBe(403);
    expect((await agent.get("/api/v1/leads/export.csv")).status).toBe(403);

    expect((await admin.get("/api/v1/bot")).status).toBe(200);
    expect((await admin.post("/api/v1/bot/rotate-key")).status).toBe(403);
    expect((await admin.get("/api/v1/usage")).status).toBe(403);
    expect((await admin.patch("/api/v1/bot", { retentionDays: 30 })).status).toBe(403);

    const before = (await business.owner.get("/api/v1/bot")).body.publicKey;
    const rotated = await business.owner.post("/api/v1/bot/rotate-key");
    expect(rotated.status).toBe(200);
    expect(rotated.body.publicKey).not.toBe(before);
    business.publicKey = rotated.body.publicKey;
  });

  it("refuses dashboard changes from another website (Origin check)", async () => {
    const res = await business.owner.agent
      .patch("/api/v1/bot")
      .set("Origin", "https://evil.example.com")
      .send({ name: "pwned" });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("bad_origin");
    expect(APP_URL).toBe("http://app.test");
  });

  it("emails an invite with a link to accept it", async () => {
    const res = await business.owner.post("/api/auth/organization/invite-member", {
      email: "newstaff@example.com",
      role: "agent",
    });
    expect(res.status).toBe(200);
    const email = t.mailer.sent.find((m) => m.to.includes("newstaff@example.com"));
    expect(email?.text).toContain(`${APP_URL}/accept-invitation/`);
  });

  it("requires a login for the dashboard API", async () => {
    const { default: request } = await import("supertest");
    const res = await request(t.app).get("/api/v1/me");
    expect(res.status).toBe(401);
  });

  it("locks public sign-ups and bot cap/model changes in DEMO_MODE", async () => {
    const demo = await createTestContext({ DEMO_MODE: "true" });
    try {
      const { seedDemo } = await import("../src/services/demo.ts");
      await seedDemo(demo.ctx);

      const guest = new (await import("./context.ts")).DashboardClient(demo.app);
      const login = await guest.post("/api/auth/sign-in/email", {
        email: demo.ctx.env.DEMO_GUEST_EMAIL,
        password: demo.ctx.env.DEMO_GUEST_PASSWORD,
      });
      expect(login.status).toBe(200);

      // Demo guest cannot raise daily cap or switch models.
      expect((await guest.patch("/api/v1/bot", { dailyMessageCap: 5000 })).status).toBe(403);
      expect((await guest.patch("/api/v1/bot", { model: "fake-echo" })).status).toBe(403);

      // Public sign-ups are rejected in DEMO_MODE.
      const stranger = new (await import("./context.ts")).DashboardClient(demo.app);
      const signup = await stranger.post("/api/auth/sign-up/email", {
        email: "stranger@example.com",
        password: "correct-horse-battery",
        name: "Stranger",
      });
      expect(signup.status).toBe(403);
    } finally {
      await demo.close();
    }
  });
});
