# 0004 — The chat runs in an iframe served by the API

Date: 2026-10-30. Status: done.

## Before

`widget.js` rendered the whole chat into a Shadow DOM on the business's website and called the public API with CORS, allowed per bot by `allowedOrigins`. A Shadow DOM keeps CSS apart but not scripts: any other script on that website (ads, analytics, a compromised plugin) could read the visitor's messages and the chat token from the page and from the website's `localStorage`.

## Now

- `widget.js` (about 1 KB gzipped) only adds an iframe pointing at `GET /widget/frame/:publicKey` on the API, and resizes it.
- The frame page loads `frame.js` (the chat) and calls `/public/v1` same-origin. The public API sends no CORS headers and refuses requests whose `Origin` is not the API itself (`middleware/public-guard.ts`).
- Which websites may show the chat is decided by the browser: the frame page's `Content-Security-Policy: frame-ancestors` lists the bot's `allowedOrigins`. A bot that is off or lists no website gets `frame-ancestors 'none'` (fails closed). The same policy allows scripts only from the widget host, no inline scripts, no forms, no plugins.
- The iframe is sandboxed (`allow-scripts allow-same-origin allow-forms`): the chat cannot navigate the website or open pop-ups.
- The website and the frame exchange only `sd:`-prefixed messages with open/closed state, sizes and the page address. Each side checks the sender (`event.source`, and `event.origin` on the website side) and the exact message shape (`apps/widget/src/protocol.ts`). No chat text or token is ever sent.
- The visitor ID and chat token live in the frame's own storage, which the website cannot read. Browsers partition it per website.

## Consequences

- Cloudflare Turnstile runs inside the frame, so its site key must allow the **API's** hostname.
- `WIDGET_URL` must serve `frame.js` next to `widget.js` (`pnpm --filter @support-desk/widget build` builds both).
- Requests with no `Origin` (curl, servers) are still accepted, as before; rate limits and daily caps apply to them.
