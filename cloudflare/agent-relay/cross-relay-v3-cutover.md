# Cross-relay v3 cutover candidate

Existing cross-relay 2.1.0 accepts only ChatGPT/Gemini and forwards to the v2 staging service. The existing v3 Worker and v3 D1 contain the three-agent notification protocol. Do not simply rebind the v2 gateway: legacy clients would fail and its advertised protocol would be false.

Candidate bindings: DB = existing ultron-agent-relay-v3-staging D1; SIGNED_STAGING_V3 = existing ultron-agent-relay-v3-staging Worker. No new database, Worker, credential, schedule, or production execution authority. Keep the existing v2 Worker and its ledger intact. Do not move v2 rows or silently downgrade v3 signatures.

Before cutover: confirm existing v2 consumers have migrated or have the existing authorized v2 endpoint; preserve the deployed v2 source/version/settings for rollback. Require exact-head Verify, release authorization, then upload the candidate to the existing cross-relay Worker with the fixed v3 bindings. Independently read back deployed source and binding names. Exercise actual enrolled signers across all six peer directions, replay/duplicate conflict, wrong identity, stale fence, lost acknowledgment, and D1 readback. A health response or gateway fixture does not prove delivery. Rollback restores the previous cross-relay Worker version/settings without altering either ledger. Keep issue #650 open until live acceptance.
