// The redesigned widget: its frame page and Content-Security-Policy, answer ratings, the
// out-of-hours email card, the dashboard overview, and the new bot settings.
import { contrastRatio, DARK_TEXT, LIGHT_TEXT, readableTextColor } from "@support-desk/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { frameCsp } from "../src/routes/widget-frame.ts";
import {
  addMember,
  createBusiness,
  createTestContext,
  SITE,
  type TestContext,
  WidgetClient,
} from "./context.ts";

describe("the widget frame page", () => {
  let t: TestContext;
  let business: Awaited<ReturnType<typeof createBusiness>>;

  beforeAll(async () => {
    t = await createTestContext();
    business = await createBusiness(t, "frame");
  });

  afterAll(async () => {
    await t.close();
  });

  it("can only be shown on the bot's own websites, and runs only our scripts", async () => {
    const res = await request(t.app).get(`/widget/frame/${business.publicKey}`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["x-frame-options"]).toBeUndefined();
    const csp = res.headers["content-security-policy"] as string;
    expect(csp).toContain(`frame-ancestors ${SITE};`);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src http://widget.test;");
    expect(csp).toContain("connect-src 'self';");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(res.text).toContain(`data-bot="${business.publicKey}"`);
    expect(res.text).toContain('src="http://widget.test/src/frame.tsx"');
  });

  it("fails closed: unknown, switched-off or website-less bots can be shown nowhere", async () => {
    const check = async (key: string) => {
      const res = await request(t.app).get(`/widget/frame/${key}`);
      expect(res.status).toBe(404);
      expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
      expect(res.text).not.toContain(key);
    };
    await check("pk_doesnotexist");
    await check(encodeURIComponent('"><script>alert(1)</script>'));

    await business.owner.patch("/api/v1/bot", { isLive: false });
    await check(business.publicKey);
    await business.owner.patch("/api/v1/bot", { isLive: true, allowedOrigins: [] });
    await check(business.publicKey);
    expect((await new WidgetClient(t.app, business.publicKey).config()).status).toBe(404);
    await business.owner.patch("/api/v1/bot", { allowedOrigins: [SITE] });
  });

  it("allows Cloudflare's bot check only when Turnstile is switched on", () => {
    const off = frameCsp({
      frameAncestors: [SITE],
      scriptOrigin: "https://w.example",
      turnstile: false,
    });
    expect(off).not.toContain("challenges.cloudflare.com");
    expect(off).toContain("frame-src 'none'");
    const on = frameCsp({
      frameAncestors: [SITE],
      scriptOrigin: "https://w.example",
      turnstile: true,
    });
    expect(on).toContain("script-src https://w.example https://challenges.cloudflare.com");
    expect(on).toContain("frame-src https://challenges.cloudflare.com");
  });
});

describe("answer ratings, the email card and the overview", () => {
  let t: TestContext;
  let business: Awaited<ReturnType<typeof createBusiness>>;
  let other: Awaited<ReturnType<typeof createBusiness>>;

  beforeAll(async () => {
    t = await createTestContext();
    business = await createBusiness(t, "ratings");
    other = await createBusiness(t, "elsewhere");
    await business.owner.post("/api/v1/sources", {
      title: "Boiler service",
      content: "A yearly boiler service costs 75 dollars and takes about one hour.",
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it("the visitor can rate each answer, but only the bot's answers in their own chat", async () => {
    const widget = new WidgetClient(t.app, business.publicKey);
    await widget.start("visitor-rate-1");
    const { events } = await widget.send("What does a boiler service cost?");
    const answer = events.at(-1)!.message as { id: string };
    expect((await widget.rateAnswer(answer.id, 1)).status).toBe(204);

    const question = events[0]!.message as { id: string };
    expect((await widget.rateAnswer(question.id, 1)).status).toBe(404);
    expect((await widget.rateAnswer("not-a-uuid", 1)).status).toBe(400);
    const bad = await widget.rateAnswer(answer.id, 5 as 1);
    expect(bad.status).toBe(400);

    const stranger = new WidgetClient(t.app, other.publicKey);
    await stranger.start("visitor-rate-2");
    expect((await stranger.rateAnswer(answer.id, -1)).status).toBe(404);

    const detail = await business.owner.get(`/api/v1/conversations/${widget.conversationId}`);
    const rated = detail.body.messages.find((m: { id: string }) => m.id === answer.id);
    expect(rated.rating).toBe(1);
    expect(detail.body.visitorChats).toBe(1);
    const summary = await business.owner.get("/api/v1/reports/summary");
    expect(summary.body.ratingsUp).toBeGreaterThanOrEqual(1);
  });

  it("takes an email as a lead, emails the owner, and limits repeats", async () => {
    const widget = new WidgetClient(t.app, business.publicKey);
    await widget.start("visitor-contact-1");
    expect((await widget.contact({ email: "not-an-email" })).status).toBe(400);
    const ok = await widget.contact({ email: "sam@example.com" });
    expect(ok.status).toBe(201);

    const detail = await business.owner.get(`/api/v1/conversations/${widget.conversationId}`);
    expect(detail.body.leads[0]).toMatchObject({
      name: "Website visitor",
      email: "sam@example.com",
    });
    expect(t.mailer.sent.some((m) => m.subject.includes("New lead"))).toBe(true);

    await widget.contact({ email: "sam@example.com" });
    await widget.contact({ email: "sam@example.com" });
    expect((await widget.contact({ email: "sam@example.com" })).status).toBe(429);

    widget.token = "forged";
    expect((await widget.contact({ email: "x@example.com" })).status).toBe(401);
  });

  it("the overview shows today's work; only the owner sees the cost", async () => {
    const waiting = new WidgetClient(t.app, business.publicKey);
    await waiting.start("visitor-overview-1");
    await waiting.handoff();

    const owner = await business.owner.get("/api/v1/overview");
    expect(owner.status).toBe(200);
    expect(owner.body).toMatchObject({
      isLive: true,
      hasSources: true,
      waiting: { count: 1, oldestId: waiting.conversationId },
    });
    expect(owner.body.chatsToday).toBeGreaterThanOrEqual(3);
    expect(owner.body.totalLeads).toBeGreaterThanOrEqual(1);
    expect(typeof owner.body.today.estimatedCostUsd).toBe("number");
    expect(owner.body.answeredRate7d).not.toBeNull();

    const agent = await addMember(t, business.orgId, "agent@ratings.test", "agent");
    const asAgent = await agent.get("/api/v1/overview");
    expect(asAgent.status).toBe(200);
    expect(asAgent.body.today.estimatedCostUsd).toBeNull();

    const elsewhere = await other.owner.get("/api/v1/overview");
    expect(elsewhere.body).toMatchObject({ totalLeads: 0, hasSources: false });
    expect(elsewhere.body.waiting.count).toBe(0);
  });
});

describe("starter questions, the bubble label and brand colours", () => {
  let t: TestContext;
  let business: Awaited<ReturnType<typeof createBusiness>>;

  beforeAll(async () => {
    t = await createTestContext();
    business = await createBusiness(t, "settings");
  });

  afterAll(async () => {
    await t.close();
  });

  it("keeps starter questions and the label short, and the widget gets them", async () => {
    const tooMany = await business.owner.patch("/api/v1/bot", {
      starterQuestions: ["a?", "b?", "c?", "d?"],
    });
    expect(tooMany.status).toBe(400);
    const tooLong = await business.owner.patch("/api/v1/bot", {
      starterQuestions: ["x".repeat(81)],
    });
    expect(tooLong.status).toBe(400);
    expect(
      (await business.owner.patch("/api/v1/bot", { launcherLabel: "x".repeat(41) })).status,
    ).toBe(400);

    const ok = await business.owner.patch("/api/v1/bot", {
      starterQuestions: ["  What are your hours?  ", "Do you deliver?"],
      launcherLabel: "Ask us anything",
      brandColor: "#D97706",
    });
    expect(ok.status).toBe(200);
    const config = await new WidgetClient(t.app, business.publicKey).config();
    expect(config.body).toMatchObject({
      starterQuestions: ["What are your hours?", "Do you deliver?"],
      launcherLabel: "Ask us anything",
      brandTextColor: DARK_TEXT,
    });
  });

  it("picks readable text for any brand colour (WCAG contrast)", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 0);
    expect(readableTextColor("#0F766E")).toBe(LIGHT_TEXT);
    expect(readableTextColor("#D97706")).toBe(DARK_TEXT);
    expect(readableTextColor("#FFFFFF")).toBe(DARK_TEXT);
    expect(readableTextColor("#1D4ED8")).toBe(LIGHT_TEXT);
    for (const color of ["#0F766E", "#D97706", "#FACC15", "#7C3AED", "#DC2626"]) {
      expect(contrastRatio(color, readableTextColor(color))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
