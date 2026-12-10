# Ultron.MW — Phase 2 Transactional Thin Core Integration (#725)

**Branch:** `gemini/thin-core-phase2-integration-20261209`

**Integrates:** Wave 1 (#730), transactional contracts (#731), provider safeguards (#736), release-retention repair (#735).

**Operational posture:** Synthetic offline / CI-ephemeral PostgreSQL 16 validation only. No deployable DDL or runtime writer changes are included. Production v191 remains unchanged by this work.

## 1. Capacity accounting

| Stage | Application base tables in public | Physical base tables in public (including migration ledger) |
|---|---:|---:|
| Observed v191 baseline | 67 | 68 |
| Replay including pending migrations | 73 | 74 |
| Wave 1 candidate (#730) | 70 | 71 |
| Phase 2 retention candidate (#734 + #735) | 31 | 32 |

The Phase 2 PGlite fixture also creates four separate contract-test tables, bringing the all-user-schema count to 36. This is synthetic table accounting, not a provider quota check or proof of quota-safe migration ordering. The original 26-public-table proposal has been superseded in this test candidate by retaining six release/provider-effect tables:

- `brain_deployment_release_receipts`
- `brain_autonomous_release_claims`
- `brain_standing_release_policies`
- `brain_release_dispatch_nonces`
- `brain_release_dispatch_windows`
- `brain_mcp_provider_writes`

## 2. Acceptance evidence and scope

- PGlite: replay of all source migrations; selected historical receipt and Council observation checks; rewritten hub-targeted SQL and duplicate-replay checks; direct Council attempt-row update; selected transactional contract operations.
- PGlite: separate seeded release receipt preservation regression, including row equality, immutable trigger and grant foreign-key restriction.
- Native PostgreSQL 16: isolated schema replay, public count 74 to 32, transactional rollback restoring the original table count, and observed lock contention for competing reservations.
- Existing Wave 1 and Thin Core native tests remain registered separately in the integration lane. They supply additional evidence, not a substitute for Phase 2 conservation or runtime acceptance.

The test harness deliberately exercises candidate retirements, including DROP CASCADE in disposable databases. These are not approved production migrations. The Phase 2 native replay does not seed and compare every retired domain. Its duplicate checks and synthetic transactional contract must not be described as full production writer parity or full T1–T10 acceptance.

## 3. Production hold

Before production cutover: inventory and preserve every retired domain and dependent constraint; reconcile the candidate contract with the latest standalone immutable approval/attempt guards; implement and test actual runtime adapters; validate upgrade ordering against the provider limit at every boundary; verify rollback and independent provider effects; obtain existing release authorization. No replacement of transactional passkey, nonce, grant or other authority mechanisms by eventually consistent caches is established here.

`productionAccepted=false` remains the native fixture result. Green CI is not permission to deploy.
