import { describe, expect, it } from "vitest";
import { createCloudflareProvider, ThinkFilter } from "../src/ai/cloudflare.ts";
import { ProviderHttpError } from "../src/ai/resilience.ts";
import { collect, request } from "./helpers.ts";

function sseResponse(lines: string[], status = 200): Response {
  const encoder = new TextEncoder();
  // Split mid-line on purpose to check the parser buffers partial lines.
  const raw = lines.map((line) => `data: ${line}\n\n`).join("");
  const parts = [raw.slice(0, 17), raw.slice(17)];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { "Content-Type": "text/event-stream" } });
}

describe("cloudflare provider", () => {
  it("streams the answer, hides <think> reasoning and reads usage", async () => {
    const fetch = async () =>
      sseResponse([
        JSON.stringify({ response: "<think>The visitor" }),
        JSON.stringify({ response: " wants hours</think>We open " }),
        JSON.stringify({ response: "at 8am [1]." }),
        JSON.stringify({ response: "", usage: { prompt_tokens: 210, completion_tokens: 15 } }),
        "[DONE]",
      ]);
    const provider = createCloudflareProvider({
      model: "@cf/qwen/qwen3-30b-a3b-fp8",
      accountId: "a",
      apiToken: "t",
      fetch,
    });
    const { text, result } = await collect(provider.streamAnswer(request()));
    expect(text).toBe("We open at 8am [1].");
    expect(result.citations.map((c) => c.chunkId)).toEqual(["c1"]);
    expect(result.usage).toEqual({ inputTokens: 210, outputTokens: 15, cacheReadTokens: 0 });
  });

  it("throws ProviderHttpError with the status so 429s can be retried", async () => {
    const fetch = async () => new Response("rate limited", { status: 429 });
    const provider = createCloudflareProvider({ model: "m", accountId: "a", apiToken: "t", fetch });
    await expect(collect(provider.streamAnswer(request()))).rejects.toMatchObject({ status: 429 });
    await expect(collect(provider.streamAnswer(request()))).rejects.toBeInstanceOf(
      ProviderHttpError,
    );
  });
});

describe("ThinkFilter", () => {
  it("handles tags split across chunks", () => {
    const filter = new ThinkFilter();
    const out =
      ["Hi <th", "ink>secret</thi", "nk> there <", "b>"].map((s) => filter.push(s)).join("") +
      filter.flush();
    expect(out).toBe("Hi  there <b>");
  });
});
