import { schema } from "@support-desk/db";
import type { QuestionGroupDto, SummaryReportDto } from "@support-desk/shared";
import { and, count, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { SIMILARITY } from "../ai/embeddings.ts";
import type { AppContext } from "../context.ts";
import { groupQuestions } from "../lib/cluster.ts";

export interface DateRange {
  from: string;
  to: string;
}

/** Defaults to the last 30 days; `to` is inclusive. */
export function resolveRange(now: Date, from?: string, to?: string): DateRange {
  const end = to ?? now.toISOString().slice(0, 10);
  const start = new Date(`${end}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 29);
  return { from: from ?? start.toISOString().slice(0, 10), to: end };
}

export function bounds(range: DateRange) {
  const end = new Date(`${range.to}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start: new Date(`${range.from}T00:00:00Z`), end };
}

/** Visitor questions (not from test chats) in the range, newest first, with their embeddings. */
export async function questions(
  ctx: AppContext,
  orgId: string,
  range: DateRange,
  onlyUnanswered: boolean,
  limit = 2000,
) {
  const { start, end } = bounds(range);
  const m = schema.message;
  return ctx.db
    .select({ text: m.content, embedding: m.embedding, answerStatus: m.answerStatus })
    .from(m)
    .innerJoin(schema.conversation, eq(schema.conversation.id, m.conversationId))
    .where(
      and(
        eq(m.orgId, orgId),
        eq(m.role, "visitor"),
        eq(schema.conversation.isTest, false),
        isNotNull(m.embedding),
        gte(m.createdAt, start),
        lt(m.createdAt, end),
        onlyUnanswered ? inArray(m.answerStatus, ["not_found", "handed_off"]) : undefined,
      ),
    )
    .orderBy(sql`${m.createdAt} desc`)
    .limit(limit);
}

export function group(
  ctx: AppContext,
  rows: Array<{ text: string; embedding: number[] | null }>,
  max: number,
) {
  return groupQuestions(
    rows.flatMap((r) => (r.embedding ? [{ text: r.text, embedding: r.embedding }] : [])),
    SIMILARITY[ctx.embedder.model].groupSimilarity,
    max,
  );
}

export async function summaryReport(
  ctx: AppContext,
  orgId: string,
  range: DateRange,
): Promise<SummaryReportDto> {
  const { start, end } = bounds(range);
  const c = schema.conversation;
  const m = schema.message;
  const inRange = (column: AnyPgColumn) => and(gte(column, start), lt(column, end));

  const [[conversationStats], [questionStats], [answerRatings], [leadStats], questionRows] =
    await Promise.all([
      ctx.db
        .select({
          conversations: count(),
          ratingsUp: sql<number>`count(*) filter (where ${c.rating} = 1)::int`,
          ratingsDown: sql<number>`count(*) filter (where ${c.rating} = -1)::int`,
        })
        .from(c)
        .where(and(eq(c.orgId, orgId), eq(c.isTest, false), inRange(c.startedAt))),
      ctx.db
        .select({
          questions: sql<number>`count(*) filter (where ${m.answerStatus} is not null)::int`,
          answered: sql<number>`count(*) filter (where ${m.answerStatus} = 'answered')::int`,
          notFound: sql<number>`count(*) filter (where ${m.answerStatus} = 'not_found')::int`,
          handedOff: sql<number>`count(*) filter (where ${m.answerStatus} = 'handed_off')::int`,
        })
        .from(m)
        .innerJoin(c, eq(c.id, m.conversationId))
        .where(
          and(eq(m.orgId, orgId), eq(m.role, "visitor"), eq(c.isTest, false), inRange(m.createdAt)),
        ),
      // Thumbs on single answers (the widget's main rating) count alongside whole-chat ratings.
      ctx.db
        .select({
          up: sql<number>`count(*) filter (where message.rating = 1)::int`,
          down: sql<number>`count(*) filter (where message.rating = -1)::int`,
        })
        .from(m)
        .innerJoin(c, eq(c.id, m.conversationId))
        .where(
          and(eq(m.orgId, orgId), eq(m.role, "bot"), eq(c.isTest, false), inRange(m.createdAt)),
        ),
      ctx.db
        .select({ leads: count() })
        .from(schema.lead)
        .where(and(eq(schema.lead.orgId, orgId), inRange(schema.lead.createdAt))),
      questions(ctx, orgId, range, false),
    ]);

  return {
    ...range,
    conversations: conversationStats?.conversations ?? 0,
    questions: questionStats?.questions ?? 0,
    answered: questionStats?.answered ?? 0,
    notFound: questionStats?.notFound ?? 0,
    handedOff: questionStats?.handedOff ?? 0,
    leads: leadStats?.leads ?? 0,
    ratingsUp: (conversationStats?.ratingsUp ?? 0) + (answerRatings?.up ?? 0),
    ratingsDown: (conversationStats?.ratingsDown ?? 0) + (answerRatings?.down ?? 0),
    topQuestions: group(ctx, questionRows, 5),
  };
}

/** Questions the bot could not answer or handed to a person, grouped by similarity. */
export async function gapsReport(
  ctx: AppContext,
  orgId: string,
  range: DateRange,
): Promise<{ from: string; to: string; groups: QuestionGroupDto[] }> {
  return { ...range, groups: group(ctx, await questions(ctx, orgId, range, true), 50) };
}
