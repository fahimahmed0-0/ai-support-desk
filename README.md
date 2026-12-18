# Support Desk

An AI support assistant that small businesses add to their website with one line of code. It answers visitors from the business's own documents, shows its sources, collects callback requests, and hands chats to staff in a shared inbox.

- Architecture plan: https://claude.ai/artifact/7wjqBp1ayxs8UD8tsQVivD
- Low-cost AI model plan: https://claude.ai/artifact/RXXirj9Ki4ro69wF4S6Xpe

## See it

**Live demo:** [ai-support-dashboard-phi.vercel.app](https://ai-support-dashboard-phi.vercel.app/login). Click **Try the demo, no sign-up needed** to look around three fictional businesses (a bakery, a dentist and a plumber). The demo resets every night.

| The chat on a business's website                                         | An answer, with where it came from                           |
| ------------------------------------------------------------------------ | ------------------------------------------------------------ |
| ![Chat widget with starter questions](docs/screenshots/widget-start.png) | ![Chat widget answering](docs/screenshots/widget-answer.png) |
| **Home: what needs attention today**                                     | **Chats: reply when a customer asks for a person**           |
| ![Dashboard home](docs/screenshots/home.png)                             | ![Chats inbox](docs/screenshots/chats.png)                   |
| **Look & feel, with a live preview**                                     | **Log in, or try the demo in one click**                     |
| ![Bot look and feel settings](docs/screenshots/look-and-feel.png)        | ![Login page](docs/screenshots/login.png)                    |

## What's in the box

| Part                 | Where             | What it does                                                                                                                                                                                                                                                                                              |
| -------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API + worker         | `apps/api`        | Express 5. Login and teams (Better Auth), knowledge upload and ingestion (pg-boss jobs), hybrid search (pgvector + full text), streamed answers (Server-Sent Events), leads, inbox, reports, usage, rate limits and daily caps, nightly retention and demo reset                                          |
| Dashboard            | `apps/dashboard`  | React + Vite + Tailwind. Overview, three-pane inbox, leads (CSV export), knowledge with a search test, test chat, reports with "Add answer", bot settings with a live preview, install, team, usage                                                                                                       |
| Widget               | `apps/widget`     | A 1 KB `widget.js` that adds a sandboxed iframe; the chat itself (`frame.js`, Preact) runs inside it. Starter questions, streaming answers with sources, a rating on each answer, "Talk to a person", staff replies, an email card when the team is offline, AI and privacy notice, full screen on phones |
| Database             | `packages/db`     | Drizzle schema and migrations (PostgreSQL 17 + pgvector)                                                                                                                                                                                                                                                  |
| Shared               | `packages/shared` | Request schemas, response types, limits, model prices, environment checks                                                                                                                                                                                                                                 |
| Demo + accuracy test | `demo/`, `evals/` | Three fictional businesses and 75 test questions                                                                                                                                                                                                                                                          |

## Quick start (no Docker, no API keys)

You need Node.js 22.12+ (24 recommended) and pnpm 10 (`npm install -g pnpm@10`).

```sh
pnpm install
cp .env.example .env
```

In `.env`, set `AI_PROVIDER=fake` to try everything offline, or put a free Gemini key in `GEMINI_API_KEY` (create it at https://aistudio.google.com in a Google Cloud project used only for development). Then:

```sh
pnpm demo:seed     # 3 demo businesses + a guest login; prints nothing secret
pnpm dev           # API :4000, dashboard :5173, widget test page :5174
```

- Dashboard: http://localhost:5173, log in as `guest@demo.example.com` / `guest-demo-password` (from `.env`).
- Widget: in the dashboard open **Install → Open the test page**, or go to `http://localhost:5174/?bot=<public key>`.

`DATABASE_URL=pglite:.data/pglite` (the default in `.env.example`) runs PostgreSQL with pgvector inside the API process and keeps its data in `.data/`, and the job worker runs inside the API too. For a real server, use `docker compose up -d` or a free Neon database, set `DATABASE_URL=postgres://…`, run `pnpm db:migrate`, and start the worker with `pnpm worker` (or set `RUN_WORKER_IN_PROCESS=true`).

The first document upload downloads the embedding model (about 35 MB) once.

## AI models and cost

The production model is **not chosen yet**: it is picked by the accuracy test. Every model sits behind one interface, so switching is a setting, not a code change:

- `AI_PROVIDER` (`gemini`, `anthropic`, `cloudflare`, or `fake` offline) and `AI_MODEL` set the platform default.
- `AI_BACKUP_PROVIDER` takes over when the main provider fails twice before answering.
- Each bot can pick its own model in **Bot settings**; models without an API key on the server are greyed out.

**Free-tier keys see demo data only.** Google may use free-tier prompts to improve its products, human reviewers may read them, and its terms forbid personal or confidential information. Paying clients must run on a paid key.

Embeddings are free: a small open model (`bge-small-en-v1.5`) runs inside the API, so client documents never leave the server. See `docs/decisions/0002-local-embeddings.md`.

## The accuracy test

```sh
pnpm evals                                   # the platform default model
pnpm evals --model=claude-haiku-5-5          # compare another model on the same questions
pnpm evals --model=gemini-3.1-flash-lite --delay-ms=4000   # slow down for free-tier limits
```

It runs the 75 questions in `evals/` (25 per demo business: 20 the documents answer, 5 they do not) through the real chat pipeline. It checks the facts, the cited source, and that the bot says "not sure" instead of inventing an answer. Results, including cost and time to first words, go to `evals/results/`. Each run on a paid model costs money, so run it by hand before a release.

Target before launch: **at least 85% correct, 0 invented answers, first words under 3 seconds.**

| Date          | Model | Score | Invented | Median first words | Cost |
| ------------- | ----- | ----- | -------- | ------------------ | ---- |
| _not run yet_ |       |       |          |                    |      |

## Scripts

| Command                                        | What it does                                                                                                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                     | API, dashboard and widget test page together                                                                                                                        |
| `pnpm demo:seed`                               | Re-creates the 3 demo businesses and the guest login                                                                                                                |
| `pnpm evals [--model=…]`                       | The accuracy test                                                                                                                                                   |
| `pnpm ai:smoke ["question"]`                   | One real answer from `AI_PROVIDER` on demo data                                                                                                                     |
| `pnpm test`                                    | Unit and API integration tests (in-memory PostgreSQL, fake AI; no keys or Docker)                                                                                   |
| `pnpm e2e`                                     | Playwright: sign up, add knowledge, install, chat on the test page, lead, handoff, phone layout. Ports taken? Set `E2E_API_PORT`, `E2E_APP_PORT`, `E2E_WIDGET_PORT` |
| `pnpm typecheck` / `pnpm lint` / `pnpm format` | Code checks                                                                                                                                                         |
| `pnpm build`                                   | Builds the dashboard, `widget.js` and `frame.js`                                                                                                                    |
| `pnpm db:generate` / `pnpm db:migrate`         | New migration after a schema change / apply migrations                                                                                                              |
| `pnpm worker`                                  | The background worker as its own process (production)                                                                                                               |

## Security and privacy

- Passwords hashed by Better Auth (10 characters minimum), sign-in rate-limited, `HttpOnly` `SameSite=Lax` cookies, `Origin` checked on every dashboard change, roles (owner, admin, agent) checked on the server for every route.
- `org_id` comes only from the session or the bot's public key. `apps/api/test/isolation.test.ts` proves one business cannot reach another's data through any endpoint.
- The chat runs in a sandboxed iframe on our API's domain, so other scripts on the business's website cannot read visitors' messages or tokens. Browsers show it only on the bot's allowed websites (`frame-ancestors`), and the widget API refuses calls from any other website (`docs/decisions/0004-widget-in-an-iframe.md`).
- Each chat has a signed token, and visitors are rate-limited (20 messages an hour, 60 per IP) with a daily cap per bot. Cloudflare Turnstile switches on when `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set (allow the API's hostname for the site key).
- When a visitor leaves a phone number or email and asks to be contacted, the AI is required to save it as a lead, so a model cannot just reply "saved" without saving.
- Uploads are checked by content, 10 MB each and 50 MB per business, stored privately, and read in the worker with a time limit.
- Answers are shown as plain text, never HTML. Logs hold IDs and timings, never message text.
- Chats are deleted after 90 days (the owner can change this). The owner can delete one visitor's data, or the whole business.
- Not done yet: PostgreSQL Row-Level Security as a second lock (`docs/decisions/0003-row-level-security-deferred.md`).

## Deploying

**Free, for demos:** Neon + Render + Vercel, all on free plans. Step by step: [docs/hosting-free.md](docs/hosting-free.md).

**For paying customers:**

- **Database:** Neon (PostgreSQL with pgvector). **Files:** Cloudflare R2 (`S3_*`). **Email:** Resend.
- **API + worker:** `render.yaml` (Render Blueprint). Migrations run before each deploy; `/ready` is the health check.
- **Dashboard and widget:** Vercel, one project each (`apps/dashboard`, `apps/widget`). Build the dashboard with `VITE_API_URL=https://api.<domain>`, and replace `YOUR-DOMAIN` in `apps/dashboard/vercel.json`.
- Set real `BETTER_AUTH_SECRET` and `CONVERSATION_TOKEN_SECRET` (the API refuses to start in production without them), `SENTRY_DSN`, and an uptime monitor on `https://api.<domain>/health`.

## Layout

```
apps/api/            Express API and worker
  src/ai/            provider interface; Gemini, Claude, Cloudflare and fake adapters;
                     retries and backup; prompt rules; tools; local embeddings
  src/services/      chat, retrieval, ingestion, sources, conversations, leads,
                     reports, usage, retention, demo
  src/routes/        /api/v1 (dashboard), /public/v1 (widget), /health, /ready
  test/              integration tests, including two-business isolation
apps/dashboard/      owner and staff web app
apps/widget/         the loader (widget.js), the chat in its frame (frame.js) and a test website
packages/db/         schema, migrations, test database
packages/shared/     shared schemas, types and limits
demo/  evals/        demo businesses and the accuracy test
e2e/                 Playwright tests
docs/decisions/      why things are the way they are
```
