// Calls the dashboard API (/api/v1) with the login cookie. Errors come back as
// { error: { code, message } } and are thrown as ApiError.
import type { ChatStreamEvent } from "@support-desk/shared";

export const API_URL =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function toError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as {
      error?: { code: string; message: string };
      message?: string;
    };
    if (body.error) return new ApiError(res.status, body.error.code, body.error.message);
    if (body.message) return new ApiError(res.status, "error", body.message);
  } catch {
    // Not JSON.
  }
  return new ApiError(res.status, "error", `Request failed (${res.status})`);
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const isForm = options.body instanceof FormData;
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    method: options.method ?? "GET",
    credentials: "include",
    headers: options.body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: isForm
      ? (options.body as FormData)
      : options.body
        ? JSON.stringify(options.body)
        : undefined,
  });
  if (!res.ok) throw await toError(res);
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/** POSTs and reads the Server-Sent Events answer stream. Returns the response headers. */
export async function streamPost(
  path: string,
  body: unknown,
  onEvent: (event: ChatStreamEvent) => void,
): Promise<Headers> {
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) throw await toError(res);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let end: number;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 2);
      if (block.startsWith("data:")) onEvent(JSON.parse(block.slice(5)) as ChatStreamEvent);
    }
  }
  return res.headers;
}
