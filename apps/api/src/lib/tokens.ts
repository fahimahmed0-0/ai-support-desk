// Signed conversation tokens: the widget gets one when a chat starts and must send it with
// every later request, so a visitor can only read and write their own chat.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const sign = (secret: string, conversationId: string) =>
  createHmac("sha256", secret).update(`conversation:${conversationId}`).digest("base64url");

export function createConversationToken(secret: string, conversationId: string): string {
  return sign(secret, conversationId);
}

export function verifyConversationToken(
  secret: string,
  conversationId: string,
  token: string | undefined,
): boolean {
  if (!token) return false;
  const expected = Buffer.from(sign(secret, conversationId));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** `pk_` + 24 random characters. Identifies a bot in the widget; not a secret. */
export function newPublicKey(): string {
  const bytes = randomBytes(24);
  let out = "pk_";
  for (const byte of bytes) out += ALPHABET[byte % ALPHABET.length];
  return out;
}
