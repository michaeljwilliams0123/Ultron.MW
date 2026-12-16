# Cutover and rollback controls

Current incumbent: Hatchable v191 with an active hourly tick. Current Cloudflare edge deployment: `7d55300f-f29e-46bd-bdec-4d1559852c2b` / Worker version `aa0767ad-7c6b-459d-b745-e81499301cfc`. Credential-bearing version `3c32a3b9-d308-4115-b66d-f8887f8b58a2` is undeployed after a failed authenticated witness probe. These identifiers are observations, not an approved cutover rollback target; verify their compatibility and source before any release.

## Pre-cutover hold

Keep the existing Hatchable scheduler and canonical PostgreSQL writer active while Gates 1–6 are incomplete. The Cloudflare `0 */6 * * *` trigger is a release-proof schedule; it is not evidence of hourly task ownership. Do not activate a second writer or hourly trigger to accelerate acceptance.

## Controlled transfer

1. Re-read the exact approved main SHA, attested artifact, live Worker bindings, Neon branch, incumbent version, current leases and queue. Confirm zero incremental paid spend and an authorized release grant.
2. Capture an independently restorable backup and compatible prior Worker version. Establish a cutover watermark and a single writer epoch/fence.
3. Pause new incumbent claims, drain or reconcile all outstanding leases, and apply only reviewed migration deltas. Compare keys, row digests, constraints, state distributions and watermarks; reject unexplained discrepancies.
4. Deploy the approved Worker version. Transfer the fence before enabling its scheduler and Neon writer. Independently verify the incumbent can no longer claim or write authoritative tasks.
5. Run bounded manual, scheduled and signed-relay canaries. Verify database receipts and denial/replay paths through independent uncached reads. Observe the policy window and reconcile cost and state before acceptance.

## Stop and recover

Stop promotion for data loss, unexplained parity drift, duplicate work, split brain, invalid signature, unauthorized mutation, scheduler break, material error increase or unapproved spend. Fence the new writer, preserve committed Neon transactions and task identifiers, then reconcile all writes after the watermark before restoring a compatible incumbent path. Do not restore an older database or Worker against an incompatible schema. Verify one writer, one scheduler, successful task continuation and provider readbacks before resuming intake. Keep Hatchable as inactive standby until replacement acceptance and retirement authorization are recorded.
