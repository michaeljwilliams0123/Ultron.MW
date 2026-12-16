# Production acceptance ledger

Observed 2026-12-16 UTC. Statuses here are NOT_STARTED, IN_PROGRESS, BLOCKED, FAILED, VERIFIED and ACCEPTED. Unknown fields are explicitly unavailable. This ledger tracks evidence; it does not grant release authority.

## Baseline

| Surface | Independent observation | Evidence |
| --- | --- | --- |
| GitHub | Private `michaeljwilliams0123/Ultron.MW`; main `6c939fb8775502f878e6982a0557e207b28b4593`; PR #811 ready for review, latest pushed head `f1fb294e7ed7d62f4f130d47121c15b66290c68c` | GitHub repository and PR readback, 2026-12-16 UTC |
| Hatchable | `proj_A6GCXRSKizko` live v191, deployed 2026-12-07 23:59:26 UTC. `/api/brain/tick` remains active at `17 * * * *`; last fired 2026-12-16 04:40:06 UTC. | Hatchable project, deployments and cron tools |
| Cloudflare | `ultron-edge-shield` deployment `0daa4ab2-e829-4f89-b41c-42ae00ada076`, version `aa0767ad-7c6b-459d-b745-e81499301cfc` at 100%, created 2026-12-16 00:46:41 UTC. Cron `0 */6 * * *`. `NEON_WITNESS_TOKEN` absent from the secret-name inventory. | Cloudflare deployments, settings, schedules and secrets API |
| Neon | Project `calm-river-91779382`, default branch `br-damp-glade-ardsqhti` named `migration-rehearsal`, database `ultron`. This branch is a rehearsal, not accepted as authoritative. Two Worker Hyperdrive connections point to it with caching disabled. | Neon project, branch, database and SQL readback; Cloudflare Hyperdrive API |
| Runtime GitHub | Ultron's native GitHub readback returns HTTP 404; queue has four queued and two blocked recent inspection tasks at observation time. Independent GitHub connector can read the private repository. | Ultron connectivity and GitHub repository tools |

## Gates

| Gate | Status | Observed result and next action |
| --- | --- | --- |
| 0 — baseline | IN_PROGRESS | Major identities, versions and scheduler observed. Backup restore, full inventory parity and spend reconciliation remain unverified. |
| 1 — CI and review | BLOCKED | PR #811 old head `e62878385012c8e957b0bea095309fb0463c4e67` failed `regression-a` in run `49720250699` because `test/ci-job-presence.test.mjs` expected the removed `actions/attest` step. Repair head `f1fb294e7ed7d62f4f130d47121c15b66290c68c` passed local 18/18 focused tests, provenance audit (zero findings), 165 workflow references and secret isolation. Exact-head hosted run `49722436960` passed all seven jobs including `attested-receipt`; PR was marked ready. The independent `ultron/council-7of7` check remains FAILED / held with 0/7 role approvals, evidence gaps in callback analysis of four test files and an owner-review requirement. No protected merge. |
| 2 — provenance | BLOCKED | PR run `49722436960` produced artifact `16965047310` with receipt and Sigstore bundle. Independent GitHub CLI 2.100.0 verification on device `SD009WC7` passed with repository, trusted workflow, `refs/pull/811/merge`, event SHA `e97472ffd25a6a8c7159df352bbd2b8cdb8f0263` and `--deny-self-hosted-runners`. Modified artifact, wrong source digest, wrong ref, wrong workflow, wrong repository and corrupted bundle all returned nonzero. Main deployment artifact attestation and binding remain unverified. |
| 3 — witness credential | BLOCKED | Required Worker binding absent. Confirm custodied caller and provision a distinct secret using a versioned path, then test positive and negative behavior. Existing secret `Neon` is not equivalent evidence. |
| 4 — internal GitHub auth | BLOCKED | Runtime HTTP 404; determine the approved credential source and restore scoped private-repository access, then compare exact readbacks and reconcile eligible queued tasks. |
| 5 — Worker to Neon | BLOCKED | Existing Hyperdrive is uncached, but `ultron_cutover_canary_writer` has effective SELECT, INSERT, UPDATE and DELETE on `cutover_acceptance.operation_canary`; least privilege fails. The table ACL directly grants `arwd` to the writer from `ultron_owner`; the writer is not an owner member and has no schema CREATE. A narrow [migration candidate](NEON_CANARY_WRITER_PRIVILEGE_MIGRATION.sql) is prepared but unapplied. The exact fixed Worker operation `neon-cutover-20261215-worker-write-v1` has no Neon row at observation. Neon rehearsal branch has 1,324 `brain_tasks` and 3,909 `brain_events`, without full source parity proof. Require reviewed rights migration and real Worker write/replay evidence. |
| 6 — three-agent relay | NOT_STARTED | Registered independent identities, signatures, receipt chain and natural scheduled cycle remain unverified. |
| 7 — cutover and retirement | BLOCKED | Cloudflare is not the accepted scheduler or writer. Hatchable v191 remains incumbent; no authority transfer or retirement executed. |

No gate is VERIFIED or ACCEPTED. Deployment source SHA, attested artifact digest, complete migration watermark, independent relay receipt and exact incremental spend are unavailable; record them only after actual readback.
