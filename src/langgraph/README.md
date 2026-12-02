# Ultron LangGraph Dual-Route Supervisor

## Purpose
Stateful supervisor that routes work between:
- **mcp_worker** – live Ultron MCP tools (GitHub, status, receipts, memory)
- **native_worker** – pure internal reasoning

Mutation is allowed only when authorized. Zero-cost paths are preferred. After useful work the supervisor emits a short swim-lane recommendation.

## Key production patterns used
- Supervisor + specialist workers (LangGraph recommended pattern)
- Explicit routing rules in the supervisor prompt
- Recursion / iteration ceiling (compile-time + prompt)
- Error-tolerant workers that return structured answers
- Prefer existing receipts over new paid calls
- Swim-lane comparison for later A/B evaluation

## vs CrewAI
| Aspect | LangGraph (this) | CrewAI |
|--------|------------------|--------|
| Control | Explicit graph + state | Role + task declarative |
| Persistence | Checkpointers (easy to add) | Built-in short/long-term |
| Best for | Stateful, approval-gated, auditable flows | Fast role-based prototypes |
| Current choice | Keep (fits Ultron evidence + mutation fences) | Optional later for pure role crews |

## How to run the acceptance tests
```bash
pip install langgraph langgraph-supervisor langchain-mcp-adapters langchain-openai pytest
pytest test/test_ultron_dual_route.py -v
```

## Safety
- No paid model calls inside the graph unless the outer caller grants them
- Mutation paths must pass authorization checks already present in Ultron MCP
- Supervisor stops on missing authorization or when the question is answered
