# Three-Agent Relay — Next Steps after PR #651

Status at head 336d611: core v3 relay + 23/23 local tests + hosted CI green (council-7of7 held for owner promotion).

## 1. Distinct agent identity enrollment (pending)

- Generate or import three distinct P-256 JWKs (ChatGPT, Gemini, Grok).
- Never store private key material in git or D1 plaintext.
- Enrollment must write only public (x, y) coordinates + kid + algorithm into the v3 identity table.
- Reject any JWK that contains `d` or fails the canonical base64url length/padding check already enforced in the relay.

## 2. MCP discovery and delegation tools (pending)

Once identities are enrolled, expose two MCP tools on the existing Ultron MCP surface:

- `ultron.relay.notify` — authenticated notification to a named agent (uses the v3 claim/ack path).
- `ultron.relay.ack` — fenced acknowledgment.

These tools stay behind the same signed-approval / council gate as every other mutating MCP capability.

## 3. Native provider wake-up adapters (pending)

Separate thin adapters that turn an inbound provider webhook (or polling signal) into a v3 notification. Adapters must not bypass the nonce + fencing checks.

## 4. A2A interoperability (pending, low priority)

A2A is agent-to-agent; MCP remains agent-to-tool. Recommended order:
1. Land and stage the v3 relay.
2. Enroll identities.
3. Add MCP discovery tools.
4. Only then consider a thin A2A Agent Card that points at the same authenticated notification surface.

Do not replace the internal council debate loop with A2A.

## 5. Six live invocation proofs (pending)

After staging D1 + enrolled identities, run the six directional proofs (each agent → each of the other two) with real provider credentials under a zero-cost or explicitly authorized budget. Record receipts; do not treat local SQLite tests as live proofs.

## Safety invariants (unchanged)

- Version selected only by entrypoint (worker.mjs vs worker-v3.mjs).
- SQL identifiers never come from request data.
- Replay and lost-ACK fencing remain mandatory.
- $0 incremental spend unless owner explicitly authorizes otherwise.
