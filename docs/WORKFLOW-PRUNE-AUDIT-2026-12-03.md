# Ultron workflow prune audit · 2026-12-03 UTC

**Inspected main:** `5cfe17f8bbcda9e5d0a47c23ffe225f9f7ece121`. Source inventory: 15 checked-in workflows. The [GitHub Actions inventory](https://github.com/michaeljwilliams0123/Ultron.MW/actions) reports 20 registered workflows: the 15 main YAML files, three GitHub-managed Pages/Copilot entries, and two branch-only canary records. GitHub reports one historical run each for the [Antigravity bootstrap](https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/46103465605) and [artifact compatibility](https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/44095699026) canaries. Both YAML paths are absent from main. Do not treat a registered active label as a second active main workflow.

## Pruned: double handling of owner Council comments

On a PR, `/council authorize …`, `/council override …` and `/council recheck` matched both the `owner-comment-router.yml` advisory forwarding job and the `council-required-status.yml` trusted gate. The trusted gate runs its own main-controlled debate and publishes a dedicated App result. The extra advisory call runs another debate, uses provider capacity when available and can publish a second report that is not authorization. The owner router now sends those PR commands only to the trusted gate. Ordinary `/council` advisory requests and Issue comments are unchanged. The PR conversation job now has one common scope guard instead of repeating repository, owner, actor, and chat exclusions.

This changes **job routing only**. It does not change which events create workflow run entries, permissions, protected checks, GitHub rules, ownership, the Gate App, release authority, cron schedules, or provider configuration.

## Keep apart for now

| Surface | Disposition and reason |
|---|---|
| `verify.yml` / `contract-validation.yml` | Keep exact-head engineering CI and the separate zero-credit contract checks. Do not remove contexts based on overlapping trigger names. |
| `council-debate.yml` / `council-required-status.yml` | Keep human-facing advisory discussion separate from trusted gate publication. Audit the completion fan-in after check-ordering hardening; Reef and core CI can finish in either order. |
| `lane-ops-audit.yml` | Keep the five cron expressions and the separate audit, recovery, mirror, Reef, and bounded branch-refresh jobs. CI repair and Council-hold remediation have different evidence and permissions; merge the policies only if effect ownership is provably disjoint or claimed once. |
| `release-authorize.yml` | Keep distinct from engineering CI and Council reporting. Main-Verify completion and scheduled retries are different occasions to discover a deployment; dedup and authority must stay intact. |
| Manual lanes / Pages | Keep Composio, credential isolation, owner canary, and lab evidence as explicitly invoked paths. Generated Pages remains a rollback surface until the existing retirement criteria are met. |

## Measured backlog

The latest 100 returned Actions records spanned 23:14:58–00:57:21 UTC. The trusted-gate workflow accounted for **52 entries**: 34 completion-triggered (18 success, 16 skipped), 10 PR-target startup failures, and 8 skipped comment entries. These are workflow records, not 52 executed jobs, 52 model calls, or a savings estimate. Investigate the PR-target startup failures and the prerequisite wake fan-in separately before touching the trusted gate.

## Verification and rollback

`node --test test/council-exclusive-command-effects.test.mjs` runs a **disposable local scheduling simulation** of the actual YAML conditions. It creates one receipt file per eligible lane and independently reads the receipts back. Baseline: the three PR control commands produced two receipts each (3 failed, 6 passed); candidate: 9 passed, with advisory, Issue, handoff, foreign-actor and inline behavior checked. This is not a hosted GitHub event, provider invocation, or production acceptance. No hosted run was manually triggered.

Rollback: revert the scoped branch commit if the existing owner control path regresses. Do not relabel advisory output as authorization.
