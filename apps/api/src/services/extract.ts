import mammoth from "mammoth";
import { extractText as extractPdfText } from "unpdf";
import type { UploadKind } from "../lib/file-type.ts";

/** A problem retrying will not fix; the source is marked failed straight away. */
export class PermanentIngestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentIngestError";
  }
}

const EXTRACT_TIMEOUT_MS = 60_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new PermanentIngestError(
            "This file took too long to read. Try saving it again or splitting it into smaller files.",
          ),
        ),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function extract(kind: UploadKind, buffer: Buffer): Promise<string> {
  switch (kind) {
    case "pdf": {
      try {
        const { text } = await extractPdfText(new Uint8Array(buffer), { mergePages: true });
        return text;
      } catch {
        throw new PermanentIngestError(
          "This PDF could not be opened. It may be damaged or password-protected.",
        );
      }
    }
    case "docx": {
      try {
        const { value } = await mammoth.extractRawText({ buffer });
        return value;
      } catch {
        throw new PermanentIngestError(
          "This Word file could not be opened. Try saving it again as .docx.",
        );
      }
    }
    case "txt":
    case "md":
      return buffer.toString("utf8");
  }
}

/** Reads the text out of an uploaded file, with a time limit so a broken file cannot hang the worker. */
export async function extractText(kind: UploadKind, buffer: Buffer): Promise<string> {
  const text = await withTimeout(extract(kind, buffer), EXTRACT_TIMEOUT_MS);
  if (text.replace(/\s+/g, "").length < 20) {
    throw new PermanentIngestError(
      kind === "pdf"
        ? "This PDF looks like a scanned image with no text. Upload a PDF with selectable text, or paste the text as an FAQ entry."
        : "This file has no readable text.",
    );
  }
  return text;
}
