// frame.js: the chat itself. It runs in the page the API serves at /widget/frame/:publicKey,
// inside the iframe that widget.js adds to the business's website. Its API calls are
// same-origin, and the API refuses calls from any other website.
import { render } from "preact";
import { createClient } from "./api.ts";
import { App, type Layout } from "./App.tsx";
import { parseHostInfo, type FrameMessage } from "./protocol.ts";
import { styles } from "./styles.ts";

function mount() {
  const root = document.getElementById("app");
  const publicKey = root?.dataset.bot;
  if (!root || !publicKey) return;

  const style = document.createElement("style");
  style.textContent = styles;
  document.head.appendChild(style);

  const parent = window.parent !== window ? window.parent : null;
  // The frame cannot know the website's origin for sure, so messages go to "*". They hold
  // only open/closed and sizes, never chat text or tokens.
  const tell = (message: FrameMessage) => parent?.postMessage(message, "*");

  let pageUrl = parent ? "" : location.href;
  let mobile = false;

  const draw = () =>
    render(
      <App
        client={createClient("", publicKey)}
        publicKey={publicKey}
        pageUrl={() => pageUrl || undefined}
        mobile={mobile}
        onLayout={(layout: Layout) => tell({ type: "sd:size", ...layout })}
      />,
      root,
    );

  window.addEventListener("message", (event) => {
    // Only the page this frame sits in may talk to it.
    if (!parent || event.source !== parent) return;
    const info = parseHostInfo(event.data);
    if (!info) return;
    pageUrl = info.pageUrl;
    if (info.mobile !== mobile) {
      mobile = info.mobile;
      draw();
    }
  });

  draw();
  tell({ type: "sd:ready" });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
else mount();
