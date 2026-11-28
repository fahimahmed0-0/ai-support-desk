import { type Database, schema } from "@support-desk/db";
import type { UsageDto } from "@support-desk/shared";
import { and, desc, eq, gte, sql } from "drizzle-orm";

export interface UsageRecord {
  orgId: string;
  date: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}

/**
 * Atomically reserves one answer slot against `cap`. Returns the new day's count, or `null`
 * if the cap was already reached.
 */
export async function reserveAnswerSlot(
  db: Database,
  orgId: string,
  date: string,
  cap: number,
): Promise<number | null> {
  const [row] = await db
    .insert(schema.usageDaily)
    .values({ orgId, date, messages: 1 })
    .onConflictDoUpdate({
      target: [schema.usageDaily.orgId, schema.usageDaily.date],
      set: { messages: sql`${schema.usageDaily.messages} + 1` },
      setWhere: sql`${schema.usageDaily.messages} < ${cap}`,
    })
    .returning({ messages: schema.usageDaily.messages });
  return row?.messages ?? null;
}

/** Releases a reserved answer slot when an AI call fails or aborts before completing. */
export async function releaseAnswerSlot(db: Database, orgId: string, date: string): Promise<void> {
  await db
    .update(schema.usageDaily)
    .set({ messages: sql`greatest(0, ${schema.usageDaily.messages} - 1)` })
    .where(and(eq(schema.usageDaily.orgId, orgId), eq(schema.usageDaily.date, date)));
}

/** Adds tokens and cost for an already-reserved answer. */
export async function recordTokens(db: Database, record: UsageRecord): Promise<void> {
  await db
    .insert(schema.usageDaily)
    .values({
      orgId: record.orgId,
      date: record.date,
      messages: 0,
      inputTokens: record.inputTokens,
      outputTokens: record.outputTokens,
      estimatedCostUsd: record.estimatedCostUsd.toFixed(6),
    })
    .onConflictDoUpdate({
      target: [schema.usageDaily.orgId, schema.usageDaily.date],
      set: {
        inputTokens: sql`${schema.usageDaily.inputTokens} + ${record.inputTokens}`,
        outputTokens: sql`${schema.usageDaily.outputTokens} + ${record.outputTokens}`,
        estimatedCostUsd: sql`${schema.usageDaily.estimatedCostUsd} + ${record.estimatedCostUsd.toFixed(6)}`,
      },
    });
}

export async function answersToday(db: Database, orgId: string, date: string): Promise<number> {
  const [row] = await db
    .select({ messages: schema.usageDaily.messages })
    .from(schema.usageDaily)
    .where(and(eq(schema.usageDaily.orgId, orgId), eq(schema.usageDaily.date, date)));
  return row?.messages ?? 0;
}

export async function getUsage(
  db: Database,
  orgId: string,
  today: string,
  dailyCap: number,
  days = 30,
): Promise<UsageDto> {
  const since = new Date(`${today}T00:00:00Z`);
  since.setUTCDate(since.getUTCDate() - (days - 1));
  const rows = await db
    .select()
    .from(schema.usageDaily)
    .where(
      and(
        eq(schema.usageDaily.orgId, orgId),
        gte(schema.usageDaily.date, since.toISOString().slice(0, 10)),
      ),
    )
    .orderBy(desc(schema.usageDaily.date));
  const list = rows.map((r) => ({
    date: r.date,
    messages: r.messages,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    estimatedCostUsd: Number(r.estimatedCostUsd),
  }));
  const todayRow = list.find((r) => r.date === today);
  return {
    dailyCap,
    today: { messages: todayRow?.messages ?? 0, estimatedCostUsd: todayRow?.estimatedCostUsd ?? 0 },
    days: list,
    totals: list.reduce(
      (t, r) => ({
        messages: t.messages + r.messages,
        inputTokens: t.inputTokens + r.inputTokens,
        outputTokens: t.outputTokens + r.outputTokens,
        estimatedCostUsd: t.estimatedCostUsd + r.estimatedCostUsd,
      }),
      { messages: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 },
    ),
  };
}
