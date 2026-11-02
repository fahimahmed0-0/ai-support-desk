import { type Database, schema } from "@support-desk/db";
import type { BotDto, BotUpdateInput } from "@support-desk/shared";
import { asc, eq } from "drizzle-orm";
import { newPublicKey } from "../lib/tokens.ts";
import { HttpError } from "../middleware/errors.ts";

export type BotRow = typeof schema.bot.$inferSelect;

export function toBotDto(bot: BotRow): BotDto {
  return {
    id: bot.id,
    name: bot.name,
    welcomeMessage: bot.welcomeMessage,
    tone: bot.tone,
    brandColor: bot.brandColor,
    model: bot.model,
    language: bot.language,
    businessHours: bot.businessHours ?? null,
    publicKey: bot.publicKey,
    allowedOrigins: bot.allowedOrigins,
    dailyMessageCap: bot.dailyMessageCap,
    isLive: bot.isLive,
    retentionDays: bot.retentionDays,
    starterQuestions: bot.starterQuestions,
    launcherLabel: bot.launcherLabel,
  };
}

/** Called when a business is created: every business starts with one bot. */
export async function createDefaultBot(db: Database, org: { id: string; name: string }) {
  const [bot] = await db
    .insert(schema.bot)
    .values({
      orgId: org.id,
      name: `${org.name} assistant`,
      welcomeMessage: `Hi! I'm the ${org.name} assistant. How can I help?`,
      publicKey: newPublicKey(),
    })
    .returning();
  return bot!;
}

/** Version 1 has one bot per business. */
export async function getBot(db: Database, orgId: string): Promise<BotRow> {
  const [bot] = await db
    .select()
    .from(schema.bot)
    .where(eq(schema.bot.orgId, orgId))
    .orderBy(asc(schema.bot.createdAt))
    .limit(1);
  if (!bot) throw new HttpError(404, "bot_not_found", "This business has no bot yet");
  return bot;
}

export async function updateBot(
  db: Database,
  orgId: string,
  input: BotUpdateInput,
): Promise<BotRow> {
  const bot = await getBot(db, orgId);
  const [updated] = await db
    .update(schema.bot)
    .set(input as Partial<BotRow>)
    .where(eq(schema.bot.id, bot.id))
    .returning();
  return updated!;
}

export async function rotatePublicKey(db: Database, orgId: string): Promise<BotRow> {
  const bot = await getBot(db, orgId);
  const [updated] = await db
    .update(schema.bot)
    .set({ publicKey: newPublicKey() })
    .where(eq(schema.bot.id, bot.id))
    .returning();
  return updated!;
}

/** The widget looks bots up by public key. Not scoped by business: the key is the scope. */
export async function findBotByPublicKey(db: Database, publicKey: string): Promise<BotRow | null> {
  const [bot] = await db.select().from(schema.bot).where(eq(schema.bot.publicKey, publicKey));
  return bot ?? null;
}

export function installSnippet(bot: BotRow, widgetUrl: string, apiUrl: string): string {
  return `<script src="${widgetUrl}/widget.js" data-bot="${bot.publicKey}" data-api="${apiUrl}" async></script>`;
}
