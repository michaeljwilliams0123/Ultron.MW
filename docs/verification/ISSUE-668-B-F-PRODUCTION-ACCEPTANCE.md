# #668 B–F — Production acceptance contract

Status: proposed acceptance contract, not production acceptance or owner authorization. Source baseline: 15536d363d78d2271c5cb65d0c1b76adbab8ca37 plus this test-only change. Applies to Ultron.MW, repo ID 1424939667, protected main, dedicated Gate App 5765239. Existing authorization remains active until reviewed cutover.

## Executable evidence
Run `node --test test/merge-delegation-regression-matrix.test.mjs`. 447 new individually named cases passed; zero failures, skips or cancellations. The combined ten-file suite passed 517/517 on SD009WC7. Tests use deterministic fixtures, not live authority. B=123 proposal cases; C=111 inventory cases; D=49 existing queue cases; E=57 existing exact-head/CI cases; F=107 existing gate and shadow cases. D–F exercise existing prerequisites, not an implemented delegated executor. Never translate these counts into production readiness percentages.

## Production acceptance gates (all mandatory)
| ID | Required test and objective pass condition | Required evidence |
|---|---|---|
| B01 | Owner signs canonical merge-specific challenge; verified credential, UV, RP ID, origin, nonce, digest and operation | Authenticated WebAuthn receipt; no key material |
| B02 | Release signature, wrong credential, wrong origin/RP, bad signature, expired or used challenge, stale policy version denied | Held-out negative test report; no enrolled row |
| B03 | Enrollment is disabled by default until separately authorized; exact repo, delegate App, operation, budget, lifetime and ordered inventory bound | PostgreSQL row + digest readback and reviewed manifest |
| B04 | Revoked credential, expired policy, disabled or superseded policy, wrong actor, wrong repository and changed stop version deny all new claims | Real database/API negative tests |
| B05 | No release/deploy privilege and no ability to modify own policy or grant authority; security changes use separate authenticated review | Scope audit and denial receipts |
| C01 | Trusted provider retrieves full changed inventory at exact head/base; pagination complete, compare result, paths, old/new blob IDs and modes independently checked | Provider evidence receipt, no trust in PR-supplied hash |
| C02 | Base-only refresh preserves inventory and approved ordered lineage; fresh checks on new head | Before/after digest, ancestor proof, check IDs |
| C03 | Changed old/new bytes, modes, paths, extra/deleted file, rename, unsupported objects, truncation, duplicate, malformed inventory and stale base hold | Negative fixtures through provider adapter |
| C04 | Correct trusted CI publisher, exact head, all required latest checks successful; failed, skipped, cancelled, stale, ambiguous and missing evidence hold | Authenticated check list with run IDs |
| C05 | Material defects, unresolved security-relevant uncertainty, unknown external effects or trust-root edit cannot be treated as advisory; reviewer outage/opinion count alone does not veto otherwise eligible routine scope | Independently reviewed shadow comparisons including counterexamples |
| D01 | Durable intent recorded before provider action, unique per policy/batch member, compare-and-swap claim and fresh exact head/base read | Transaction receipt + protected provider request identity |
| D02 | Only authenticated designated merge actor performs protected squash; no force, bypass, direct main writes or untrusted candidate execution | GitHub audit/readback, App ID, exact head |
| D03 | Two eligible sandbox PRs merge in order after one owner enrollment, next refreshed only after verified previous result | Both provider merge receipts, exact parent/head/tree and zero per-PR owner comments |
| D04 | Concurrent competing main/head movement, failed required checks or altered inventory stop safely; no stale admission or repeated merge | Race tests with observed unchanged or reconciled provider state |
| D05 | Lost response, timeout, crash before/after dispatch and retry reconcile without duplicate effects; unexpected result quarantined | Durable intent, provider query, one verified effect |
| E01 | Real PostgreSQL concurrent claim, rollback and replay tests: exactly one claim wins; duplicate enrollment/consumption cannot issue extra authority | Database integration output |
| E02 | Pause/revoke before claim or dispatch prevents new write; in-flight external write is reconciled and never claimed cancelled without provider proof | Stop-version transaction and provider receipt |
| E03 | Expiry, wrong actor/repo, policy tampering, changed scope, missing provenance, failed CI and trust-root edits all deny | Negative test evidence; zero unauthorized merges |
| E04 | Roll back to existing protected policy on regression; revoke candidate grants and reconcile outstanding intents without force reset | Tested runbook and independent readback |
| F01 | Independent review of trust-root change under existing active authority; no delegate self-approval | Signed/scoped authorization or independent review per #668 |
| F02 | Deploy reviewed compatible consumer with feature disabled; match exact source and live artifact manifest | Deployment receipt and independent manifest readback |
| F03 | Authenticated owner enrollment, successful D03 sandbox, negative E01–E04, verified gate enforcement before enabling routine admission | Signed policy and acceptance receipts |
| F04 | At least two consecutive eligible routine protected merges without per-PR owner comments; fresh evidence per head/base; compare old/new decisions | Provider receipts, ordered lineage, exact evidence, zero owner comments for that sequence |
| F05 | Verify $0 incremental spend, preserved production release policy, protected main, revocation and stop controls | Billing/usage evidence, policy readback, GitHub protection readback |
| F06 | Publish decision and immutable audit records; unresolved or missing evidence yields HOLD; track queue #661 → #654 → #655 → #652 → #659 (external-effect activation separate) | Independently readable acceptance register |

## Measurement and stop conditions
All 25 rows above must have independently verifiable receipts before F is accepted. For each record capture criterion ID, run ID, UTC timestamp, repo ID, head/base/main SHA, policy digest/version, actor App ID, inventory digest, observed outcome and receipt locator. Never include secrets or private key material. Report PASS only for a real observed result, FAIL for a reproduced violation, BLOCKED for missing implementation/authorization/endpoint/evidence. Missing, stale, contradictory or unverifiable evidence means HOLD. Local cases are prerequisite coverage only; no production gate row is marked passed here.

Candidate limits (31-day window, 100 PRs, 80 files) remain proposal defaults, not authority. Required provider completeness and runtime adapters are not implemented in #670. The current Gate App hold and independent governance review still must be resolved without suppressing diagnostics or weakening active enforcement. No paid calls or live writes performed by this test suite.
