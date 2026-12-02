# Delegated merge admission - 2026-12-02

Issue #668, diagnostic PR #669. Baseline head 2d0010d31e0d8c4bbf46c272f857253f0e3be975. This note is research, not an authorization or active policy.

## Primary evidence
- [GitHub automatic merging](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/automatically-merging-a-pull-request): native auto-merge waits for applicable required reviews and checks.
- [Required status checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks): latest-commit evidence and configured check source matter.
- [Protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches): a required check can be bound to its expected GitHub App.
- [Merge API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request): SHA matching guards a direct merge request; prefer the existing protected native path, not a second merge engine.

Authenticated read-only branch protection: zero required approving reviews, no required code-owner review, strict test check from App 15368, enforce_admins enabled; repository ruleset list returned empty. The separate ultron/council-7of7 status was failed on the observed head. Repository policy remains binding irrespective of which protections GitHub exposes; no bypass.

## Reproduction and recommendation
The exact analyzer reproduces three production diagnostics on the dynamic unavailableModels.some call and one test registration diagnostic. The sparse-array case incorrectly classified an incomplete record as review friction. The candidate validates two or three explicit distinct recognized roles and rejects missing entries; analyzer now reports no-known-flow for the source. The test callback limitation remains unknown; do not hide tests or weaken the analyzer. Keep existing gate until an independently reviewed, authenticated standing delegation is activated. Require exact head/base, source inventory, fresh CI, material-security evidence, scoped actor, revocation/stop and provider readback. Treat reviewer availability as advisory only for independently established routine eligibility. No policy, permission or production change in this PR.
