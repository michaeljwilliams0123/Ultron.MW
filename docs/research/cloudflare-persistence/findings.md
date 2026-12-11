# Cloudflare persistence alternative — research / throwaway prototype
Source baseline: 380a124b498ed857f4ce556c41c3fa2d0de0214c. Related: #725, #629, #698.
Decision question: Can existing Cloudflare infrastructure replace the Hatchable table-quota dependency while preserving the zero-incremental-cost and authoritative ledger contracts?

## Primary evidence
- Cloudflare account API: 11 Workers, 2 D1 databases, 4 Durable Object namespaces, 4 queues, 0 Hyperdrive configurations and 0 KV namespaces; R2 returned enablement required. Account subscription read denied (billing scope absent). No resource created or changed. Counts are a point-in-time observation, not proof of capacity, availability or spend.
- Existing public repository code: cloudflare/agent-relay/schema-v3.sql, cloudflare/edge-shield/wrangler.lite.toml, cloudflare/edge-shield/src/ and cloud/hatchable/migrations/. Current edge configuration still depends on Hatchable. Two D1 databases are already bound to deployed Workers, so neither is assumed empty or available for destructive experimentation.
- [D1 limits](https://developers.cloudflare.com/d1/platform/limits/): free plan 10 databases, 500 MB each, 5 GB account total, 50 queries per invocation (batch counts as one), 100 bound parameters, 5 compound SELECT terms. No 50-table limit listed; not a guarantee that the Ultron schema is compatible. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/): 5 million rows read and 100,000 rows written per day on Free. [D1 batch semantics](https://developers.cloudflare.com/d1/worker-api/d1-database/): transactional batch rollback on statement failure.
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/): Free 100,000 requests/day, 10 ms CPU, 5 Cron Triggers per account; keep heavy compute in existing execution surfaces. [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/): free usage only for SQLite-backed objects, finite quotas.
- [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/): 100,000 database statements/day on Free; origin database separate, PlanetScale purchase is pay-as-you-go. [Hyperdrive FAQ](https://developers.cloudflare.com/hyperdrive/reference/faq/): cache does not invalidate on writes; use cache-disabled access for authorization, fencing and receipt readback.
- Repo scan (heuristic, not exhaustive): 36 migration files match PostgreSQL-specific patterns; 44 API/lib files match locking/JSONB/advisory lock patterns. Existing governance requires one canonical task/lease/receipt owner, not parallel schedulers.

## Prototype
Run from repo root with existing Node 24 and installed lockfile dependencies:
`node docs/research/cloudflare-persistence/prototype.mjs`

Executed local in-memory PostgreSQL-compatible PGlite and SQLite. Actual unmodified migration files: 66/66 applied in PGlite, 73 application tables. SQLite failed at 0001_tasks.sql near "(" (0/66 applied). Actual D1-oriented relay v3 schema loaded in local SQLite; 8 assertions for duplicate insert, exclusive claim, stale generation rejection, acknowledgement, replay and rollback passed. Added 71 dummy tables to the two relay tables: 73 local SQLite tables, not a live D1 quota test. Exit 0 is successful research execution, not PostgreSQL-to-D1 compatibility or production acceptance.

## Review and decision
- Critical: a whole-database D1 swap is not drop-in. Preserve PostgreSQL locks, JSONB, trigger/constraint and CTE mutation semantics. A successful local SQLite relay test cannot prove D1 concurrency, overload, quotas or provider behavior.
- Critical: keep one canonical authority ledger and one scheduler. Do not mirror authoritative grants into two independently writable databases. Never cache authority reads.
- Required: validate existing PostgreSQL origin accessibility using a scoped credential and secure transport before proposing Hyperdrive. Do not expose a local database directly to the internet. Billing read and current entitlement evidence required before a live write or new binding.
- Required: inventory actual request/CPU/row consumption, validate every migration plus concurrent fencing/idempotency, data export/restore, cutover fencing and rollback. No private row export to public repo.
- Recommended: use existing Workers / Queues / Durable Objects for transport and coordination, GitHub Actions for bounded execution, retain PostgreSQL for the authoritative relational ledger. Keep Hatchable UI until a reviewed single-writer cutover. D1 is appropriate for bounded relay and non-authoritative projections, not a direct replacement for the 73-table core. Prefer the existing-project quota exception if it arrives; otherwise evaluate existing local PostgreSQL through secure connectivity or explicitly approved free managed PostgreSQL.

No new services, paid jobs, production data writes, schema changes, route changes or credentials created. Prototype is throwaway, not for landing. No independent external reviewer was invoked.
