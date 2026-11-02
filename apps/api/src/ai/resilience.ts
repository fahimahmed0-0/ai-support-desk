// Retries and the backup provider. Both only act before the first word reaches the
// visitor: once text has streamed, switching models would garble the answer.
import Anthropic from "@anthropic-ai/sdk";
import { ApiError } from "@google/genai";
import type { AiProviderName } from "@support-desk/shared";
import type { AnswerEvent, AnswerRequest, ChatProvider } from "./provider.ts";

export class ProviderHttpError extends Error {
  readonly provider: AiProviderName;
  readonly status: number;

  constructor(provider: AiProviderName, status: number, body: string) {
    super(`${provider} returned HTTP ${status}: ${body.slice(0, 300)}`);
    this.name = "ProviderHttpError";
    this.provider = provider;
    this.status = status;
  }
}

function isRetryableStatus(status: number | undefined): boolean {
  return (
    status === 408 || status === 409 || status === 429 || (status !== undefined && status >= 500)
  );
}

/** True for rate limits, timeouts, server errors and network failures. */
export function isRetryable(error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return false;
  if (error instanceof Anthropic.APIConnectionError) return true;
  if (error instanceof Anthropic.APIError) return isRetryableStatus(error.status);
  if (error instanceof ApiError) return isRetryableStatus(error.status);
  if (error instanceof ProviderHttpError) return isRetryableStatus(error.status);
  // fetch() rejects with a TypeError when the network fails.
  return error instanceof TypeError;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `attempt`, starting over on a retryable error if nothing was yielded yet. */
async function* firstTextOrFallback(
  request: AnswerRequest,
  attempts: Array<(request: AnswerRequest) => AsyncGenerator<AnswerEvent, void, undefined>>,
  delaysMs: number[],
): AsyncGenerator<AnswerEvent, void, undefined> {
  for (let i = 0; ; i++) {
    let yielded = false;
    try {
      for await (const event of attempts[i]!(request)) {
        yielded = true;
        yield event;
      }
      return;
    } catch (error) {
      const last = i === attempts.length - 1;
      if (yielded || last || !isRetryable(error) || request.signal?.aborted) throw error;
      await sleep(delaysMs[i] ?? 0);
    }
  }
}

/** Retries a provider up to `retries` times with growing delays (0.5 s, 1 s, …). */
export function withRetries(provider: ChatProvider, retries = 2, baseDelayMs = 500): ChatProvider {
  const attempts = Array.from({ length: retries + 1 }, () => provider.streamAnswer.bind(provider));
  const delays = attempts.map((_, i) => baseDelayMs * 2 ** i);
  return {
    name: provider.name,
    model: provider.model,
    streamAnswer: (request) => firstTextOrFallback(request, attempts, delays),
  };
}

/** Uses `backup` when `primary` fails with a retryable error before any text. */
export function withBackup(primary: ChatProvider, backup: ChatProvider): ChatProvider {
  const attempts = [primary.streamAnswer.bind(primary), backup.streamAnswer.bind(backup)];
  return {
    name: primary.name,
    model: primary.model,
    streamAnswer: (request) => firstTextOrFallback(request, attempts, [0]),
  };
}
