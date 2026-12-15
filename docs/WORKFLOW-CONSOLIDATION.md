# Workflow consolidation: 26 legacy workflows into 8 Council lanes

## Current owner policy — disable and retain (2026-12-15)

This directive supersedes earlier prospective cleanup, deletion and retirement language; dated historical observations remain evidence, not instructions. Cloudflare is the target UI/API/scheduler and Neon is the target authoritative PostgreSQL ledger under [#757](https://github.com/michaeljwilliams0123/Ultron.MW/issues/757). Hatchable remains the incumbent writer until an authorized, fenced cutover passes; then disable its redundant execution paths and retain standby configuration, source, data, history, and rollback assets. Do not delete resources, workflows, tables or receipts. The Hatchable free-tier offset is a platform constraint; do not change its live scheduler to address it.

Before any disable: verify consumers and replacement parity; record prior configuration and re-enable procedure; validate authorization, single-writer fence, quiescence, catch-up, natural-slot receipts, replay/denial and rollback; obtain applicable approval. Disable only the superseded path; keep required verification and recovery workflows active. Never replay historical actions to migrate data. PR #800 is merged; production binding and push CI are verified, but authenticated Worker witness/readback/replay and full data/governance migration are pending. Do not infer cutover from green CI or an isolated canary. No incremental paid spend or new control plane.


**Historical phase-2 baseline (November 2026; verify current provider state before use).** Owner decision (Nov 10, 2026: "Get to the 8, redeploy
cleanly"). Eight canonical lane workflows remain in `.github/workflows/`, alongside the Council Gate. Two optional on-demand diagnostic workflow entries (`composio-v3.yml` and `secret-isolation.yml`) are restored to support manual verification; neither triggers on pull requests, pushes, or schedules. The corresponding checks remain required inside `verify.yml`. The
required check `test` is still produced by job `test` in an unchanged
`verify.yml`. Rulesets, branch protection, secrets and variable names are
unchanged.

Source of truth: `src/workflow-consolidation.mjs` (manifest and parity check),
`test/workflow-consolidation.test.mjs` (parity contract),
`test/workflow-lane-view.mjs` (lets the per-workflow tests read a moved job in
its lane file).

## The 8 files

| Lane | Owner | File | What it contains |
| --- | --- | --- | --- |
| ci | Skeptic | `verify.yml` (unchanged) | `test` (required), `attested-receipt`, `fixed-comparison` |
| comment-router | Companion | `owner-comment-router.yml` | hosted objective / cloud feedback (was `cloud-objective.yml`, now inline job `cloud`), PR conversation (was `pr-brain.yml`, now inline), issue implementation, `/council`, Codex trigger audit, inline PR chat |
| council | Steward | `council-debate.yml` | debate, identity proof, principal proof (dispatch `council_task`) |
| owner-canary | Predictor | `lane-owner-canary.yml` | owner Actions canary, canary matrix, Mahoraga connection1026 (dispatch `canary_task`; inputs `actions_mode`, `matrix_mode`, `connection_mode`) |
| lab-evidence | Generator | `lane-lab-evidence.yml` | HF held-out CPU, HF free-CPU tournament, C06 owner model release, held-out acceptance (dispatch `lab_task`) |
| ops-audit | Sentinel | `lane-ops-audit.yml` | live acceptance audit, self-scan PR, GitLab mirror, Reef probe, council self-repair, Continuum supervisor (`reconcile`, hourly :19 UTC) (dispatch `ops_task`) |
| cloud-handoff | Builder | `cloud-pr.yml` (unchanged) | owner PR creation / room execution |
| governed-task | Ultron Core | `lane-governed-task.yml` | council worker only (was `council-worker.yml`): a dedicated single-job file, never a reusable workflow |

Retired with owner sign-off: `c06-reconcile-publish.yml` and
`governed-execution.yml` (no recorded runs), and `hf-oidc-bridge.yml` (never
succeeded: first 403 `oidc-not-authenticated`, then Hatchable's
unauthenticated GitHub readback returned 503; making it work needs an
authenticated readback credential). The signed `workflow_run` webhook path
(`hf-github-receipts`) carries the same lab receipts. The four phase-1 shadow
lane files are removed.

## How jobs were moved

- Each legacy job is copied byte-for-byte and wrapped:
  `if: >- (GATE) && ( original if )`. GATE restores the legacy file's own
  trigger set (event name, `workflow_run` workflow name, `branches: [main]`,
  the exact cron string, and the dispatch selector), so a merged trigger list
  never runs a job on an event its legacy file did not subscribe to.
- Legacy workflow-level `permissions` move onto the job when the job had none;
  lane files default to `contents: read`.
- Legacy workflow-level `concurrency` moves onto the job with the job id
  appended to the group, so lane jobs never cancel each other.
- Colliding dispatch inputs are namespaced (owner-canary `mode`). Script env
  names are unchanged.
- Callers updated: `src/pr-brain.mjs` dispatches `lane-ops-audit.yml` with
  `ops_task=self-scan-pr`; owner UI self-scan and cloud links;
  `src/self-observer.mjs`; `src/route-reference-audit.mjs`;
  `src/owner-workbench.mjs` dispatch allowlist; `src/c06-replay-admission.mjs`
  pins `lane-lab-evidence.yml`. Owner dispatch names: see
  [WORKFLOW-CHEAT-SHEET.md](WORKFLOW-CHEAT-SHEET.md).
- No widened permission ceilings. The router's reusable calls are only
  `cloud-pr.yml` (issue implementation) and `council-debate.yml` (`/council`),
  with the same ceilings as before the consolidation. The hosted objective job
  is inline in the router, and the Continuum supervisor (the only job needing
  `actions: write`) lives in ops-audit, not in `council-debate.yml`.

## Worker identity (Skeptic M1)

Hatchable trusts `lane-governed-task.yml@refs/heads/main` as the council
worker. GitHub OIDC tokens carry no job claim, so that file holds exactly one
job (`work`), has no `workflow_call`, and nothing calls it. The 8-file target
is kept by moving the former `cloud-objective.yml` job into the router instead
of adding a ninth file. `test/workflow-consolidation.test.mjs` enforces the
single-job, non-reusable shape and an explicit per-file allowlist of jobs that
may request `id-token: write` (`OIDC_JOBS` in the manifest).

## Load-bearing identities and Hatchable trust

- `verify.yml`: Sigstore signer ref, Hatchable `mahoraga-actions.js`, #351
  classifier, `workflow_run` by name, required check `test`. Unchanged.
- `owner-comment-router.yml`, `council-debate.yml`, `cloud-pr.yml`: Hatchable
  OIDC pins in `council-oidc.js`. Paths unchanged.
- Worker OIDC: `lane-governed-task.yml@refs/heads/main` (added by the
  Hatchable dual-trust release, which still accepts `council-worker.yml`).
- Lab receipts and held-out evaluator: `lane-lab-evidence.yml` with run name
  `Ultron lab evidence: <task>` (dual-trust release, see
  `docs/verification/HATCHABLE-LANE-DUAL-TRUST-2026-11-11.md`).
- `c06-live-evidence.js` pins one historical run; its recorded path never changes.

Order: Hatchable dual-trust PR merged and **deployed** -> this cutover PR ->
prove a lane receipt verifies on Hatchable -> remove old Hatchable paths.

Rollback: revert this PR. The legacy files come back unchanged and Hatchable
still trusts their paths until the final step.

## Historical step 3: old Hatchable paths removed (not a current cleanup instruction)

After a lane receipt is proven to verify on the deployed Hatchable, the final
Hatchable release trusts only the lane identities:

- `council-oidc.js`: worker accepts only `lane-governed-task.yml@refs/heads/main`.
- `hf-github-receipts.js` and `hf-lab-view.js`: only `lane-lab-evidence.yml`
  runs with the exact name and an allowlisted `Ultron lab evidence: <task>`
  title. The lab view makes one GitHub call instead of four.
- `heldout-evidence.js`: only the lab lane evaluator.
- Retired OIDC bridge: `lib/github-oidc-bridge.js`,
  `api/brain/hf-oidc-event.js` (public route `/api/brain/hf-oidc-event`) and
  `scripts/hf-oidc-publish.mjs` are deleted. Make sure the Hatchable deploy
  removed the route as intended by that historical release. For current work, disable superseded routes and retain their definitions instead.

## Known follow-ups

- The phase-1 lane bug fixes (pr-conversation preflight skip on unadmitted PRs,
  neutral Codex audit) are not applied yet; `src/workflow-lane-rules.mjs` keeps
  the rules and tests for that follow-up.
- If #397 adds `council-required-status.yml`, that is a ninth, separately
  reviewed file (allowed by the parity check).

## Current reversible disable procedure (2026-12-15)

1. Inventory the exact workflow ID/path, enabled state, triggers, downstream consumers, required checks, active runs and replacement evidence. Record prior configuration and rollback steps in #757. Do not disable required checks, recovery or the incumbent scheduler before accepted replacement.
2. With the applicable approval and no in-flight ownership conflict, disable only the redundant GitHub workflow via its [disable/enable REST endpoints](https://docs.github.com/en/rest/actions/workflows) or `gh workflow disable WORKFLOW`; verify `disabled_manually` and retain the YAML, history and recovery plan. Restore via `gh workflow enable WORKFLOW` after fencing the competing writer. Never turn off Actions globally.
3. For Wrangler-managed Worker cron triggers, preserve the current expressions in versioned configuration; use `crons = []` only for the exact superseded trigger set after acceptance. If other triggers are needed, retain those expressions explicitly. Apply through the reviewed deployment process and verify live schedules; rollback by restoring the saved expressions after confirming a single authoritative writer. See [Cloudflare cron configuration](https://developers.cloudflare.com/workers/configuration/cron-triggers/).
4. Pause superseded ChatGPT tasks instead of deleting them; retain definitions. Keep Hatchable as disabled standby only after authorized cutover; do not drop Neon or Hatchable tables or purge historical receipts. Verify natural-slot completion, deduplication and fail-closed rollback before marking accepted.

## Frozen Hatchable release authorization (2026-12-15)

Hatchable v191 remains the incumbent runtime. Unrelated main changes must not request a new Hatchable release. Retain `release-authorize.yml`, its existing trigger definitions, OIDC audience, protected environment, exact-head CI/Council checks and signed receipt policy. The legacy authorization job is disabled by default unless the repository variable `ULTRON_HATCHABLE_RELEASE_ENABLED` is explicitly set to `true`; skipped jobs are **not** release authorization or acceptance evidence. The Cloudflare Worker uses the separate, same-named deployment variable (default `false` in production and preview) to suppress automatic Hatchable authorization wakeups, without removing the incumbent readback watchdog. The existing Hatchable scheduler and authoritative writes are unaffected. Do not set either switch to true except for a separately approved interim Hatchable release with its existing authorization controls; after that release, restore the disabled setting and verify it independently. The Cloudflare/Neon acceptance path remains held until actual deployment provenance, scoped authenticated witness/replay, migration/governance parity and rollback evidence pass. No workflow deletion, credential change or paid activation.

## Historical shadow replay

`scripts/workflow-shadow.mjs` can still replay a legacy workflow's recorded
runs through the lane rules (read-only):
`node scripts/workflow-shadow.mjs --lane comment-router --days 14 --gh`
