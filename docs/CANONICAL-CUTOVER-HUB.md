# Ultron.MW Canonical Cutover Hub

> **Single Source of Truth:** GitHub (`michaeljwilliams0123/Ultron.MW`) is the canonical source of truth for Ultron.MW engineering state, cutover gates, policy decisions, and operational receipts. External trackers (Linear, GitLab, Google Drive) are read-only/status mirrors linked below.

**Snapshot verified:** `2026-12-31T00:42Z`
**Cutover disposition:** **NO-GO** for irreversible Hatchable retirement (Disable-and-Retain active)
**Budget posture:** `$0` incremental spend · zero Hatchable calls

## Hard Standing Invariants

1. **Never bypass `ultron/council-7of7`** or branch protection; never push directly to `main`.
2. **Respect branch ownership:** Never push to another agent's active branch (`fix/check-attempt-chronology-687` is owned by `michaeljwilliams0123ultron`).
3. **Zero Hatchable calls** under Disable-and-Retain policy (2026-12-15).
4. **Keep distinct SHAs explicit:** Cloudflare `v50` build SHA (`ecf5a2f7`) is distinct from GitHub `main` (`60f9a4f2`).
5. **Preserve historical telemetry:** Leave the `33` missed historical scheduler slots untouched; never backfill synthetic passes.
6. **Zero secrets in Git or Drive:** Never commit tokens, private keys, or live credentials.

## Live Production State

| Component | Authoritative Identifier / Version | Verified Status |
|---|---|---|
| GitHub `main` | `60f9a4f2e6104449faacbe79c2739667bf031636` | Merged lineage: `#926` `1767274f` -> `#925` `32da9662` -> `#924` `36501e3c` -> `#927` `60f9a4f2` |
| Open PR `#928` | `fix/check-attempt-chronology-687` @ `183240e6` | `CHANGES_REQUESTED` / **HOLD** (`ultron/council-7of7` red, run `52857021909`, `2/7` proceed, `[security-path]`) |
| Cloudflare `ultron-edge-shield` | `v50` (`3d6ff171-e7f6-4977-aed8-76899059ea67`), deploy `df035248-c5bb-402a-a657-d3beae387be0` | `100%` active, built from `ecf5a2f7`; crons `0 */6 * * *` and `17 * * * *`; rollback `v49` (`b93e8ec4`) intact |
| Neon (`br-damp-glade-ardsqhti` / `ultron`) | `brain_runtime_control` `paused = false` (`v11`) | Release receipt `id = 26` (`cf-edge-shield-3d6ff171-20261229`, `source_sha: ecf5a2f7`, `31` files, `independent_readback: true`) |
| Neon Branches | 3 original branches only (`0` stray) | Temp COW clone `br-noisy-night-arfjcsfv` matched `70/70` `public` base tables (`0` drift) and was deleted |
| Scheduler Durability (`#524`) | `brain_scheduler_slots` (`total_slots = 1059`) | **`45/45` consecutive on-time hourly slots**, `failed_last_8h = 0`, latest `2026-12-31T00:17:54.861Z` (`54.9s` lag), **`135/168` rolling 7-day window** |
| Coordinator App (`5633654` / `#687`) | 6 repository permissions | Trimmed `42 -> 6` (R/W: Actions, Contents, Issues, Pull requests; R/O: Checks, Metadata); live verifier run pending |

## Remaining Cutover Gates

| Gate | GitHub Issue | Status | Next Concrete Action |
|---|---|---|---|
| 1. Seven-day scheduler durability | `#524` | Observing (`135/168`, `45/45` streak) | Continue passive observation until uninterrupted 7d window completes (earliest **Jan 5, 2027 ~03:18 UTC**) |
| 2. PR `#928` (`#896` vs `plan-2b`) | PR `#928` | **HOLD** (`CHANGES_REQUESTED`) | Owner chooses `honor-896` vs `plan-2b`; isolate `src/council-check-attempts.mjs` with boundary unit tests |
| 3. Coordinator live 6-scope regression | `#687` | Pending protected context | Run `scripts/verify-coordinator-6scopes.mjs` with Coordinator App key in protected context and attach receipt |
| 4. Logical export & isolated restore parity | `#757` | Pending local PG 17 run | Run `scripts/verify-neon-logical-restore.sh` against a local PG 17 instance and attach table/row digest receipt |
| 5. Owner passkey & rollback drill | `#526` (Google Task open) | Unverified | Execute owner WebAuthn/passkey approval + verify rollback to Cloudflare `v49` (`b93e8ec4`) |
| 6. Final Hatchable retirement | `#757` | **Held (NO-GO)** | Remain on Disable-and-Retain until Gates 1–5 are verified with durable receipts |

## PR #928 & `#896` vs `plan-2b` Policy Decision

PR `#928` (`183240e6`) bundles 3 clean fixes alongside 1 policy change:

- **Clean & ready to ship (3/4):**
  - `scripts/audit-coordinator-app-permissions.mjs` (+8/-4) + `test/coordinator-app-permissions-audit.test.mjs` (+7/-1): inventories `gh(path, jwt, options)` (`19 -> 20`), pins repo `1424939667` to the exact 6 scopes.
  - `scripts/verify-coordinator-6scopes.mjs` (+1/-1): normalizes `RSA-SHA256` -> `sha256`.
  - `test/wave1-integrated-consolidation.test.mjs` (+7/-7): updates migration range `0060-0064` (`67` total).
- **Policy conflict (`src/council-check-attempts.mjs`):**
  - **`honor-896` (recommended short-term):** Ignore non-executed `conclusion === 'skipped'` checks (while still rejecting duplicate IDs, wrong `head_sha`, and wrong app). Prevents false-positive merge blocks from PR-metadata/body-edit skipped jobs — note PR `#928`'s own run emitted equal-timestamp (`22:54:06Z/22:54:06Z`) and inverted (`22:54:13Z/22:54:06Z`) skipped jobs.
  - **`plan-2b` (PR `#928` current behavior):** Keep well-formed skipped windows in chronology so a skipped check after an earlier green run fails closed (`null`). If adopted, pair with run-lineage filtering and explicit boundary unit tests (well-formed skip after green, overlapping skip, inverted skip, duplicate skipped ID).

## Open P0 Issues Directory

- `#757` — Cloudflare-first production cutover — preserve PostgreSQL authority and retire Hatchable
- `#698` — Production acceptance — 200 live canaries and external-write completion gates
- `#687` — Audit shared Coordinator App installation permissions and safely reduce unused scopes
- `#668` — Evidence-first delegated squash merges
- `#650` — Three-agent authenticated notification relay (ChatGPT / Gemini / Grok)
- `#629` — Admin Operator — continuous scoped execution and unified reasoning gateway
- `#559` — Universal Web Integration Fabric
- `#524` — Prove scheduler reliability and durable recovery

## External Mirrors (Non-Authoritative)

All external trackers mirror this GitHub hub and should be kept secondary to `michaeljwilliams0123/Ultron.MW`:

- **Linear `P-MIC-1`:** <https://linear.app/michael-williams-mahoraga/project/ultronmw-e8b890420edc>
- **GitLab `#31` (`87884831`):** <https://gitlab.com/michaelj.williams0123/Ultron.MW/-/work_items/31>
- **Google Sheets `02 — Agent Communication & Task Ledger`:** <https://docs.google.com/spreadsheets/d/1xwhnIYr6YVZLGEDUe3nq1iLxeFq-oTzKesmm9uVUP7g/edit> (latest receipt: `RCPT-GM-PR928-20261231-001` at `Receipts!A265:F265`)
- **Google Docs `03 — Ultron Autonomous Proxy & Audit Alignment Checklist`:** <https://docs.google.com/document/d/1TQsZvSfvC3Oxz-8r22mDF7Thrq3rcZT3NLd4VHi7eiU/edit>

## Related Evidence

- Verify run (PR `#928`): <https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/52856335833>
- Ops audit run (PR `#928`): <https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/52856335855>
- Council run (PR `#928`, HOLD): <https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/52857021909>
- Related issues: `#757`, `#687`, `#524` (no auto-closing keywords).
