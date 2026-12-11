# Hatchable table quota preflight (#725)

Before any production publish, obtain fresh catalog and applied-migration metadata through the authorized Hatchable SQL gateway. Do not export row contents or secrets.

```sql
SELECT table_name, table_type FROM information_schema.tables WHERE table_schema=current_schema() ORDER BY table_name
SELECT filename FROM __hatchable_migrations ORDER BY filename
```

Run those as separate calls. Make a local JSON snapshot (do not commit it) with observedAt (UTC ISO timestamp at collection), limit (last documented provider limit for a conservative block, or current confirmed limit for a pass), tables (first result rows), and applied (second result filenames). Then run on the exact source checkout:

```sh
node scripts/check-hatchable-table-quota.mjs /path/to/snapshot.json
```

For a positive result also include an `entitlement` object with `projectId` = `proj_A6GCXRSKizko`, `limit` matching the snapshot, `observedAt` (fresh provider evidence read within five minutes), `source` = `provider-console` or `provider-support`, `reference` (non-secret provider confirmation identifier), and `maxIncrementalPaidCents` = 0. An operator must verify the evidence directly; these fields are not a signed provider attestation. Never construct evidence from an estimate or a hypothetical exception. A historical limit may still block without this object.

Exit 0: this quota check alone passes; continue other release checks. Exit 1: block deployment. Exit 2: missing/stale/unreviewed evidence; block deployment. Never substitute the platform dry-run for this check while #725 remains open. Do not retry on an unchanged blocked state.

The conservative model excludes the platform migration ledger and views, matching the observed 67 application tables and first-migration projection of 69. Four reviewed pending migrations produce a projected 73. The model pins normalized SQL SHA-256 and explicit additive effects; new or modified pending migrations require reviewed effect updates. It does not execute SQL, infer plan entitlements, replace provider validation or authorize deployment. The snapshot is not an independently signed attestation; operators must obtain it directly and immediately before publishing. A limit change requires provider confirmation.

Provider feedback #2933 requests consistent dry-run enforcement and a zero-cost existing-project quota exception. Without such an exception, a separate reviewed lossless migration design is needed; do not remove authority, idempotency, or receipt tables to satisfy the count. No production mutation is performed by this guard.

Regression: `node --test test/hatchable-table-quota.test.mjs`.
