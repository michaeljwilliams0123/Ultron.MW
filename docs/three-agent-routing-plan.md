# Three-agent routing — scoped implementation plan (#650)

Current base: 11633106d1a5ba59c4caab2c9e20de31f4a29441. Existing incomplete tasks/plan.md and tasks/todo.md are intentionally preserved. GitHub Issues are the task tracker.

1. Deliver isolated v3 notification relay: three authenticated agents, version-specific replay fences and six route tests. Preserve v2 behavior. Verify with node --test test/agent-relay.test.mjs test/agent-relay-v3.test.mjs and protected Verify.
2. Verify staging identity enrollment and live D1 canaries. Require distinct signer identities, exact source/schema readback, independent evidence and safe rollback. Block until enrollment and environment-specific keys are available.
3. Extend existing MCP discovery/delegation tools only after proving an authenticated client-to-agent mapping. Use the existing signed-mutation/authority and PostgreSQL execution ledger. No generic model invocation or self-assigned authority. Return durable task IDs; preserve existing consumer compatibility.
4. Add provider-specific native wake-up adapters only where actually available and covered by the zero-incremental-paid-spend policy. Keep existing GitHub handoff and hourly recovery; no duplicate origin poller. Treat notification delivery, consumer execution, and verified side effects as separate states.
5. Verify all six live directions with independent receipts, duplicate/lost-ack recovery, bounded retries and cancellation; no claim of exactly-once external effects. Protect main and obtain exact-head authorization before deployment.

No new hosting stack or model API billing. No production credentials, deployment, owner authorization, or schedule changes are part of the first slice. A2A interoperability is a later bounded adapter, not a new authority plane.
