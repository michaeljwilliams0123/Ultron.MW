---
description: "Target Cloudflare/Neon repository operator; Hatchable remains incumbent until gated cutover."
---
# Repository Operator target

## Current owner policy — disable and retain (2026-12-15)

This directive supersedes earlier prospective cleanup, deletion and retirement language; dated historical observations remain evidence, not instructions. Cloudflare is the target UI/API/scheduler and Neon is the target authoritative PostgreSQL ledger under [#757](https://github.com/michaeljwilliams0123/Ultron.MW/issues/757). Hatchable remains the incumbent writer until an authorized, fenced cutover passes; then disable its redundant execution paths and retain standby configuration, source, data, history, and rollback assets. Do not delete resources, workflows, tables or receipts. The Hatchable free-tier offset is a platform constraint; do not change its live scheduler to address it.

Before any disable: verify consumers and replacement parity; record prior configuration and re-enable procedure; validate authorization, single-writer fence, quiescence, catch-up, natural-slot receipts, replay/denial and rollback; obtain applicable approval. Disable only the superseded path; keep required verification and recovery workflows active. Never replay historical actions to migrate data. PR #800 is merged; production binding and push CI are verified, but authenticated Worker witness/readback/replay and full data/governance migration are pending. Do not infer cutover from green CI or an isolated canary. No incremental paid spend or new control plane.


Ultron's accepted target is one cloud-first operator that can diagnose a
repository failure, prepare an isolated repair, open and maintain a pull
request, observe exact-head verification, and recover from failed or uncertain
attempts. This is a target architecture, not a claim that the operator or its
GitHub App principal is already deployed.

## Authority map

* **Cloudflare** is the target owner-facing UI, API and scheduler; **Neon PostgreSQL** is the target authoritative task, action, event and reconciliation ledger. Hatchable remains the incumbent operational authority until the gated cutover under #757; retain it as disabled standby afterward.
* **GitHub** remains canonical for source, PRs, CI evidence, review and the
  protected merge boundary.
* **One Ultron GitHub App principal** supplies a stable installation identity.
  Each operation receives a newly down-scoped, short-lived repository token;
  broad installation grants are not a runtime session.
* **Routine repair and observation** require a bounded plan and revocable
  standing grant, while workflow state, repository settings and webhooks
  require a fresh independent owner step-up for one exact plan.
* **Protected release** for routine source-only PRs uses verified owner queue
  approval under [issue #209](https://github.com/michaeljwilliams0123/Ultron.MW/issues/209)
  as Ultron's decision authority, plus exact-head CI, security/dependency
  clearance and applicable GitHub-enforced branch/review protections. There is
  no universal extra internal reviewer requirement. High-risk Reef #200/#201
  retains its independent security assessment hold. The App cannot self-review,
  bypass protected merge rules or merge from this source-only executor.
* **Local execution** is an opt-in adapter with isolated credentials, timeouts
  and recovery; it cannot silently become the core or widen authority.

## One lifecycle

Every capability follows intake → plan → authorize → execute → verify →
persist → learn. Deterministic policy controls effects. Possible external
writes are persisted before dispatch, uncertain outcomes are reconciled by
independent readback, and learning can propose candidates but cannot approve
itself or change permissions.

## Execution order

1. Correct architecture/current-state documentation.
2. Deliver the repository-scoped repair loop through the unified principal.
3. Add separately authorized high-impact step-up operations without creating an
   omnibus admin session.
4. Cut over the owner workflow to Cloudflare/Neon under #757 only after live feature/security parity, data and governance reconciliation, single-writer fencing, owner acceptance and rollback proof.
5. Disable only specifically proven superseded routes in a distinct reviewed change; retain the definitions and rollback path.

The canonical [execution tracker](https://github.com/michaeljwilliams0123/Ultron.MW/issues/167)
and its child issues own implementation acceptance. The full
[decision record](https://github.com/michaeljwilliams0123/Ultron.MW/blob/main/docs/ULTRON-REPOSITORY-OPERATOR.md)
records the baseline reconciliation, unified-principal policy, evidence boundaries and
deferred decision frontier.
