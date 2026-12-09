# Ultron.MW — All-Waves Schema Consolidation & Release Recovery Specification (#725)

**Branch:** `gemini/wave1-integrated-consolidation-20261209`  
**Live Hatchable Baseline (`proj_A6GCXRSKizko`):** `v191` live (`67` application tables, `68` physical base tables including `__hatchable_migrations`, `1` view `brain_admin_passkey_effective_capabilities`)  
**Pending Migrations (`0060–0063`):** `+6` tables (`73` application / `74` physical projected)  
**Provider Free-Tier Allowance:** `50` tables (`45` sustainable target)  
**Decision:** **Direction C → A** (maintain `v191` bridge while pursuing provider quota exception `#2933`), with **Direction B** developed offline as an evidence-driven fallback.  
**Operational Posture:** Read-only production (`0` production DDL, `$0` incremental spend, `main` untouched).

---

## 1. Consolidation Trajectory & Mathematical Constraint

| Stage | Application Tables | Physical Tables (w/ bookkeeping) | Status |
| :--- | :---: | :---: | :--- |
| Current live (`v191`, post-`0059`) | 67 | 68 | Grandfathered above 50 |
| After pending `0060–0063` (`+6`) | 73 | 74 | Blocked at `0060` |
| **Wave 1** (`-2` Receipt Hub, `-1` Council) | 70 | 71 | Integrated harness in `test/wave1-integrated-consolidation.test.mjs` |
| **Wave 2** (3 structurally viable candidates) | 67 | 68 | Read-only dependency audit complete below |
| **Wave 2** (Optimistic max all 12 candidates) | 58 | 59 | 9 candidates blocked/deferred by FKs, triggers, or invariants |
| **Wave 3** (3 challenge/nonce pairings) | 55 | 56 | On hold; insufficient alone to reach `50` or `45` |

Even if every theoretical Wave 1–3 reduction succeeded (`73 → 55`), Ultron would still exceed the `50`-table limit—confirming why **#2933 (Direction A)** is the primary path while **Direction B** eliminates duplicated mechanisms offline.

---

## 2. Wave 1 — Integrated Offline PostgreSQL Acceptance Harness

**Test file:** `test/wave1-integrated-consolidation.test.mjs`  
**Run command:** `node --test test/wave1-integrated-consolidation.test.mjs`

Combines:
1. **Three-Domain Receipt Hub (`-2` tables):** Consolidates `c06_live_receipts`, `governance_acceptance_receipts`, and `brain_readback_oracle_events` into `brain_evidence_receipt_hub` with updatable compatibility views (`WITH LOCAL CHECK OPTION`), `BEFORE INSERT` domain inference defaults, and immutability triggers (`receipt-immutable`).
2. **Council Observation Consolidation (`-1` table):** Folds `brain_council_observations` into `brain_council_observation_attempts` with `wave1_observation_guard_trg` and `wave1_observation_receipt_complete`.

### 12-Category Acceptance Matrix
1. **Migration replay:** Replay all `62` applied migrations (`< 0060`), then all `4` pending (`0060–0063`).
2. **Row preservation:** Byte-for-byte `to_jsonb` reconciliation before and after cutover.
3. **Conflict detection (`evaluateConflictDiff`):**
   - New `(domain, originalId)` → `INSERT`
   - Identical canonical SHA-256 content digest → `SAFE_REPLAY`
   - Divergent content digest → `CONFLICT_ABORT` (never silent `ON CONFLICT DO NOTHING`)
4. **Historical receipts:** Preserve original IDs, timestamps, digests, signatures, and sequence high-water marks; record any migration digest separately.
5. **Foreign keys:** Zero orphaned records; `brain_council_observation_attempts.execution_key` FK remains enforced (`23503`).
6. **Triggers:** Domain-specific immutability, quota/stop fences, and oracle identity checks preserved.
7. **Writer compatibility:** Existing `v191` SQL writers continue operating through compatibility views.
8. **Concurrency:** Simultaneous identical writes yield `1` insert and `0` duplicates.
9. **Idempotency:** Repeated replay operations remain safe.
10. **Authorization:** Cross-domain forgery (`ambiguous-domain`) and tampered receipts rejected.
11. **Rollback:** Logical rollback demonstrated without exceeding quota.
12. **Capacity:** Physical table count logged at every boundary (`67 → 68 transient → 65 pre-0060 → 71 post-0063 → 70 post-Council`).

---

## 3. Wave 2 — Read-Only Dependency Analysis (All 12 Candidates)

Verified against live Hatchable `get_schema` (`proj_A6GCXRSKizko`) and `cloud/hatchable/migrations/`:

| Candidate | Potential Reduction | Verified Blockers / Invariants | Disposition |
| :--- | :---: | :--- | :--- |
| `repair_pr_attempts → capability_attempts` | 1 | No incoming FKs; `(attempt_key, fingerprint, phase, pr_number)` maps cleanly if `pr_number` is preserved in `receipt` JSONB | **Advance 1st** (after Wave 1 passes) |
| `brain_autonomous_repair_events → brain_events` | 1 | Composite PK `(repair_id, version)`, FK to `brain_autonomous_repairs(repair_id) ON DELETE RESTRICT`, `brain_autonomous_repair_guard` trigger (`0039`) | **Advance 2nd** (preserve composite uniqueness + FK parity) |
| `brain_omni_transition_events → brain_events` | 1 | `event_id UUID` + `(event_id, seq)` index tied to `brain_omni_shadow_events(id)` | **Advance 3rd** (preserve `event_id` referential check) |
| `brain_autonomous_repairs → brain_tasks` | 1 | Referenced by `brain_autonomous_repair_events(repair_id) ON DELETE RESTRICT` | **Defer** (blocked until repair events move) |
| `brain_omni_shadow_events → brain_events` | 1 | Referenced by `brain_omni_advisory_signatures(event_id) ON DELETE RESTRICT`, `UNIQUE(grant_id)`, `UNIQUE(nonce)`, `brain_omni_shadow_guard_trg` (`0049`) | **Eliminate / Hold** |
| `mahoraga_actions → brain_mcp_provider_writes` | 1 | Referenced by `mahoraga_mcp_authority(action_id)`, `UNIQUE(task_id)`, `last_scanned_at` fairness index (`0005`, `0030`) | **Eliminate / Hold** |
| `brain_deep_objectives → brain_tasks` | 1 | `UNIQUE(issue_number)`, `UNIQUE(external_url)`, `profile_version`/`stop_version` fencing | **Defer** |
| `council_room_jobs → brain_tasks` | 1 | Dual state machines (`state` + `execution_state`), `UNIQUE(message_id)`, `UNIQUE(task_id)`, `UNIQUE(idempotency_key)` | **Defer** |
| `brain_omni_execution_state → brain_tasks` | 1 | `inbox_id` 1:1 PK, `UNIQUE(github_idempotency_key)`, `UNIQUE(ingress_nonce)`, `owner_grant_id` FK to `brain_authority_grants`, monotonic `retry_count` trigger (`0047`) | **Defer** |
| `brain_mcp_mutations → brain_mcp_provider_writes` | 1 | `grant_id UNIQUE` FK to `brain_authority_grants` + immutable trigger (`0029`); target enforces `UNIQUE(resource_key)` which source lacks | **Defer** |
| `brain_github_deep_mutations → brain_mcp_provider_writes` | 1 | Non-unique `grant_id` FK to `brain_authority_grants`, `CHECK ((state='verified')=(receipt IS NOT NULL))` (`0045`) | **Defer** |
| `github_pr_comment_executions → brain_mcp_provider_writes` | 1 | `UNIQUE(grant_id)`, `UNIQUE(provider_comment_id)`, `UNIQUE(repository, target_number, body_sha256)` | **Defer** |

---

## 4. Wave 3 — Security & Authorization Consolidation (Hold)

All **17 Authorization & Security** tables remain isolated unless `#2933` fails and necessity is proven. Only symmetric, non-credential challenge/nonce pairs are candidates (`-3` max):
1. `brain_owner_passkey_challenges` + `brain_admin_passkey_stepup_challenges`
2. `brain_github_approval_nonces` + `brain_release_dispatch_nonces`
3. `brain_merge_policy_challenges` + `brain_standing_policy_challenges`

**Non-negotiable boundaries (never merge across):**
- **Authority:** Owner credentials, scoped grants, revocation, `brain_runtime_control`
- **Execution:** Task ownership, leases, fencing, idempotency
- **Evidence:** Independently observed provider effects and immutable historical receipts
- **Release:** Deployment initiation vs. independent verification vs. signed attestation (`brain_deployment_release_receipts` / `brain_autonomous_release_claims`)

---

## 5. Five Required Playbook Refinements

1. **Grandfathered quota behavior:** Ultron is already above `50` (`67/68`); confirm via `#2933` whether net-reducing migrations are allowed from a grandfathered state.
2. **Content-diffed backfills:** Replace silent `ON CONFLICT DO NOTHING` with `evaluateConflictDiff` so divergent records abort instead of concealing data loss.
3. **Transactional dual-write / reconciliation:** Require transactional consistency or durable reconciliation, including rollback while `v191` code remains active.
4. **Quota-safe rollback:** Any rollback path must fit inside the active table quota without relying on out-of-quota `DROP` + `RESTORE`.
5. **Live canary preservation:** Existing live canaries remain valid evidence; only provenance, release authorization, and scheduler SLOs (`#524`) remain open.
