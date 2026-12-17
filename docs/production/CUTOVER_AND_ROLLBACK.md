# Cutover and rollback controls

Observed 2026-12-17 13:02 UTC: incumbent Hatchable v191 still has an active hourly tick. Cloudflare edge deployment `0f1cb89c-972a-48c8-af1e-9704e8c5593b` serves Worker version `2a91cee7-3f4a-48c8-a8e6-83257b82aa45` at 100%; prior live version `7102e367-f3cf-4058-a1be-1de712ff0e59` is retained as a versioned rollback candidate. Version 26 was uploaded from exact-main checkout `77df4165d061d29c9a54ae4a3283e686ac63cc1f` after its local dry build reproduced the hosted attested `index.js` SHA-256; Cloudflare reports the expected script etag and bindings. Its fixed Neon witness succeeded. The attestation covers `index.js`, while static assets need separate provenance. These identifiers are observations, not a database or scheduler cutover approval. Re-read them before any release.

## Pre-cutover hold

Keep the existing Hatchable scheduler and canonical PostgreSQL writer active while Gates 1–6 are incomplete. The Cloudflare `0 */6 * * *` trigger is a release-proof schedule; it is not evidence of hourly task ownership. Do not activate a second writer or hourly trigger to accelerate acceptance.

## Controlled transfer

1. Re-read the exact approved main SHA, attested artifact, live Worker bindings, Neon branch, incumbent version, current leases and queue. Confirm zero incremental paid spend and an authorized release grant.
2. Capture an independently restorable backup and compatible prior Worker version. Establish a cutover watermark and a single writer epoch/fence.
3. Pause new incumbent claims, drain or reconcile all outstanding leases, and apply only reviewed migration deltas. Compare keys, row digests, constraints, state distributions and watermarks; reject unexplained discrepancies. For every sequence-backed table, compare the incumbent sequence high-water mark, migrated maximum ID and destination sequence state. Advance the destination sequence above both high-water marks before any Neon business writer starts, and independently check the next generated value is unoccupied. Recheck this at the final watermark even if a rehearsal sequence was repaired earlier.
4. Deploy the approved Worker version. Transfer the fence before enabling its scheduler and Neon writer. Independently verify the incumbent can no longer claim or write authoritative tasks.
5. Run bounded manual, scheduled and signed-relay canaries. Verify database receipts and denial/replay paths through independent uncached reads. Observe the policy window and reconcile cost and state before acceptance.

## Stop and recover

Stop promotion for data loss, unexplained parity drift, duplicate work, split brain, invalid signature, unauthorized mutation, scheduler break, material error increase or unapproved spend. Fence the new writer, preserve committed Neon transactions and task identifiers, then reconcile all writes after the watermark before restoring a compatible incumbent path. Do not restore an older database or Worker against an incompatible schema. Verify one writer, one scheduler, successful task continuation and provider readbacks before resuming intake. Keep Hatchable as inactive standby until replacement acceptance and retirement authorization are recorded.

## Sequence collision discovered during rehearsal

At 2026-12-17, `public.brain_tasks_id_seq` on Neon's rehearsal root had `last_value=15639` and `is_called=false`, while `max(public.brain_tasks.id)=15980`; the next generated ID was already occupied. The incumbent task sequence was at 16590. The rehearsal sequence was advanced to 16590 with `is_called=true`, then independently read back above the destination maximum. No task row was changed and no task writer was enabled. This repair is provisional: the incumbent can continue allocating IDs and the destination still lacks required rows. A future row copy can create the same collision again unless sequence reconciliation is repeated after the final delta. The 23 sequence definitions match across providers; their live values have not all been reconciled.

Provider identifiers, query readbacks and the exact sequence operation are in the [redacted checkpoint](evidence/2026-12-17-worker-neon-checkpoint.json).
