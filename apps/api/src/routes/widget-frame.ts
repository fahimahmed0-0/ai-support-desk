// GET /widget/frame/:publicKey — the page that runs the chat inside an iframe on the
// client's website. Being its own page on our domain keeps the chat sealed off: the
// website's other scripts (ads, trackers) cannot read the visitor's messages or token.
//
// Its Content-Security-Policy is built per bot:
// - frame-ancestors = the bot's allowed websites, so the BROWSER refuses to show it
//   anywhere else (a bot with no websites, or switched off, can be shown nowhere);
// - scripts only from the widget's own host, no inline scripts, no plugins, no forms.
import { Router } from "express";
import type { AppContext } from "../context.ts";
import { botIsEmbeddable } from "../middleware/public-guard.ts";
import { findBotByPublicKey } from "../services/bots.ts";

const TURNSTILE = "https://challenges.cloudflare.com";

const escapeAttr = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function frameCsp(options: {
  frameAncestors: string[];
  scriptOrigin: string;
  turnstile: boolean;
}): string {
  const ancestors = options.frameAncestors.length ? options.frameAncestors.join(" ") : "'none'";
  const turnstile = options.turnstile ? ` ${TURNSTILE}` : "";
  return [
    "default-src 'none'",
    `script-src ${options.scriptOrigin}${turnstile}`,
    // Preact sets inline style attributes (the brand colour); no inline scripts are allowed.
    "style-src 'unsafe-inline'",
    `connect-src 'self'${turnstile}`,
    "img-src 'self' data:",
    `frame-src${turnstile || " 'none'"}`,
    `frame-ancestors ${ancestors}`,
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
}

export function widgetFrameRouter(ctx: AppContext): Router {
  const router = Router();
  const widgetOrigin = new URL(ctx.env.WIDGET_URL).origin;
  const turnstile = !!ctx.env.TURNSTILE_SITE_KEY && !!ctx.env.TURNSTILE_SECRET_KEY;
  // Production loads the built frame.js; development loads the source through Vite.
  const script =
    ctx.env.NODE_ENV === "production"
      ? `<script src="${escapeAttr(`${ctx.env.WIDGET_URL}/frame.js`)}" defer></script>`
      : `<script type="module" src="${escapeAttr(`${ctx.env.WIDGET_URL}/src/frame.tsx`)}"></script>`;

  router.get("/widget/frame/:publicKey", async (req, res) => {
    const key = req.params.publicKey;
    const bot = /^[A-Za-z0-9_]{1,64}$/.test(key) ? await findBotByPublicKey(ctx.db, key) : null;
    const embeddable = !!bot && botIsEmbeddable(bot);

    // helmet's X-Frame-Options would forbid every website; frame-ancestors decides instead.
    res.removeHeader("X-Frame-Options");
    res.setHeader(
      "Content-Security-Policy",
      frameCsp({
        frameAncestors: embeddable ? bot.allowedOrigins : [],
        scriptOrigin: widgetOrigin,
        turnstile,
      }),
    );
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (!embeddable) {
      res.status(404).type("html").send("<!doctype html><title>Chat unavailable</title>");
      return;
    }
    res.type("html").send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chat</title>
</head>
<body style="margin:0;background:transparent">
<div id="app" data-bot="${escapeAttr(bot.publicKey)}"></div>
${script}
</body>
</html>`);
  });

  return router;
}
