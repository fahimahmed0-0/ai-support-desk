// The owner and staff API under /api/v1. Every route below `requireMember` acts on the
// session's business only; every route states which roles may use it.
import { schema } from "@support-desk/db";
import {
  type AiProviderName,
  type AiEnv,
  botUpdateInput,
  DEFAULT_MODELS,
  providerForModel,
  CONVERSATION_STATUSES,
  dateRangeQuery,
  DEMO_DAILY_CAP,
  LEAD_STATUSES,
  leadUpdateInput,
  MAX_UPLOAD_BYTES,
  type MeDto,
  type MemberRole,
  searchTestInput,
  staffReplyInput,
  testChatInput,
  textSourceInput,
} from "@support-desk/shared";
import { and, asc, count, eq } from "drizzle-orm";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { utcDate } from "../context.ts";
import { decodeCursor, pageQuery } from "../lib/paging.ts";
import { HttpError } from "../middleware/errors.ts";
import { requireMember, requireRole, requireUser } from "../middleware/session.ts";
import { audit } from "../services/audit.ts";
import { getBot, installSnippet, rotatePublicKey, toBotDto, updateBot } from "../services/bots.ts";
import {
  deleteVisitorData,
  getConversation,
  getConversationRow,
  listConversations,
  setConversationStatus,
  staffReply,
  startConversation,
} from "../services/conversations.ts";
import { exportLeadsCsv, listLeads, updateLeadStatus } from "../services/leads.ts";
import { getOverview } from "../services/overview.ts";
import { gapsReport, resolveRange, summaryReport } from "../services/reports.ts";
import { searchChunks, keywordQuery } from "../services/retrieval.ts";
import {
  addFileSource,
  addTextSource,
  deleteSource,
  getSource,
  listSources,
  reprocessSource,
} from "../services/sources.ts";
import { getUsage } from "../services/usage.ts";
import { streamAnswer } from "./stream.ts";

const uuidParam = z.uuid();

function id(value: unknown, what: string): string {
  const parsed = uuidParam.safeParse(value);
  if (!parsed.success)
    throw new HttpError(
      404,
      `${what}_not_found`,
      `${what[0]!.toUpperCase()}${what.slice(1)} not found`,
    );
  return parsed.data;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  defParamCharset: "utf8",
});

/** Models offered in the dashboard. The final choice is made after the accuracy test. */
const KNOWN_MODELS = [
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite" },
  { id: "@cf/qwen/qwen3-30b-a3b-fp8", label: "Qwen3 30B (Cloudflare)" },
];

function providerConfigured(env: AiEnv, provider: AiProviderName): boolean {
  switch (provider) {
    case "anthropic":
      return !!env.ANTHROPIC_API_KEY;
    case "gemini":
      return !!env.GEMINI_API_KEY;
    case "cloudflare":
      return !!env.CLOUDFLARE_ACCOUNT_ID && !!env.CLOUDFLARE_AI_TOKEN;
    case "fake":
      return env.NODE_ENV !== "production";
  }
}

const STAFF: MemberRole[] = ["owner", "admin", "agent"];
const MANAGERS: MemberRole[] = ["owner", "admin"];

export function dashboardRouter(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;

  router.use(requireUser(ctx));

  // Who am I, which businesses can I act for. Works before a business exists (onboarding).
  router.get("/me", async (req, res) => {
    const user = req.user!;
    const rows = await db
      .select({ org: schema.organization, role: schema.member.role })
      .from(schema.member)
      .innerJoin(schema.organization, eq(schema.organization.id, schema.member.organizationId))
      .where(eq(schema.member.userId, user.id))
      .orderBy(asc(schema.member.createdAt));
    const active = rows.find((r) => r.org.id === user.activeOrganizationId) ?? rows[0];
    const body: MeDto = {
      user: { id: user.id, name: user.name, email: user.email },
      business: active
        ? {
            id: active.org.id,
            name: active.org.name,
            slug: active.org.slug,
            isDemo: (active.org.metadata ?? "").includes('"demo":true'),
          }
        : null,
      role: (active?.role as MemberRole | undefined) ?? null,
      businesses: rows.map((r) => ({ id: r.org.id, name: r.org.name, role: r.role as MemberRole })),
    };
    res.json(body);
  });

  router.use(requireMember(ctx));

  router.get("/counts", requireRole(...STAFF), async (req, res) => {
    const orgId = req.member!.orgId;
    const [[waiting], [newLeads]] = await Promise.all([
      db
        .select({ n: count() })
        .from(schema.conversation)
        .where(
          and(
            eq(schema.conversation.orgId, orgId),
            eq(schema.conversation.isTest, false),
            eq(schema.conversation.status, "waiting_human"),
          ),
        ),
      db
        .select({ n: count() })
        .from(schema.lead)
        .where(and(eq(schema.lead.orgId, orgId), eq(schema.lead.status, "new"))),
    ]);
    res.json({ waiting: waiting?.n ?? 0, newLeads: newLeads?.n ?? 0 });
  });

  // ---- Bot settings ----
  router.get("/bot", requireRole(...MANAGERS), async (req, res) => {
    res.json(toBotDto(await getBot(db, req.member!.orgId)));
  });

  // The models a bot can use: the ones whose provider has an API key on this server.
  router.get("/models", requireRole(...MANAGERS), (_req, res) => {
    res.json({
      platformDefault: ctx.env.AI_MODEL ?? DEFAULT_MODELS[ctx.env.AI_PROVIDER],
      models: KNOWN_MODELS.map((m) => ({
        ...m,
        available: providerConfigured(ctx.env, providerForModel(m.id)),
      })),
    });
  });

  router.patch("/bot", requireRole(...MANAGERS), async (req, res) => {
    const input = botUpdateInput.parse(req.body);
    if (input.retentionDays !== undefined && req.member!.role !== "owner") {
      throw new HttpError(403, "forbidden", "Only the owner can change how long chats are kept");
    }
    if (
      req.user?.email === ctx.env.DEMO_GUEST_EMAIL &&
      (input.dailyMessageCap !== undefined || input.model !== undefined)
    ) {
      throw new HttpError(
        403,
        "forbidden",
        "The demo account can't change the daily message cap or AI model",
      );
    }
    if (
      ctx.env.DEMO_MODE &&
      input.dailyMessageCap !== undefined &&
      input.dailyMessageCap > DEMO_DAILY_CAP
    ) {
      throw new HttpError(
        400,
        "cap_too_high",
        `Demo mode limits bots to ${DEMO_DAILY_CAP} messages per day`,
      );
    }
    if (input.model) {
      let provider: AiProviderName;
      try {
        provider = providerForModel(input.model);
      } catch {
        throw new HttpError(
          400,
          "unknown_model",
          `"${input.model}" is not a model this platform knows`,
        );
      }
      if (!providerConfigured(ctx.env, provider)) {
        throw new HttpError(
          400,
          "model_unavailable",
          `No API key is set on the server for ${provider} models`,
        );
      }
    }
    const bot = await updateBot(db, req.member!.orgId, input);
    await audit(db, {
      orgId: req.member!.orgId,
      actorUserId: req.member!.userId,
      action: "bot.update",
      targetType: "bot",
      targetId: bot.id,
      metadata: { fields: Object.keys(input) },
    });
    res.json(toBotDto(bot));
  });

  router.get("/bot/install", requireRole(...MANAGERS), async (req, res) => {
    const bot = await getBot(db, req.member!.orgId);
    res.json({
      publicKey: bot.publicKey,
      snippet: installSnippet(bot, ctx.env.WIDGET_URL, ctx.env.API_URL),
      // Built sites serve the sample page as demo.html; the dev server serves it at /.
      testPageUrl: `${ctx.env.WIDGET_URL}/${ctx.env.NODE_ENV === "production" ? "demo.html" : ""}?bot=${bot.publicKey}&api=${encodeURIComponent(ctx.env.API_URL)}`,
      allowedOrigins: bot.allowedOrigins,
      isLive: bot.isLive,
    });
  });

  router.post("/bot/rotate-key", requireRole("owner"), async (req, res) => {
    const bot = await rotatePublicKey(db, req.member!.orgId);
    await audit(db, {
      orgId: req.member!.orgId,
      actorUserId: req.member!.userId,
      action: "bot.rotate_key",
      targetType: "bot",
      targetId: bot.id,
    });
    res.json(toBotDto(bot));
  });

  // ---- Knowledge ----
  router.get("/sources", requireRole(...MANAGERS), async (req, res) => {
    res.json({ items: await listSources(ctx, req.member!.orgId) });
  });

  router.post("/sources", requireRole(...MANAGERS), upload.single("file"), async (req, res) => {
    const { orgId, userId } = req.member!;
    const bot = await getBot(db, orgId);
    const source = req.file
      ? await addFileSource(ctx, {
          orgId,
          botId: bot.id,
          filename: req.file.originalname,
          buffer: req.file.buffer,
        })
      : await addTextSource(ctx, { orgId, botId: bot.id, ...textSourceInput.parse(req.body) });
    await audit(db, {
      orgId,
      actorUserId: userId,
      action: "source.add",
      targetType: "source",
      targetId: source.id,
      metadata: { type: source.type, title: source.title },
    });
    res.status(201).json(source);
  });

  router.get("/sources/:id", requireRole(...MANAGERS), async (req, res) => {
    res.json(await getSource(ctx, req.member!.orgId, id(req.params.id, "source")));
  });

  router.delete("/sources/:id", requireRole(...MANAGERS), async (req, res) => {
    const { orgId, userId } = req.member!;
    const source = await deleteSource(ctx, orgId, id(req.params.id, "source"));
    await audit(db, {
      orgId,
      actorUserId: userId,
      action: "source.delete",
      targetType: "source",
      targetId: source.id,
      metadata: { title: source.title },
    });
    res.status(204).end();
  });

  router.post("/sources/:id/reprocess", requireRole(...MANAGERS), async (req, res) => {
    res.json(await reprocessSource(ctx, req.member!.orgId, id(req.params.id, "source")));
  });

  // Shows which chunks a question finds, with their scores (the Week 2 search test page).
  router.post("/search-test", requireRole(...MANAGERS), async (req, res) => {
    const { question } = searchTestInput.parse(req.body);
    const bot = await getBot(db, req.member!.orgId);
    const hits = await searchChunks(ctx, {
      orgId: req.member!.orgId,
      botId: bot.id,
      embedding: await ctx.embedder.embedQuery(question),
      keywords: keywordQuery(question),
    });
    res.json({ hits });
  });

  // Private test chat, streamed. Kept out of the inbox and reports.
  router.post("/test-chat", requireRole(...MANAGERS), async (req, res) => {
    const input = testChatInput.parse(req.body);
    const { orgId, userId } = req.member!;
    const bot = await getBot(db, orgId);
    const conversation = input.conversationId
      ? await getConversationRow(ctx, orgId, input.conversationId)
      : await startConversation(ctx, {
          orgId,
          botId: bot.id,
          visitorId: `test:${userId}`,
          isTest: true,
        });
    if (!conversation.isTest)
      throw new HttpError(404, "conversation_not_found", "Conversation not found");
    res.setHeader("X-Conversation-Id", conversation.id);
    await streamAnswer(ctx, res, {
      bot,
      conversation,
      text: input.message,
      channel: "test",
      ip: req.ip,
    });
  });

  // ---- Inbox ----
  router.get("/conversations", requireRole(...STAFF), async (req, res) => {
    const query = pageQuery
      .extend({ status: z.enum(CONVERSATION_STATUSES).optional() })
      .parse(req.query);
    res.json(
      await listConversations(ctx, req.member!.orgId, {
        status: query.status,
        cursor: decodeCursor(query.cursor),
        limit: query.limit,
      }),
    );
  });

  router.get("/conversations/:id", requireRole(...STAFF), async (req, res) => {
    res.json(await getConversation(ctx, req.member!.orgId, id(req.params.id, "conversation")));
  });

  router.post("/conversations/:id/messages", requireRole(...STAFF), async (req, res) => {
    const { message } = staffReplyInput.parse(req.body);
    res
      .status(201)
      .json(await staffReply(ctx, req.member!.orgId, id(req.params.id, "conversation"), message));
  });

  router.post("/conversations/:id/close", requireRole(...STAFF), async (req, res) => {
    await setConversationStatus(
      ctx,
      req.member!.orgId,
      id(req.params.id, "conversation"),
      "closed",
    );
    res.json(await getConversation(ctx, req.member!.orgId, req.params.id as string));
  });

  router.post("/conversations/:id/return-to-bot", requireRole(...STAFF), async (req, res) => {
    await setConversationStatus(ctx, req.member!.orgId, id(req.params.id, "conversation"), "bot");
    res.json(await getConversation(ctx, req.member!.orgId, req.params.id as string));
  });

  // Privacy request: delete one visitor's chats and leads.
  router.delete("/visitors/:visitorId", requireRole(...MANAGERS), async (req, res) => {
    const visitorId = z.string().min(1).max(100).parse(req.params.visitorId);
    const { orgId, userId } = req.member!;
    const deleted = await deleteVisitorData(ctx, orgId, visitorId);
    await audit(db, {
      orgId,
      actorUserId: userId,
      action: "visitor.delete",
      targetType: "visitor",
      targetId: visitorId,
      metadata: { conversations: deleted },
    });
    res.json({ deletedConversations: deleted });
  });

  // ---- Leads ----
  router.get("/leads/export.csv", requireRole(...MANAGERS), async (req, res) => {
    const { orgId, userId } = req.member!;
    const csv = await exportLeadsCsv(ctx, orgId);
    await audit(db, { orgId, actorUserId: userId, action: "leads.export" });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="leads-${utcDate(ctx.now())}.csv"`);
    res.send(csv);
  });

  router.get("/leads", requireRole(...STAFF), async (req, res) => {
    const query = pageQuery.extend({ status: z.enum(LEAD_STATUSES).optional() }).parse(req.query);
    res.json(
      await listLeads(ctx, req.member!.orgId, {
        status: query.status,
        cursor: decodeCursor(query.cursor),
        limit: query.limit,
      }),
    );
  });

  router.patch("/leads/:id", requireRole(...STAFF), async (req, res) => {
    const { status } = leadUpdateInput.parse(req.body);
    res.json(await updateLeadStatus(ctx, req.member!.orgId, id(req.params.id, "lead"), status));
  });

  // ---- Overview, reports and usage ----
  router.get("/overview", requireRole(...STAFF), async (req, res) => {
    res.json(await getOverview(ctx, req.member!.orgId, { showCost: req.member!.role === "owner" }));
  });

  router.get("/reports/summary", requireRole(...MANAGERS), async (req, res) => {
    const q = dateRangeQuery.parse(req.query);
    res.json(await summaryReport(ctx, req.member!.orgId, resolveRange(ctx.now(), q.from, q.to)));
  });

  router.get("/reports/gaps", requireRole(...MANAGERS), async (req, res) => {
    const q = dateRangeQuery.parse(req.query);
    res.json(await gapsReport(ctx, req.member!.orgId, resolveRange(ctx.now(), q.from, q.to)));
  });

  router.get("/usage", requireRole("owner"), async (req, res) => {
    const bot = await getBot(db, req.member!.orgId);
    res.json(await getUsage(db, req.member!.orgId, utcDate(ctx.now()), bot.dailyMessageCap));
  });

  return router;
}
