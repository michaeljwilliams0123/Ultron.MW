# Live D1 feasibility acceptance — 2026-12-10
Baseline main: 380a124b498ed857f4ce556c41c3fa2d0de0214c; prior prototype 3ab0c3b1e564d006987b8ef127dc31ae982ccc71. Related #725.

## Actual provider-side writes, existing staging database only
Target: ultron-agent-relay-v3-staging, existing RELAY_DB binding. Inventory before: _cf_KV, agent_relay_v3_events, agent_relay_v3_nonces. No application rows, routes, queue consumers, credentials, or live Worker code modified.
1. Admin CREATE TABLE ultron_research_canary_20261210 succeeded; primary catalog readback verified.
2. Insert 100 synthetic task IDs with ON CONFLICT(id) DO NOTHING: 100 writes at logical row level; identical replay 0.
3. Eight simultaneously submitted SQL requests for conditional claim of pending rows: changes [0,100,0,0,0,0,0,0]. One bulk claimant; not per-task scheduling or eight independent distributed Worker executions.
4. Stale fencing generation and incorrect lease each affected 0 rows.
5. Correct completion affected 100; replay 0. Primary readback total=100, completed=100, distinct receipts=100, min/max generation=1. Receipts are synthetic unique strings, not owner-signed production receipts.
6. Two-statement batch with CHECK-violating second insert: HTTP 400 code 7500, expected constraint failure. Primary readback zero rows for both rollback IDs; completed=100 unchanged.
7. Exact scratch table preimage verified, dropped, catalog restored to original three tables.
8. Separate capacity experiment: 73 uniquely prefixed scratch tables created in one batch; catalog confirmed all 73 (76 total incl. existing three). Exact 73 scratch tables dropped, catalog confirmed original three names restored. 146 reported rows written for create batch. No claim of full 73-table application schema compatibility.
Workload API metadata: 600 row writes and 1902 row reads (excludes setup, rollback, readbacks and cleanup outside workload call). No paid services created, no paid inference, no new database/Worker; account billing scope remains unavailable, actual invoice delta not independently verified.

## Origin and quota blockers
GitHub #725 remains open: prior v192 failed migration 0060 at 69 projected tables versus Hatchable 50-table free limit. Fresh Hatchable dry-run reports ok, 66 migrations and next version 192. Fresh catalog count query returned SQLSTATE 57014 statement timeout; do not treat dry-run as quota clearance.
Cloudflare Tunnel list returned no tunnels. Hyperdrive prior inventory had no configurations. Authorized workstation inspection found no psql/postgres/docker/cloudflared commands or PostgreSQL service/listener on 5432; not proof of absence elsewhere. No reachable independent PostgreSQL origin or scoped credentials verified. Do not create Hyperdrive or expose workstation database yet.
Cloudflare official docs: D1 SQL API rejects explicit BEGIN/COMMIT, batch is transactional; use atomic conditional mutations rather than emulating row locks. Free-plan daily read/write enforcement began 2026-09-01. Hyperdrive can connect via Workers VPC (recommended private path) or Access-protected Tunnel; caching disabled for authority. Links: https://developers.cloudflare.com/d1/worker-api/d1-database/ ; https://developers.cloudflare.com/d1/sql-api/sql-statements/ ; https://developers.cloudflare.com/hyperdrive/configuration/connect-to-private-database-vpc/ ; https://developers.cloudflare.com/hyperdrive/concepts/query-caching/ ; https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/

## Decision
Live D1 clears the narrowly defined table-count and basic transactional coordination feasibility questions. Not a PostgreSQL replacement: prior actual migration replay failed at 0001 in SQLite, and PostgreSQL-specific runtime behavior remains. Keep existing ledger single-writer, use D1 for bounded non-authoritative relay/projections, use existing Workers/DO/Queues only after independent integration and entitlement review. Next compare lossless consolidation vs securely accessible PostgreSQL with a read-only contract inventory; prototype real lease expiry/reclaim, fencing across failure and concurrent per-task claims, source-to-target data reconciliation and rollback. No production acceptance or deployment claimed.
