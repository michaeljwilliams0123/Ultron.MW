# Ultron Actions on the private repository

[Ultron Universal Pipeline](../.github/workflows/ultron-core.yml) is the production entry point. Select `main` for owner dispatches. Use the Actions log for the exact commit and run attempt when checking a result.

| Event | Work performed |
| --- | --- |
| Push to `main` | Verify runs once and signs the source evidence. A successful current push can fast-forward the private GitLab mirror. A failed push can enter bounded diagnosis. |
| PR to `main` | Verify checks the PR head, compares fixed cases and signs eligible same-repository receipts. The separate Reef check supplies required Council evidence. Trusted Council code reads PR data from `main`. There is no production sync or repair. |
| Every six hours at minute 23 UTC | One read-only production audit. No PR publication, model tournament, release request or repair sweep. |
| `full` | The owner runs Verify, then an audit, then optional mirror sync. An independent successful Verify push on the same current `main` SHA is required for sync. |
| `verify-only` | Run the lightweight Verify job without production effects. |
| `self-heal` | Diagnose the latest failed Verify push for current `main`. The default is report-only. `ULTRON_SELF_REPAIR_MODE=off` disables diagnosis and only `act` permits the existing allowlisted actions after planning. |

## Identities and budget

Keep `verify.yml` (388875616) and `lane-ops-audit.yml` (414195978) at their current paths. Release proof, repair correlation and Council check validation rely on the GitHub workflow IDs and job names. A reusable call alone would change check names and the run identity. Branch protection still requires `test`. Signing receipts describe the fast check. The full regression, PostgreSQL and SDK suite is available via `verify.yml` with `thorough=true`.

The previous six cron expressions requested 101 scheduled workflow starts per day. The single schedule requests four. GitHub may delay or drop schedules. Skipped jobs and elapsed time do not measure billed runner minutes. Inspect the account's Actions usage for actual charges. The larger suite, self-scan PR, stale queue report, Council maintenance and native release verification run on demand. `release-authorize.yml` is retained as a read-only Cloudflare/Neon verifier and cannot authorize or write to a provider. Production scheduling and durable state use Cloudflare Workers and Neon.

## Private mirror

Keep `ULTRON_GITLAB_MIRROR_ENABLED` off unless the target is private and a scoped `ULTRON_GITLAB_MIRROR_TOKEN` is configured. The production job uses the read-only GitHub job token for the canonical repository and the separate GitLab credential for the mirror. Both HTTP headers are masked and scoped to their exact repository URLs. Checkout persists neither credential. The script rejects divergence, skips superseded heads and reads the destination SHA back after a non-forced push. No job commits generated state to protected `main`.

If a sync is uncertain, compare the two current main SHAs before any retry. Disable the mirror variable to pause writes. For rollback, revert the consolidation through the protected PR path as a unit. Restoring individual files from [the archive](../.github/workflows-archive/) can restart duplicate schedules or public-only tasks.

## Owner tools

| Old workflow (retired) | Run now | Selector | Renamed inputs |
| --- | --- | --- | --- |
| `verify.yml` | `verify.yml` | `thorough` for all suites | `repair_correlation` unchanged |
| `owner-comment-router.yml` | `owner-comment-router.yml` | comments, as before | — |
| `pr-brain.yml` | `owner-comment-router.yml` job `pr-conversation` | PR / review comments, as before | — |
| `codex-trigger-audit.yml` | `owner-comment-router.yml` | comments, as before | — |
| `cloud-objective.yml` | `owner-comment-router.yml` job `cloud` | issue `[Ultron Cloud] Objective`, or dispatch | `objective` (unchanged) |
| `council-debate.yml` | `council-debate.yml` | `council_task=debate` (default) | `item_number` is now optional |
| `council-identity-proof.yml` | `council-debate.yml` | `council_task=identity-proof` | `role`, `issue_number` (unchanged) |
| `council-principal-proof.yml` | `council-debate.yml` | `council_task=principal-proof` | — |
| `continuum-council-supervisor.yml` | `lane-ops-audit.yml` job `reconcile` | `ops_task=continuum-supervisor` | — |
| `owner-actions-canary.yml` | `lane-owner-canary.yml` | `canary_task=owner-actions-canary` | `mode` → `actions_mode` (`read`/`create`) |
| `owner-canary-matrix.yml` | `lane-owner-canary.yml` | `canary_task=owner-canary-matrix` | `mode` → `matrix_mode` (`inspect`/`verify`/`marker`) |
| `mahoraga-connection1026.yml` | `lane-owner-canary.yml` | `canary_task=mahoraga-connection1026` | `mode` → `connection_mode` (`read`/`write-canary`) |
| `held-out-acceptance.yml` | `lane-lab-evidence.yml` | `lab_task=held-out-acceptance` | `baseline_sha`, `candidate_sha` (unchanged, both required) |
| `self-scan-pr.yml` | `lane-ops-audit.yml` job `self-scan-pr` | `ops_task=self-scan-pr` (default) | — |
| `reef-runtime-probe.yml` | `lane-ops-audit.yml` job `reef-runtime-probe` | `ops_task=reef-runtime-probe` | — |
| `council-self-repair.yml` | `lane-ops-audit.yml` jobs `diagnose`, `act` | `ops_task=council-self-repair` | `run_id` (unchanged) |
| `council-worker.yml` | `lane-governed-task.yml` (worker only) | issue or dispatch, as before | `request` (unchanged) |
| `cloud-pr.yml` | `cloud-pr.yml` (unchanged) | — | — |
| `hf-oidc-bridge.yml`, `c06-reconcile-publish.yml`, `governed-execution.yml` | retired, no replacement | — | — |

Owner canary inputs shared by all three tasks: `expected_sha`, `target_run_id`,
`marker_run_id`, `approval_phrase` (same meaning as before).

## Examples

```sh
gh workflow run ultron-core.yml --ref main -f mode=verify-only
gh workflow run verify.yml --ref main -f thorough=true
gh workflow run council-debate.yml -f council_task=identity-proof -f role=BUILDER -f issue_number=<n>
gh workflow run council-debate.yml -f council_task=principal-proof
gh workflow run lane-owner-canary.yml -f canary_task=owner-actions-canary -f actions_mode=read
gh workflow run lane-owner-canary.yml -f canary_task=owner-canary-matrix -f matrix_mode=inspect -f target_run_id=<id> -f expected_sha=<sha>
gh workflow run lane-owner-canary.yml -f canary_task=mahoraga-connection1026 -f connection_mode=read
gh workflow run lane-lab-evidence.yml -f lab_task=held-out-acceptance -f baseline_sha=<sha> -f candidate_sha=<sha>
gh workflow run lane-ops-audit.yml -f ops_task=self-scan-pr
gh workflow run lane-ops-audit.yml -f ops_task=continuum-supervisor
gh workflow run owner-comment-router.yml -f objective='<one-line read-only objective>'
gh workflow run lane-governed-task.yml -f request='<worker request JSON>'
```

Source of truth for the mapping: `src/workflow-consolidation.mjs`; background in
[WORKFLOW-CONSOLIDATION.md](WORKFLOW-CONSOLIDATION.md).
