// Remembers the visitor and their open chat across page loads. This runs inside the chat
// frame, so it is our storage, not the website's, and the website cannot read it. Storage
// can be blocked (private windows, strict settings), so every access is guarded and the
// widget still works.
import type { Session } from "./api.ts";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the chat lasts for this page only.
  }
}

export function visitorId(): string {
  let id = read("sd:visitor");
  if (!id) {
    id = `v_${crypto.randomUUID()}`;
    write("sd:visitor", id);
  }
  return id;
}

export function savedSession(publicKey: string): Session | null {
  try {
    const raw = read(`sd:chat:${publicKey}`);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export function saveSession(publicKey: string, session: Session | null): void {
  write(`sd:chat:${publicKey}`, session ? JSON.stringify(session) : null);
}

export function greetingDismissed(): boolean {
  return read("sd:greeted") === "1";
}

export function dismissGreeting(): void {
  write("sd:greeted", "1");
}
