// The one interface every chat model sits behind. Chat code depends on this file only,
// so switching between Gemini, Claude and Cloudflare is a config change (AI_PROVIDER).
import type { AiProviderName, MessageRole, TokenUsage } from "@support-desk/shared";

/** A retrieved piece of the business's documents, offered to the model as a source. */
export interface KnowledgeChunk {
  id: string;
  sourceId: string;
  title: string;
  content: string;
}

export interface ChatTurn {
  role: MessageRole;
  content: string;
}

/** JSON Schema object for a tool's input. Must set additionalProperties: false. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
  };
}

export interface AnswerRequest {
  /** Platform rules + bot settings. Stable per bot, so providers can cache it. */
  system: string;
  /** Earlier turns of this chat, oldest first, without the current question. */
  history: ChatTurn[];
  question: string;
  chunks: KnowledgeChunk[];
  tools?: ToolSpec[];
  /** Makes the model call this tool (one of `tools`) instead of answering in text. */
  requireTool?: string;
  maxTokens?: number;
  signal?: AbortSignal;
}

/**
 * Answers mark their sources with [n] in the text, where n is the chunk's position
 * in AnswerRequest.chunks plus one. Every provider returns the same shape.
 */
export interface Citation {
  index: number;
  chunkId: string;
  sourceId: string;
  title: string;
}

export interface ToolCall {
  name: string;
  /** Parsed but NOT validated: check it with the tool's Zod schema before acting on it. */
  input: unknown;
}

export type AnswerStopReason = "done" | "tool_call" | "max_tokens" | "refusal";

export interface AnswerResult {
  text: string;
  citations: Citation[];
  toolCalls: ToolCall[];
  stopReason: AnswerStopReason;
  usage: TokenUsage;
  provider: AiProviderName;
  model: string;
}

export type AnswerEvent = { type: "text"; text: string } | { type: "done"; result: AnswerResult };

export interface ChatProvider {
  readonly name: AiProviderName;
  readonly model: string;
  /** Streams text as it is generated, then one final "done" event. Throws on API errors. */
  streamAnswer(request: AnswerRequest): AsyncGenerator<AnswerEvent, void, undefined>;
}
