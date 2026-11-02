// Two businesses, A and B. A's staff must not be able to read, change or delete anything of
// B's through any endpoint, and B's widget token must not open A's chats.
import { schema } from "@support-desk/db";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  API_URL,
  createBusiness,
  createTestContext,
  SITE,
  type TestContext,
  WidgetClient,
} from "./context.ts";

describe("two-business isolation", () => {
  let t: TestContext;
  let a: Awaited<ReturnType<typeof createBusiness>>;
  let b: Awaited<ReturnType<typeof createBusiness>>;
  let bSourceId: string;
  let bConversationId: string;
  let bLeadId: string;
  let bWidget: WidgetClient;

  beforeAll(async () => {
    t = await createTestContext();
    a = await createBusiness(t, "alpha");
    b = await createBusiness(t, "bravo");
    await a.owner.post("/api/v1/sources", {
      title: "Alpha hours",
      content: "Alpha opens at ten every morning.",
    });
    const source = await b.owner.post("/api/v1/sources", {
      title: "Bravo secret prices",
      content: "Bravo secret discount code is BRAVO50 and opens at nine.",
    });
    bSourceId = source.body.id;
    bWidget = new WidgetClient(t.app, b.publicKey);
    await bWidget.start("bravo-visitor-1");
    await bWidget.send(
      "What time does Bravo open? My name is Bea, email bea@example.com, please call me",
    );
    bConversationId = bWidget.conversationId;
    const leads = await b.owner.get("/api/v1/leads");
    bLeadId = leads.body.items[0].id;
  });

  afterAll(async () => {
    await t.close();
  });

  it("A cannot reach B's records by ID through any endpoint", async () => {
    const attempts = [
      a.owner.get(`/api/v1/sources/${bSourceId}`),
      a.owner.delete(`/api/v1/sources/${bSourceId}`),
      a.owner.post(`/api/v1/sources/${bSourceId}/reprocess`),
      a.owner.get(`/api/v1/conversations/${bConversationId}`),
      a.owner.post(`/api/v1/conversations/${bConversationId}/messages`, { message: "hi" }),
      a.owner.post(`/api/v1/conversations/${bConversationId}/close`),
      a.owner.post(`/api/v1/conversations/${bConversationId}/return-to-bot`),
      a.owner.patch(`/api/v1/leads/${bLeadId}`, { status: "closed" }),
      a.owner.post("/api/v1/test-chat", { conversationId: bConversationId, message: "hi" }),
    ];
    const results = await Promise.all(attempts);
    results.forEach((res, i) => expect(res.status, `attempt ${i}: ${res.text}`).toBe(404));
    // B's data is untouched.
    expect((await b.owner.get(`/api/v1/sources/${bSourceId}`)).body.status).toBe("ready");
    expect((await b.owner.get(`/api/v1/conversations/${bConversationId}`)).body.status).toBe("bot");
    expect((await b.owner.get("/api/v1/leads")).body.items[0].status).toBe("new");
  });

  it("A's lists, search, reports and usage contain only A's data", async () => {
    const sources = await a.owner.get("/api/v1/sources");
    expect(sources.body.items.map((s: { title: string }) => s.title)).toEqual(["Alpha hours"]);

    expect((await a.owner.get("/api/v1/conversations")).body.items).toEqual([]);
    expect((await a.owner.get("/api/v1/leads")).body.items).toEqual([]);
    expect((await a.owner.get("/api/v1/leads/export.csv")).text).not.toContain("Bea");

    const search = await a.owner.post("/api/v1/search-test", {
      question: "Bravo secret discount code",
    });
    expect(search.body.hits.every((h: { title: string }) => h.title === "Alpha hours")).toBe(true);

    const summary = await a.owner.get("/api/v1/reports/summary");
    expect(summary.body).toMatchObject({ conversations: 0, questions: 0, leads: 0 });
    expect((await a.owner.get("/api/v1/reports/gaps")).body.groups).toEqual([]);
    expect((await a.owner.get("/api/v1/usage")).body.totals.messages).toBe(0);

    expect((await a.owner.get("/api/v1/bot")).body.publicKey).toBe(a.publicKey);
  });

  it("A cannot delete B's visitor data", async () => {
    const res = await a.owner.delete("/api/v1/visitors/bravo-visitor-1");
    expect(res.body.deletedConversations).toBe(0);
    expect((await b.owner.get(`/api/v1/conversations/${bConversationId}`)).status).toBe(200);
  });

  it("a business ID in the request body is ignored: the session decides", async () => {
    const res = await a.owner.post("/api/v1/sources", {
      title: "Sneaky",
      content: "This should land in Alpha.",
      orgId: b.orgId,
      botId: b.botId,
    });
    expect(res.status).toBe(201);
    const [row] = await t.ctx.db
      .select()
      .from(schema.source)
      .where(eq(schema.source.id, res.body.id));
    expect(row!.orgId).toBe(a.orgId);
  });

  it("B's widget token cannot open A's chats, and A's bot key cannot open B's chat", async () => {
    const aWidget = new WidgetClient(t.app, a.publicKey);
    await aWidget.start("alpha-visitor-1");
    const forged = await request(t.app)
      .get(`/public/v1/conversations/${aWidget.conversationId}/messages`)
      .set("Origin", API_URL)
      .set("Authorization", `Bearer ${bWidget.token}`);
    expect(forged.status).toBe(401);

    // B's answers cannot be rated through A's chat either.
    const bMessages = await bWidget.poll();
    const bAnswer = bMessages.body.messages.find((m: { role: string }) => m.role === "bot");
    expect(bAnswer).toBeDefined();
    expect((await aWidget.rateAnswer(bAnswer.id, -1)).status).toBe(404);

    // A's frame page can only be shown on A's websites, never on B's.
    await a.owner.patch("/api/v1/bot", { allowedOrigins: ["https://alpha-only.example.com"] });
    const frame = await request(t.app).get(`/widget/frame/${a.publicKey}`);
    const csp = frame.headers["content-security-policy"] as string;
    expect(csp).toContain("frame-ancestors https://alpha-only.example.com;");
    expect(csp).not.toContain(SITE);
  });

  it("a staff member of A switching their active business to B is refused", async () => {
    const res = await a.owner.post("/api/auth/organization/set-active", {
      organizationId: b.orgId,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await a.owner.get("/api/v1/me")).body.business.id).toBe(a.orgId);
  });
});
