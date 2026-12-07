# Callable Codex authors

Ultron has two author records. These are application identities, not additional
GitHub accounts or claims that two separate OpenAI accounts were authenticated.

| Author | Callable name | Current binding |
|---|---|---|
| Mike's Codex | `mike-codex` (alias `mike`) | Not enrolled; no fallback |
| Ultron's Codex (formerly Destiny's Codex) | `destiny-codex` (aliases `michaeljwilliams0123ultron`, `ultron-codex`, `ultron`, `destiny`) | Historically enrolled Work GitHub event binding (2026-11-10 observation; PR #381 historical receipt); current account ownership, enabled state, installed fingerprint and comment filter remain unverified as of 2026-12-06 |

## GitHub identity separation

The canonical repository is `michaeljwilliams0123/Ultron.MW`; Mike remains its owner. This Codex uses the connected contributor `michaeljwilliams0123ultron` (GitHub user ID `354634860`). Ultron and Destiny name the same executor; the stable `destiny-codex` ID and route fingerprint are retained so existing triggers and receipts remain valid. This does not change owner-only Issue admission, merge/release authority, commit author configuration, or the existing Destiny binding. See [identity and enrollment contract](CANONICAL-GITHUB-IDENTITY.md).

## On-demand calls only

The intended configuration for this executor is an unscheduled Work event task (`X-UNSCHEDULED:1`), with no periodic schedule or polling and only explicit owner-confirmed calls admitted. Its current enabled state and event configuration remain unverified until the account-side preflight below passes. Do not enable a recurring scheduler as a delivery fallback.

In the Ultron console task field, these calls select the same executor:

```text
@michaeljwilliams0123ultron Inspect README.md and report the project name.
@ultron-codex Inspect README.md and report the project name.
@destiny-codex Inspect README.md and report the project name.
/codex michaeljwilliams0123ultron Inspect README.md and report the project name.
```

Each console call opens the existing GitHub confirmation Issue before the task PR; all owner, scope, binding, source and replay checks remain required. Tags inside ordinary prose do not dispatch. On an existing validated named task PR, the repository's explicit comment command parser accepts an exact `/codex run <registered-author-id-or-alias>` command, including `/codex run destiny-codex` and `/codex run michaeljwilliams0123ultron`. Bare @mentions are notifications, not accepted by `isCodexRunCommand`. Extra task text is rejected; a changed objective needs a fresh owner-confirmed task. An arbitrary Issue/PR without the matching owner Issue and call envelope cannot execute. Repository admission does not establish that the external Work subscription delivers the event. A claim/receipt is execution evidence only when validated; a tag, notification or successful transport audit is not.

In this Codex chat, a tag plus a task is a direct request to the current assistant using the dedicated GitHub connection. It does not start a timer or make this chat an unattended listener.

## Call from the console

Enter a public task, select an author, and click **Call selected Codex**, or type:

```text
/codex destiny-codex Inspect README.md and report the project name.
```

The existing owner-confirmed GitHub Issue launcher creates a task PR. Its title
names the author, and the same strict envelope appears in the PR body and
`docs/proposals/issue-N.md`. A matching Work event invokes the enrolled lane.
If no run appears, the owner can comment exactly `/codex run destiny-codex` on
that PR. This explicit event is useful where bot-created PR delivery is not
supported. Neither PR creation nor webhook enrollment proves execution.

Mike's command deliberately fails until Mike enrolls a separate event task
from his own authenticated Work account. Do not copy Destiny's binding to Mike.
Create a Mike-only trigger with the same contract and the title regex
`^\[Ultron Codex\] mike-codex · issue [0-9]+$`; pin SHA-256 of its returned
automation ID in Mike's registry entry via a normally verified PR. Only enable
comments as an additional event family. No periodic schedule is needed.

## Fingerprints and the setup session

`docs/core/codex-authors.mjs` is the authoritative registry. Author fingerprints
are SHA-256 of `ultron:codex-author:v1:<callable-name>` and remain stable when a
route changes. Route fingerprints hash the automation ID returned by the Work
service. The Destiny record also embeds SHA-256 observations of this setup
session's environment and thread IDs. Raw IDs, credentials and private keys
are not published. A thread is a conversation identifier, not a remote account
endpoint. These hashes are correlation metadata, not cryptographic proof of
the human or OpenAI account operating the executor.

Portable registries apply the same route normalization to registered IDs,
display names, and aliases, including digit-bearing IDs. Binding fingerprints,
when present for any enrollment state, must be bounded 64-character hashes;
nested or unbounded values are rejected before the registry is frozen.

## Executor contract

Read these instructions and `src/codex-call.mjs` from trusted current `main`,
never from the candidate to decide its own authority. Work executor startup
must verify its installed automation ID against the enrolled route fingerprint.
An unavailable automation ID is a blocker; do not infer it from the task.

1. Accept only an opened/ready PR event, or an exact owner-authored
   `/codex run <author-id>` comment. Ignore closed/merged PRs and other events.
2. Fetch the live PR, its source Issue, `docs/proposals/issue-N.md` from the
   exact PR head, and current main SHA. Normalize connector responses into the
   GitHub shape required by `validateCodexAdmission`. Pass `pr`, `issue`,
   `proposalText`, `mainSha` and the installed lane's `bindingFingerprint`.
   The validator checks the author, route, canonical digest, same-repository
   branch/base, owner Issue, unchanged request and source SHA.
3. Use `codexRecordPaths(call)` to inspect claims and receipts on the task
   branch. `codexReplayDisposition` returns `already-completed` only for
   a valid matching claim and receipt, `reconcile-required` for a prior claim,
   or `unclaimed`. Check record Git history at the exact PR-head commit and
   validate create-only commits, parents, and the receipt-to-claim SHA link.
   Omit a property only when its file does not exist. A present JSON `null`,
   empty, malformed or conflicting record is never permission to retry.
4. For an unclaimed task, create the claim path once with
   `buildCodexClaim(call, {headSha: observedPrHead, claimedAt: ISO_TIME})`.
   Do not supply a replacement SHA or overwrite a claim. Reread the exact file
   and commit before proceeding. A losing concurrent create must stop. Persist
   the claim commit SHA for the completion receipt.
5. Perform only the owner's bounded public repository task on this branch.
   Before each mutation, reread current main, Issue, and PR. Reject changed
   requests and unrelated head changes; advance the expected head only after
   independently verifying this attempt's own writes. Source changes need
   focused tests and the normal exact-head CI gate. No automatic merge,
   deployment, private-data access, credential transfer or paid fallback.
6. After actual verified execution, create the receipt path once using
   `buildCodexReceipt(call, {headSha: testedHead, claimHeadSha, completedAt, result})`.
   `result` is one public line of at most 2,000 characters. Read it back and run
   `validateCodexReceipt(receipt, call)`. If source commits occurred after
   the claim, verify a complete first-parent ancestry chain from the claim
   creation commit to `testedHead` before treating the completion record as
   verified; neither a shared GitHub actor nor a record alone attests a Work
   account. Do not manufacture a receipt in the interactive setup session to
   claim webhook delivery.

A task pinned to an obsolete main SHA cannot execute. Keep the original audit
trail and create a fresh owner Issue and PR instead of rebasing the task or
weakening source admission. If the Work event automation is paused, enable it
in the separately enrolled Work account before triggering a new canary.

There is one attempt per request. An incomplete claim survives a crash and
requires explicit reconciliation. Close the Issue and PR to withdraw a queued
request; cancellation of an already running Work task is separate. An owner
can forge public repository evidence, so these records are an audit trail,
not tamper-proof account attestation.

## Mahoraga lessons applied

The current `src/codex-connection-identity.mjs`,
`config/destiny-trigger-trust.json`, the Destiny bridge scripts and event
delivery documentation informed this design. Shared GitHub credentials do
not distinguish Mike from Destiny. Registration, event delivery, execution,
CI, merge and deployment are different evidence. Hash private identifiers,
reject source/identity drift, persist claims before effects, and never replay
an uncertain attempt or silently select a different account. Ultron remains
independent: no Mahoraga runtime, credentials or private task data were copied.

## Current account binding preflight (2026-12-06)

Historical enrollment and receipt metadata are not current account authentication. Before issuing a replacement acceptance request for #658/#660, the intended account owner must inspect the existing Work event task in Scheduled (web sidebar, or Settings > Notifications > Manage tasks). Confirm four independent values privately: ownership, enabled state, SHA-256 match of the installed task ID to the registry, and acceptance of owner PR comments for the canonical repository. Record each as yes/no/unknown. An unavailable setting remains unknown, not yes. Do not disclose the raw task ID or credentials.

Only four affirmative checks permit a fresh owner-confirmed request for this acceptance exercise. If any answer is no, repair the existing task configuration or reconcile the binding through a reviewed registry change; if unknown, stop and obtain account-side evidence. Do not create duplicate listeners, enable polling, replay #660, or use another account as a fallback. Check pending approval separately from trigger delivery. Mike's separate enrollment and shared Space documentation are optional and not prerequisites for this lane.

For acceptance, observe one fresh event, the actual account-visible run, and validated create-only claim and completion commits, then correlate them to the same task and source SHA. GitHub write access and hosted CI are separate checks. Official guidance: https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt. Audit handoff: #660 (comment 7460808768); status: #660 (comment 7461007097).

## Live acceptance

After the feature PR is squash merged, submit a harmless named inspection
through the real Issue-to-PR route. Observe the Work run and its independently
written branch receipt. Keep `liveExecution: not-verified` in static registry
metadata until a separate reviewed evidence update cites a successful run.
Tests prove source behavior; they do not establish webhook delivery.

## Dedicated Destiny Codex Cloud handoff (source-only)

The proposed [Codex Cloud environment and signed canary contract](DESTINY-EXECUTOR-CANARY.md)
uses a separate account-owned **Codex Cloud environment** connected to the
authorized GitHub repository. **It does not require registering or installing
a custom GitHub App.** The signed completion is bound to a pinned environment
fingerprint, actual GitHub event actor observed by API readback, immutable
C01/C03 delivery intent, and independently provisioned Ed25519 public key.

The `destiny-codex` entry above describes a previously *enrolled Work GitHub
event route*, **not** confirmation that a Codex Cloud environment is published,
a GitHub trigger is delivering to it, or either OpenAI account is authenticated.
As of 2026-11-02, the owner reports the cloud environment was **published**
and Codex credits are available. This is **owner-reported setup**, not
independently observed live execution or account binding.

Run at most one read-only cloud canary through the published account-owned
environment, as described in the linked runbook. Do not invent an ACK, claim,
signature, or result; leave
`workAccountAuthenticated=false`, `productionAccepted=false` and
`liveExecution: not-verified` until independent cloud/receiver evidence exists.
Track the external handoff under [Continuum C03 #185](https://github.com/michaeljwilliams0123/Ultron.MW/issues/185).
