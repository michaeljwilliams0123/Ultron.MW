# PR #738: Independent receipt-oracle and mutation sensitivity review

## Scope and provenance
- Baseline PR head: 0707808211b56d1f9e377f58e3d4fd8ccdc607f9; base eecaee8d5fc6133857ea4cbd61533286e418c2a4.
- SD009WC7, isolated detached worktree, Node v24.21.0, existing PGlite 0.5.15.
- Offline synthetic test execution; no live credentials, network inference, paid jobs, or production DB operations.

## Evidence
All six new suites: 26/26 baseline pass, 0 failures/skips (4.826 s); expanded baseline 26/26, 0 failures/skips (4.135 s). Additional Wave 1 and inventory suites: 4 pass, 1 native PostgreSQL skip; offline-only result, writer cutover and full rollback remain unproved.

| Probe | Original | Expanded |
|---|---|---|
| Inventory routine-to-held | caught | caught |
| Relay empty acknowledgment loop | caught | caught |
| Receipt ignores independent readback | survived | caught |
| Receipt ignores 5000 upper bound | survived | caught |
| Receipt ignores target validation | survived | caught |
| Migration 0051 readback CHECK removed | not run | caught |
| Migration 0051 upper count CHECK removed | not run | caught |
| Migration 0051 target CHECK removed | not run | caught |

Each probe made a single exact source substitution, ran the relevant named test via Node --test-name-pattern, observed an assertion failure or successful exit, and restored the original file bytes in a finally block. All eight expanded probes failed assertions; the clean baseline then passed.

## Repair
Replace the implementation-selected oracle in the release retention matrix with fixture-labeled outcomes: 7 targets x 4 SHAs x 3 digests x 7 counts x 4 readback values x 3 keys = 7056 distinct request combinations (6 accepted, 7050 rejected). Assert exact resource, frozen normalized object, and exact invalid result. Exercise actual migration 0051 with seven invalid target/count/readback INSERT cases using SQLSTATE 23514. No fake grant-admission axis: grant binding is a separate database/authority seam.

## Research and remaining limits
- NIST SP 800-142, Practical Combinatorial Testing: https://csrc.nist.gov/pubs/sp/800/142/final
- NIST, Automated Test Generation: https://csrc.nist.gov/Projects/automated-combinatorial-testing-for-software/automated-test-generation-using-model-checking/automated-test-generation
- Node test runner, name filtering: https://nodejs.org/api/test.html

Input coverage and independently specified expected outputs are different measures. Report total matrix iterations separately from distinct semantic cases; several other suites still repeat parameter values. The #730 replay classifier and #731/#734 state-machine vectors remain test-local models rather than runtime proof. Existing Wave 1 PGlite and native PostgreSQL paths should be exercised for actual migration/transaction conservation. PGlite checks are not native contention or production acceptance. Keep PR draft until current-head hosted checks and review are complete. No new framework or infrastructure added.
