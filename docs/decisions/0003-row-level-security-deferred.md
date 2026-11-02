# 0003 — PostgreSQL Row-Level Security is not switched on yet

Date: 2026-10-30. Status: open (plan item for Week 5).

## Where isolation stands

The first lock is in place and tested: `org_id` comes only from the session or the bot's public key, every service function takes `orgId` and filters by it, and `apps/api/test/isolation.test.ts` proves one business cannot read, change or delete another's data through any endpoint.

## Why the second lock (RLS) is not on yet

RLS needs every query to run inside a transaction that sets `app.org_id`, plus a separate database role for the worker, migrations and the widget's first lookup by public key (which happens before the business is known). Done naively it would:

- hold a database connection open for the whole length of a streamed AI answer, and
- serialize every request in the zero-install PGlite mode, which has one connection.

## Plan when it is switched on

1. A migration that enables RLS with `FORCE ROW LEVEL SECURITY` on the business tables and a policy `org_id = current_setting('app.org_id')::uuid`.
2. An `app` database role used by the API (policies apply) and an `owner` role for migrations and the worker.
3. A `withOrg(orgId, fn)` helper that opens a short transaction per service call (not per request), sets `app.org_id` with `set_config(..., true)`, and runs the queries. The chat stream saves its messages in short transactions before and after the AI call, never across it.
4. Re-run `isolation.test.ts` against a real PostgreSQL (not PGlite) in CI.
