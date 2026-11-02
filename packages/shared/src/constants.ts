// Values shared by the database schema, the API and the dashboard.
// Changing a list here needs a migration when the database stores it.

export const MEMBER_ROLES = ["owner", "admin", "agent"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const SOURCE_TYPES = ["file", "text"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];
export const SOURCE_STATUSES = ["pending", "processing", "ready", "failed"] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

export const CONVERSATION_STATUSES = ["bot", "waiting_human", "human", "closed"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const MESSAGE_ROLES = ["visitor", "bot", "agent"] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

export const ANSWER_STATUSES = ["answered", "not_found", "handed_off"] as const;
export type AnswerStatus = (typeof ANSWER_STATUSES)[number];

export const LEAD_STATUSES = ["new", "contacted", "closed"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

// Both supported local embedding models output 384 numbers per chunk.
export const EMBEDDING_DIMENSIONS = 384;

// Retrieval and prompt limits from the architecture plan.
export const MAX_CHUNKS_PER_ANSWER = 6;
export const MAX_HISTORY_TURNS = 10;
export const MAX_QUESTION_CHARS = 1000;

// Uploads.
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const STORAGE_QUOTA_BYTES = 50 * 1024 * 1024;
export const UPLOAD_EXTENSIONS = [".pdf", ".docx", ".txt", ".md"] as const;

// Cost control.
export const VISITOR_MESSAGES_PER_HOUR = 20;
export const IP_MESSAGES_PER_HOUR = 60;
export const DEFAULT_DAILY_CAP = 200;
export const DEMO_DAILY_CAP = 100;
export const CAP_ALERT_RATIO = 0.8;

// Privacy.
export const DEFAULT_RETENTION_DAYS = 90;

// The widget checks for staff replies this often while a person is handling the chat.
export const WAITING_POLL_MS = 4000;
