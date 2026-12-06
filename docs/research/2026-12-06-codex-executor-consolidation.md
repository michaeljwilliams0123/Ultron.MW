# Codex executor consolidation — decision and acceptance runbook

Reviewed 2026-12-06 against Ultron main `ffd36f3cbcf1c84dff4abbfaa49ef2500f27305d`. This is a documentation/research record, not an authority grant, external dispatch, or production acceptance. GitHub main is canonical; shared memory and evidence registers are auxiliary.

## Conclusions

- Retain Ultron as canonical coordinator and GitHub as immutable engineering ledger; retain existing Hatchable C01/C03 lifecycle and no-replay semantics. Mahoraga is a bounded secondary provider, not a competing coordinator. [#657](https://github.com/michaeljwilliams0123/Ultron.MW/pull/657) ported observation and correlation, not credentials or independent authentication.
- Distinguish an application author, GitHub actor, Work automation, Codex Cloud environment, executor signer, provider task, and billing account. No identifier substitutes for another. The current `destiny-codex` label and `ultron-codex` aliases denote ONE registered route, not two independently provisioned executors. `mike-codex` is a second author record but has no binding.
- [#381 archival disposition](https://github.com/michaeljwilliams0123/Ultron.MW/pull/381#issuecomment-6779351970) establishes historical contributor-authored claim and completion, explicitly not independent OpenAI account attestation. The registry's historic receipt-verified metadata is not a current liveness flag.
- [#658](https://github.com/michaeljwilliams0123/Ultron.MW/issues/658)/[#660](https://github.com/michaeljwilliams0123/Ultron.MW/pull/660) remain the original nonblocking P2 record. Its immutable source 79e231a303997a822146aad5aedc6161997d8d94 differs from current main. The exact prior owner trigger was observed; [router audit](https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/46807961641) returned transport-observed-executor-unverified. At head ef540548ee3818963bdc1e99bc837a9019929bd4 both canonical claim and completion were absent. [Verify](https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/47508399145) is engineering evidence, not executor proof. Do not replay, rebase into eligibility, or manufacture missing receipts.
- [Current author registry](../core/codex-authors.mjs) and [separate cloud trust registry](../../config/destiny-executor-trust.json) describe different surfaces: Work enrollment vs unconfigured Codex Cloud signer/account trust. Preserve the latter's fail-closed state. Neither proves current account ownership. A repository fingerprint is correlation metadata, not cryptographic proof of the person.
- The historical isolated CLI profile returned Not logged in in #657. No automatic login, credentials transfer, API key fallback or additional GitHub App is required for native account-owned Work/Codex. Do not assume another person's allowances are available or merge personal accounts.

## Mahoraga lessons to retain

Historical work on unique probe matching, environment/reference hashing, ambiguity rejection, bounded complete inventories, Ed25519 repository-bound identity, exact base ancestry and attended browser verification informs the current design. Browser readiness and deterministic tests do not establish Codex account authentication. Preserve these constraints; do not import private task data, keys, browser profiles, or a second scheduler. The source and tests now reside in `src/destiny-cloud-observation.mjs`, `src/destiny-executor-attestation.mjs`, `src/codex-call.mjs`, `src/codex-trigger-gate.mjs`, `src/codex-lane-evidence.mjs` and their associated tests. [#657](https://github.com/michaeljwilliams0123/Ultron.MW/pull/657) reported 47 focused tests initially, then 58 on the hardened head; hosted merge does not prove actual cloud execution.

## Canonical workflow A — native Work event lane

1. The intended account owner signs in to that account, connects their own authorized GitHub app, reviews the existing task in Work/Scheduled and confirms ownership, enabled state, installed route fingerprint and repository/owner comment trigger. Unknown or mismatched means hold; reconcile the existing binding through reviewed change, never add a competing listener. No polling fallback.
2. Keep stable author IDs. A separately authorized Mike task may enroll independently, with its own binding. Ultron/Destiny aliases must not be counted as separate accounts. Only a distinct authorized third executor with evidence would justify another author.
3. Fresh owner-confirmed bounded public Issue, then named task PR with canonical digest and then-current main SHA. Review native event status before sending anything further. If the account shows no PR-open invocation, use one exact owner comment `/codex run destiny-codex` (or the independently enrolled author). Bare mentions on GitHub and the separate `@codex review` integration are not dispatch commands under the current parser.
4. Read trusted current-main admission helpers; verify installed binding, repo, owner Issue, exact envelope/proposal/source and branch. Create the claim exactly once and reread its creation commit before work. A prior or malformed claim holds for reconciliation.
5. First task is receipt-only: inspect README and author registry at the admitted SHA; report both author IDs, README SHA-256, actual lane, observed GitHub actor and source. Only claim/completion writes on isolated branch; no product changes, merge, deployment, additional tasks or paid fallback. Create the receipt once after actual execution. Validate receipt, create-only history, claim SHA link, ancestry and independent readback.
6. Match run and usage in the intended account, report account evidence privately, not private raw identifiers in Git. Record only necessary sanitized outcomes. If absent or unknown, mark not verified; no replay. Stop for unavailable allowance or paid approval. Owner decides separately whether to allow eligible plan usage.
7. Only after this proof separately authorize a small non-main implementation task with tests, exact-head CI, independent readback, and normal protected review; no automatic release authority.

## Canonical workflow B — separate direct Codex Cloud / C03

Use the intended account's own published and authorized environment. Confirm real task via its account-side task list and environment, then separately correlate a unique probe using an independently pinned environment fingerprint. `codex login status` distinguishes ChatGPT login from other auth modes, not which account owns it; `codex cloud list --json` returns task and environment metadata, with cursor. Complete the inventory or fail closed. Do not self-pin the observed environment or treat READY status as signed execution. Use the existing source-only [canary runbook](../DESTINY-EXECUTOR-CANARY.md). If C03 is required, independently provision and pin the executor's public Ed25519 key and actor, preserve immutable C01/C03 delivery/request/route/source identity, verify actual signed result and persist and independently read back ledger. Do not self-sign from the coordinator. ACK is not completion. Account observation and C03 signature remain separate gates.

## Acceptance matrix

| Gate | Positive proof | Negative test or hold |
| --- | --- | --- |
| Route | Correct account + enabled task + matching independent fingerprint + correct repo/event | wrong account, absent ID, disabled, mismatched scope |
| Admission | Fresh exact main, immutable digest, owner confirmation, named route | stale source, altered objective, wrong actor/alias |
| Delivery | actual account-side run matching one event | no run, pending approval, unknown delivery |
| Reservation | one create-only claim and independent commit readback | duplicate/race, malformed/conflicting claim |
| Completion | bounded verified result, matching receipt and ancestry | wrong digest, mutated history, lost response |
| Cloud C03 | independently pinned signer/env/actor and persisted verified completion | forged signer, wrong environment, replay, revoked trust |
| Spend | account owner consent and included allowance, no extra paid usage | quota unavailable, extra-cost approval required |
| Release | independent security review and protected exact-head CI for subsequent implementation | no self-approval, no main/deploy permission from canary |

## Product documentation checked

- [OpenAI scheduled tasks](https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt): Work supports qualifying GitHub events; connection alone does not create a task. Review actual app/account, trigger, conditions, prompt and pending approvals.
- [Using Codex Cloud](https://help.openai.com/en/articles/20001545-using-codex-cloud): direct cloud tasks and existing integration workflows have distinct execution surfaces; do not equate environment publication with a Work subscription.
- [Codex CLI login source](https://github.com/openai/codex/blob/main/codex-rs/cli/src/login.rs) and [cloud task source](https://github.com/openai/codex/blob/main/codex-rs/cloud-tasks/src/lib.rs), inspected through Context7: login mode and task/environment metadata are distinct; cursor indicates incomplete inventory.
- [Work/Codex usage](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex) and [account switching](https://help.openai.com/en/articles/20001068-using-multiple-chatgpt-accounts-on-web-and-mobile): personal account boundaries remain separate. [Plan usage in participating apps](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) requires supported integration and explicit account consent; Ultron eligibility is not established.
- Space and shared docs may coordinate assignments and sanitized evidence. They do not transfer credentials or execute another account's task.

## Disposition

Review/update #707 and protected merge after fresh CI; reconcile stale Council investigation #694 without altering the #660 envelope. No new task until the account-side binding passes. Do not mark C03 production accepted until actual independent execution and durable readback exist. Keep $0 additional paid spend, single listener per lane, one attempt per request. This document creates no credentials, new schedules, external dispatches, merges or deploys.
