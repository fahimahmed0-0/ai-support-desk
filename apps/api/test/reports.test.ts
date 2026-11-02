import { schema } from "@support-desk/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteExpiredConversations } from "../src/services/retention.ts";
import { resetDemo } from "../src/services/demo.ts";
import { createBusiness, createTestContext, type TestContext, WidgetClient } from "./context.ts";

describe("reports, retention, privacy and demo", () => {
  let t: TestContext;
  let business: Awaited<ReturnType<typeof createBusiness>>;

  beforeAll(async () => {
    t = await createTestContext();
    business = await createBusiness(t, "dental");
    await business.owner.post("/api/v1/sources", {
      title: "Check-ups",
      content: "A check-up costs 800 rupees and takes 30 minutes.",
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it("groups unanswered questions, and 'Add answer' makes them answerable", async () => {
    for (const [visitor, q] of [
      ["visitor-gap-0001", "Do you offer dental implants?"],
      ["visitor-gap-0002", "Do you offer dental implants at all?"],
      ["visitor-gap-0003", "What does a check-up cost?"],
    ] as const) {
      const w = new WidgetClient(t.app, business.publicKey);
      await w.start(visitor);
      await w.send(q);
    }
    const gaps = await business.owner.get("/api/v1/reports/gaps");
    expect(gaps.status).toBe(200);
    expect(gaps.body.groups[0]).toMatchObject({ count: 2 });
    expect(gaps.body.groups[0].example).toContain("implants");

    const summary = await business.owner.get("/api/v1/reports/summary");
    expect(summary.body).toMatchObject({
      conversations: 3,
      questions: 3,
      answered: 1,
      notFound: 2,
    });
    expect(summary.body.topQuestions[0].count).toBe(2);

    await business.owner.post("/api/v1/sources", {
      title: "Do you offer dental implants?",
      content: "Yes, dental implants are available from 45,000 rupees per tooth.",
    });
    const w = new WidgetClient(t.app, business.publicKey);
    await w.start("visitor-gap-0004");
    const { events } = await w.send("Do you offer dental implants?");
    expect((events.at(-1)!.message as { answerStatus: string }).answerStatus).toBe("answered");
  });

  it("shows usage for the owner", async () => {
    const usage = await business.owner.get("/api/v1/usage");
    expect(usage.body.today.messages).toBeGreaterThan(0);
    expect(usage.body.dailyCap).toBe(200);
  });

  it("deletes conversations older than the bot's retention period", async () => {
    const w = new WidgetClient(t.app, business.publicKey);
    await w.start("visitor-old-0001");
    await w.send("What does a check-up cost?");
    await t.ctx.db
      .update(schema.conversation)
      .set({ lastMessageAt: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000) })
      .where(eq(schema.conversation.id, w.conversationId));
    expect(await deleteExpiredConversations(t.ctx)).toBe(1);
    expect((await business.owner.get(`/api/v1/conversations/${w.conversationId}`)).status).toBe(
      404,
    );
  });

  it("deletes one visitor's chats and leads on request", async () => {
    const w = new WidgetClient(t.app, business.publicKey);
    await w.start("visitor-privacy-1");
    await w.send("Please call me, my name is Ravi, phone +91 98765 43210");
    expect((await business.owner.get("/api/v1/leads")).body.items).toHaveLength(1);
    const res = await business.owner.delete("/api/v1/visitors/visitor-privacy-1");
    expect(res.body.deletedConversations).toBe(1);
    expect((await business.owner.get("/api/v1/leads")).body.items).toHaveLength(0);
  });

  it("seeds three demo businesses with a guest login, and resets them", async () => {
    await resetDemo(t.ctx);
    const demos = (await t.ctx.db.select().from(schema.organization)).filter((o) =>
      (o.metadata ?? "").includes('"demo":true'),
    );
    expect(demos.map((d) => d.slug).sort()).toEqual([
      "brightsmile-dental",
      "quickfix-plumbing",
      "sunrise-bakery",
    ]);
    const chunks = await t.ctx.db
      .select()
      .from(schema.chunk)
      .where(eq(schema.chunk.orgId, demos[0]!.id));
    expect(chunks.length).toBeGreaterThan(0);

    const { DashboardClient } = await import("./context.ts");
    const guest = new DashboardClient(t.app);
    const login = await guest.post("/api/auth/sign-in/email", {
      email: t.ctx.env.DEMO_GUEST_EMAIL,
      password: t.ctx.env.DEMO_GUEST_PASSWORD,
    });
    expect(login.status).toBe(200);
    const me = await guest.get("/api/v1/me");
    expect(me.body.businesses).toHaveLength(3);
    expect(me.body.business.isDemo).toBe(true);
    expect(me.body.role).toBe("admin");

    // The shared demo login stays usable: no password change, invites or leaving.
    const locked = [
      guest.post("/api/auth/change-password", {
        currentPassword: t.ctx.env.DEMO_GUEST_PASSWORD,
        newPassword: "someone-elses-password",
      }),
      guest.post("/api/auth/update-user", { name: "Hacked" }),
      guest.post("/api/auth/organization/invite-member", {
        email: "victim@example.com",
        role: "agent",
      }),
      guest.post("/api/auth/organization/leave", { organizationId: me.body.business.id }),
    ];
    for (const res of await Promise.all(locked)) {
      expect(res.status).toBe(403);
      expect(res.text).toContain("demo account");
    }
    expect(
      (
        await new DashboardClient(t.app).post("/api/auth/sign-in/email", {
          email: t.ctx.env.DEMO_GUEST_EMAIL,
          password: t.ctx.env.DEMO_GUEST_PASSWORD,
        })
      ).status,
    ).toBe(200);
    expect(t.mailer.sent.some((m) => m.to.includes("victim@example.com"))).toBe(false);

    // A reset replaces the demo businesses and leaves real ones alone.
    await resetDemo(t.ctx);
    const after = (await t.ctx.db.select().from(schema.organization)).filter((o) =>
      (o.metadata ?? "").includes('"demo":true'),
    );
    expect(after.map((d) => d.id)).not.toContain(demos[0]!.id);
    expect((await business.owner.get("/api/v1/bot")).status).toBe(200);
  });
});
