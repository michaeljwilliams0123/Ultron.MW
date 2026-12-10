# Wave 1H — dispatch replay domains (research only)

Exact source reference: 77357a0b02bac6981a4e5ceb05c3cb90b7d3d95e. Research parent: 2cce03871172cf90bf8242bb3c3b20e831eaf701. Relevant migration and endpoint files byte-identical between refs (git diff empty).

## Result
- Combine GitHub approval nonce, edge release dispatch nonce, and source/window admission into one typed anchor with separate unique domains, original timestamps, exclusive shapes, and compatibility views.
- Scratch PGlite 0.5.15: 9/9 focused checks; 10/10 integrated checks over 62 historical migrations plus Wave 1A–1D compatibility SQL. Four earlier reductions plus two new reductions: 67 -> 61 physical tables. Pending 0060–0063 apply successfully in scratch and project 67 tables, still 17 over cap (19 over 48-table target).
- Prior integrated direct harness independently rerun: 18/18. New integrated run uses prior compatibility views, not their direct adapter cutover.
- Real endpoint SQL inserts and duplicate suppression tested on compatibility views and direct table; duplicate test uses serialized PGlite calls, not native multi-session concurrency.
- Live aggregate only: approval 701, dispatch 11, window 8. No live values copied and no production DDL or provider dispatch executed.

## Before promotion
Verify every nonce consumer (including CTE admissions and join-based execution), production catalog dependencies, native multi-session concurrency, full runtime security suite, backup/rollback, lock time, and actual Hatchable relation quota semantics. Keep compatibility views while old app is running; do not remove until route cutover is verified. No production migration in this PR; do not deploy. No new paid services.

Run from repo root with installed pinned PGlite:
```sh
node docs/research/db-consolidation-wave0/wave1h-dispatch-replay-prototype.mjs
node docs/research/db-consolidation-wave0/wave1h-dispatch-replay-prototype.mjs --historical
```
