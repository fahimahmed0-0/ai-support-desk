// widget.js: the only code that runs on the business's website. A business adds:
//   <script src="https://cdn.<domain>/widget.js" data-bot="pk_…" data-api="https://api.<domain>" async></script>
// It adds one iframe pointing at the chat page on our API. The chat itself runs inside that
// frame, on our domain, so the website's other scripts cannot read the visitor's messages,
// and the website's CSS cannot change how the chat looks.
import { type HostInfo, parseFrameMessage } from "./protocol.ts";

const MOBILE_MAX_WIDTH = 480;
const PANEL_WIDTH = 424; // 400px panel + 12px each side for its shadow
const PANEL_MAX_HEIGHT = 704;
const CLOSED_MAX = { width: 440, height: 420 };

function findScript(): HTMLScriptElement | null {
  // currentScript is null for module and async scripts, so fall back to the data attributes.
  const current = document.currentScript as HTMLScriptElement | null;
  if (current?.dataset.bot || current?.dataset.testPage !== undefined) return current;
  return document.querySelector<HTMLScriptElement>("script[data-bot], script[data-test-page]");
}

function mount() {
  if (document.getElementById("support-desk-widget")) return; // added twice
  const script = findScript();
  // Only the bundled test page (data-test-page) takes its bot and API from the address bar.
  // On a real website that would let anyone load their own bot there with a crafted link.
  const params =
    script?.dataset.testPage !== undefined ? new URLSearchParams(location.search) : null;
  const publicKey = params?.get("bot") ?? script?.dataset.bot;
  if (!publicKey || !/^[A-Za-z0-9_]{1,64}$/.test(publicKey)) {
    console.warn('Support Desk widget: add data-bot="pk_…" to the script tag.');
    return;
  }
  let api: URL;
  try {
    api = new URL(params?.get("api") ?? script?.dataset.api ?? "http://localhost:4000");
  } catch {
    console.warn("Support Desk widget: data-api is not a valid address.");
    return;
  }

  const frame = document.createElement("iframe");
  frame.id = "support-desk-widget";
  frame.title = "Chat";
  frame.src = `${api.origin}/widget/frame/${encodeURIComponent(publicKey)}`;
  // No navigating the website, no pop-ups, no downloads: only what the chat needs.
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.setAttribute("allowtransparency", "true");
  Object.assign(frame.style, {
    position: "fixed",
    right: "0",
    bottom: "0",
    width: "0",
    height: "0",
    border: "0",
    padding: "0",
    margin: "0",
    background: "transparent",
    // A frame whose colour scheme differs from the page's is painted opaque; match it.
    colorScheme: "light",
    zIndex: "2147483000",
    maxWidth: "100vw",
    maxHeight: "100dvh",
  } satisfies Partial<CSSStyleDeclaration>);

  let open = false;
  let closedSize = { width: 0, height: 0 };
  const mobile = () => window.innerWidth <= MOBILE_MAX_WIDTH;

  function layout() {
    const style = frame.style;
    if (open && mobile()) {
      Object.assign(style, { width: "100vw", height: "100dvh" });
    } else if (open) {
      Object.assign(style, {
        width: `${PANEL_WIDTH}px`,
        height: `${Math.min(PANEL_MAX_HEIGHT, window.innerHeight)}px`,
      });
    } else {
      Object.assign(style, {
        width: `${Math.min(closedSize.width, CLOSED_MAX.width)}px`,
        height: `${Math.min(closedSize.height, CLOSED_MAX.height)}px`,
      });
    }
  }

  function tellFrame() {
    const info: HostInfo = { type: "sd:host", pageUrl: location.href, mobile: mobile() };
    // Sent only to our API's origin, so no other frame can receive it.
    frame.contentWindow?.postMessage(info, api.origin);
  }

  window.addEventListener("message", (event) => {
    // Only our own frame, from our API's origin, is listened to.
    if (event.origin !== api.origin || event.source !== frame.contentWindow) return;
    const message = parseFrameMessage(event.data);
    if (!message) return;
    if (message.type === "sd:ready") {
      tellFrame();
      return;
    }
    open = message.open;
    if (!open) closedSize = { width: message.width, height: message.height };
    layout();
  });

  let wasMobile = mobile();
  window.addEventListener("resize", () => {
    layout();
    if (mobile() !== wasMobile) {
      wasMobile = mobile();
      tellFrame();
    }
  });

  document.body.appendChild(frame);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
else mount();
