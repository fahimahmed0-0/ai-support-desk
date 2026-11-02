import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { type AnthropicClient, createAnthropicProvider } from "../src/ai/anthropic.ts";
import { SUPPORT_TOOLS } from "../src/ai/tools.ts";
import { collect, request } from "./helpers.ts";

type Event = Record<string, unknown>;

function fakeClient(events: Event[], final: Partial<Anthropic.Message>) {
  const calls: Anthropic.MessageStreamParams[] = [];
  const client: AnthropicClient = {
    messages: {
      stream(body) {
        calls.push(body);
        return {
          async *[Symbol.asyncIterator]() {
            for (const event of events) yield event as unknown as Anthropic.MessageStreamEvent;
          },
          finalMessage: async () =>
            ({
              content: [],
              stop_reason: "end_turn",
              usage: {
                input_tokens: 120,
                output_tokens: 30,
                cache_creation_input_tokens: 0,
                cache_read_input_tokens: 900,
              },
              ...final,
            }) as Anthropic.Message,
        };
      },
    },
  };
  return { client, calls };
}

const text = (index: number, value: string): Event => ({
  type: "content_block_delta",
  index,
  delta: { type: "text_delta", text: value },
});
const cite = (index: number, searchResultIndex: number): Event => ({
  type: "content_block_delta",
  index,
  delta: {
    type: "citations_delta",
    citation: { type: "search_result_location", search_result_index: searchResultIndex },
  },
});
const stop = (index: number): Event => ({ type: "content_block_stop", index });

describe("anthropic provider", () => {
  it("sends sources as search results with citations on and caches the system prompt", async () => {
    const { client, calls } = fakeClient([], {});
    const provider = createAnthropicProvider({ model: "claude-haiku-5-5", client });
    await collect(provider.streamAnswer(request({ tools: SUPPORT_TOOLS })));

    const body = calls[0]!;
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.system).toEqual([
      { type: "text", text: "rules", cache_control: { type: "ephemeral" } },
    ]);
    const content = body.messages.at(-1)!.content as Array<{ type: string; citations?: unknown }>;
    expect(content.map((b) => b.type)).toEqual(["search_result", "search_result", "text"]);
    expect(content[0]!.citations).toEqual({ enabled: true });
    expect(body.tools?.map((t) => (t as Anthropic.Tool).name)).toEqual([
      "capture_lead",
      "request_human",
    ]);
  });

  it("turns structured citations into [n] markers after the cited text", async () => {
    const { client } = fakeClient(
      [
        text(0, "We open at 8am on Saturday"),
        cite(0, 0),
        stop(0),
        text(1, " and close at 4pm."),
        stop(1),
      ],
      {},
    );
    const { text: answer, result } = await collect(
      createAnthropicProvider({ model: "claude-haiku-5-5", client }).streamAnswer(request()),
    );
    expect(answer).toBe("We open at 8am on Saturday[1] and close at 4pm.");
    expect(result.citations).toEqual([
      { index: 1, chunkId: "c1", sourceId: "s1", title: "Opening hours" },
    ]);
    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 30, cacheReadTokens: 900 });
    expect(result.stopReason).toBe("done");
  });

  it("returns tool calls when Claude stops to use a tool", async () => {
    const { client } = fakeClient([], {
      stop_reason: "tool_use",
      content: [
        { type: "tool_use", id: "t1", name: "request_human", input: { reason: "asked" } },
      ] as Anthropic.ContentBlock[],
    });
    const { result } = await collect(
      createAnthropicProvider({ model: "claude-haiku-5-5", client }).streamAnswer(request()),
    );
    expect(result.stopReason).toBe("tool_call");
    expect(result.toolCalls).toEqual([{ name: "request_human", input: { reason: "asked" } }]);
  });

  it("drops a tool call that max_tokens cut off, and reports refusals", async () => {
    const truncated = fakeClient([], {
      stop_reason: "max_tokens",
      content: [
        { type: "tool_use", id: "t1", name: "capture_lead", input: { name: "A" } },
      ] as Anthropic.ContentBlock[],
    });
    const cut = await collect(
      createAnthropicProvider({ model: "claude-haiku-5-5", client: truncated.client }).streamAnswer(
        request(),
      ),
    );
    expect(cut.result.stopReason).toBe("max_tokens");
    expect(cut.result.toolCalls).toEqual([]);

    const refused = fakeClient([], { stop_reason: "refusal" });
    const no = await collect(
      createAnthropicProvider({ model: "claude-haiku-5-5", client: refused.client }).streamAnswer(
        request(),
      ),
    );
    expect(no.result.stopReason).toBe("refusal");
  });
});

describe("anthropic adapter: required tools", () => {
  it("forces one tool when the request requires it", async () => {
    const { client, calls } = fakeClient([], {});
    const provider = createAnthropicProvider({ model: "claude-haiku-5-5", client });
    await collect(
      provider.streamAnswer(request({ tools: SUPPORT_TOOLS, requireTool: "capture_lead" })),
    );
    expect(calls[0]!.tool_choice).toEqual({ type: "tool", name: "capture_lead" });
    await collect(provider.streamAnswer(request({ tools: SUPPORT_TOOLS })));
    expect(calls[1]!.tool_choice).toBeUndefined();
  });
});
