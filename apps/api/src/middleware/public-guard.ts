// The widget API is called only by the widget's own page, which the API serves itself
// (/widget/frame/:publicKey) inside an iframe on the client's website. So:
// - a request from that page is same-origin (Origin = the API, or no Origin on a GET);
// - a request from any other website carries that website's Origin and is refused.
// Which websites may show the chat is enforced by the browser on the frame page itself
// (Content-Security-Policy frame-ancestors). The bot must be live.
import { schema } from "@support-desk/db";
import { eq } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import type { AppContext } from "../context.ts";
import { type BotRow, findBotByPublicKey } from "../services/bots.ts";
import type { ConversationRow } from "../services/conversations.ts";
import { HttpError } from "./errors.ts";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express's own extension point
  namespace Express {
    interface Request {
      publicBot?: BotRow;
      publicConversation?: ConversationRow;
    }
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolve(
  ctx: AppContext,
  path: string,
): Promise<{ bot: BotRow; conversation?: ConversationRow } | null> {
  const byKey = path.match(/^\/bots\/([A-Za-z0-9_]+)(?:\/|$)/);
  if (byKey) {
    const bot = await findBotByPublicKey(ctx.db, byKey[1]!);
    return bot ? { bot } : null;
  }
  const byConversation = path.match(/^\/conversations\/([^/]+)(?:\/|$)/);
  if (byConversation && UUID.test(byConversation[1]!)) {
    const [row] = await ctx.db
      .select({ conversation: schema.conversation, bot: schema.bot })
      .from(schema.conversation)
      .innerJoin(schema.bot, eq(schema.bot.id, schema.conversation.botId))
      .where(eq(schema.conversation.id, byConversation[1]!));
    return row ?? null;
  }
  return null;
}

/** A bot can be shown only when it is live and lists at least one website. */
export function botIsEmbeddable(bot: BotRow): boolean {
  return bot.isLive && bot.allowedOrigins.length > 0;
}

export function publicGuard(ctx: AppContext) {
  const apiOrigin = new URL(ctx.env.API_URL).origin;
  return async (req: Request, _res: Response, next: NextFunction) => {
    const origin = req.get("origin");
    if (origin && origin !== apiOrigin) {
      throw new HttpError(403, "origin_not_allowed", "This chat only works inside its own widget");
    }
    const found = await resolve(ctx, req.path);
    if (!found || !botIsEmbeddable(found.bot) || found.conversation?.isTest) {
      throw new HttpError(404, "not_found", "This chat is not available");
    }
    req.publicBot = found.bot;
    if (found.conversation) req.publicConversation = found.conversation;
    next();
  };
}
