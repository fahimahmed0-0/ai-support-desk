// Answering one visitor message, in the order of the plan's flow diagram:
// checks → staff handling the chat? → find the best chunks → good matches? →
// AI streams the answer → tool called? → save the message, sources and token use.
import { schema } from "@support-desk/db";
import {
  type AnswerStatus,
  CAP_ALERT_RATIO,
  type ChatStreamEvent,
  type ConversationStatus,
  describeHours,
  estimateCostUsd,
  IP_MESSAGES_PER_HOUR,
  isOpenNow,
  MAX_HISTORY_TURNS,
  VISITOR_MESSAGES_PER_HOUR,
} from "@support-desk/shared";
import { eq } from "drizzle-orm";
import type { AnswerResult, ChatTurn, KnowledgeChunk, ToolCall } from "../ai/provider.ts";
import { buildSystemPrompt } from "../ai/prompt.ts";
import { captureLeadInput, requestHumanInput, SUPPORT_TOOLS } from "../ai/tools.ts";
import { type AppContext, utcDate } from "../context.ts";
import type { BotRow } from "./bots.ts";
import {
  addMessage,
  type ConversationRow,
  listMessages,
  setConversationStatus,
  toMessageDto,
} from "./conversations.ts";
import { createLead } from "./leads.ts";
import { notifyCapAlert, notifyHandoff } from "./notify.ts";
import { retrieve } from "./retrieval.ts";
import { answersToday, recordTokens, releaseAnswerSlot, reserveAnswerSlot } from "./usage.ts";

const HOUR = 60 * 60 * 1000;

export const REPLIES = {
  notSure:
    "I'm not sure about that, and I don't want to guess. Would you like me to connect you with a person from the team?",
  capReached:
    "We've had a lot of questions today, so I can't answer more right now. Tap \"Talk to a human\" and leave your details, and the team will get back to you.",
  aiDown:
    'Sorry, I\'m having trouble answering right now. Please try again in a minute, or tap "Talk to a human" to reach the team.',
  refused: "I can't help with that here. Would you like to talk to a person from the team?",
  leadRetry:
    "I'd be happy to pass your details on. Could you share your name and a phone number or email?",
  rateLimited: "You're sending messages very quickly. Please wait a few minutes and try again.",
  thanks: "You're welcome! Let me know if there's anything else I can help with.",
  ack: "Sounds good! Let me know if you have any questions.",
  bye: "Goodbye! Feel free to come back anytime if you have questions.",
};

const GREETING_RE =
  /^(?:(?:hi|hello|hey|heya|hiya|howdy|yo|gm|good morning|good afternoon|good evening|good day)(?: there| everyone| team| bot| assistant)?|(?:hi|hello|hey)(?: there)? how are you(?: doing)?|how are you(?: doing)?)$/;
const THANKS_RE =
  /^(?:(?:ok|okay) )?(?:thanks|thank you(?: very| so)?(?: much)?|thanks a lot|many thanks|thx|ty|cheers)$/;
const ACK_RE = /^(?:ok|okay|got it|cool|great|awesome|perfect|sounds good|alright)$/;
const BYE_RE = /^(?:bye|goodbye|see you|see ya|take care|have a (?:nice|good) day)$/;

/**
 * Pure greetings and pleasantries need no knowledge lookup or AI call; answering
 * directly prevents uncited small-talk from being marked as `not_found`.
 */
export function conversationalReply(text: string, welcomeMessage: string): string | null {
  const clean = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return null;
  if (GREETING_RE.test(clean)) return welcomeMessage;
  if (THANKS_RE.test(clean)) return REPLIES.thanks;
  if (BYE_RE.test(clean)) return REPLIES.bye;
  if (ACK_RE.test(clean)) return REPLIES.ack;
  return null;
}

/**
 * "Can I talk to a person?" needs no documents and no AI call: it goes straight to the
 * inbox. Subtler requests still reach the AI, which can call request_human itself.
 */
export function asksForPerson(text: string): boolean {
  return /\b(talk|speak|chat|connect|transfer)\b.{0,30}\b(human|person|someone|somebody|agent|staff|representative|manager)\b|\breal (person|human)\b/i.test(
    text,
  );
}

export const CONTACT_EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/;
export const CONTACT_PHONE_RE = /\+?\d[\d\s-]{6,}\d/;

/**
 * A callback or booking request needs no documents, but it does need the AI (to collect
 * the details and call capture_lead). These still reach the AI when no chunk matches.
 */
export function looksLikeLeadRequest(text: string): boolean {
  return (
    CONTACT_EMAIL_RE.test(text) ||
    CONTACT_PHONE_RE.test(text) ||
    /\b(call (me|back)|callback|contact me|get back to me|reach me|book(ing)?|appointment|quote)\b/i.test(
      text,
    )
  );
}

/**
 * The visitor gives an email or phone number and asks to be contacted. The AI must then
 * save it with capture_lead: models sometimes just reply "I've saved your details" in
 * text, and the lead would be lost.
 */
export function givesContactDetails(text: string): boolean {
  return (
    (CONTACT_EMAIL_RE.test(text) || CONTACT_PHONE_RE.test(text)) &&
    /\b(call|callback|contact|reach|get back|email me|text me|my (name|number|phone|email)( is)?|book(ing)?|appointment|quote)\b/i.test(
      text,
    )
  );
}

export function handoffReply(bot: BotRow, now: Date): string {
  if (isOpenNow(bot.businessHours, now)) {
    return "I've asked a team member to join this chat. They'll reply here shortly.";
  }
  const hours = describeHours(bot.businessHours);
  return `Our team is offline right now${hours ? ` (we're open ${hours})` : ""}. Leave your email address here and they'll get back to you when they're back.`;
}

/** Moves a chat to the inbox and emails the staff. Used by the tool and the widget button. */
export async function requestHandoff(
  ctx: AppContext,
  bot: BotRow,
  conversation: ConversationRow,
  reason: string,
): Promise<{ status: ConversationStatus; reply: string }> {
  if (conversation.status !== "waiting_human" && conversation.status !== "human") {
    await setConversationStatus(ctx, conversation.orgId, conversation.id, "waiting_human");
    await notifyHandoff(ctx, conversation.orgId, conversation.id, reason);
  }
  return {
    status: conversation.status === "human" ? "human" : "waiting_human",
    reply: handoffReply(bot, ctx.now()),
  };
}

export interface HandleMessageArgs {
  bot: BotRow;
  conversation: ConversationRow;
  text: string;
  /** Widget messages count against visitor and IP limits; dashboard test chats do not. */
  channel: "widget" | "test";
  ip?: string;
  signal?: AbortSignal;
}

function toTurns(messages: Array<{ role: ChatTurn["role"]; content: string }>): ChatTurn[] {
  return messages.map((m) => ({ role: m.role, content: m.content }));
}

export async function* handleMessage(
  ctx: AppContext,
  args: HandleMessageArgs,
): AsyncGenerator<ChatStreamEvent, void, undefined> {
  const { bot, text, channel } = args;
  let conversation = args.conversation;

  // 1. Checks that run before anything is saved.
  if (channel === "widget" || channel === "test") {
    const visitorOk = ctx.limiter.hit(
      `visitor:${conversation.visitorId}`,
      VISITOR_MESSAGES_PER_HOUR,
      HOUR,
    );
    const ipOk = !args.ip || ctx.limiter.hit(`ip:${args.ip}`, IP_MESSAGES_PER_HOUR, HOUR);
    if (!visitorOk || !ipOk) {
      yield { type: "error", code: "rate_limited", message: REPLIES.rateLimited };
      return;
    }
  }
  if (conversation.status === "closed") {
    conversation = await setConversationStatus(ctx, conversation.orgId, conversation.id, "bot");
  }

  const earlier = await listMessages(ctx, conversation.orgId, conversation.id);
  const history = toTurns(earlier).slice(-MAX_HISTORY_TURNS);
  const visitorMessage = await addMessage(ctx, conversation, { role: "visitor", content: text });
  yield { type: "visitor_message", message: toMessageDto(visitorMessage) };

  const finish = async function* (
    reply: string,
    answerStatus: AnswerStatus | null,
    extra: Partial<typeof schema.message.$inferInsert> = {},
    status: ConversationStatus = conversation.status,
    suggestHuman = answerStatus === "not_found" || answerStatus === null,
  ): AsyncGenerator<ChatStreamEvent, void, undefined> {
    const saved = await addMessage(ctx, conversation, {
      role: "bot",
      content: reply,
      answerStatus,
      ...extra,
    });
    if (answerStatus) {
      await ctx.db
        .update(schema.message)
        .set({ answerStatus })
        .where(eq(schema.message.id, visitorMessage.id));
    }
    yield {
      type: "done",
      message: toMessageDto(saved),
      conversationStatus: status,
      suggestHuman,
    };
  };

  // 2. A person is handling the chat: the AI stays out of it.
  if (conversation.status === "waiting_human" || conversation.status === "human") {
    yield {
      type: "done",
      message: null,
      conversationStatus: conversation.status,
      suggestHuman: false,
    };
    return;
  }

  // A plain request for a person skips the AI.
  if (asksForPerson(text)) {
    const handoff = await requestHandoff(ctx, bot, conversation, "The visitor asked for a person");
    yield* finish(handoff.reply, "handed_off", {}, handoff.status);
    return;
  }

  // Pure greetings and pleasantries skip retrieval and AI so they don't become not_found.
  const smallTalk = conversationalReply(text, bot.welcomeMessage);
  if (smallTalk) {
    yield* finish(smallTalk, null, {}, conversation.status, false);
    return;
  }

  // 3. Daily cap.
  const today = utcDate(ctx.now());
  if ((await answersToday(ctx.db, conversation.orgId, today)) >= bot.dailyMessageCap) {
    yield* finish(REPLIES.capReached, null);
    return;
  }

  // 4. Retrieval.
  const { hits, questionEmbedding } = await retrieve(ctx, {
    orgId: conversation.orgId,
    botId: bot.id,
    question: text,
    history,
  });
  await ctx.db
    .update(schema.message)
    .set({ embedding: questionEmbedding })
    .where(eq(schema.message.id, visitorMessage.id));

  // 5. No good matches: say so instead of guessing, and offer a person. A callback
  // request still goes to the AI, which can collect the details without any sources.
  if (hits.length === 0 && !looksLikeLeadRequest(text)) {
    yield* finish(REPLIES.notSure, "not_found");
    return;
  }

  // 6. Reserve a daily slot atomically, then stream the AI answer.
  const reserved = await reserveAnswerSlot(ctx.db, conversation.orgId, today, bot.dailyMessageCap);
  if (reserved === null) {
    yield* finish(REPLIES.capReached, null);
    return;
  }

  const chunks: KnowledgeChunk[] = hits.map((h) => ({
    id: h.chunkId,
    sourceId: h.sourceId,
    title: h.title,
    content: h.content,
  }));
  const provider = ctx.ai.forModel(bot.model);
  const started = performance.now();
  let firstTokenMs: number | undefined;
  let streamed = "";
  let result: AnswerResult | undefined;
  try {
    for await (const event of provider.streamAnswer({
      system: buildSystemPrompt({
        businessName: bot.name.replace(/ assistant$/, ""),
        tone: bot.tone,
        language: bot.language,
        businessHours: describeHours(bot.businessHours),
      }),
      history,
      question: text,
      chunks,
      tools: SUPPORT_TOOLS,
      ...(givesContactDetails(text) ? { requireTool: "capture_lead" } : {}),
      signal: args.signal,
    })) {
      if (event.type === "text") {
        firstTokenMs ??= performance.now() - started;
        streamed += event.text;
        yield { type: "token", text: event.text };
      } else {
        result = event.result;
      }
    }
  } catch (error) {
    await releaseAnswerSlot(ctx.db, conversation.orgId, today);
    // The visitor closed the chat: keep what was sent, marked incomplete, and stop.
    if (args.signal?.aborted) {
      if (streamed) {
        await addMessage(ctx, conversation, {
          role: "bot",
          content: streamed,
          incomplete: true,
          model: provider.model,
        });
      }
      return;
    }
    // Logged without message text: logs hold IDs and timings only.
    ctx.logger.error(
      { err: error, conversationId: conversation.id, provider: provider.name },
      "AI call failed",
    );
    if (streamed) {
      await addMessage(ctx, conversation, {
        role: "bot",
        content: streamed,
        incomplete: true,
        model: provider.model,
      });
      yield {
        type: "error",
        code: "stream_failed",
        message: "The answer was cut off. Please ask again.",
      };
    } else {
      yield* finish(REPLIES.aiDown, null);
    }
    return;
  }
  if (!result) {
    await releaseAnswerSlot(ctx.db, conversation.orgId, today);
    return;
  }

  // 7. Tools, then the reply text the visitor sees after the AI's own words.
  let reply = result.text;
  let answerStatus: AnswerStatus = result.citations.length > 0 ? "answered" : "not_found";
  let status: ConversationStatus = conversation.status;
  const append = (more: string) => {
    const joined = reply.trim() ? `\n\n${more}` : more;
    reply += joined;
    return joined;
  };

  const toolCall: ToolCall | undefined = result.toolCalls[0];
  if (result.stopReason === "refusal") {
    yield { type: "token", text: append(REPLIES.refused) };
    answerStatus = "not_found";
  } else if (toolCall?.name === "request_human") {
    const input = requestHumanInput.safeParse(toolCall.input);
    const handoff = await requestHandoff(
      ctx,
      bot,
      conversation,
      input.success ? input.data.reason : "The assistant could not help",
    );
    status = handoff.status;
    yield { type: "token", text: append(handoff.reply) };
    answerStatus = "handed_off";
  } else if (toolCall?.name === "capture_lead") {
    const input = captureLeadInput.safeParse(toolCall.input);
    if (input.success) {
      await createLead(ctx, {
        orgId: conversation.orgId,
        botId: bot.id,
        conversationId: conversation.id,
        input: input.data,
      });
      const when = input.data.preferred_time ? ` around ${input.data.preferred_time}` : "";
      yield {
        type: "token",
        text: append(
          `Thanks, ${input.data.name}! I've passed your details to the team, and they'll contact you${when}.`,
        ),
      };
    } else {
      yield { type: "token", text: append(REPLIES.leadRetry) };
    }
    answerStatus = "answered";
  } else if (!reply.trim()) {
    yield { type: "token", text: append(REPLIES.notSure) };
    answerStatus = "not_found";
  }

  // 8. Save the answer and the day's usage.
  const cost = estimateCostUsd(result.model, result.usage) ?? 0;
  await recordTokens(ctx.db, {
    orgId: conversation.orgId,
    date: today,
    inputTokens: result.usage.inputTokens + result.usage.cacheReadTokens,
    outputTokens: result.usage.outputTokens,
    estimatedCostUsd: cost,
  });
  if (reserved === Math.ceil(bot.dailyMessageCap * CAP_ALERT_RATIO)) {
    await notifyCapAlert(ctx, conversation.orgId, reserved, bot.dailyMessageCap);
  }
  yield* finish(
    reply,
    answerStatus,
    {
      citations: result.citations,
      model: result.model,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      cacheReadTokens: result.usage.cacheReadTokens,
      // Time to the first word, the number the plan's quality target is about.
      latencyMs: Math.round(firstTokenMs ?? performance.now() - started),
    },
    status,
  );
}
