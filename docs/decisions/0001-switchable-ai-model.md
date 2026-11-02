# 0001 — The AI model is switchable and chosen after the accuracy test

Date: 2026-10-30. Status: accepted; the production model is still open.

## Decision

All chat models sit behind one interface (`apps/api/src/ai/provider.ts`). `AI_PROVIDER` and `AI_MODEL` pick the platform default, `AI_BACKUP_PROVIDER` takes over when the main provider fails before answering, and each bot can choose its own model in Bot settings. Development uses the Gemini free tier on demo data only.

The production model is picked by running `pnpm evals --model=<id>` for each candidate and comparing score, invented answers, time to first words and cost (results in `evals/results/`).

## Why

- Clients may not pay for AI separately, so the cheapest model that meets the quality bar (85% correct, 0 invented answers, first words under 3 seconds) should win.
- Free tiers cannot serve paying clients: Google's free tier may use prompts for training and forbids personal or confidential data, which support chats contain.
- Candidates as of 2026-10-29 (per million tokens): Claude Haiku 5.5 $0.10 / $0.50, Gemini 3.1 Flash-Lite $0.25 / $1.50, Gemini 3.5 Flash-Lite $0.30 / $2.50. Gemini 2.5 Flash-Lite is not offered to new projects.

## Consequences

- Claude returns structured citations; Gemini and Cloudflare cite by `[n]`, which the adapters turn into the same shape. The accuracy test checks the cited source, so weaker citing shows up as a lower score.
- The Cloudflare backup does not call tools, so during a fallback the bot cannot save leads or hand off by itself.
