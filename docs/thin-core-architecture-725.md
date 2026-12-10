# Ultron.MW — Conversation-First Thin Core Infrastructure Design (#725)

**Branch:** `gemini/wave1-integrated-consolidation-20261209`<br>
**Owner Direction:** Liberate redundant local security/mirror tables to GitHub + Cloudflare; adopt a 1–3 link, conversation-first ("Grokbot/Dot") control plane; stay strictly `$0` incremental spend and well under Hatchable's 50-table free-tier cap.

## 1. Target Architecture (~15 Physical Tables in Hatchable)

### A. Control Plane & UI (1–3 Clickable Links + Conversational Council)
- **Web UI:** Minimal static/edge view exposing at most **3 links**:
  1. Repository (`michaeljwilliams0123/Ultron.MW`)
  2. Active PR / Release (`PR #730` or current head)
  3. Live Health / Proof Endpoint (`/api/brain/release-proof-edge`)
- **Conversational Execution:** No multi-button `council_room_*` cards or raw table browsers. The Council posts a structured proposal (in chat / PR / Drive ledger), and the owner approves in conversation; GitHub OIDC + branch protection remains the cryptographic execution gate.

### B. Security & State Offloaded to Native Providers ($0 Free Tiers)
- **Cloudflare (Access, Workers KV, Secrets, Edge Shield):**
  - Replaces 10+ local passkey, step-up, `owner_vault`, and TTL nonce/window tables (`brain_admin_passkey_*`, `brain_owner_passkey_*`, `brain_release_dispatch_*`, `brain_github_approval_nonces`).
  - Workers KV enforces short-lived replay nonces with native TTL expiration; Edge Shield protects the 400 MB/day bandwidth target.
- **GitHub (OIDC, Branch Protection, Required Checks, PRs):**
  - Replaces standing policy/challenge tables (`brain_merge_policy_challenges`, `brain_standing_*`) and GitHub mirror tables (`github_idempotent_executions`, `github_pr_comment_executions`, `github_pr_merge_executions`, `brain_github_deep_mutations`).
- **Composio / Vercel MCP & Hugging Face:**
  - Queried directly via MCP/API without mirroring sessions or read receipts in Postgres (`brain_composio_*`, `hf_github_receipts`, `hf_lab_cache` retired).
- **Google Drive / Tasks & Linear:**
  - `02 — Agent Communication & Task Ledger` and Linear remain the cross-agent coordination and issue-tracking planes.

### C. Hatchable Postgres Core (~15 Physical Tables, 35 Below Cap)
1. **Execution (3):** `brain_tasks`, `brain_events`, `capability_attempts`
2. **Council (4):** `council_cases`, `council_assessments`, `council_executions`, `council_approvals`
3. **Memory & Receipts (4):** `brain_council_memory_entries`, `brain_council_memory_snapshots`, `brain_evidence_receipt_hub`, `brain_notes`
4. **Scheduler & Control (3):** `brain_scheduler_slots`, `brain_runtime_control`, `brain_owner_autonomy_profile`
5. **Bookkeeping (1):** `__hatchable_migrations`

## 2. End-to-End Build Sequence (Steps 1–7 for Remote Desktop Commander)

*Prerequisite: Bring `SD009WC7` or `BV612T3` online in Desktop Commander (both were offline at 2026-12-09T15:35Z).*

1. **Mirror Production Locally:** On `SD009WC7` / `BV612T3`, clone `michaeljwilliams0123/Ultron.MW`, start a local native PostgreSQL instance, and replay `0001–0059` (`67` app tables) + `0060–0063` (`73` app tables).
2. **Provision Cloudflare Free-Tier Primitives:** Bind a Workers KV namespace for TTL nonces and verify Cloudflare Access / Edge Shield routing for `ultron-mw-cloud.hatchable.site`.
3. **Archive & Drop Redundant Tables (Non-Main Branch):** Backfill historical evidence into `brain_evidence_receipt_hub` (verifying G7 digest conservation), then drop the 15 liberated security/nonce tables and 14 external mirror tables.
4. **Collapse UI State:** Retire `council_room_threads`, `council_room_messages`, `council_room_jobs`, and `council_room_approvals` in favor of the 1–3 link UI and `council_approvals`.
5. **Update Direct Writers:** Point `c06-live-canary.js`, `governance-acceptance.js`, and `readback-oracle-reporter.js` directly at `brain_evidence_receipt_hub` so `ON CONFLICT` clauses run natively without view shims (G8).
6. **Run Native PostgreSQL Acceptance (G6–G10):** Execute `node --test test/wave1-integrated-consolidation.test.mjs` and multi-session native `DATABASE_URL` concurrency tests (G9) + transactional rollback tests (G10) on Remote Desktop Commander.
7. **Conversational Approval & Cutover:** Open PR for Council + owner conversational squash-merge approval, then deploy to Hatchable at ~15 physical tables (`$0/mo`, 35 tables below the 50-table cap).
