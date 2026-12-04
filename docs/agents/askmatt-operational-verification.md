# AskMatt: operational verification contract

Repository-local extension of [Matt engineering](../../hubs/skills/matt-engineering/SKILL.md). Use with `AGENTS.md`, `CONTEXT.md`, the originating GitHub issue, and [architecture governance](../governance/ARCHITECTURE-GOVERNANCE.md). This guides engineering work; it confers no GitHub, cloud, or owner authority.

## Evidence states

Use precise states in issues, PRs, and handoffs. One observation does not imply the next.

| State | Required evidence |
| --- | --- |
| PROPOSED | Candidate behavior, scope and falsifiable acceptance criteria; no claim of execution |
| REPRODUCED | Deterministic RED command, exact observed failure, fixture and pinned baseline |
| TESTED | Actual focused RED/GREEN results and complete required CI result on the same candidate SHA |
| MERGED | GitHub merged PR and protected-main commit independently read back |
| DEPLOYED | Independent deployment manifest/version and source/artifact parity, not merely a merge |
| VERIFIED | Owner-authorized real effect, provider-side postcondition, durable correlated receipt and negative-path evidence |
| BLOCKED | Missing gate, actor, source, independent receipt, permission or budget stated specifically |

A plan, Council recommendation, signed comment, green CI, HTTP acknowledgement, local fixture, or transport delivery is **not** external execution or production acceptance. Read-only GitHub evidence must not be presented as Hatchable, Cloudflare, or other provider readback.

## Workflow 1 — diagnosing-bugs: reproduce before explaining

1. Read `CONTEXT.md`, the issue's exact symptom, current and last-known-good SHAs, and related acceptance criteria.
2. Build a tight **red-capable** command at the real failing seam. Pin inputs, time or fixtures and bound resources; show its invocation and observed failing output. For asynchronous bugs test the competing event/order that triggers the actual symptom.
3. Minimize the reproducer. Only then record 3–5 falsifiable hypotheses with predicted observations, and change one variable per probe.
4. Turn the failing case into a regression test before changing behavior. Rerun the original unminimized reproducer, the focused test and relevant broader checks after the fix.
5. If no reproducible seam or access exists, mark **BLOCKED / REPRODUCTION_MISSING** and request the smallest redacted artifact. A source-reading hypothesis is not a confirmed bug.

**Finish when:** the original symptom goes RED on the recorded baseline, GREEN on the candidate, and the negative case remains discriminating. Report tests not run.

## Workflow 2 — code-review: complete-source, two-axis review

1. Pin PR number, base, exact head and merge-base. Fetch the full changed-file list, then inspect each complete changed source file plus immediately relevant callers/contracts. Treat truncated patches, excerpts, model summaries and code-search snippets as incomplete.
2. Review **Standards** and **Spec** independently. Standards: cite the repository rule or label a heuristic. Spec: quote the originating issue's actual acceptance requirement and explain implemented, missing, extra or incorrect behavior.
3. Record each finding with path, line or function, exact head, input, observable effect, uncertainty, and a falsifiable reproduction or counterexample. Distinguish confirmed defects from static-analysis unknowns.
4. Re-read the candidate after revisions. A prior review/approval applies only to its checked head; never transfer it to a new SHA.
5. Council reports are advisory until an independently authenticated, exact-head trusted gate is observed. Never attribute shared github-actions comments to seven independent App approvals.

**Finish when:** every changed file has complete-source coverage or an explicit **REVIEW_INCOMPLETE** disposition, with separate Standards and Spec findings and an exact-head gate status.

## Workflow 3 — tdd: observable regression first

1. Agree on the public interface or seam in the issue: inputs, externally visible postcondition, negative path and fixtures. Prefer the existing Node `node --test` focused suites.
2. Run a failing **RED** case on the baseline before production code changes. The assertion must reproduce the real issue, not merely compare code strings, snapshots derived from the implementation or a mock-only tautology.
3. Apply one minimal behavior change; rerun the same case **GREEN**. Preserve a negative-path test, including replay, denied scope or stale state where relevant.
4. Run focused tests, `node --check` when applicable, and required hosted Verify. Record commit SHA, run ID, attempt, job conclusions, skipped jobs and any missing required check.
5. Do not infer successful deployment, payment authorization or third-party effects from test fixtures.

**Finish when:** recorded RED and GREEN outputs are traceable to the same seam and required exact-head CI is independently observed. Otherwise **TEST_EVIDENCE_INCOMPLETE**.

## Workflow 4 — implement: pin, change, review, release separately

1. Read the existing issue and dependency edges; freeze issue scope and exact baseline SHA. Confirm the owner-authorized operation before any consequential GitHub write.
2. Work on a scoped branch. Preserve authorization, protected-main and cost boundaries; no new scheduler, credential transfer, bypass or paid fallback.
3. Make one reviewable PR with changed files, baseline/candidate test evidence, source SHA, known limitations and rollback. Run both review axes; resolve source findings with new focused regressions.
4. Use native GitHub branch update if the branch is behind main, then obtain fresh required checks on the **new** head. Never count an old head's successful checks. Respect the trusted Council result and branch protection; **do not force merge or self-approve**.
5. Record the protected merge commit separately from the deployed artifact. For any live acceptance, require permission to reach the provider, a bounded budget, exact manifest and provider-side readback; unknown results remain pending rather than retried blindly.

**Finish when:** PR and merge evidence are independently read back, or the precise outstanding gate is marked **BLOCKED**. A merged PR is not automatically production-verified.

## Workflow 5 — handoff: preserve executable context

Use a short redacted handoff; link canonical issues, PRs, commits and run receipts instead of copying entire logs.

- Scope and owner instruction, repository identity and current main/head SHAs
- Work completed in observable states; actions explicitly **not** executed
- Last actual RED/GREEN command and result; required CI run IDs, attempts and gate outcomes
- Deployment/version and provider receipt, if independently verified; otherwise **UNVERIFIED**
- Remaining blockers, responsible actor, cost/permission constraints and next single bounded action
- Correlation/idempotency identifiers and whether an uncertain effect needs readback before retry

**Finish when:** a fresh agent can resume without inventing authorization, repeating successful effects or mistaking a report for a receipt.

## Workflow 6 — verification-before-completion: fail closed on missing proof

1. Re-fetch GitHub main, PR metadata, exact-head checks and required workflow jobs. Distinguish `success`, `failure`, `cancelled`, `skipped`, `expected` and absent status. Check the required names rather than an empty combined-status list.
2. Inspect runtime only through an authorized provider read, not by inference from GitHub. Compare version, manifest and expected source; validate the real postcondition, denial and stop/revoke/replay paths.
3. Validate actor, target, permission, fresh owner grant (when required), task lease/fence, incremental paid budget of **$0**, bounded request/byte budget, and canonical receipt ID before an authorized external effect.
4. On 401/403 require a genuine authorization change; on 429 honor the quota hold and existing designated poller. Never add origin requests to prove budget, equate edge-estimated bytes to provider usage, or repeat uncertain mutations without readback.
5. Report the exact missing evidence; maintain `PROPOSED / REPRODUCED / TESTED / MERGED / DEPLOYED / VERIFIED / BLOCKED` separately. Do not close a live-acceptance issue based solely on source tests or deployment parity.

**Finish when:** all required external outcomes have independently attributable provider readback and durable exact-effect receipts. If the current tools only see GitHub, report **SOURCE_VERIFIED / LIVE_ACCEPTANCE_UNVERIFIED**.

## Existing verification surfaces

- Hub integrity and catalog admission: `node --test test/git-hubs.test.mjs`
- AskMatt contract checks: `node --test test/askmatt-operational-verification.test.mjs`
- Existing protected Verify: `.github/workflows/verify.yml`
- Source of authority: `docs/governance/ARCHITECTURE-GOVERNANCE.md`

No document or engineering skill substitutes for independent reviewer identity, existing branch rules, signed owner authorization, or independently observed production effects.

### Relay timing evidence

For a saved Relay run record, feed only its `run_details` object into
`node scripts/relay-run-timing.mjs` on stdin. The receipt reports the positive or negative
millisecond offset from the listed slot to actual start, separately from
start-to-finish duration, and checks that the
result belongs to the same run and attempt window. Negative means early;
positive means late. Matching output does not authenticate the trigger or
its connector calls. A missing timestamp is unknown, not on time. The tool
does not change the schedule or replay a run. Keep raw output and private
ledger data out of incident notes.

Group receipts by task and normalized UTC slot, and deduplicate repeated
observations by attempt digest. A retry with the same run ID but a different
start produces a different digest; it is not a second slot. The digest is
a correlation key, not an attestation. Missing or reversed finish timestamps
produce no duration.
