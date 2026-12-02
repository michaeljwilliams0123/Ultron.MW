# #668-C/E — Trusted inventory and GitLab verification

Candidate only; no standing policy activation or gate authority change. Baseline: GitHub main 9d36ff167501241af67c4be7e8f3d64efc464429 (#661 and #654 merged). Previous candidate a3a5c158854db4bba014c469ea36bca068dd5e7e was refreshed without changing its candidate diff.

## C: Trusted-main diagnostic integration
- The existing Council workflow now obtains bounded exact-head/base Git tree inventory through its authenticated read-only GitHub client. It compares provider-derived paths to the separately paginated trusted PR file list.
- New evidence appears in the existing gate JSON and summary only. It cannot alter gatePasses, publish an independent check, authorize an effect, or classify its own trust-root changes as routine.
- Holds: missing/incomplete observation, stale head/base, foreign repo, invalid digest/count, duplicate or mismatched paths, rename evidence, existing adaptive risk tiers above 2, and explicit new merge authority/inventory/ledger/migration/CI trust-root exclusions.
- Tests: 64/64 focused, 567/567 combined, 24/24 workflow tests, actionlint and workflow reference checks passed. Local PostgreSQL-engine and mocked-provider tests are not live enrollment, sandbox or production proof. GitHub hosted CI and independent review remain required.

## E: Independent GitLab runner
Pipeline 3143602429, job 18573144905, source 194e9d9747db96e1249920b818a34b7ac1ed78ff: FAILED after the 10-minute timeout; log reached numbered test result 7291 and a scheduler test received SIGTERM. No success receipt. This is a resource/time-limit failure; do not claim the interrupted test passed or failed semantically.

Remediation: increase bounded exact-SHA job timeout from 10m to 20m, preserving full unsharded verification, exact checkout validation, pinned image, audited dependency lock, original artifact writer and verify/* branch-only triggers. New regression guards require the bounded timeout and reject shard-only verification. Retry on the next exact GitHub revision, not the obsolete SHA. Included quota only; no purchase or paid fallback. A successful GitLab pipeline remains engineering evidence, not owner authorization, real multi-session concurrency or protected sandbox acceptance.

## Remaining B–F
B: reviewed owner-side enrollment ceremony and verified delegate identity; C: independent review and live gate diagnostic readback, followed by reviewed active admission; D: standing authority dispatch integration; E: multi-session PostgreSQL, protected sandbox and recovery receipts; F: deployment/readback, authenticated enrollment and all 25 mandatory receipts. HOLD.
