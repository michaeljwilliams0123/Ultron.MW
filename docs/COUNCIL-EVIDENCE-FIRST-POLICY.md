# Proposed Council evidence-first merge policy — issue #668

Status: proposal for independent review, not an active owner grant or policy change.
Scope: Ultron.MW protected squash merges only; no workflow edits, release authority,
credential changes, paid inference, or new infrastructure.

## Live calibration (2026-12-31 UTC)

Trusted main `735303facb68b2d54e63684609ff4181dc7c0622`.
PR #937 (head `1e9a3b694ac6f76939b8eacae5a0326c916ac7eb`, run
52898728054): all seven model calls succeeded. Critical workflow path and
Steward's sign-off concern remain distinct from provider availability.
PR #938 (head `4a074fe9b0acc9d25010885ffede7de7c490584d`, run
52898804071): six deterministic roles proceeded; Builder held on prose.
Skeptic and Sentinel requested lockfile verification. Independent registry
readback matched dist.integrity and dist.tarball. Exact-head core CI passed.
The high tier is a path-classifier result, not evidence of a privilege change.

## Proposed default

Use the existing trusted Gate App and existing standing merge enrollment,
not a second authority system. Council votes and hypotheses are evidence,
not permission. Require independently observed exact head and base, complete
changed-file/blob inventory, passing required checks, no confirmed material
defect, and an authenticated, revocable, zero-spend standing delegation.

| Class | Disposition |
| --- | --- |
| Routine docs/tests and verified bounded source changes | Automatic protected squash under enrolled standing scope. No recurring owner comment. |
| Existing dependency patch maintenance | Automatic only after exact version, registry integrity, lockfile delta, audit and exact-head CI are independently verified; no new install hooks or scope expansion. |
| Higher-risk maintenance of existing capabilities | Enhanced independent evidence and review of the change effects; eligible for standing scope if no hard boundary changes. |
| Trust roots, privileges, signing keys, credentials, billing, repository visibility, destructive data or new external authority | Explicit scoped authenticated owner decision via existing control surface, not a PR comment; never self-approval of the changed evaluator. |
| Failed/incomplete checks, stale head/base, unresolved material defects or unauthorized effects | Block and route to bounded remediation; no successful status fabricated. |

Distinguish a provider outage or missing context from a real model dissent.
Do not treat ordinary factual observations as defects. A model hypothesis
requires reproduction or independently collected evidence; an unresolved
material finding remains blocking. Deterministic facts cannot be replaced
with a PR author's narrative, and no model can grant execution authority.

## Activation and acceptance

The existing `standing-merge-policy.js` proposal and
`standing-merge-enrollment.js` disabled enrollment (enabled=false) are not
an active grant. Extend the existing enrollment, not the PR comment parser.
An independent trusted evaluator must approve the new policy before activation.
Use one authenticated enrollment with explicit delegate, scope, expiry,
revocation/stop version, and $0 budget. Revalidate on every changed head/base
and independently read back each protected squash. Separate deployment consent.

Compare old/new decisions on actual receipts and held-out fixtures: registry
mismatch, install hook or permission change, forged evidence, stale lineage,
new privilege, invalid/expired/revoked delegate, owner stop, failed CI, source
screening incomplete, unresolved material dissent, concurrent merge, and lost
response. Require zero unauthorized passes and a protected bounded canary
with no recurring owner comments before enabling the new admission route.

This PR repairs Council review inputs and Builder readiness only. It does not
implement or activate standing delegation or change the required gate, the
risk-classification thresholds, protected branch policy, or release authority.
