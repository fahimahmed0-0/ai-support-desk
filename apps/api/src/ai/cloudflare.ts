// Cloudflare Workers AI adapter, used as the backup model (10,000 free Neurons a day).
// It answers and cites by number but does not use tools, so during a fallback the bot
// cannot save leads or hand off on its own; the widget still offers the contact form.
import {
  formatNumberedSources,
  NUMBERED_CITATION_RULES,
  parseNumberedCitations,
  trimLeadingNonVisitorTurns,
} from "./prompt.ts";
import type { AnswerEvent, AnswerRequest, ChatProvider } from "./provider.ts";
import { ProviderHttpError } from "./resilience.ts";

const DEFAULT_MAX_TOKENS = 1500;

export interface CloudflareProviderOptions {
  model: string;
  accountId: string;
  apiToken: string;
  fetch?: typeof fetch;
}

interface StreamChunk {
  response?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** Yields the payload of each `data:` line of a server-sent event stream. */
export async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const bytes of body) {
    buffer += decoder.decode(bytes, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line.startsWith("data:")) yield line.slice(5).trim();
    }
  }
  const last = buffer.trim();
  if (last.startsWith("data:")) yield last.slice(5).trim();
}

/**
 * Removes <think>…</think> reasoning that some open models (such as Qwen3) stream as
 * plain text, so visitors never see it. Tags may be split across chunks.
 */
export class ThinkFilter {
  private inThink = false;
  private pending = "";

  push(input: string): string {
    let text = this.pending + input;
    this.pending = "";
    let out = "";
    while (text.length > 0) {
      const tag = this.inThink ? "</think>" : "<think>";
      const at = text.indexOf(tag);
      if (at !== -1) {
        if (!this.inThink) out += text.slice(0, at);
        text = text.slice(at + tag.length);
        this.inThink = !this.inThink;
        continue;
      }
      // Hold back a possible partial tag at the end until the next chunk arrives.
      let keep = 0;
      for (let n = Math.min(tag.length - 1, text.length); n > 0; n--) {
        if (tag.startsWith(text.slice(-n))) {
          keep = n;
          break;
        }
      }
      if (!this.inThink) out += text.slice(0, text.length - keep);
      this.pending = text.slice(text.length - keep);
      break;
    }
    return out;
  }

  flush(): string {
    const rest = this.inThink ? "" : this.pending;
    this.pending = "";
    return rest;
  }
}

export function createCloudflareProvider(options: CloudflareProviderOptions): ChatProvider {
  const fetchFn = options.fetch ?? fetch;
  const model = options.model;
  const url = `https://api.cloudflare.com/client/v4/accounts/${options.accountId}/ai/run/${model}`;

  return {
    name: "cloudflare",
    model,
    async *streamAnswer(request: AnswerRequest): AsyncGenerator<AnswerEvent, void, undefined> {
      const messages = [
        { role: "system", content: `${request.system}\n${NUMBERED_CITATION_RULES}` },
        ...trimLeadingNonVisitorTurns(request.history).map((turn) => ({
          role: turn.role === "visitor" ? "user" : "assistant",
          content: turn.content,
        })),
        {
          role: "user",
          content: `Sources:\n${formatNumberedSources(request.chunks)}\n\nVisitor question:\n${request.question}`,
        },
      ];

      const response = await fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${options.apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messages,
          stream: true,
          max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
        }),
        ...(request.signal ? { signal: request.signal } : {}),
      });
      if (!response.ok || !response.body) {
        throw new ProviderHttpError("cloudflare", response.status, await response.text());
      }

      const filter = new ThinkFilter();
      let text = "";
      let promptTokens = 0;
      let completionTokens = 0;

      for await (const data of readSseData(response.body)) {
        if (data === "[DONE]") break;
        const chunk = JSON.parse(data) as StreamChunk;
        if (chunk.response) {
          const visible = filter.push(chunk.response);
          if (visible) {
            text += visible;
            yield { type: "text", text: visible };
          }
        }
        if (chunk.usage) {
          promptTokens = chunk.usage.prompt_tokens ?? promptTokens;
          completionTokens = chunk.usage.completion_tokens ?? completionTokens;
        }
      }
      const rest = filter.flush();
      if (rest) {
        text += rest;
        yield { type: "text", text: rest };
      }

      yield {
        type: "done",
        result: {
          text,
          citations: parseNumberedCitations(text, request.chunks),
          toolCalls: [],
          stopReason: "done",
          usage: { inputTokens: promptTokens, outputTokens: completionTokens, cacheReadTokens: 0 },
          provider: "cloudflare",
          model,
        },
      };
    },
  };
}
