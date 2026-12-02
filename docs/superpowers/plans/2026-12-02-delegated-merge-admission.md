# Delegated merge admission implementation plan (#668)

> For agentic workers: use Superpowers executing-plans or subagent-driven-development. Verify each dependency, do RED/GREEN, and publish exact evidence. This plan is not authority.

Goal: zero recurring owner comments for routine in-scope protected squash merges after authenticated standing enrollment. Spec: GitHub issue #668; architecture governance; existing standing-release policy and Council adaptive governance contracts. Base: 0fc2b739eca5e3dd9fc2e946eb59d1071c940dce (merged #669).

Approaches considered: reuse current signed-policy enrollment plus a distinct merge scope (preferred); a second authority system (rejected, duplicates trust); native auto-merge alone (rejected until trusted gate is enforced at admission). Do not reuse a release grant as merge authority. Existing active gate passed #669 while adaptive shadow held: close discrepancy with evidence, not suppression.

## Global constraints
- Zero incremental paid usage. GitHub protected squash only. No self-approval of trust-root edits, unsigned owner grants, force push, credential transfer or direct main writes. No production release implied.
- Bind canonical repo ID 1424939667, refs/heads/main, dedicated authenticated merge actor, operation, policy version, inventory digest, approved ordered lineage, bounded lifetime, stop version, and $0 spend. Gate App 5765239 independently evaluates; it is not automatically the merge actor.
- Exact-head fresh CI and trusted evidence; reject stale or truncated inventory, unknown effect, missing provenance and material security findings. No vote count as substitute for evidence. Keep current gate active until independently reviewed cutover.

## A — diagnostic baseline
- [x] #669 protected squash, main readback 0fc2b739eca5e3dd9fc2e946eb59d1071c940dce; engineering Verify 46826153403 and Gate 46826566612 passed. Production activation not implied.

## B — scoped enrollment
- [ ] Extend existing WebAuthn challenge, canonical signed payload and PostgreSQL policy lifecycle in a reviewed migration/API slice; no activation by default. Distinct merge operation, explicit actor, expiry/revocation, version and maximum batch size; no deployment authority.
- [ ] Test real signature, wrong actor/repo/operation, revoked key, replayed/expired challenge, stale stop version, mismatched digest, and denied paths. Ensure release-policy signatures cannot be reused.
- [ ] Owner enrollment only through authenticated existing ceremony after independent review. No owner impersonation. Preserve current release policy.

## C — independently observed change inventory and shadow evidence
- [ ] Implement bounded read-only inventory using exact base/head Git blobs and modes (including previous content); no path-only/line-count fingerprint. Normalize order, reject duplicate/malformed rows, symlinks/submodules/unsupported changes and incomplete input. Include adds/deletes; a rename is delete+add. SHA-256 over canonical content; no authority returned.
- [ ] Unit tests for stable digest under reorder, changed old/new blob or mode, duplicate/path traversal/empty inventory. Later provider adapter must verify completeness and exact head/base from authenticated source, and prove fresh base lineage; inventory match alone never grants authority.
- [ ] Compare current versus candidate decisions with held-out tests; classify unresolved security-relevant findings as held. Do not activate gate until independent review.

## D — fenced native squash
- [ ] Use GitHub protected exact-head squash only after independently authenticated policy and checks. Durable intent before effect, atomic claim, fresh head/base readback before dispatch, reconcile uncertain response without blind replay. No auto-merge enabled if required trusted gate is not enforced. Sequence one PR at a time.

## E — negative and sandbox acceptance
- [ ] Real PostgreSQL concurrency, stop/revoke race, wrong actor/repo, replay, stale lineage, changed inventory, failed CI, trust-root edits, missing provider receipt. Verify one effect and recovery. Use authorized sandbox first; rollback to old policy, not protection bypass.

## F — activation and operational acceptance
- [ ] Independently review new gate using current authority, deploy compatible consumer with disabled policy, exact manifest readback, authenticated owner enrollment, bounded sandbox then routine merge sequence; prove zero recurring owner comments and durable provider receipts. Stop on mismatch; preserve production release authority. Track #661, #654, #655, #652, #659 sequentially; #660 deferred.

Review focus: stale base, modified previous blob, incomplete changed-file inventory, revoked/expired authority, policy self-modification. No source-only claim of live acceptance.


## Candidate evidence (non-authoritative)
- B proposal-only `prepareMergePolicyProposal`: canonical operation/repo/actor/ordered inventory, stop, time, zero cost; limits of 31 days and 100 PRs are initial conservative design choices borrowed from existing release-policy bounds, not enrolled permissions. No persistence, signature or activation implemented. Test-only coercible policy ID reproduced then rejected.
- C `mergeChangeInventory`: canonical old/new Git blob SHA and file mode, maximum 80 files matching current screening cap. Reject unsupported objects and malformed rows. Exact provider completeness and lineage remain external prerequisites. Real local Git readback of #669 before refresh (53b0152 -> 31f418b) and after (209ee0b -> 944589a) returned identical three-entry digest eefdf09781cf3b72b1d43690b67d1465212297606a45a19db5db25907990f388.
- Local 31 focused tests and 63 fast smoke tests passed. Fresh hosted Verify and independent review pending. No active gate, DB schema, endpoint, token, production manifest or permissions changed by this branch. Future gate review must classify both new merge-policy/inventory modules and their integration as trust-root paths; no delegated self-approval. The existing 7/7 active gate and shadow hold remain distinct.
