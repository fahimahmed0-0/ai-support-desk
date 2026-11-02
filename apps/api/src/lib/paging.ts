import { z } from "zod";
import { HttpError } from "../middleware/errors.ts";

/** Lists are paged by (timestamp, id), newest first; the cursor is the last row seen. */
export interface Cursor {
  t: string;
  id: string;
}

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

const cursorShape = z.object({ t: z.iso.datetime({ offset: true }), id: z.uuid() });

export function decodeCursor(value: unknown): Cursor | undefined {
  if (value === undefined || value === "") return undefined;
  try {
    return cursorShape.parse(JSON.parse(Buffer.from(String(value), "base64url").toString()));
  } catch {
    throw new HttpError(400, "invalid_cursor", "The cursor is not valid");
  }
}

export const pageQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
