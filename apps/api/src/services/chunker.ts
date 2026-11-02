// Splits a document into chunks of about 500–800 tokens along headings and paragraphs,
// with about 80 tokens of overlap so an answer split across a boundary is still found.

export interface TextChunk {
  content: string;
  tokenCount: number;
}

export interface ChunkOptions {
  targetTokens: number;
  maxTokens: number;
  overlapTokens: number;
  /** A new heading starts a new chunk once the current one has at least this many tokens. */
  minTokensBeforeHeadingBreak: number;
}

const DEFAULTS: ChunkOptions = {
  targetTokens: 650,
  maxTokens: 800,
  overlapTokens: 80,
  minTokensBeforeHeadingBreak: 150,
};

// About 4 characters per token for English text; close enough for sizing chunks.
const CHARS_PER_TOKEN = 4;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** Tidies extracted text: one kind of newline, no trailing spaces, at most one blank line. */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+$/gm, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

interface Piece {
  text: string;
  heading: boolean;
}

function splitLong(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const sentences = text.match(/[^.!?\n]+(?:[.!?]+|\n|$)\s*/g) ?? [text];
  const out: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current) out.push(current.trim());
      current = "";
      for (let i = 0; i < sentence.length; i += maxChars)
        out.push(sentence.slice(i, i + maxChars).trim());
      continue;
    }
    if (current.length + sentence.length > maxChars) {
      out.push(current.trim());
      current = "";
    }
    current += sentence;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

function tail(text: string, chars: number): string {
  if (text.length <= chars) return text;
  const cut = text.slice(-chars);
  const space = cut.indexOf(" ");
  return space === -1 ? cut : cut.slice(space + 1);
}

export function chunkText(text: string, options: Partial<ChunkOptions> = {}): TextChunk[] {
  const o = { ...DEFAULTS, ...options };
  const maxChars = o.maxTokens * CHARS_PER_TOKEN;
  const targetChars = o.targetTokens * CHARS_PER_TOKEN;
  const overlapChars = o.overlapTokens * CHARS_PER_TOKEN;

  const pieces: Piece[] = [];
  for (const block of cleanText(text).split(/\n\s*\n/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const heading = /^#{1,6}\s/.test(trimmed) && !trimmed.includes("\n");
    for (const part of splitLong(trimmed, maxChars - overlapChars))
      pieces.push({ text: part, heading });
  }

  const chunks: string[] = [];
  let current = "";
  let overlap = "";
  const flush = () => {
    if (!current.trim()) return;
    chunks.push(current.trim());
    overlap = tail(current, overlapChars);
    current = "";
  };

  for (const piece of pieces) {
    const breakForHeading =
      piece.heading && current.length >= o.minTokensBeforeHeadingBreak * CHARS_PER_TOKEN;
    if (breakForHeading || current.length + piece.text.length + 2 > maxChars) flush();
    // A new chunk starts with the previous chunk's tail, except at a heading: a new
    // section does not need the end of the one before it.
    if (!current && overlap && !piece.heading) current = `${overlap}\n\n`;
    current += `${piece.text}\n\n`;
    if (current.length >= targetChars) flush();
  }
  flush();

  return chunks.map((content) => ({ content, tokenCount: estimateTokens(content) }));
}
