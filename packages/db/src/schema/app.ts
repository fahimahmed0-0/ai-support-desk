// Business data. Every table carries org_id, and every query must filter by it.
import {
  ANSWER_STATUSES,
  type BusinessHours,
  CONVERSATION_STATUSES,
  DEFAULT_DAILY_CAP,
  DEFAULT_RETENTION_DAYS,
  EMBEDDING_DIMENSIONS,
  LEAD_STATUSES,
  MESSAGE_ROLES,
  SOURCE_STATUSES,
  SOURCE_TYPES,
} from "@support-desk/shared";
import { type SQL, sql } from "drizzle-orm";
import {
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const orgId = () =>
  uuid("org_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });

const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

export const sourceType = pgEnum("source_type", SOURCE_TYPES);
export const sourceStatus = pgEnum("source_status", SOURCE_STATUSES);
export const conversationStatus = pgEnum("conversation_status", CONVERSATION_STATUSES);
export const messageRole = pgEnum("message_role", MESSAGE_ROLES);
export const answerStatus = pgEnum("answer_status", ANSWER_STATUSES);
export const leadStatus = pgEnum("lead_status", LEAD_STATUSES);

export interface StoredCitation {
  index: number;
  chunkId: string;
  sourceId: string;
  title: string;
}

export const bot = pgTable(
  "bot",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text("name").notNull(),
    welcomeMessage: text("welcome_message").notNull().default("Hi! How can I help you today?"),
    tone: text("tone").notNull().default("friendly"),
    brandColor: text("brand_color").notNull().default("#2563eb"),
    // Null means the platform default model (AI_MODEL / the provider default).
    model: text("model"),
    language: text("language").notNull().default("en"),
    businessHours: jsonb("business_hours").$type<BusinessHours>(),
    publicKey: text("public_key").notNull().unique(),
    allowedOrigins: text("allowed_origins")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    dailyMessageCap: integer("daily_message_cap").notNull().default(DEFAULT_DAILY_CAP),
    isLive: boolean("is_live").notNull().default(false),
    // Up to 3 questions shown as buttons when a visitor opens the chat.
    starterQuestions: text("starter_questions")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // The words on the closed chat bubble.
    launcherLabel: text("launcher_label").notNull().default("Chat with us"),
    // Conversations older than this are deleted by the nightly retention job.
    retentionDays: integer("retention_days").notNull().default(DEFAULT_RETENTION_DAYS),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("bot_org_id_idx").on(t.orgId)],
);

export const source = pgTable(
  "source",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    botId: uuid("bot_id")
      .notNull()
      .references(() => bot.id, { onDelete: "cascade" }),
    type: sourceType("type").notNull(),
    title: text("title").notNull(),
    // Set for uploaded files; typed FAQs keep their text in `content` instead.
    storageKey: text("storage_key"),
    content: text("content"),
    mime: text("mime"),
    sizeBytes: integer("size_bytes"),
    checksum: text("checksum"),
    status: sourceStatus("status").notNull().default("pending"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("source_org_bot_idx").on(t.orgId, t.botId)],
);

export const chunk = pgTable(
  "chunk",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    botId: uuid("bot_id")
      .notNull()
      .references(() => bot.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => source.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    content: text("content").notNull(),
    tokenCount: integer("token_count").notNull(),
    // Null until the ingestion job has embedded the chunk.
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    embeddingModel: text("embedding_model"),
    // 'simple' keeps keyword search language-neutral, since bots answer in many languages.
    tsv: tsvector("tsv").generatedAlwaysAs((): SQL => sql`to_tsvector('simple', ${chunk.content})`),
    createdAt: createdAt(),
  },
  (t) => [
    index("chunk_org_bot_idx").on(t.orgId, t.botId),
    index("chunk_source_id_idx").on(t.sourceId),
    index("chunk_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
    index("chunk_tsv_idx").using("gin", t.tsv),
  ],
);

export const conversation = pgTable(
  "conversation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    botId: uuid("bot_id")
      .notNull()
      .references(() => bot.id, { onDelete: "cascade" }),
    visitorId: text("visitor_id").notNull(),
    // Dashboard test chats: kept out of the inbox and reports.
    isTest: boolean("is_test").notNull().default(false),
    status: conversationStatus("status").notNull().default("bot"),
    pageUrl: text("page_url"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
    rating: smallint("rating"),
  },
  (t) => [
    index("conversation_org_bot_idx").on(t.orgId, t.botId),
    index("conversation_org_list_idx").on(t.orgId, t.isTest, t.lastMessageAt, t.id),
  ],
);

export const message = pgTable(
  "message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    role: messageRole("role").notNull(),
    content: text("content").notNull(),
    citations: jsonb("citations").$type<StoredCitation[]>().notNull().default([]),
    // On bot replies, and copied onto the visitor question it answers (for the reports).
    answerStatus: answerStatus("answer_status"),
    // Filled on bot messages only.
    model: text("model"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    cacheReadTokens: integer("cache_read_tokens"),
    latencyMs: integer("latency_ms"),
    // The visitor's thumbs up (1) or down (-1) on a bot answer.
    rating: smallint("rating"),
    // True when the answer stream broke off; content holds what was sent.
    incomplete: boolean("incomplete").notNull().default(false),
    // Visitor questions only: groups similar questions in the reports.
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    createdAt: createdAt(),
  },
  (t) => [
    index("message_conversation_created_idx").on(t.conversationId, t.createdAt),
    index("message_org_created_idx").on(t.orgId, t.createdAt),
  ],
);

export const lead = pgTable(
  "lead",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    botId: uuid("bot_id")
      .notNull()
      .references(() => bot.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").references(() => conversation.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    phone: text("phone"),
    email: text("email"),
    preferredTime: text("preferred_time"),
    note: text("note"),
    status: leadStatus("status").notNull().default("new"),
    createdAt: createdAt(),
  },
  (t) => [index("lead_org_bot_idx").on(t.orgId, t.botId)],
);

export const usageDaily = pgTable(
  "usage_daily",
  {
    orgId: orgId(),
    date: date("date", { mode: "string" }).notNull(),
    messages: integer("messages").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    estimatedCostUsd: numeric("estimated_cost_usd", { precision: 12, scale: 6 })
      .notNull()
      .default("0"),
  },
  // The primary key doubles as the unique (org_id, date) the daily upsert targets.
  (t) => [primaryKey({ columns: [t.orgId, t.date] })],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    actorUserId: uuid("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_org_created_idx").on(t.orgId, t.createdAt)],
);
