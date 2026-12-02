# #668-D — shared conversational executor verification

Candidate changes only, not a new grant, active standing policy or production acceptance. Source parent f80079932a2cfa08a8173d7580d6dfed999ce146.

- RED: wrong owner grant reached provider dispatch in the existing executor. GREEN: recompute operation digest; bind exact grant, repository, PR and head to the existing execution row, and atomically revalidate the grant, consumed challenge, current credential, profile, zero-cost ceiling, expiry, and stop version during the reserved-to-in_flight transition.
- RED: mismatched grant/target reached the provider during reconciliation. GREEN: bind lookup to the original execution and recomputed digest before any provider call.
- PGlite executor tests 5/5, combined 14-file regression 531/531, zero skipped or failed. Provider mutations were simulated; no live merge was issued. SQL row locking is tested at local engine level, not independently verified multi-session production concurrency.
- Keep the existing owner WebAuthn authorization, executor, github_pr_merge_executions ledger, native protected squash and reconciliation path. Do not treat disabled standing enrollment as an execution grant. No new MCP write surface.
- Remaining D/E: independently reviewed activation and scope binding, actual authenticated delegate identity, exact current base/inventory and trusted gate admission, protected sandbox sequential merge receipts, provider uncertainty recovery and real concurrency tests. A stop before durable claim is checked; an in-flight external effect cannot be guaranteed cancelled and must be reconciled. Receipt parent/tree/actor and durable persistence proof still required for standing mode.
- F: review and exact-head CI, disabled-first deployment, owner ceremony, independent gate admission, actual sandbox and production receipts for all 25 acceptance criteria. HOLD.
