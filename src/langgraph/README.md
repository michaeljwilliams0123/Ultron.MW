# Ultron LangGraph Dual-Route Supervisor

## Framework decisions (2026-12-01 research)

| Framework | Decision |
|-----------|----------|
| LangGraph + `create_agent` | **Adopted** — current recommended factory, durable, checkpointable |
| `create_supervisor` | Current implementation; can migrate to pure tool-calling supervisor later |
| CrewAI | Prototype-only; not for production council / fix-loop |
| AutoGen | Archived by Microsoft → do not use; successor is Microsoft Agent Framework |
| A2A | Future thin adapter only after v3 identities + MCP tools |

## Routing strategy
Central supervisor owns the turn. Workers (mcp / native) return control.
Matches the recommended **supervisor + specialists** pattern with isolated context and zero-cost preference.

## Workers
| Worker | Mirrors | Responsibility |
|--------|---------|----------------|
| mcp_worker | Sentinel, Verifier, Builder | Live MCP tools, receipts, CI, GitHub |
| native_worker | Skeptic, Steward, Companion | Reasoning, dissent, policy |

## Safety
- Zero-cost preference
- Mutation requires authorization
- Swim-lane recommendation on every run
- No paid model calls unless outer caller grants them
