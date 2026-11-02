// Claude adapter. Sources go in as search_result blocks, so Claude returns structured
// citations; we turn those into the same [n] markers the other providers write.
import Anthropic from "@anthropic-ai/sdk";
import { toCitation, trimLeadingNonVisitorTurns } from "./prompt.ts";
import type {
  AnswerEvent,
  AnswerRequest,
  AnswerStopReason,
  ChatProvider,
  ToolCall,
  ToolSpec,
} from "./provider.ts";

// Includes any thinking tokens. The prompt keeps visible answers to a few sentences.
const DEFAULT_MAX_TOKENS = 4000;

type MessageStream = AsyncIterable<Anthropic.MessageStreamEvent> & {
  finalMessage(): Promise<Anthropic.Message>;
};

/** The part of the SDK client this adapter uses, so tests can pass a fake. */
export interface AnthropicClient {
  messages: {
    stream(body: Anthropic.MessageStreamParams, options?: { signal?: AbortSignal }): MessageStream;
  };
}

export interface AnthropicProviderOptions {
  model: string;
  apiKey?: string;
  client?: AnthropicClient;
}

function toTool(spec: ToolSpec): Anthropic.Tool {
  return {
    name: spec.name,
    description: spec.description,
    input_schema: spec.parameters,
    // Streams tool input as it is generated. The input is then unvalidated, which is
    // fine: the chat service checks every tool call with Zod before acting on it.
    eager_input_streaming: true,
  };
}

function buildMessages(request: AnswerRequest): Anthropic.MessageParam[] {
  const history: Anthropic.MessageParam[] = trimLeadingNonVisitorTurns(request.history).map(
    (turn) => ({
      role: turn.role === "visitor" ? "user" : "assistant",
      content: turn.content,
    }),
  );
  const sources: Anthropic.ContentBlockParam[] = request.chunks.map((chunk) => ({
    type: "search_result",
    source: chunk.id,
    title: chunk.title,
    content: [{ type: "text", text: chunk.content }],
    citations: { enabled: true },
  }));
  const question: Anthropic.TextBlockParam = {
    type: "text",
    text:
      request.chunks.length === 0
        ? `No sources were found for this question.\n\n${request.question}`
        : request.question,
  };
  return [...history, { role: "user", content: [...sources, question] }];
}

function mapStopReason(
  reason: Anthropic.StopReason | null,
  hasToolCalls: boolean,
): AnswerStopReason {
  switch (reason) {
    case "refusal":
      return "refusal";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "max_tokens";
    case "tool_use":
      return hasToolCalls ? "tool_call" : "done";
    default:
      return "done";
  }
}

export function createAnthropicProvider(options: AnthropicProviderOptions): ChatProvider {
  // The SDK retries 408/409/429/5xx and connection errors twice by default.
  const client: AnthropicClient = options.client ?? new Anthropic({ apiKey: options.apiKey });
  const model = options.model;

  return {
    name: "anthropic",
    model,
    async *streamAnswer(request): AsyncGenerator<AnswerEvent, void, undefined> {
      const stream = client.messages.stream(
        {
          model,
          max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
          // Platform rules + bot settings rarely change, so cache them.
          system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
          output_config: { effort: "low" },
          ...(request.tools?.length ? { tools: request.tools.map(toTool) } : {}),
          ...(request.tools?.length && request.requireTool
            ? { tool_choice: { type: "tool" as const, name: request.requireTool } }
            : {}),
          messages: buildMessages(request),
        },
        { signal: request.signal },
      );

      // Which search results each text block cites, keyed by content block index.
      const citedByBlock = new Map<number, Set<number>>();
      const allCited = new Set<number>();
      let text = "";

      for await (const event of stream) {
        if (event.type === "content_block_delta") {
          if (event.delta.type === "text_delta") {
            text += event.delta.text;
            yield { type: "text", text: event.delta.text };
          } else if (
            event.delta.type === "citations_delta" &&
            event.delta.citation.type === "search_result_location"
          ) {
            const cited = citedByBlock.get(event.index) ?? new Set<number>();
            cited.add(event.delta.citation.search_result_index);
            citedByBlock.set(event.index, cited);
          }
        } else if (event.type === "content_block_stop") {
          const cited = citedByBlock.get(event.index);
          if (cited?.size) {
            const marker = [...cited]
              .sort((a, b) => a - b)
              .map((i) => `[${i + 1}]`)
              .join("");
            for (const i of cited) allCited.add(i);
            text += marker;
            yield { type: "text", text: marker };
          }
        }
      }

      const final = await stream.finalMessage();
      // A tool input cut off by max_tokens or a refusal must never run.
      const toolCalls: ToolCall[] =
        final.stop_reason === "tool_use"
          ? final.content
              .filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use")
              .map((block) => ({ name: block.name, input: block.input }))
          : [];

      yield {
        type: "done",
        result: {
          text,
          citations: [...allCited]
            .filter((i) => i < request.chunks.length)
            .sort((a, b) => a - b)
            .map((i) => toCitation(i + 1, request.chunks[i]!)),
          toolCalls,
          stopReason: mapStopReason(final.stop_reason, toolCalls.length > 0),
          usage: {
            inputTokens: final.usage.input_tokens + (final.usage.cache_creation_input_tokens ?? 0),
            outputTokens: final.usage.output_tokens,
            cacheReadTokens: final.usage.cache_read_input_tokens ?? 0,
          },
          provider: "anthropic",
          model,
        },
      };
    },
  };
}
