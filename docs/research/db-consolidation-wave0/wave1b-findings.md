# Wave 1B integrated prototype findings (research only)
Baseline fbf4ab1d; predecessor a2ab153. Executed on SD009WC7 using installed PGlite, ephemeral database and synthetic data only. All 62 historical migration files through 0059 applied unchanged before both new harnesses.

- Events: 10/10 checks; combined Wave 1A + 1B 67 -> 64 physical tables. Original Council reserve/transition CTE, repair CAS, Omni parent trigger and existing sequence survive. Original event rows/timestamps, typed FK, duplicate constraints and immutability retained; rollback restores original schema.
- Receipts: 9/9 checks; combined event + receipt experiment 67 -> 63 physical tables. Actual HMAC ACK and Ed25519 completion adapters both work through auto-updatable views (including ON CONFLICT DO NOTHING), admit new receipts, reject conflicting/missing routes, and reconcile a synthetic lost acknowledgment with one insert. Historical bytes/fields and timestamps preserved. No real provider action.
- Combined physical savings: 4, no additional physical table created. Five new views replace or expose four removed physical tables and a renamed anchor, so all-relation inventory rises from 68 to 69 (63 tables + 6 views). If views count, this version is NOT a quota solution. If only physical tables count, unchanged pending 0060–0063 still add 6, yielding 69 physical tables, 21 above target 48.
- PGlite is PostgreSQL-compatible but single-session; no native concurrent PostgreSQL, Hatchable gateway or deployed-candidate acceptance established. No claim of safe production migration. Do not place SQL under deployable migrations. The oracle anchor has additional event rows; audit unfiltered readers and role-specific access before reuse. Shared receipt anchor's serial sequence may acquire gaps; original receipt identifiers preserved, not exact future sequence continuity. View permissions/SDK table metadata, locks, rollback of in-flight writers and row-level constraints still require real environment validation.
- Provider quota ticket #2952 remains unresolved in available evidence. No new project, paid service, production DDL, release authorization change or migration ledger mutation.

## Reproduce
Set ULTRON_DEPENDENCY_ROOT to an existing checkout containing @electric-sql/pglite, then run:
`node wave1b-events-prototype.mjs --historical`
`node wave1b-receipts-prototype.mjs`

## Next
Continue with remaining typed receipt/event candidates and full direct-adapter variant; leave core brain_events and mutable execution ledgers separate until call-site review. Validate native concurrency and exact quota rule; then plan quota-safe prefix migration before unapplied 0060–0063. Do not rewrite the six pending tables into generic JSON or weaken admin reservations/ticket uniqueness. Preserve exact source authorization and production acceptance gates.
