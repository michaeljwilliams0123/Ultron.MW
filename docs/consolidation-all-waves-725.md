# Ultron.MW — All-Waves Schema Consolidation & Release Recovery Specification (#725)

**Branch:** `gemini/wave1-integrated-consolidation-20261209`<br>
**Live Production Baseline:** Hatchable `proj_A6GCXRSKizko` (`v191`, 67 application tables, 68 physical base tables including `__hatchable_migrations`, 1 view `brain_admin_passkey_effective_capabilities`)<br>
**Pending Migrations (`0060–0063`):** `+6` tables (`73` application / `74` physical projected)<br>
**Provider Free-Tier Allowance:** `50` tables (`45` sustainable target; counting basis unconfirmed pending feedback `#2933`)<br>
**Operational Posture:** Read-only production (`0` production DDL, `$0` incremental spend, `main` untouched).

## 1. Recovery Strategy & Consolidation Economics

Retain **Direction C → A** (provider quota exception `#2933` + `v191` bridge) as the primary release recovery path, with **Direction B** developed offline as an isolated fallback. Consolidation alone cannot reach the 50-table allowance under the current design.

| Stage | Application Tables | Physical Tables (incl. bookkeeping) | Notes |
|---|---:|---:|---|
| Current `v191` (`0001–0059`) | 67 | 68 | Live production baseline |
| Pending migrations (`0060–0063`) | 73 | 74 | `+6` tables |
| Wave 1 (Receipt Hub + Council) | 70 | 71 | `-3` tables; tested in `test/wave1-integrated-consolidation.test.mjs` |
| Wave 2 — viable candidates (3) | 67 | 68 | Realistic near-term Wave 2 reduction (`-3`) |
| Wave 2 — theoretical maximum (12) | 58 | 59 | Unapproved; 9 candidates deferred/held |
| Wave 3 — theoretical maximum (3) | 55 | 56 | Security tables remain isolated |
| Provider free-tier allowance | 50 | Counting basis unconfirmed | Pending `#2933` |

## 2. Wave 1 — Integrated Offline Acceptance & Gates G6–G10

`test/wave1-integrated-consolidation.test.mjs` integrates the 3-domain receipt hub (`c06_live_receipts`, `governance_acceptance_receipts`, `brain_readback_oracle_events` → `brain_evidence_receipt_hub`) and Council observation consolidation (`brain_council_observations` → `brain_council_observation_attempts`), incorporating engineering gates **G6–G10**:

- **G6 — Migration accounting:** Reconciles application tables, physical base tables (`+1` `__hatchable_migrations`), views, and migration range (`0001–0059` = 62 files, `0060–0064` = 5 files: `0060–0063` add the `+6` tables above, `0064` adds no table: it replaces four `CHECK` constraints on three release-authority tables with wider ones that admit Cloudflare edge-shield targets, and its authority semantics are not reviewed here) at every boundary.
- **G7 — Data conservation:** Verifies byte-for-byte source-to-target record preservation across all 3 receipt domains and historical `brain_council_observations` backfill into `brain_council_observation_attempts` + compatibility view.
- **G8 — Writer parity & conflict targets:** Proves PostgreSQL rejects `ON CONFLICT (...)` against bare compatibility views (`c06_live_receipts`, `governance_acceptance_receipts`, `brain_readback_oracle_events`), requiring writers using `ON CONFLICT` to target `brain_evidence_receipt_hub` in the same cutover release while plain `INSERT`/`SELECT` remain view-compatible.
- **G9 — Native PostgreSQL / independent sessions:** Concurrent contention is exercised in PGlite (`Promise.all`), with explicit tracking that true multi-session `FOR UPDATE` lock contention requires native PostgreSQL (`DATABASE_URL`) verification in staging.
- **G10 — Release compatibility & transactional rollback:** Verifies actual `BEGIN` → DDL + backfill + `DROP TABLE` → `ROLLBACK` restores pre-migration table counts, base table types, and historical rows cleanly.

## 3. Wave 2 — Recommended Execution Order (Read-Only Dependency Audit)

| Sequence | Consolidation | Disposition | Key Dependency / Constraint Finding |
|---:|---|---|---|
| 1 | `repair_pr_attempts` → `capability_attempts` | **Advance** | Zero incoming FKs; preserve `pr_number` in `receipt` JSONB |
| 2 | `brain_autonomous_repair_events` → `brain_events` | **Conditional** | Composite PK `(repair_id, version)`, FK to `brain_autonomous_repairs` `ON DELETE RESTRICT`, `brain_autonomous_repair_guard` trigger (`0039`) |
| 3 | `brain_omni_transition_events` → `brain_events` | **Conditional** | `event_id UUID` + `(event_id, seq)` tied to `brain_omni_shadow_events` |
| 4 | Seven additional candidates | **Defer** | `brain_autonomous_repairs`, `mahoraga_actions`, `brain_deep_objectives`, `council_room_jobs`, `brain_omni_execution_state`, `brain_mcp_mutations`, `brain_github_deep_mutations` |
| 5 | Two high-risk candidates | **Hold** | `brain_omni_shadow_events` (FK from `brain_omni_advisory_signatures`, trigger `0049`), `github_pr_comment_executions` (3 unique constraints) |

## 4. Wave 3 — Security Isolation

Maintain separation of all **17 authorization and security tables**; keep the 3 proposed challenge/nonce consolidations optional and preserve all 4 trust boundaries regardless of physical schema consolidation.
