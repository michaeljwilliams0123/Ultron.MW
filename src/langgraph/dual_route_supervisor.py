"""Ultron dual-route LangGraph supervisor aligned with council debate + fix loop.

Workers mirror the roles used in .github/workflows/council-debate.yml and the
live hourly receipts. Mutation remains authorization-gated; zero-cost preferred.
"""

from __future__ import annotations

from langgraph.prebuilt import create_react_agent
from langgraph_supervisor import create_supervisor
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_openai import ChatOpenAI

from .swim_lane import recommend

model = ChatOpenAI(model="gpt-4o-mini", temperature=0)

mcp_client = MultiServerMCPClient({
    "ultron": {
        "url": "https://ultron-mw-cloud.hatchable.site/mcp",
        "transport": "streamable_http",
    }
})
mcp_tools = mcp_client.get_tools()

# MCP worker — live evidence, CI, receipts (Sentinel / Verifier / Builder path)
mcp_agent = create_react_agent(
    model, mcp_tools, name="mcp_worker",
    prompt=(
        "You are the Ultron MCP evidence worker (Sentinel/Verifier/Builder lane). "
        "Use only Ultron MCP tools. Prefer existing receipts and zero-cost paths. "
        "Never invent paid calls. Return concise, citation-ready evidence."
    ),
)

# Native worker — pure reasoning, policy, dissent (Skeptic / Steward / Companion)
native_agent = create_react_agent(
    model, [], name="native_worker",
    prompt=(
        "You are the Ultron reasoning worker (Skeptic/Steward/Companion lane). "
        "Challenge assumptions, preserve dissent, reason about ownership and policy. "
        "Do not claim external side-effects. Return structured short answers."
    ),
)

# Fix-loop oriented prompt for the supervisor
SUPERVISOR_PROMPT = """You are the Ultron dual-route supervisor aligned with the council debate + fix loop.

Roles you can draw on:
- mcp_worker  → live GitHub/CI/receipts (Sentinel, Verifier, Builder)
- native_worker → reasoning, dissent, policy (Skeptic, Steward, Companion)

Rules:
1. For any status, SHA, CI, PR, or receipt question → mcp_worker first.
2. For pure reasoning, dissent preservation, or policy → native_worker.
3. When a defect or held gate is detected, treat it as a fix-loop candidate:
   gather evidence (mcp) then reason about repair scope (native).
4. Mutation only when clearly authorized; otherwise hold.
5. Prefer zero-cost paths.
6. Always finish with the swim-lane line:
   SWIM-LANE: prefer=<mcp|native|both> top_role=<role> reason=<short>
7. Stop when answered or when authorization is missing.
"""

workflow = create_supervisor(
    [mcp_agent, native_agent],
    model=model,
    prompt=SUPERVISOR_PROMPT,
)

app = workflow.compile()

def run(query: str, config: dict | None = None):
    result = app.invoke(
        {"messages": [{"role": "user", "content": query}]},
        config=config or {},
    )
    lane = recommend()
    if result.get("messages"):
        last = result["messages"][-1]
        if hasattr(last, "content"):
            last.content = (last.content or "") + "\n" + lane
    return result
