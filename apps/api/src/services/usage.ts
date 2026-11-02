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

/** Adds one AI answer to today's row and returns the day's answer count. */
export async function recordUsage(db: Database, record: UsageRecord): Promise<number> {
  const [row] = await db
    .insert(schema.usageDaily)
    .values({
      orgId: record.orgId,
      date: record.date,
      messages: 1,
      inputTokens: record.inputTokens,
      outputTokens: record.outputTokens,
      estimatedCostUsd: record.estimatedCostUsd.toFixed(6),
    })
    .onConflictDoUpdate({
      target: [schema.usageDaily.orgId, schema.usageDaily.date],
      set: {
        messages: sql`${schema.usageDaily.messages} + 1`,
        inputTokens: sql`${schema.usageDaily.inputTokens} + ${record.inputTokens}`,
        outputTokens: sql`${schema.usageDaily.outputTokens} + ${record.outputTokens}`,
        estimatedCostUsd: sql`${schema.usageDaily.estimatedCostUsd} + ${record.estimatedCostUsd.toFixed(6)}`,
      },
    })
    .returning({ messages: schema.usageDaily.messages });
  return row!.messages;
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
