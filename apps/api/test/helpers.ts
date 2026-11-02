import type {
  AnswerEvent,
  AnswerRequest,
  AnswerResult,
  ChatProvider,
  KnowledgeChunk,
} from "../src/ai/provider.ts";

export const CHUNKS: KnowledgeChunk[] = [
  { id: "c1", sourceId: "s1", title: "Opening hours", content: "Open Saturday 8am to 4pm." },
  { id: "c2", sourceId: "s1", title: "Delivery", content: "Delivery costs $5." },
];

export function request(overrides: Partial<AnswerRequest> = {}): AnswerRequest {
  return {
    system: "rules",
    history: [],
    question: "When do you open?",
    chunks: CHUNKS,
    ...overrides,
  };
}

export async function collect(stream: AsyncIterable<AnswerEvent>) {
  let text = "";
  let result: AnswerResult | undefined;
  for await (const event of stream) {
    if (event.type === "text") text += event.text;
    else result = event.result;
  }
  return { text, result: result! };
}

/** A provider that runs a scripted list of behaviours, one per call. */
export function scriptedProvider(
  name: ChatProvider["name"],
  script: Array<"ok" | Error | { textThenError: Error }>,
): ChatProvider & { calls: number } {
  const provider = {
    name,
    model: `${name}-model`,
    calls: 0,
    async *streamAnswer(): AsyncGenerator<AnswerEvent, void, undefined> {
      const step = script[provider.calls++];
      if (step instanceof Error) throw step;
      if (step && step !== "ok") {
        yield { type: "text", text: "partial" };
        throw step.textThenError;
      }
      yield { type: "text", text: `answer from ${name}` };
      yield {
        type: "done",
        result: {
          text: `answer from ${name}`,
          citations: [],
          toolCalls: [],
          stopReason: "done",
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 },
          provider: name,
          model: `${name}-model`,
        },
      };
    },
  };
  return provider;
}
