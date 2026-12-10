# Wave 1 proof of concept — not a production migration

Source fbf4ab1d, Wave 0 evidence c91c073. Scope: actual migrations 0038/0039 and actual oracle/repair adapters in a disposable PGlite database. Synthetic data only, no external writes.

## Alternatives
A. Reuse existing oracle table and compatibility view: 3 -> 2 physical tables in the slice; both original adapters run unchanged. Relation count including views stays 3. View quota and Hatchable gateway compatibility unknown.
B. Reuse same anchor, direct adapter: no compatibility view. Physical and total relation count both drop by 1. Requires coordinated adapter rollout; old repair writers fail after removal. Only a direct SQL adapter substitution was prototyped; not production implementation.
C. Create a new generic ledger: deferred. Increases peak table count and risks losing typed constraints.

## Executed checks (11/11)
Original DDL/adapters, transaction rollback, physical count, exact row/timestamp preservation, oracle replay/conflicting digest, original repair CTE and stale CAS, duplicate sequence, FK and non-null, cross-stream and malformed evidence, update/delete/truncate denial, direct adapter without view.

Actual PGlite scratch database, not native multi-session PostgreSQL or hosted Hatchable migration acceptance. No concurrency benchmark, row-level access or gateway write-through-view test. Existing oracle PK is replaced by unique attempt_id with explicit domain checks; review all consumers before considering this anchor. Existing oracle rows must satisfy strict JSON field equality; conflicts abort. No CASCADE; copy verified by bidirectional EXCEPT ALL. No claim of quota relief if views count.

## Release hold
Production v191, main fbf4ab1d; staged 0060–0063 unchanged. One potential physical table saving is not a full Wave 1 or quota solution. Do not install prototype SQL in migrations. Confirm capacity and migration enforcement with Hatchable; provider feedback #2952. Native PostgreSQL concurrency, old-runtime compatibility, 67-to-48 plan and rollback rehearsal remain mandatory. Preserve admin intent tickets, bindings, signed evidence and unresolved execution fences. No additional paid services.

Run from this folder: set ULTRON_DEPENDENCY_ROOT to an existing checkout with repository PGlite dependency installed; node wave1-prototype.mjs.
