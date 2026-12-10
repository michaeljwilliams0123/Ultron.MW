# Transactional Thin Core — parallel delivery contract (#725)

Status: proposed acceptance contract, not production authority. Target: 26 physical tables including bookkeeping, subject to verified invariants and provider quota accounting. Keep v191 and main unchanged; no paid infrastructure.

## Exclusive ownership
- Gemini: PR #730; legacy inventory, 68-to-target mapping, migration DDL, old/new writer compatibility and full migration rollback. Own existing migration and Wave 1 test paths.
- ChatGPT: this independent branch; adversarial acceptance contracts for conversational authority, task/effect lifecycle, independent evidence and UI boundary. Own new test/thin-core-contract.test.mjs and this document. Do not modify #730 source or shared CI definitions.
- Integration: after both exact-head results are available, one designated integrator ports the acceptance tests to the candidate schema and runs the combined suite. No parallel edits to the same files.

## Required gates
T1 identity: validate issuer/audience/subject/session and reject an agent impersonating owner; never infer authority from chat text.
T2 exact scope: repository identity, PR number, SHA, operation, policy/stop versions and zero-cost constraint. Provider merge must carry expected head SHA.
T3 approval consumption: unique approval and operation keys, atomic consume/reserve.
T4 dispatch: serialize reservation, fence attempts, recheck policy immediately before dispatch; external provider call is not part of database transaction.
T5 recovery: unknown acknowledgment holds scope; independently reconcile; do not blindly retry.
T6 evidence: independently authenticated verifier distinct from executor, exact effect binding and append-only evidence. Separate release initiation and attestation.
T7 privilege: advisory agents cannot write authoritative grants; actual identity adapters, least-privilege role tests and direct-origin bypass tests required.
T8 conservation: compare legacy and candidate records including historical hashes, constraints, privileges, and consumer behavior; no destructive changes until logical rollback proven.
T9 capacity: count real relations after each migration and test provider enforcement; 26 is a candidate, not a forced minimum.
T10 experience: conversation and composer plus at most 3 external navigation links; no mandatory UI navigation for approval, no unauthenticated consequential writes.

## Sequence
1. Establish branch isolation and publish ownership.
2. Build independent synthetic acceptance fixtures using the existing test stack; test denial, exact binding, duplicate reservation, recovery and immutable evidence.
3. Execute hosted tests; record exact-head results, explicitly distinguish synthetic/local from native/multi-session and live provider effects.
4. Gemini maps candidate schema and passes G6-G10. ChatGPT reviews against T1-T10.
5. Integrate candidate with independent sessions and trusted identities in existing disposable PostgreSQL CI. Prove actual writers, state transitions, rollback, and provider effects in dedicated sandbox.
6. Only after quota semantics and all applicable gates are established, request exact-head owner squash approval and separately authorized deployment. Independent manifest/receipt readback required.
7. Keep old release operational until cutover and rollback acceptance; no production DDL now.

## Provider semantics
- https://www.postgresql.org/docs/16/transaction-iso.html — READ COMMITTED and uniqueness do not eliminate the need for explicit state transitions and replay comparison.
- https://developers.cloudflare.com/kv/concepts/how-kv-works/ — KV is not an atomic approval ledger.
- https://docs.github.com/en/actions/reference/security/oidc — authenticates workflow identity, not an owner chat utterance.
- https://docs.github.com/en/rest/pulls/pulls — merge request supports exact head SHA.
