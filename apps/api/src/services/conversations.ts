import { schema } from "@support-desk/db";
import type {
  ConversationDto,
  ConversationStatus,
  ConversationSummaryDto,
  MessageDto,
  Paged,
} from "@support-desk/shared";
import { and, asc, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import type { AppContext } from "../context.ts";
import { type Cursor, encodeCursor } from "../lib/paging.ts";
import { HttpError } from "../middleware/errors.ts";
import { toLeadDto } from "./leads.ts";

export type ConversationRow = typeof schema.conversation.$inferSelect;
export type MessageRow = typeof schema.message.$inferSelect;

export function toMessageDto(row: MessageRow): MessageDto {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    citations: row.citations,
    answerStatus: row.answerStatus,
    incomplete: row.incomplete,
    rating: row.rating,
    createdAt: row.createdAt.toISOString(),
  };
}

function toSummary(row: ConversationRow, lastMessage: string | null): ConversationSummaryDto {
  return {
    id: row.id,
    visitorId: row.visitorId,
    status: row.status,
    pageUrl: row.pageUrl,
    startedAt: row.startedAt.toISOString(),
    lastMessageAt: row.lastMessageAt.toISOString(),
    rating: row.rating,
    lastMessage,
  };
}

export async function startConversation(
  ctx: Pick<AppContext, "db">,
  args: { orgId: string; botId: string; visitorId: string; pageUrl?: string; isTest?: boolean },
): Promise<ConversationRow> {
  const [row] = await ctx.db
    .insert(schema.conversation)
    .values({
      orgId: args.orgId,
      botId: args.botId,
      visitorId: args.visitorId,
      pageUrl: args.pageUrl ?? null,
      isTest: args.isTest ?? false,
    })
    .returning();
  return row!;
}

export async function getConversationRow(
  ctx: Pick<AppContext, "db">,
  orgId: string,
  id: string,
): Promise<ConversationRow> {
  const [row] = await ctx.db
    .select()
    .from(schema.conversation)
    .where(and(eq(schema.conversation.id, id), eq(schema.conversation.orgId, orgId)));
  if (!row) throw new HttpError(404, "conversation_not_found", "Conversation not found");
  return row;
}

export async function listMessages(
  ctx: Pick<AppContext, "db">,
  orgId: string,
  conversationId: string,
  after?: Date,
): Promise<MessageRow[]> {
  return ctx.db
    .select()
    .from(schema.message)
    .where(
      and(
        eq(schema.message.orgId, orgId),
        eq(schema.message.conversationId, conversationId),
        after ? gte(schema.message.createdAt, after) : undefined,
      ),
    )
    .orderBy(asc(schema.message.createdAt), asc(schema.message.id));
}

export async function getConversation(
  ctx: AppContext,
  orgId: string,
  id: string,
): Promise<ConversationDto> {
  const row = await getConversationRow(ctx, orgId, id);
  const messages = await listMessages(ctx, orgId, id);
  const leads = await ctx.db
    .select()
    .from(schema.lead)
    .where(and(eq(schema.lead.orgId, orgId), eq(schema.lead.conversationId, id)))
    .orderBy(asc(schema.lead.createdAt));
  const [visitor] = await ctx.db
    .select({ chats: sql<number>`count(*)::int` })
    .from(schema.conversation)
    .where(
      and(
        eq(schema.conversation.orgId, orgId),
        eq(schema.conversation.visitorId, row.visitorId),
        eq(schema.conversation.isTest, false),
      ),
    );
  return {
    ...toSummary(row, messages.at(-1)?.content ?? null),
    messages: messages.map(toMessageDto),
    leads: leads.map(toLeadDto),
    visitorChats: visitor?.chats ?? 1,
  };
}

/** The visitor's thumbs up or down on one of the bot's answers in their own chat. */
export async function rateMessage(
  ctx: Pick<AppContext, "db">,
  conversation: ConversationRow,
  messageId: string,
  rating: 1 | -1,
): Promise<void> {
  const [row] = await ctx.db
    .update(schema.message)
    .set({ rating })
    .where(
      and(
        eq(schema.message.id, messageId),
        eq(schema.message.conversationId, conversation.id),
        eq(schema.message.orgId, conversation.orgId),
        eq(schema.message.role, "bot"),
      ),
    )
    .returning({ id: schema.message.id });
  if (!row) throw new HttpError(404, "message_not_found", "Message not found");
}

export async function listConversations(
  ctx: AppContext,
  orgId: string,
  args: { status?: ConversationStatus; cursor?: Cursor; limit: number },
): Promise<Paged<ConversationSummaryDto>> {
  const c = schema.conversation;
  const rows = await ctx.db
    .select({
      conversation: c,
      // Written out in full: inside sql``, drizzle drops the table name from ${c.id}.
      lastMessage: sql<
        string | null
      >`(select m.content from message m where m.conversation_id = conversation.id order by m.created_at desc limit 1)`,
    })
    .from(c)
    .where(
      and(
        eq(c.orgId, orgId),
        eq(c.isTest, false),
        args.status ? eq(c.status, args.status) : undefined,
        args.cursor
          ? or(
              lt(c.lastMessageAt, new Date(args.cursor.t)),
              and(eq(c.lastMessageAt, new Date(args.cursor.t)), lt(c.id, args.cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(c.lastMessageAt), desc(c.id))
    .limit(args.limit + 1);
  const page = rows.slice(0, args.limit);
  const last = page.at(-1)?.conversation;
  return {
    items: page.map((r) => toSummary(r.conversation, r.lastMessage)),
    nextCursor:
      rows.length > args.limit && last
        ? encodeCursor({ t: last.lastMessageAt.toISOString(), id: last.id })
        : null,
  };
}

export async function addMessage(
  ctx: Pick<AppContext, "db">,
  conversation: ConversationRow,
  values: Omit<typeof schema.message.$inferInsert, "orgId" | "conversationId">,
): Promise<MessageRow> {
  const [row] = await ctx.db
    .insert(schema.message)
    .values({ ...values, orgId: conversation.orgId, conversationId: conversation.id })
    .returning();
  await ctx.db
    .update(schema.conversation)
    .set({ lastMessageAt: row!.createdAt })
    .where(eq(schema.conversation.id, conversation.id));
  return row!;
}

export async function setConversationStatus(
  ctx: Pick<AppContext, "db">,
  orgId: string,
  id: string,
  status: ConversationStatus,
): Promise<ConversationRow> {
  const [row] = await ctx.db
    .update(schema.conversation)
    .set({ status })
    .where(and(eq(schema.conversation.id, id), eq(schema.conversation.orgId, orgId)))
    .returning();
  if (!row) throw new HttpError(404, "conversation_not_found", "Conversation not found");
  return row;
}

/** A staff reply. The first one takes the chat over from the bot. */
export async function staffReply(
  ctx: AppContext,
  orgId: string,
  id: string,
  text: string,
): Promise<MessageDto> {
  let conversation = await getConversationRow(ctx, orgId, id);
  if (conversation.status !== "human") {
    conversation = await setConversationStatus(ctx, orgId, id, "human");
  }
  return toMessageDto(await addMessage(ctx, conversation, { role: "agent", content: text }));
}

export async function rateConversation(
  ctx: Pick<AppContext, "db">,
  conversation: ConversationRow,
  rating: 1 | -1,
): Promise<void> {
  await ctx.db
    .update(schema.conversation)
    .set({ rating })
    .where(eq(schema.conversation.id, conversation.id));
}

/** Privacy request: removes one visitor's chats and the leads that came from them. */
export async function deleteVisitorData(
  ctx: Pick<AppContext, "db">,
  orgId: string,
  visitorId: string,
): Promise<number> {
  return ctx.db.transaction(async (tx) => {
    const conversations = await tx
      .select({ id: schema.conversation.id })
      .from(schema.conversation)
      .where(
        and(eq(schema.conversation.orgId, orgId), eq(schema.conversation.visitorId, visitorId)),
      );
    const ids = conversations.map((c) => c.id);
    if (ids.length === 0) return 0;
    await tx
      .delete(schema.lead)
      .where(and(eq(schema.lead.orgId, orgId), inArray(schema.lead.conversationId, ids)));
    await tx
      .delete(schema.conversation)
      .where(and(eq(schema.conversation.orgId, orgId), inArray(schema.conversation.id, ids)));
    return ids.length;
  });
}
