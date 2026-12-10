# Capability importance and consolidation priority v1

Status: advisory research policy, not runtime authorization or migration approval. This policy applies to storage, tools, connectors, workflows, routes and agents. Use a stable asset ID, owner, function, provider, dependency evidence, observation timestamp/window and measurement source. Never publish raw sensitive telemetry in the public repository.

## Importance (0–100)

Rate each dimension 0–5; weights: ability 20, usefulness 20, frequency 15, recency 10, security/integrity 15, dependency 10, uniqueness 5, reliability 5. Zero means demonstrably absent; five means high/critical. Human-assessed dimensions are provisional and need a rationale. Reliability means verified successful operation, not optimistic availability. Use 2 for unmeasured qualitative factors and flag uncertainty in the inventory.

Frequency buckets over 30 days: 0, 1–2, 3–9, 10–29, 30–99, 100+. Recency buckets: no observed timestamp or >=180 days (0), 90–179 (1), 30–89 (2), 7–29 (3), 1–6 (4), <1 day (5). Retained-row activity is a proxy and receives a full 25-point uncertainty interval; unknown frequency/recency gets neutral 12.5 plus the same interval. Never infer zero calls from an empty table, a reset statistic, absent logs or lack of a timestamp. For invocation telemetry use actual complete observation windows and count successful/failed calls separately.

S0 90–100, S1 75–89, S2 55–74, S3 35–54, S4 15–34, S5 0–14. Explicit protected assets have S0 floor: authentication, signatures, permissions, secret storage, integrity, audit/retention, replay and idempotency, recovery/rollback, release policy and stop controls. Protection means semantics must survive, not necessarily physical-table retention. Unknown classification blocks automated action.

## Work priority (separate from severity)

Impact 35%, urgency 35%, readiness 20%, physical-table savings 10%; each rated 0–5. P0 explicit release blocker; P1 >=80; P2 >=60; P3 >=35; P4 otherwise. Blocked dependencies remain blocked regardless of score. High-use and protected assets can be high-priority stabilization or consolidation work; do not invert importance to pick deletion targets.

Queue at current research checkpoint (provisional ratings, not production approvals):

| Work | Priority | Gate |
|---|---|---|
| Complete quota reduction / validated <=48 target | P0 | Remaining validated reductions, full catalog reconciliation |
| Consolidate pending admin attempt/reconciliation ledgers | P0 | Exact native concurrency, rollback, immutable receipt and reconciliation proof |
| Publish and reconcile previously tested wave sources | P0 | Exact source provenance, review, no overwrite of unrelated work |
| Observe per-capability invocations and successes, including reads and external tool calls | P1 | Existing telemetry/retention only; no new table, no paid provider |
| Review empty/low-use Omni, Council memory, Continuum, HF and Composio domains | P2 | Dependency audit, disabled/fallback routes, preserved semantics |
| Archive/retire legacy assets | P3 | Explicit retirement proof; no destructive automatic action |

Retirement requires complete >=90 days actual invocation coverage with zero calls, no remaining dependencies, replacement verified, retention approved, backup/rollback verified and owner approval. A read-only audit is not a production write acceptance test. Native staged tests are not live deployment proof. Do not delete security controls or infer unused from no records. Keep raw evidence in the authorized private environment. Use existing event/receipt infrastructure to instrument, not an extra physical table.

## Acceptance

Unit tests: node --test test/capability-priority.test.mjs. Full release gate remains exact-head hosted Verify and required owner authorization. The model is advisory and not wired to production routing.
