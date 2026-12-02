# Ultron LangGraph Dual-Route Supervisor

Aligned with the production council debate workflow (`.github/workflows/council-debate.yml`) and the live hourly council receipts.

## Workers

| Worker | Mirrors | Responsibility |
|--------|---------|----------------|
| `mcp_worker` | Sentinel, Verifier, Builder | Live MCP tools, receipts, CI, GitHub |
| `native_worker` | Skeptic, Steward, Companion | Reasoning, dissent, policy, ownership |

## Fix-loop behaviour
When a held gate or defect is detected the supervisor first gathers MCP evidence, then routes to native reasoning for repair scope. Mutation stays behind existing Ultron authorization.

## Swim-lane
`src/langgraph/swim_lane.py` scores every council role (live lowercase + full COUNCIL_APP_ROLES) and emits:
```
SWIM-LANE: prefer=<mcp|native|both> top_role=<role> reason=<short>
```

## Safety
- Zero-cost preference
- Mutation requires authorization
- No paid model calls inside the graph unless the outer caller grants them
- Recursion bounded by LangGraph defaults + prompt stop rules

## Tests
```bash
pip install langgraph langgraph-supervisor langchain-mcp-adapters langchain-openai pytest
pytest test/test_ultron_dual_route.py -v
```
