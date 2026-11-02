import { sql } from "drizzle-orm";
import type { AppContext } from "../context.ts";

/**
 * Nightly: deletes conversations whose last message is older than their bot's
 * retention_days (90 by default). Messages go with them (ON DELETE CASCADE).
 */
export async function deleteExpiredConversations(
  ctx: Pick<AppContext, "db" | "logger" | "now">,
): Promise<number> {
  const result = (await ctx.db.execute(sql`
    delete from conversation c
    using bot b
    where b.id = c.bot_id
      and c.last_message_at < ${ctx.now().toISOString()}::timestamptz - make_interval(days => b.retention_days)
    returning c.id
  `)) as unknown as { rows: unknown[] };
  ctx.logger.info({ deleted: result.rows.length }, "retention cleanup");
  return result.rows.length;
}
