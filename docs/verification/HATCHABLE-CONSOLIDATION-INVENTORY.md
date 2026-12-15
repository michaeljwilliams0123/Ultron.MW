# Consolidation inventory — #725

## Current owner policy — disable and retain (2026-12-15)

This directive supersedes earlier prospective cleanup, deletion and retirement language; dated historical observations remain evidence, not instructions. Cloudflare is the target UI/API/scheduler and Neon is the target authoritative PostgreSQL ledger under [#757](https://github.com/michaeljwilliams0123/Ultron.MW/issues/757). Hatchable remains the incumbent writer until an authorized, fenced cutover passes; then disable its redundant execution paths and retain standby configuration, source, data, history, and rollback assets. Do not delete resources, workflows, tables or receipts. The Hatchable free-tier offset is a platform constraint; do not change its live scheduler to address it.

Before any disable: verify consumers and replacement parity; record prior configuration and re-enable procedure; validate authorization, single-writer fence, quiescence, catch-up, natural-slot receipts, replay/denial and rollback; obtain applicable approval. Disable only the superseded path; keep required verification and recovery workflows active. Never replay historical actions to migrate data. PR #800 is merged; production binding and push CI are verified, but authenticated Worker witness/readback/replay and full data/governance migration are pending. Do not infer cutover from green CI or an isolated canary. No incremental paid spend or new control plane.


Run `node scripts/hatchable-consolidation-inventory.mjs` from the exact candidate source checkout with the pinned PGlite dev dependency. It applies all migrations to an isolated in-memory database and prints schema-only metadata: base tables, incoming and outgoing foreign keys, constraint definitions, indexes, user triggers and dependent views. It does not query production or export production row values.

Observed at main 7bc6872177640d9412f88e31afb6b1a3e04e9c41: 66 migrations, 73 application tables, 50 tables participating in foreign keys, 37 with user triggers, 2 with dependent views, zero tables without any of the inventoried safeguards. This is a source-derived inventory, not proof of live schema parity. The candidate function is deliberately conservative: missing evidence, populated tables, references, or any inventoried dependency block candidate eligibility; even eligible results never authorize retirement. Other dependency classes (functions, dynamic SQL, external consumers, privileges, sequences, RLS, etc.) require separate review.

A final migration design must reach the provider quota before the first blocked additive migration, preserve all data and runtime consumers, and accommodate old active code while the platform migrates. Do not rewrite applied migration files, forge migration ledger entries, or use direct production DDL to bypass deploy validation. An offline green migration chain does not prove a production cutover.

The existing MCP architecture (docs/integrations/SPEC.md) remains unchanged: native Hatchable resource and separate OAuth identities. No new broker, Cloudflare storage authority or token custody. Provider feedback #2933 is the least-disruptive route if a no-cost capacity exception is granted.

Verification: `node --test test/hatchable-consolidation-inventory.test.mjs test/hatchable-table-quota.test.mjs`.
