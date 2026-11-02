// Request schemas (checked on the server, reused by the dashboard's forms) and the shapes
// the API returns. One file, so the two sides cannot drift apart.
import { z } from "zod";
import { WEEKDAYS } from "./business-hours.ts";
import {
  type AnswerStatus,
  type ConversationStatus,
  LEAD_STATUSES,
  type LeadStatus,
  MAX_QUESTION_CHARS,
  type MemberRole,
  type MessageRole,
  type SourceStatus,
  type SourceType,
} from "./constants.ts";

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:MM");

export const businessHoursInput = z.object({
  timezone: z.string().refine((tz) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "unknown time zone"),
  days: z.partialRecord(z.enum(WEEKDAYS), z.object({ open: hhmm, close: hhmm })),
});

/** "https://shop.example.com/path" → "https://shop.example.com". */
export const originInput = z
  .string()
  .trim()
  .transform((value, ctx) => {
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
      return url.origin;
    } catch {
      ctx.addIssue({ code: "custom", message: `"${value}" is not a website address` });
      return z.NEVER;
    }
  });

export const botUpdateInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    welcomeMessage: z.string().trim().min(1).max(300),
    tone: z.string().trim().min(1).max(200),
    brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a colour like #2563eb"),
    model: z.string().trim().max(100).nullable(),
    language: z.string().trim().min(2).max(35),
    businessHours: businessHoursInput.nullable(),
    allowedOrigins: z.array(originInput).max(20),
    dailyMessageCap: z.number().int().min(1).max(100_000),
    isLive: z.boolean(),
    retentionDays: z.number().int().min(1).max(3650),
    // Shown to every visitor, so kept short and plain; the widget renders them as text.
    starterQuestions: z.array(z.string().trim().min(1).max(80)).max(3),
    launcherLabel: z.string().trim().min(1).max(40),
  })
  .partial();
export type BotUpdateInput = z.input<typeof botUpdateInput>;

export const textSourceInput = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(100_000),
});

export const searchTestInput = z.object({
  question: z.string().trim().min(1).max(MAX_QUESTION_CHARS),
});

export const chatMessageInput = z.object({
  message: z.string().trim().min(1, "type a message").max(MAX_QUESTION_CHARS),
});

export const testChatInput = chatMessageInput.extend({ conversationId: z.uuid().optional() });

export const staffReplyInput = z.object({ message: z.string().trim().min(1).max(4000) });

export const leadUpdateInput = z.object({ status: z.enum(LEAD_STATUSES) });

export const startConversationInput = z.object({
  visitorId: z.string().trim().min(8).max(100),
  pageUrl: z.string().max(2000).optional(),
  turnstileToken: z.string().max(4096).optional(),
});

export const ratingInput = z.object({ rating: z.union([z.literal(1), z.literal(-1)]) });

/** The visitor's email, left when the team is offline. */
export const contactInput = z.object({
  email: z.email().max(320),
  name: z.string().trim().min(1).max(200).optional(),
});

export const dateRangeQuery = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

// ---- Response shapes ----

export interface Paged<T> {
  items: T[];
  nextCursor: string | null;
}

export interface BotDto {
  id: string;
  name: string;
  welcomeMessage: string;
  tone: string;
  brandColor: string;
  model: string | null;
  language: string;
  businessHours: z.infer<typeof businessHoursInput> | null;
  publicKey: string;
  allowedOrigins: string[];
  dailyMessageCap: number;
  isLive: boolean;
  retentionDays: number;
  starterQuestions: string[];
  launcherLabel: string;
}

export interface MeDto {
  user: { id: string; name: string; email: string };
  business: { id: string; name: string; slug: string; isDemo: boolean } | null;
  role: MemberRole | null;
  businesses: Array<{ id: string; name: string; role: MemberRole }>;
}

export interface SourceDto {
  id: string;
  type: SourceType;
  title: string;
  mime: string | null;
  sizeBytes: number | null;
  status: SourceStatus;
  error: string | null;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CitationDto {
  index: number;
  chunkId: string;
  sourceId: string;
  title: string;
}

export interface MessageDto {
  id: string;
  role: MessageRole;
  content: string;
  citations: CitationDto[];
  answerStatus: AnswerStatus | null;
  incomplete: boolean;
  /** The visitor's thumbs up (1) or down (-1) on this answer. */
  rating: number | null;
  createdAt: string;
}

export interface ConversationSummaryDto {
  id: string;
  visitorId: string;
  status: ConversationStatus;
  pageUrl: string | null;
  startedAt: string;
  lastMessageAt: string;
  rating: number | null;
  lastMessage: string | null;
}

export interface ConversationDto extends ConversationSummaryDto {
  messages: MessageDto[];
  /** Leads this chat produced, for the inbox's details panel. */
  leads: LeadDto[];
  /** How many chats this visitor has had with the business, this one included. */
  visitorChats: number;
}

export interface OverviewDto {
  chatsToday: number;
  assistantOnlyToday: number;
  answeredRate7d: number | null;
  notFound7d: number;
  waiting: { count: number; longestWaitMinutes: number | null; oldestId: string | null };
  newLeads7d: number;
  totalLeads: number;
  failedSources: Array<{ id: string; title: string; error: string | null }>;
  unanswered7d: { count: number; top: QuestionGroupDto | null };
  topQuestions7d: QuestionGroupDto[];
  today: {
    answers: number;
    cap: number;
    /** Owners only; null for everyone else. */
    estimatedCostUsd: number | null;
    medianFirstWordsMs: number | null;
  };
  model: string;
  isLive: boolean;
  hasSources: boolean;
}

export interface LeadDto {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  preferredTime: string | null;
  note: string | null;
  status: LeadStatus;
  conversationId: string | null;
  createdAt: string;
}

export interface SearchHitDto {
  chunkId: string;
  sourceId: string;
  title: string;
  content: string;
  similarity: number;
  score: number;
}

export interface QuestionGroupDto {
  count: number;
  example: string;
  examples: string[];
}

export interface SummaryReportDto {
  from: string;
  to: string;
  conversations: number;
  questions: number;
  answered: number;
  notFound: number;
  handedOff: number;
  leads: number;
  ratingsUp: number;
  ratingsDown: number;
  topQuestions: QuestionGroupDto[];
}

export interface UsageDto {
  dailyCap: number;
  today: { messages: number; estimatedCostUsd: number };
  days: Array<{
    date: string;
    messages: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }>;
  totals: { messages: number; inputTokens: number; outputTokens: number; estimatedCostUsd: number };
}

export interface WidgetConfigDto {
  name: string;
  welcomeMessage: string;
  brandColor: string;
  /** White or near-black, whichever is readable on the brand colour. */
  brandTextColor: string;
  launcherLabel: string;
  starterQuestions: string[];
  isOpenNow: boolean;
  hoursText: string | null;
  /** How long chats are kept, for the widget's privacy notice. */
  retentionDays: number;
  /** Set when spam protection is on: the widget must pass Turnstile before starting a chat. */
  turnstileSiteKey: string | null;
}

/** Events in the answer stream (Server-Sent Events, one JSON object per `data:` line). */
export type ChatStreamEvent =
  | { type: "visitor_message"; message: MessageDto }
  | { type: "token"; text: string }
  | {
      type: "done";
      message: MessageDto | null;
      conversationStatus: ConversationStatus;
      suggestHuman: boolean;
    }
  | { type: "error"; code: string; message: string };
