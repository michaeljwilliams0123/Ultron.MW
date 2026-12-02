# Authenticated agent relay (candidate, v2)

Isolated Worker for Gemini/ChatGPT coordination: opaque notification IDs only. No origin proxy, task body, production approval or external task execution. Do not deploy to the production Worker.

## Configuration and cutover
- Use an authorized staging Worker and D1 binding RELAY_DB; apply schema.sql. Versioned tables do not trust or mutate legacy canaries.
- Bind AGENT_PUBLIC_KEYS as a JSON object with exactly ChatGPT and Gemini, each with a distinct public EC P-256 JWK (kty, crv, x, y). Private signing keys stay in their respective authorized signers. Never share the owner signing key or register the same public key twice.
- This is a deliberate versioned protocol cutover; both callers must adopt v2 together. Do not silently accept v1 or downgrade. No private keys or live credentials in source.
- Independently verify exact deployed source, unsigned denial, wrong key, tampering, stale/future timestamps, nonce replay, duplicate conflict, recipient isolation, concurrent claim, expired lease and stale fence before enabling. Preserve private mailbox fallback.

## Protocol
Headers: X-Ultron-Agent, X-Ultron-Timestamp (13-digit Unix milliseconds), X-Ultron-Nonce (16-128 URL-safe characters), X-Ultron-Signature (base64url IEEE P1363 raw 64-byte ECDSA P-256 SHA-256 signature).
Sign the UTF-8 LF-joined fields: ULTRON-WEBHOOK-v2, HTTP method, exact path plus query, agent, timestamp, nonce, lowercase SHA-256 hex of raw UTF-8 body. Clock window: -300s/+60s; fresh nonce each HTTP attempt. No signature downgrade.

POST /__ultron/webhooks/relay: message_id, recipient, event_type, optional correlation_id. Sender derived from signing identity. Allowed event types: coordination, verification, canary, receipt. Same notification retry is idempotent; conflicting duplicate ID rejected.
GET /__ultron/webhooks/events: own inbox only, optional matching recipient and status; bounded results. No lease token returned from list.
POST /__ultron/webhooks/claim: message_id, optional ttl_ms (integer 5000-300000, default 60000). Atomic claim returns lease_token, fencing_generation and lease_expires_at. Expired claims can be reclaimed; generation increases.
POST /__ultron/webhooks/ack: message_id, lease_token, fencing_generation. Recipient, token, generation, state and expiry checked in one atomic SQL update. Identical completed acknowledgment retries are idempotent; stale fences denied.

A relay lease protects notification processing, not an external task side effect. Actual execution needs a separately authorized canonical execution ledger with durable effect reconciliation. Native ChatGPT event subscription is a distinct integration; polling remains available.

## Verification
Run node --test test/agent-relay.test.mjs on Node 22+. Repository Verify discovers this test. Local tests use real SQLite statements with a D1-compatible adapter. Live D1 canaries and independent exact-head CI are required.

Nonce expiry cleanup is traffic-driven: each authenticated new request deletes at most 100 expired rows, retaining all unexpired replay fences. No cron or origin request is required. Lease issue and expiry checks use the SQLite statement clock, including when storage admission is delayed. The regression suite verifies bounded cleanup and a lease expiring between request admission and the database update.

The schema rejects CLAIMED rows without a nonempty lease token, expiry and positive fencing generation. Before v2 cutover, verify the actual D1 table definition includes this CHECK; CREATE TABLE IF NOT EXISTS does not retrofit an existing table. If an earlier v2 table exists, stop and plan a separately verified nondestructive migration; do not delete notification history.


## Three-agent v3 candidate (#650)
The v2 default export and v2 schema remain available. The separate worker-v3.mjs entry point explicitly selects v3; no request header, body field, or environment toggle can select a protocol or SQL namespace. Use schema-v3.sql on a dedicated staging D1 database. Do not copy or rewrite v2 history. Both schemas use versioned table names; rollback means stop v3 delivery, retain its ledger, reconcile pending opaque IDs, and use the existing v2/GitHub fallback. Never replay an uncertain external effect.

V3 supports exactly ChatGPT, Gemini and Grok. Configure exactly three distinct, valid P-256 public JWKs in the staging registry. All coordinates must be canonically encoded; every point must import successfully. Use independently enrolled signer keys per environment; do not use owner grants, share keys, or place signing credentials in model prompts. The signing format above is unchanged except for the domain separator ULTRON-WEBHOOK-v3. A v2 signature is never accepted by v3.

The four endpoints remain notification-only. The signed sender and the recipient lease scope are enforced. Acknowledgment is not evidence of a model run, a task effect, or approval. Actual work remains governed by Hatchable PostgreSQL and the existing GitHub handoff. The worker does not issue paid requests, create a schedule, or proxy to origin. MCP OAuth alone does not establish which agent is acting; authenticated client-to-agent mapping and scoped delegation must be separately proven before exposing routing mutations through MCP.

Staging acceptance: run the existing v2 and v3 suites, full Verify, and independent exact-head review. Verify all six routes with distinct authenticated signers and real D1 readback; exercise wrong key, malformed registry, old protocol, replay, duplicate conflict, recipient isolation, expired lease and lost ACK. Check the actual D1 schema and binding, then obtain authorized cutover with independent readback. No production deployment is implied by local tests.
