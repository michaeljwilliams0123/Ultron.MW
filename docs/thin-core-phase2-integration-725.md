# Ultron.MW — Phase 2 Transactional Thin Core Integration (#725)

**Branch:** `gemini/thin-core-phase2-integration-20261209`  
**Integrates:** Wave 1 Consolidation (`PR #730`) + Transactional Thin Core Contract (`PR #731`) + Shared ChatGPT-Plan Safeguard (`PR #732`)  
**Operational Posture:** Offline / CI-ephemeral PostgreSQL 16 validation only (`$0` incremental spend; `main` `3608b5c` and Hatchable `v191` untouched).

## 1. Capacity Accounting (74 → 26 Physical Base Tables)

| Stage | Application Base Tables | Physical Base Tables (incl. `__hatchable_migrations`) | Notes |
|---|---:|---:|---|
| Live `v191` (`0001–0059`) | 67 | 68 | Baseline production schema |
| Pending (`0060–0063`) | 73 | 74 | `+6` tables |
| Wave 1 (`PR #730`) | 70 | 71 | Receipt Hub + Council Observation consolidation |
| **Phase 2 Thin Core Candidate** | **25** | **26** | **24 below Hatchable's 50-table cap** |

### Retained 25 Application Tables (+ `__hatchable_migrations` = 26 Physical)
1. **Control & Authority (3):** `brain_runtime_control`, `brain_owner_autonomy_profile`, `brain_authority_grants`
2. **Execution & Scheduling (5):** `brain_tasks`, `brain_events`, `capability_attempts`, `brain_notes`, `brain_scheduler_slots`
3. **Unified Evidence Hub (1):** `brain_evidence_receipt_hub`
4. **Council & Memory (8):** `brain_council_cases`, `brain_council_assessments`, `brain_council_executions`, `brain_council_execution_events`, `brain_council_observation_attempts`, `brain_council_memory_entries`, `brain_council_memory_snapshots`, `brain_council_scorecard_rows`
5. **Conversational Approval & Sandbox (3):** `council_room_approvals`, `brain_admin_sandbox_attempts`, `brain_admin_sandbox_reconciliations`
6. **Outbox, Inbox & Actions (5):** `brain_continuum_outbox`, `brain_continuum_routes`, `brain_signed_inbox`, `brain_signed_admission_guard`, `mahoraga_actions`

*(48 redundant/offloadable tables — passkey/challenge/nonce/vault tables offloaded to Cloudflare Access/KV + GitHub OIDC, external Composio/HF/GitHub mirror tables, legacy multi-view `council_room_*` UI tables, and duplicate receipt/shadow tables — are retired cleanly with zero dangling foreign keys.)*

## 2. Wave 1 Writer Cutover (`G8` Resolution)

All four Wave 1 writers target base tables directly rather than `ON CONFLICT` against compatibility views:
- `c06_live_canary`, `governance_acceptance`, `readback_oracle_reporter` → `INSERT INTO brain_evidence_receipt_hub ... ON CONFLICT (<domain_key>) DO NOTHING`
- `council_observation_ingress` → `UPDATE brain_council_observation_attempts SET observation_digest = ..., ... WHERE attempt_id = $2 AND observation_digest IS NULL AND revoked_at IS NULL AND expires_at > GREATEST($13::timestamptz, clock_timestamp())`

## 3. Integrated Acceptance Suite (`test/thin-core-phase2-integration.test.mjs`)

- **G6 / T9:** Verifies exact relation counts (`67 -> 73 -> 70 -> 25` app / `26` physical) across every boundary.
- **G7 / T8:** Verifies byte-for-byte historical data conservation across all 3 receipt domains and `brain_council_observations`.
- **G8 / G9:** Verifies hub-targeted writer parity, idempotent replay, `CONFLICT_ABORT` on divergent replay, and multi-session native PostgreSQL 16 `FOR UPDATE` / advisory lock contention.
- **G10:** Clones the 74-table native PostgreSQL 16 database and verifies `BEGIN` → full `74 → 26` consolidation → `ROLLBACK` restores all `74` physical tables and historical rows cleanly.
- **T1–T7:** Exercises owner-only `$0` approval binding, single-use reservation, active-resource serialization, stop-version/stale-head fencing, reconciliation hold, and independent verifier receipt enforcement.
