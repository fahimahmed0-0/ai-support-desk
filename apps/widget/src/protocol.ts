// The few messages the website's loader (widget.js) and the chat frame (frame.js) send each
// other with postMessage. Both sides check who sent a message (event.source and, where it
// is known, event.origin) and its exact shape, and ignore anything else. Nothing secret is
// ever sent: no chat text, no tokens.

/** Frame → website: the chat is open or closed; when closed, how big the bubble area is. */
export interface FrameSize {
  type: "sd:size";
  open: boolean;
  width: number;
  height: number;
}

/** Frame → website: the frame has loaded and wants to know about the page it is on. */
export interface FrameReady {
  type: "sd:ready";
}

/** Website → frame: the page's address (saved with the chat) and whether it is a phone. */
export interface HostInfo {
  type: "sd:host";
  pageUrl: string;
  mobile: boolean;
}

export type FrameMessage = FrameSize | FrameReady;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isSize = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 10_000;

export function parseFrameMessage(data: unknown): FrameMessage | null {
  if (!isRecord(data)) return null;
  if (data.type === "sd:ready") return { type: "sd:ready" };
  if (
    data.type === "sd:size" &&
    typeof data.open === "boolean" &&
    isSize(data.width) &&
    isSize(data.height)
  ) {
    return {
      type: "sd:size",
      open: data.open,
      width: data.width as number,
      height: data.height as number,
    };
  }
  return null;
}

export function parseHostInfo(data: unknown): HostInfo | null {
  if (!isRecord(data) || data.type !== "sd:host" || typeof data.mobile !== "boolean") return null;
  if (typeof data.pageUrl !== "string" || data.pageUrl.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(data.pageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return { type: "sd:host", pageUrl: url.href, mobile: data.mobile };
}
