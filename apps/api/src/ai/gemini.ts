// Gemini adapter. Gemini has no built-in citations here, so sources are numbered in the
// prompt and the model cites them as [n].
import {
  type Content,
  FinishReason,
  FunctionCallingConfigMode,
  type GenerateContentParameters,
  type GenerateContentResponse,
  GoogleGenAI,
  ThinkingLevel,
} from "@google/genai";
import {
  formatNumberedSources,
  NUMBERED_CITATION_RULES,
  parseNumberedCitations,
  trimLeadingNonVisitorTurns,
} from "./prompt.ts";
import type {
  AnswerEvent,
  AnswerRequest,
  AnswerStopReason,
  ChatProvider,
  ToolCall,
} from "./provider.ts";

const DEFAULT_MAX_TOKENS = 4000;

const REFUSAL_REASONS = new Set<FinishReason>([
  FinishReason.SAFETY,
  FinishReason.RECITATION,
  FinishReason.BLOCKLIST,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII,
]);

/** The part of the SDK client this adapter uses, so tests can pass a fake. */
export interface GeminiClient {
  models: {
    generateContentStream(
      params: GenerateContentParameters,
    ): Promise<AsyncGenerator<GenerateContentResponse>>;
  };
}

export interface GeminiProviderOptions {
  model: string;
  apiKey?: string;
  client?: GeminiClient;
}

function buildContents(request: AnswerRequest): Content[] {
  const history: Content[] = trimLeadingNonVisitorTurns(request.history).map((turn) => ({
    role: turn.role === "visitor" ? "user" : "model",
    parts: [{ text: turn.content }],
  }));
  const prompt = `Sources:\n${formatNumberedSources(request.chunks)}\n\nVisitor question:\n${request.question}`;
  return [...history, { role: "user", parts: [{ text: prompt }] }];
}

function mapStopReason(
  reason: FinishReason | undefined,
  blocked: boolean,
  hasToolCalls: boolean,
): AnswerStopReason {
  if (blocked || (reason && REFUSAL_REASONS.has(reason))) return "refusal";
  if (reason === FinishReason.MAX_TOKENS) return "max_tokens";
  return hasToolCalls ? "tool_call" : "done";
}

export function createGeminiProvider(options: GeminiProviderOptions): ChatProvider {
  const client: GeminiClient = options.client ?? new GoogleGenAI({ apiKey: options.apiKey });
  const model = options.model;

  return {
    name: "gemini",
    model,
    async *streamAnswer(request): AsyncGenerator<AnswerEvent, void, undefined> {
      const stream = await client.models.generateContentStream({
        model,
        contents: buildContents(request),
        config: {
          systemInstruction: `${request.system}\n${NUMBERED_CITATION_RULES}`,
          maxOutputTokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
          // Low thinking keeps the first words fast enough for live chat.
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          ...(request.tools?.length
            ? {
                tools: [
                  {
                    functionDeclarations: request.tools.map((tool) => ({
                      name: tool.name,
                      description: tool.description,
                      parametersJsonSchema: tool.parameters,
                    })),
                  },
                ],
                ...(request.requireTool
                  ? {
                      toolConfig: {
                        functionCallingConfig: {
                          mode: FunctionCallingConfigMode.ANY,
                          allowedFunctionNames: [request.requireTool],
                        },
                      },
                    }
                  : {}),
              }
            : {}),
          ...(request.signal ? { abortSignal: request.signal } : {}),
        },
      });

      let text = "";
      const toolCalls: ToolCall[] = [];
      let finishReason: FinishReason | undefined;
      let blocked = false;
      let usage: GenerateContentResponse["usageMetadata"];

      for await (const chunk of stream) {
        const candidate = chunk.candidates?.[0];
        for (const part of candidate?.content?.parts ?? []) {
          if (part.thought) continue;
          if (part.text) {
            text += part.text;
            yield { type: "text", text: part.text };
          }
          if (part.functionCall?.name) {
            toolCalls.push({ name: part.functionCall.name, input: part.functionCall.args ?? {} });
          }
        }
        if (candidate?.finishReason) finishReason = candidate.finishReason;
        if (chunk.promptFeedback?.blockReason) blocked = true;
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
      }

      const stopReason = mapStopReason(finishReason, blocked, toolCalls.length > 0);
      const promptTokens = usage?.promptTokenCount ?? 0;
      const cachedTokens = usage?.cachedContentTokenCount ?? 0;

      yield {
        type: "done",
        result: {
          text,
          citations: parseNumberedCitations(text, request.chunks),
          toolCalls: stopReason === "tool_call" ? toolCalls : [],
          stopReason,
          usage: {
            inputTokens: promptTokens - cachedTokens,
            outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
            cacheReadTokens: cachedTokens,
          },
          provider: "gemini",
          model,
        },
      };
    },
  };
}
