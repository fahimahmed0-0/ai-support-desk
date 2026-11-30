import { schema } from "@support-desk/db";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createBusiness,
  createTestContext,
  parseSse,
  SITE,
  sseText,
  type TestContext,
  WidgetClient,
} from "./context.ts";

describe("the widget chat", () => {
  let t: TestContext;
  let business: Awaited<ReturnType<typeof createBusiness>>;

  beforeAll(async () => {
    t = await createTestContext();
    business = await createBusiness(t, "plumbing");
    await business.owner.post("/api/v1/sources", {
      title: "Emergency callouts",
      content: "Emergency callouts cost 90 dollars and we arrive within two hours, day or night.",
    });
    await business.owner.post("/api/v1/sources", {
      title: "Boiler service",
      content: "A yearly boiler service costs 75 dollars and takes about one hour.",
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it("serves the widget config only to its own frame page, never to other websites", async () => {
    const ok = await new WidgetClient(t.app, business.publicKey).config();
    expect(ok.status).toBe(200);
    // No CORS: other websites' scripts cannot read the API at all.
    expect(ok.headers["access-control-allow-origin"]).toBeUndefined();
    expect(ok.body).toMatchObject({
      name: "plumbing assistant",
      isOpenNow: true,
      launcherLabel: "Chat with us",
      starterQuestions: [],
      brandTextColor: expect.stringMatching(/^#/),
    });

    // Even the bot's own allowed website is refused: it must go through the frame.
    for (const origin of [SITE, "https://other.example.com"]) {
      const other = await new WidgetClient(t.app, business.publicKey, origin).config();
      expect(other.status).toBe(403);
      expect(other.body.error.code).toBe("origin_not_allowed");
    }

    const unknown = await new WidgetClient(t.app, "pk_doesnotexist").config();
    expect(unknown.status).toBe(404);
  });

  it("answers from the documents with sources, and saves tokens and usage", async () => {
    const widget = new WidgetClient(t.app, business.publicKey);
    expect((await widget.start()).status).toBe(201);
    const { status, events } = await widget.send("How much does an emergency callout cost?");
    expect(status).toBe(200);
    expect(events[0]!.type).toBe("visitor_message");
    const text = events
      .filter((e) => e.type === "token")
      .map((e) => e.text)
      .join("");
    expect(text).toContain("90 dollars");
    const done = events.at(-1)!;
    expect(done.type).toBe("done");
    expect((done.message as { citations: Array<{ title: string }> }).citations[0]!.title).toBe(
      "Emergency callouts",
    );
    expect((done.message as { answerStatus: string }).answerStatus).toBe("answered");

    const [usage] = await t.ctx.db
      .select()
      .from(schema.usageDaily)
      .where(eq(schema.usageDaily.orgId, business.orgId));
    expect(usage!.messages).toBe(1);
    const saved = await t.ctx.db
      .select()
      .from(schema.message)
      .where(eq(schema.message.conversationId, widget.conversationId));
    const bot = saved.find((m) => m.role === "bot")!;
    expect(bot.latencyMs).not.toBeNull();
    expect(bot.model).toBe("fake-echo");
  });

  it("says it is not sure when nothing matches, and the question shows as not_found", async () => {
    const widget = new WidgetClient(t.app, business.publicKey);
    await widget.start("visitor-notsure-1");
    const { events } = await widget.send("Do you sell garden furniture?");
    const done = events.at(-1)!;
    expect((done.message as { content: string }).content).toContain("I'm not sure");
    expect(done.suggestHuman).toBe(true);
    const question = await t.ctx.db
      .select()
      .from(schema.message)
      .where(eq(schema.message.conversationId, widget.conversationId));
    expect(question.find((m) => m.role === "visitor")!.answerStatus).toBe("not_found");
  });

  it("replies to greetings without marking them not_found or suggesting a handoff", async () => {
    const res = await business.owner.agent
      .post("/api/v1/test-chat")
      .set("Origin", "http://app.test")
      .send({ message: "Hi" })
      .buffer(true)
      .parse(sseText);
    expect(res.status).toBe(200);
    const events = parseSse(res.body as string);
    const done = events.at(-1)!;
    const message = done.message as { content: string; answerStatus: string | null };
    expect(message.content).toContain("How can I help?");
    expect(message.answerStatus).toBeNull();
    expect(done.suggestHuman).toBe(false);
  });

  it("captures a lead through the tool and emails the owner", async () => {
    const widget = new WidgetClient(t.app, business.publicKey);
    await widget.start("visitor-lead-1");
    const { events } = await widget.send(
      "Please call me back about the boiler service. My name is Asha Rao, email asha@example.com",
    );
    const done = events.at(-1)!;
    expect((done.message as { content: string }).content).toContain("Thanks, Asha Rao!");
    const leads = await business.owner.get("/api/v1/leads");
    expect(leads.body.items[0]).toMatchObject({
      name: "Asha Rao",
      email: "asha@example.com",
      status: "new",
    });
    expect(
      t.mailer.sent.some(
        (m) => m.subject.includes("New lead") && m.to.includes("owner@plumbing.test"),
      ),
    ).toBe(true);

    const updated = await business.owner.patch(`/api/v1/leads/${leads.body.items[0].id}`, {
      status: "contacted",
    });
    expect(updated.body.status).toBe("contacted");
    const csv = await business.owner.get("/api/v1/leads/export.csv");
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text).toContain("Asha Rao");
  });

  it("hands off to a person: the AI stops, staff reply, the widget sees the reply", async () => {
    const widget = new WidgetClient(t.app, business.publicKey);
    await widget.start("visitor-handoff-1");
    const first = await widget.send("I want to talk to a person please");
    const done = first.events.at(-1)!;
    expect(done.conversationStatus).toBe("waiting_human");
    expect(t.mailer.sent.some((m) => m.subject === "A visitor is waiting for a person")).toBe(true);

    const second = await widget.send("Hello? Is anyone there?");
    expect(second.events.at(-1)).toMatchObject({
      type: "done",
      message: null,
      conversationStatus: "waiting_human",
    });

    const waiting = await business.owner.get("/api/v1/conversations?status=waiting_human");
    const listed = waiting.body.items.find((c: { id: string }) => c.id === widget.conversationId);
    expect(listed.lastMessage).toBe("Hello? Is anyone there?");

    const since = new Date().toISOString();
    const reply = await business.owner.post(
      `/api/v1/conversations/${widget.conversationId}/messages`,
      {
        message: "Hi, this is Sam from the office. How can I help?",
      },
    );
    expect(reply.status).toBe(201);
    const poll = await widget.poll(since);
    expect(poll.body.status).toBe("human");
    expect(poll.body.messages.map((m: { role: string }) => m.role)).toEqual(["agent"]);

    const back = await business.owner.post(
      `/api/v1/conversations/${widget.conversationId}/return-to-bot`,
    );
    expect(back.body.status).toBe("bot");
    const closed = await business.owner.post(
      `/api/v1/conversations/${widget.conversationId}/close`,
    );
    expect(closed.body.status).toBe("closed");
  });

  it("the Talk to a human button and ratings work", async () => {
    const widget = new WidgetClient(t.app, business.publicKey);
    await widget.start("visitor-button-1");
    const res = await widget.handoff();
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("waiting_human");
    expect((await widget.rate(1)).status).toBe(204);
  });

  it("needs the chat's own token", async () => {
    const widget = new WidgetClient(t.app, business.publicKey);
    await widget.start("visitor-token-1");
    widget.token = "forged";
    const res = await widget.poll();
    expect(res.status).toBe(401);
  });

  it("refuses questions over 1,000 characters before any AI call", async () => {
    const widget = new WidgetClient(t.app, business.publicKey);
    await widget.start("visitor-long-1");
    const { status } = await widget.send("x".repeat(1001));
    expect(status).toBe(400);
  });

  it("stops a flood: 20 messages an hour per visitor", async () => {
    const widget = new WidgetClient(t.app, business.publicKey);
    await widget.start("visitor-flood-1");
    let last: Record<string, unknown> | undefined;
    for (let i = 0; i < 21; i++)
      last = (await widget.send(`boiler service price ${i}`)).events.at(-1);
    expect(last).toMatchObject({ type: "error", code: "rate_limited" });
  });

  it("stops answering at the daily cap and emails the owner at 80%", async () => {
    await business.owner.patch("/api/v1/bot", { dailyMessageCap: 5 });
    const [usage] = await t.ctx.db
      .select()
      .from(schema.usageDaily)
      .where(eq(schema.usageDaily.orgId, business.orgId));
    const before = usage!.messages;
    expect(before).toBeGreaterThanOrEqual(5);
    const widget = new WidgetClient(t.app, business.publicKey);
    await widget.start("visitor-cap-1");
    const { events } = await widget.send("How long does a boiler service take?");
    expect((events.at(-1)!.message as { content: string }).content).toContain(
      "lot of questions today",
    );

    // Fresh business: watch the 80% alert fire on the 4th answer of 5.
    const other = await createBusiness(t, "cap-alert");
    await other.owner.patch("/api/v1/bot", { dailyMessageCap: 5 });
    await other.owner.post("/api/v1/sources", {
      title: "Hours",
      content: "We open at nine every day.",
    });
    const w2 = new WidgetClient(t.app, other.publicKey);
    await w2.start("visitor-cap-2");
    for (let i = 0; i < 4; i++) await w2.send(`what time do you open ${i}`);
    expect(t.mailer.sent.some((m) => m.subject.includes("4 of its 5 answers"))).toBe(true);
  });

  it("hides closed bots: a bot that is not live does not serve the widget", async () => {
    await business.owner.patch("/api/v1/bot", { isLive: false });
    expect((await new WidgetClient(t.app, business.publicKey).config()).status).toBe(404);
    await business.owner.patch("/api/v1/bot", { isLive: true, dailyMessageCap: 1000 });
  });

  it("the dashboard test chat streams answers and stays out of the inbox", async () => {
    const res = await business.owner.agent
      .post("/api/v1/test-chat")
      .set("Origin", "http://app.test")
      .send({ message: "What does a boiler service cost?" })
      .buffer(true)
      .parse(sseText);
    expect(res.status).toBe(200);
    const events = parseSse(res.body as string);
    expect(events.at(-1)!.type).toBe("done");
    const conversationId = res.headers["x-conversation-id"];
    const inbox = await business.owner.get("/api/v1/conversations");
    expect(inbox.body.items.map((c: { id: string }) => c.id)).not.toContain(conversationId);
  });

  it("gives no CORS preflight to other websites", async () => {
    const res = await request(t.app)
      .options(`/public/v1/bots/${business.publicKey}/conversations`)
      .set("Origin", SITE)
      .set("Access-Control-Request-Method", "POST");
    expect(res.status).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("reserves daily answer slots atomically under concurrency and reports counts", async () => {
    const { reserveAnswerSlot, releaseAnswerSlot } = await import("../src/services/usage.ts");
    const capBusiness = await createBusiness(t, "atomic-cap");
    const today = new Date().toISOString().slice(0, 10);
    const results = await Promise.all([
      reserveAnswerSlot(t.ctx.db, capBusiness.orgId, today, 2),
      reserveAnswerSlot(t.ctx.db, capBusiness.orgId, today, 2),
      reserveAnswerSlot(t.ctx.db, capBusiness.orgId, today, 2),
      reserveAnswerSlot(t.ctx.db, capBusiness.orgId, today, 2),
    ]);
    expect(results.filter((r) => r !== null).sort()).toEqual([1, 2]);
    expect(results.filter((r) => r === null)).toHaveLength(2);
    await releaseAnswerSlot(t.ctx.db, capBusiness.orgId, today);
    expect(await reserveAnswerSlot(t.ctx.db, capBusiness.orgId, today, 2)).toBe(2);

    const counts = await capBusiness.owner.get("/api/v1/counts");
    expect(counts.status).toBe(200);
    expect(counts.body).toEqual({ waiting: 0, newLeads: 0 });
  });
});
