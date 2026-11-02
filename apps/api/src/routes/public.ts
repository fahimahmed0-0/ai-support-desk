// The widget API under /public/v1, called only from the widget's own frame page (see
// public-guard.ts). The bot comes from its public key (or the chat's bot); a chat's
// messages need the signed conversation token the widget got when it started.
import {
  chatMessageInput,
  contactInput,
  describeHours,
  isOpenNow,
  ratingInput,
  readableTextColor,
  startConversationInput,
  type WidgetConfigDto,
} from "@support-desk/shared";
import express, { type Request, Router } from "express";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { createConversationToken, verifyConversationToken } from "../lib/tokens.ts";
import { verifyTurnstile } from "../lib/turnstile.ts";
import { HttpError } from "../middleware/errors.ts";
import { publicGuard } from "../middleware/public-guard.ts";
import { requestHandoff } from "../services/chat.ts";
import {
  addMessage,
  listMessages,
  rateConversation,
  rateMessage,
  startConversation,
  toMessageDto,
} from "../services/conversations.ts";
import { createLead } from "../services/leads.ts";
import { streamAnswer } from "./stream.ts";

const NEW_CHATS_PER_IP_PER_HOUR = 30;
const CONTACTS_PER_CHAT_PER_DAY = 3;

function bearer(req: Request): string | undefined {
  const header = req.get("authorization");
  return header?.startsWith("Bearer ") ? header.slice(7) : undefined;
}

export function publicRouter(ctx: AppContext): Router {
  const router = Router();
  const turnstileOn = !!ctx.env.TURNSTILE_SITE_KEY && !!ctx.env.TURNSTILE_SECRET_KEY;
  router.use(publicGuard(ctx));
  router.use(express.json({ limit: "16kb" }));

  // Every /conversations/:id route needs that chat's token.
  router.use("/conversations/:id", (req, _res, next) => {
    const conversation = req.publicConversation;
    if (
      !conversation ||
      !verifyConversationToken(ctx.env.CONVERSATION_TOKEN_SECRET, conversation.id, bearer(req))
    ) {
      throw new HttpError(401, "invalid_token", "This chat has expired. Please start a new one.");
    }
    next();
  });

  router.get("/bots/:publicKey/config", (req, res) => {
    const bot = req.publicBot!;
    const body: WidgetConfigDto = {
      name: bot.name,
      welcomeMessage: bot.welcomeMessage,
      brandColor: bot.brandColor,
      brandTextColor: readableTextColor(bot.brandColor),
      launcherLabel: bot.launcherLabel,
      starterQuestions: bot.starterQuestions,
      isOpenNow: isOpenNow(bot.businessHours, ctx.now()),
      hoursText: describeHours(bot.businessHours) ?? null,
      retentionDays: bot.retentionDays,
      turnstileSiteKey: turnstileOn ? ctx.env.TURNSTILE_SITE_KEY! : null,
    };
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json(body);
  });

  router.post("/bots/:publicKey/conversations", async (req, res) => {
    if (!ctx.limiter.hit(`new-chat:${req.ip}`, NEW_CHATS_PER_IP_PER_HOUR, 60 * 60 * 1000)) {
      throw new HttpError(429, "rate_limited", "Too many new chats. Please try again later.");
    }
    const input = startConversationInput.parse(req.body);
    if (
      turnstileOn &&
      !(await verifyTurnstile(ctx.env.TURNSTILE_SECRET_KEY!, input.turnstileToken, req.ip))
    ) {
      throw new HttpError(403, "bot_check_failed", "Please complete the check and try again.");
    }
    const bot = req.publicBot!;
    const conversation = await startConversation(ctx, {
      orgId: bot.orgId,
      botId: bot.id,
      visitorId: input.visitorId,
      pageUrl: input.pageUrl,
    });
    res.status(201).json({
      conversationId: conversation.id,
      token: createConversationToken(ctx.env.CONVERSATION_TOKEN_SECRET, conversation.id),
    });
  });

  router.post("/conversations/:id/messages", async (req, res) => {
    const { message } = chatMessageInput.parse(req.body);
    await streamAnswer(ctx, res, {
      bot: req.publicBot!,
      conversation: req.publicConversation!,
      text: message,
      channel: "widget",
      ip: req.ip,
    });
  });

  // While a person handles the chat, the widget asks for new messages every 4 seconds.
  router.get("/conversations/:id/messages", async (req, res) => {
    const after = z.iso
      .datetime({ offset: true })
      .optional()
      .parse(req.query.after || undefined);
    const conversation = req.publicConversation!;
    const messages = await listMessages(
      ctx,
      conversation.orgId,
      conversation.id,
      after ? new Date(after) : undefined,
    );
    res.json({ status: conversation.status, messages: messages.map(toMessageDto) });
  });

  router.post("/conversations/:id/handoff", async (req, res) => {
    const conversation = req.publicConversation!;
    const handoff = await requestHandoff(
      ctx,
      req.publicBot!,
      conversation,
      'The visitor tapped "Talk to a human"',
    );
    const message = await addMessage(ctx, conversation, {
      role: "bot",
      content: handoff.reply,
      answerStatus: "handed_off",
    });
    res.json({ status: handoff.status, message: toMessageDto(message) });
  });

  router.post("/conversations/:id/rating", async (req, res) => {
    const { rating } = ratingInput.parse(req.body);
    await rateConversation(ctx, req.publicConversation!, rating);
    res.status(204).end();
  });

  router.post("/conversations/:id/messages/:messageId/rating", async (req, res) => {
    const messageId = z.uuid().parse(req.params.messageId);
    const { rating } = ratingInput.parse(req.body);
    await rateMessage(ctx, req.publicConversation!, messageId, rating);
    res.status(204).end();
  });

  // Outside business hours the widget offers to take an email so the business can reply.
  router.post("/conversations/:id/contact", async (req, res) => {
    const conversation = req.publicConversation!;
    if (
      !ctx.limiter.hit(`contact:${conversation.id}`, CONTACTS_PER_CHAT_PER_DAY, 24 * 60 * 60 * 1000)
    ) {
      throw new HttpError(429, "rate_limited", "We already have your details. Thank you!");
    }
    const input = contactInput.parse(req.body);
    const lead = await createLead(ctx, {
      orgId: conversation.orgId,
      botId: conversation.botId,
      conversationId: conversation.id,
      input: {
        name: input.name ?? "Website visitor",
        email: input.email,
        note: "Left an email in the chat while you were closed",
      },
    });
    res.status(201).json({ id: lead.id });
  });

  return router;
}
