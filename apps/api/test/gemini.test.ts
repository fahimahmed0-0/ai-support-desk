import {
  FinishReason,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from "@google/genai";
import { describe, expect, it } from "vitest";
import { createGeminiProvider, type GeminiClient } from "../src/ai/gemini.ts";
import { SUPPORT_TOOLS } from "../src/ai/tools.ts";
import { collect, request } from "./helpers.ts";

function fakeClient(chunks: Array<Partial<GenerateContentResponse>>) {
  const calls: GenerateContentParameters[] = [];
  const client: GeminiClient = {
    models: {
      async generateContentStream(params) {
        calls.push(params);
        return (async function* () {
          for (const chunk of chunks) yield chunk as GenerateContentResponse;
        })();
      },
    },
  };
  return { client, calls };
}

describe("gemini provider", () => {
  it("streams text, skips thoughts and reads [n] citations", async () => {
    const { client, calls } = fakeClient([
      {
        candidates: [
          {
            content: { parts: [{ text: "planning", thought: true }, { text: "We open at 8am " }] },
          },
        ],
      },
      {
        candidates: [
          { content: { parts: [{ text: "on Saturday [1]." }] }, finishReason: FinishReason.STOP },
        ],
        usageMetadata: {
          promptTokenCount: 300,
          cachedContentTokenCount: 100,
          candidatesTokenCount: 12,
          thoughtsTokenCount: 8,
        },
      },
    ]);
    const { text, result } = await collect(
      createGeminiProvider({ model: "gemini-3.8-flash", client }).streamAnswer(request()),
    );
    expect(text).toBe("We open at 8am on Saturday [1].");
    expect(result.citations.map((c) => c.chunkId)).toEqual(["c1"]);
    expect(result.usage).toEqual({ inputTokens: 200, outputTokens: 20, cacheReadTokens: 100 });
    expect(result.stopReason).toBe("done");

    const prompt = calls[0]!.contents as Array<{ parts: Array<{ text: string }> }>;
    expect(prompt.at(-1)!.parts[0]!.text).toContain("[1] Opening hours");
  });

  it("reports function calls as tool calls", async () => {
    const { client } = fakeClient([
      {
        candidates: [
          {
            content: {
              parts: [
                { functionCall: { name: "request_human", args: { reason: "asked for a person" } } },
              ],
            },
            finishReason: FinishReason.STOP,
          },
        ],
      },
    ]);
    const { result } = await collect(
      createGeminiProvider({ model: "gemini-3.8-flash", client }).streamAnswer(request()),
    );
    expect(result.stopReason).toBe("tool_call");
    expect(result.toolCalls).toEqual([
      { name: "request_human", input: { reason: "asked for a person" } },
    ]);
  });

  it("treats safety stops and blocked prompts as refusals", async () => {
    const safety = fakeClient([{ candidates: [{ finishReason: FinishReason.SAFETY }] }]);
    expect(
      (
        await collect(
          createGeminiProvider({ model: "m", client: safety.client }).streamAnswer(request()),
        )
      ).result.stopReason,
    ).toBe("refusal");
    const blocked = fakeClient([{ promptFeedback: { blockReason: "SAFETY" as never } }]);
    expect(
      (
        await collect(
          createGeminiProvider({ model: "m", client: blocked.client }).streamAnswer(request()),
        )
      ).result.stopReason,
    ).toBe("refusal");
  });
});

describe("gemini adapter: required tools", () => {
  it("forces one tool when the request requires it", async () => {
    const { client, calls } = fakeClient([]);
    const provider = createGeminiProvider({ model: "gemini-3.5-flash-lite", client });
    await collect(
      provider.streamAnswer(request({ tools: SUPPORT_TOOLS, requireTool: "capture_lead" })),
    );
    expect(calls[0]!.config?.toolConfig).toEqual({
      functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["capture_lead"] },
    });

    await collect(provider.streamAnswer(request({ tools: SUPPORT_TOOLS })));
    expect(calls[1]!.config?.toolConfig).toBeUndefined();
  });
});
