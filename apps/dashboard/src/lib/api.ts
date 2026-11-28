// Calls the dashboard API (/api/v1) with the login cookie. Errors come back as
// { error: { code, message } } and are thrown as ApiError.
import type { ChatStreamEvent } from "@support-desk/shared";
import { ApiError, parseApiError, readEventStream } from "@support-desk/shared/stream";

export { ApiError };

export const API_URL =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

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
  if (!res.ok) throw await parseApiError(res, `Request failed (${res.status})`);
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
  if (!res.ok || !res.body) throw await parseApiError(res, `Request failed (${res.status})`);
  await readEventStream(res.body, onEvent);
  return res.headers;
}
