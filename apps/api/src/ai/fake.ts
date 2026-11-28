// An offline stand-in model for tests, end-to-end runs and working without API keys.
// It quotes the best source, and calls the tools on obvious requests. Refused in production.
import { CONTACT_EMAIL_RE, CONTACT_PHONE_RE } from "../services/chat.ts";
import type { AnswerEvent, AnswerRequest, ChatProvider, ToolCall } from "./provider.ts";
import { toCitation } from "./prompt.ts";

function pickToolCall(request: AnswerRequest): ToolCall | null {
  const q = request.question;
  const toolNames = new Set(request.tools?.map((t) => t.name));
  if (toolNames.has("request_human") && /\b(human|person|someone|staff|agent)\b/i.test(q)) {
    return { name: "request_human", input: { reason: "The visitor asked for a person" } };
  }
  const email = q.match(CONTACT_EMAIL_RE)?.[0];
  const phone = q.match(CONTACT_PHONE_RE)?.[0]?.trim();
  if (toolNames.has("capture_lead") && (email || phone)) {
    const name = q.match(/my name is ([\p{L}' -]{2,40}?)(?:[,.]|$| and )/iu)?.[1]?.trim();
    return {
      name: "capture_lead",
      input: { name: name ?? "Website visitor", email, phone, note: q.slice(0, 300) },
    };
  }
  return null;
}

export function createFakeProvider(model = "fake-echo"): ChatProvider {
  return {
    name: "fake",
    model,
    async *streamAnswer(request): AsyncGenerator<AnswerEvent, void, undefined> {
      const toolCall = pickToolCall(request);
      const best = request.chunks[0];
      const text = toolCall
        ? ""
        : best
          ? `${best.content.split(/(?<=[.!?])\s/)[0]!.trim()} [1]`
          : "I'm not sure about that. Would you like me to connect you with a person?";
      for (const word of text.split(/(?<= )/)) yield { type: "text", text: word };
      yield {
        type: "done",
        result: {
          text,
          citations: !toolCall && best ? [toCitation(1, best)] : [],
          toolCalls: toolCall ? [toolCall] : [],
          stopReason: toolCall ? "tool_call" : "done",
          usage: {
            inputTokens: Math.ceil((request.system.length + request.question.length) / 4),
            outputTokens: Math.ceil(text.length / 4),
            cacheReadTokens: 0,
          },
          provider: "fake",
          model,
        },
      };
    },
  };
}
