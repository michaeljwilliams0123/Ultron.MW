# Three-Agent Relay — Next Steps + Framework Research

Updated: 2026-12-01

## Framework research summary
- **LangGraph** remains the production orchestration choice (create_agent + supervisor).
- **CrewAI** = fast prototypes only.
- **AutoGen** = archived; do not adopt.
- **A2A** = agent-to-agent complement to MCP; add only after identity enrollment + MCP notify/ack tools.

## Open items
1. PR #651 leave draft → ready + /council authorize + squash
2. Staging D1 deployment
3. Distinct P-256 identity enrollment (public coords only)
4. MCP tools: ultron.relay.notify + ultron.relay.ack (signed-grant)
5. Native provider wake-up adapters
6. Thin A2A Agent Card (low priority)
7. Six live invocation proofs

## Safety invariants
Version by entrypoint only · SQL identifiers never from request · Replay + fence mandatory · $0 unless authorized
