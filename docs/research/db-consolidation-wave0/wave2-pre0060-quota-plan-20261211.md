# Issue #725 — Wave 2 Lossless Pre-0060 Table Consolidation Plan (2026-12-11)

- **Issue:** `#725` (`P0: v192 production deployment blocked by Hatchable free-tier table quota`)
- **Live Baseline (`proj_A6GCXRSKizko`, `v191`):** `67` application base tables + `__hatchable_migrations` (`68` base tables) + `1` view (`brain_admin_passkey_effective_capabilities`).
- **Quota Target:** `<= 50` tables after applying pending migrations `0060–0063` (`+6` tables: `brain_admin_sandbox_attempts`, `brain_admin_sandbox_reconciliations`, `brain_council_observation_attempts`, `brain_council_observations`, `brain_admin_sandbox_executor_bindings`, `brain_admin_sandbox_intent_tickets`), requiring **`<= 44` pre-`0060` application tables** (or `<= 43` if `__hatchable_migrations` counts toward the 50-table cap).
- **Predecessor Baseline (PR #743, Wave 1A–1P):** `15` lossless physical reductions (`67 -> 52` historical app tables -> `58` projected post-`0063`), leaving `8`–`9` additional reductions required.
- **Spend:** `$0` incremental spend; design/specification only — no production DDL or `hatchable:deploy` executed.

## 1. Wave 2 Additional Lossless Reductions (`-11` Physical Tables: `52 -> 41` Pre-`0060`, `47` Post-`0063`)

All Wave 2 merges preserve 1:1 primary/unique keys, foreign keys, `NOT NULL` / `CHECK` domain guards, and append-only immutability triggers, and use **direct adapter SQL** (no compatibility views) so total relation count drops alongside physical table count:

| Wave | Domain Group | Source Tables Merged | Target Physical Table | Net Reduction |
|---|---|---|---|---|
| Wave 2A | Passkey Capabilities (1:1 PK `credential_id`) | `brain_admin_passkey_capabilities`, `brain_owner_passkeys` | `brain_owner_passkeys` (and drop/inline `brain_admin_passkey_effective_capabilities` view) | `-1` table (`-1` view) |
| Wave 2B | Passkey & Enrollment Challenges | `brain_admin_passkey_stepup_challenges`, `brain_owner_passkey_challenges`, `brain_owner_passkey_enrollments` | `brain_passkey_challenges` (domain-tagged `challenge_kind`) | `-2` tables |
| Wave 2C | GitHub Idempotent Executions | `github_idempotent_executions`, `github_pr_comment_executions`, `github_pr_merge_executions` | `github_execution_ledger` (domain-tagged `operation_kind`, preserving `(repository, target_branch)` / `(repository, target_number, body_sha256)` / `(repository, target_number, head_sha)` partial unique indexes) | `-2` tables |
| Wave 2D | Standing Governance Policies | `brain_standing_merge_policies`, `brain_standing_release_policies` | `brain_standing_policies` (domain-tagged `policy_kind`) | `-1` table |
| Wave 2E | Release & Deployment Receipts | `brain_autonomous_release_claims`, `brain_deployment_release_receipts` | `brain_release_receipts` (domain-tagged `receipt_kind`) | `-1` table |
| Wave 2F | Mahoraga Action Authority (1:1 PK `action_id`) | `mahoraga_mcp_authority`, `mahoraga_actions` | `mahoraga_actions` (inline authority columns) | `-1` table |
| Wave 2G | Continuum Route Binding (1:1 PK `delivery_id`) | `brain_continuum_routes`, `brain_continuum_outbox` | `brain_continuum_outbox` (inline `route_source`, `route_sha`, `route_registered_at`) | `-1` table |
| Wave 2H | Repair PR Attempts | `repair_pr_attempts`, `brain_autonomous_repairs` | `brain_autonomous_repairs` (or `repair_ledger` with `record_kind`) | `-1` table |
| Wave 2I | Council Room Jobs & Approvals | `council_room_approvals`, `council_room_jobs` | `council_room_work` (domain-tagged `work_kind`) | `-1` table |

### Projected Table Count Summary

- **Current live `v191` (`0001–0059`):** `67` app tables (`68` incl. `__hatchable_migrations`, `1` view)
- **After Wave 1A–1P (PR #743, `-15`):** `52` app tables
- **After Wave 2A–2I (`-11`):** **`41` app tables** (`42` incl. `__hatchable_migrations`, `0` views)
- **After pending `0060–0063` (`+6`):** **`47` app tables** (`48` incl. `__hatchable_migrations`), leaving **`2`–`3` tables of headroom** under Hatchable's `50`-table Free cap.

## 2. Implementation & Acceptance Gates

1. **Provider Exception Preferred:** Continue monitoring Hatchable support `#2933` / `#2961` / `#2962` / `#2964`; if Hatchable grants a `$0` grandfathered table-quota exception before Wave 2 implementation lands, `v192` can deploy without schema consolidation.
2. **Direct-Adapter Cutover:** Every Wave 1 + Wave 2 consolidated table must update its `cloud/hatchable/lib/` and `cloud/hatchable/api/` SQL queries directly (no compatibility views) so `pg_class` relation count stays `<= 48` post-`0063`.
3. **Native PostgreSQL Concurrency Proof:** Run native PostgreSQL 16.16 (`16`-client race + `EXCEPT ALL` data parity + atomic rollback) across the combined Wave 1 + Wave 2 + `0060–0063` chain before any `hatchable:dry_run_deploy` or `hatchable:deploy`.
