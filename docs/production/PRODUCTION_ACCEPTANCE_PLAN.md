# Ultron.MW production acceptance

Owner continuation instruction on 2026-12-16 authorizes bounded implementation and deployment within existing protected release, credential custody, single-writer and $0 incremental-spend controls. The acceptance target is Cloudflare execution with Neon as authoritative state. [#757](https://github.com/michaeljwilliams0123/Ultron.MW/issues/757) remains the cutover tracker; [#811](https://github.com/michaeljwilliams0123/Ultron.MW/pull/811) is the private provenance repair.

Use the [ledger](PRODUCTION_ACCEPTANCE_LEDGER.md) for observed state. An earlier checkpoint or test fixture is not a live receipt. No gate may be marked VERIFIED without independent provider readback at its exact source and deployment version.

## Dependency order

1. Pin GitHub main, PR head and merge candidate; collect complete required checks and independent exact-head review. Keep the protected merge path.
2. Obtain hosted OIDC signing, retain the original artifact and bundle, independently verify trusted repository, workflow, ref, source digest and negative cases. Repeat on merged main and the deployment artifact.
3. Bind a dedicated Worker witness credential to a custodied caller. Test authenticated acceptance and unauthenticated denial without leaking the value.
4. Repair the incumbent runtime's GitHub access to the private repository using its approved credential source. Compare readbacks with independent GitHub and reconcile blocked tasks before retries.
5. Remove excess effective rights from the dedicated Neon canary writer through a reviewed migration. Prove actual Worker-originated write, uncached readback, replay and denial. Reconcile full Hatchable and Neon state by identifiers and canonical hashes before authority transfer.
6. Authenticate three distinct registered relay identities. Verify every signed handoff, durable Neon receipt, replay denial and an autonomous scheduled cycle.
7. Release only an attested, authorized Cloudflare version with a known rollback target. Fence and drain the incumbent writer before transferring scheduler and writer authority. Observe at least the existing policy's interval; the current proposal is 24 hours and three successful natural cycles. Retain Hatchable as inactive standby until full acceptance and any required retirement authorization.

Stop promotion on an unexplained state mismatch, split brain, invalid provenance, unauthorized mutation, broken scheduler continuity, material error regression or nonzero unapproved incremental spend. Follow the [rollback procedure](CUTOVER_AND_ROLLBACK.md).
