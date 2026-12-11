<!-- ULTRON_SELF_SCAN_REPORT_V1 -->
# Ultron self-scan — actionable source findings

Finding signature: 1a2fb7f0e949635fe45c0e021acea198a8c16f8445a77188d60540065b1f4215
Observed GitHub main SHA: 5f7966b0837ca6e064fef5a99ef8df35d1a746b8
Observed source tree SHA: b0d597d312ff04dda73f0156cd2e40dc4daa5eea
Observed at: 2026-12-11T14:27:27.569Z
Authority: exact GitHub main, not a deployed production runtime

## Findings

| Priority | Code | Evidence | Suggested next action |
| --- | --- | --- | --- |
| high | live-execution-unobserved | Source inspection cannot attest a production request or response | Run an authenticated end-to-end task and validate its durable result |
| high | ci-head-failing | Exact-main GitHub Verify completed: failure | Repair the failed or blocked check and independently rerun Verify |
| medium | learning-effect-unobserved | The scan has no independently scored future-task or held-out cognition outcome | Compare actual realized outcomes against prior predictions before updating policy |

## Scanned source

- Files inventoried: 1576
- Source files: 211
- Test files: 550
- Workflow files: 15
- Static evidence coverage: 1
- Observed current-main CI: failure
- GitHub CI evidence run: https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/48795021318

## Static wiring checks

- docs/core/capabilities.mjs: observed
- docs/core/cycle.mjs: observed
- src/cloud-cycle.mjs: observed
- src/cloud-pr.mjs: observed
- .github/workflows/cloud-pr.yml: observed
- .github/workflows/lane-ops-audit.yml: observed
- src/self-scan-pr.mjs: observed
- .github/workflows/owner-comment-router.yml: observed
- src/pr-brain.mjs: observed
- src/ci-evidence.mjs: observed
- src/pr-brain-verify.mjs: observed
- src/pr-brain-model.mjs: observed
- src/pr-brain-safety.mjs: observed
- .github/workflows/verify.yml: observed

## Unverified capabilities (do not treat as healthy)

- Runtime: not-probed
- Provider: not-probed
- Production convergence: not-probed
- Independent learning gain: not-established

## Next steps

- Compare actual realized outcomes against prior predictions before updating policy
- Repair the failed or blocked check and independently rerun Verify
- Run an authenticated end-to-end task and validate its durable result

This PR is a source scan, not a verified code fix.
Proposed repairs require separate tested implementation before closure.
