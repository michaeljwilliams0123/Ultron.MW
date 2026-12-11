# Universal capability gateway — increment 1

Canonical baseline: ef14f5b33008bfe448fe92629bc380e25b905c27.
The existing MCP registry and scheduler definitions describe 20 MCP operations
and seven scheduler objectives. The universal catalog classifies them into
seven families without conferring any permission. Unknown objectives and
duplicate operation identifiers fail closed. Source contracts are not
connectivity or deployment proof.

The existing owner-only POST /api/brain/universal-cloud now accepts
provider=hatchable, mode=submit, estimatedCostCents=0 and a request containing
exactly key, kind, body, expectedProfileVersion and expectedStopVersion.
It delegates to the existing executeCloudNote writer, reuses the same HTTP
status mapping as /api/brain/cloud-action and preserves origin, exact owner,
profile version, stop version, allowed operation, zero paid budget, keyed
atomic receipt and independent readback. The MCP note operation still
requires its own signed authorization. GitLab and Graph still require their
original signed provider-specific grants; no signature substitution or
automatic provider fallback is introduced. No migration or new table.

## Evidence
- RED: new catalog and native route expectations failed before implementation.
- GREEN: 61 focused tests passed, including real handler and PGlite-backed
  production SQL with replay, conflict, stale stop, paused control, foreign
  admin and foreign origin; 19 runtime mirrors verified.
- Existing live owner-only /api/brain/cloud-action, correlation
  UNI-20261210-001: HTTP 201 note 150 receipt 8453, replay HTTP 200 same
  receipt, changed payload 409, public 401, member 403; independent SQL one
  joined row. This proves the existing engine only, not new deployed routing.
- Full hosted exact-head CI and protected merge, quota-safe deployment and
  independent production route readback remain required.

Next: reuse the same capability catalog for bounded task composition, scoring
from PR #746, and evidence-linked eligibility. Do not route external effects
through the native note admission path or add new physical persistence.
