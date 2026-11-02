// The file type comes from the file's content, not its name: a renamed .exe is refused.

export type UploadKind = "pdf" | "docx" | "txt" | "md";

export const MIME_TYPES: Record<UploadKind, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/markdown",
};

function isUtf8Text(buffer: Buffer): boolean {
  if (buffer.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
}

export function detectUploadKind(buffer: Buffer, filename: string): UploadKind | null {
  const extension = filename.toLowerCase().split(".").pop();
  if (buffer.subarray(0, 5).toString("latin1") === "%PDF-") {
    return extension === "pdf" ? "pdf" : null;
  }
  // DOCX is a ZIP file; its entry names are stored uncompressed, so the main part is findable.
  if (buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    return extension === "docx" && buffer.includes("word/document.xml") ? "docx" : null;
  }
  if ((extension === "txt" || extension === "md") && isUtf8Text(buffer)) return extension;
  return null;
}
