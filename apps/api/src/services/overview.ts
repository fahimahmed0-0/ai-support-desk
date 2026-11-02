// The dashboard's home page: what needs attention now, and how the assistant is doing.
import { schema } from "@support-desk/db";
import { DEFAULT_MODELS, type OverviewDto } from "@support-desk/shared";
import { and, asc, count, eq, gte, lt, sql } from "drizzle-orm";
import { type AppContext, utcDate } from "../context.ts";
import { getBot } from "./bots.ts";
import { bounds, group, questions } from "./reports.ts";
import { answersToday } from "./usage.ts";

export async function getOverview(
  ctx: AppContext,
  orgId: string,
  options: { showCost: boolean },
): Promise<OverviewDto> {
  const now = ctx.now();
  const today = utcDate(now);
  const weekStart = new Date(`${today}T00:00:00Z`);
  weekStart.setUTCDate(weekStart.getUTCDate() - 6);
  const week = { from: utcDate(weekStart), to: today };
  const todayBounds = bounds({ from: today, to: today });
  const weekBounds = bounds(week);
  const c = schema.conversation;
  const m = schema.message;
  const bot = await getBot(ctx.db, orgId);

  const [chats] = await ctx.db
    .select({
      total: count(),
      // Written out in full: inside sql``, drizzle drops the table name from columns.
      assistantOnly: sql<number>`count(*) filter (where conversation.status <> 'waiting_human' and not exists (select 1 from message am where am.conversation_id = conversation.id and am.role = 'agent'))::int`,
    })
    .from(c)
    .where(
      and(
        eq(c.orgId, orgId),
        eq(c.isTest, false),
        gte(c.startedAt, todayBounds.start),
        lt(c.startedAt, todayBounds.end),
      ),
    );

  const [weekQuestions] = await ctx.db
    .select({
      total: count(),
      answered: sql<number>`count(*) filter (where message.answer_status = 'answered')::int`,
      notFound: sql<number>`count(*) filter (where message.answer_status = 'not_found')::int`,
    })
    .from(m)
    .innerJoin(c, eq(c.id, m.conversationId))
    .where(
      and(
        eq(m.orgId, orgId),
        eq(m.role, "visitor"),
        eq(c.isTest, false),
        gte(m.createdAt, weekBounds.start),
        lt(m.createdAt, weekBounds.end),
      ),
    );

  const waiting = await ctx.db
    .select({ id: c.id, since: c.lastMessageAt })
    .from(c)
    .where(and(eq(c.orgId, orgId), eq(c.isTest, false), eq(c.status, "waiting_human")))
    .orderBy(asc(c.lastMessageAt));
  const oldest = waiting[0];

  const [leads] = await ctx.db
    .select({
      total: count(),
      newThisWeek: sql<number>`count(*) filter (where lead.created_at >= ${weekBounds.start.toISOString()}::timestamptz)::int`,
    })
    .from(schema.lead)
    .where(eq(schema.lead.orgId, orgId));

  const sources = await ctx.db
    .select({
      id: schema.source.id,
      title: schema.source.title,
      status: schema.source.status,
      error: schema.source.error,
    })
    .from(schema.source)
    .where(eq(schema.source.orgId, orgId));

  const [speed] = await ctx.db
    .select({
      median: sql<number | null>`percentile_cont(0.5) within group (order by message.latency_ms)`,
    })
    .from(m)
    .where(
      and(
        eq(m.orgId, orgId),
        eq(m.role, "bot"),
        sql`message.latency_ms is not null`,
        gte(m.createdAt, todayBounds.start),
        lt(m.createdAt, todayBounds.end),
      ),
    );

  const [costRow] = options.showCost
    ? await ctx.db
        .select({ cost: schema.usageDaily.estimatedCostUsd })
        .from(schema.usageDaily)
        .where(and(eq(schema.usageDaily.orgId, orgId), eq(schema.usageDaily.date, today)))
    : [];

  const unanswered = await questions(ctx, orgId, week, true);
  const unansweredGroups = group(ctx, unanswered, 1);

  return {
    chatsToday: chats?.total ?? 0,
    assistantOnlyToday: chats?.assistantOnly ?? 0,
    answeredRate7d: weekQuestions?.total
      ? Math.round((weekQuestions.answered / weekQuestions.total) * 100) / 100
      : null,
    notFound7d: weekQuestions?.notFound ?? 0,
    waiting: {
      count: waiting.length,
      longestWaitMinutes: oldest
        ? Math.max(0, Math.floor((now.getTime() - oldest.since.getTime()) / 60_000))
        : null,
      oldestId: oldest?.id ?? null,
    },
    newLeads7d: leads?.newThisWeek ?? 0,
    totalLeads: leads?.total ?? 0,
    failedSources: sources
      .filter((s) => s.status === "failed")
      .map((s) => ({ id: s.id, title: s.title, error: s.error })),
    unanswered7d: { count: unanswered.length, top: unansweredGroups[0] ?? null },
    topQuestions7d: group(ctx, await questions(ctx, orgId, week, false), 5),
    today: {
      answers: await answersToday(ctx.db, orgId, today),
      cap: bot.dailyMessageCap,
      estimatedCostUsd: options.showCost ? Number(costRow?.cost ?? 0) : null,
      medianFirstWordsMs: speed?.median == null ? null : Math.round(Number(speed.median)),
    },
    // No model on the bot means the server default (AI_MODEL, else the provider default).
    model: bot.model ?? ctx.env.AI_MODEL ?? DEFAULT_MODELS[ctx.env.AI_PROVIDER],
    isLive: bot.isLive,
    hasSources: sources.some((s) => s.status === "ready"),
  };
}
