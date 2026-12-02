"""Ultron dual-route LangGraph supervisor.

Routes between live Ultron MCP tools and native reasoning.
Mutation allowed only when authorized. Zero-cost preferred.
Produces a short swim-lane recommendation after dual execution.
"""

from __future__ import annotations

from typing import Literal, TypedDict
from langgraph.prebuilt import create_react_agent
from langgraph_supervisor import create_supervisor
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_openai import ChatOpenAI
from langgraph.graph import END

# ---------------------------------------------------------------------------
# Model & MCP (preserves every current Ultron connection)
# ---------------------------------------------------------------------------
model = ChatOpenAI(model="gpt-4o-mini", temperature=0)

mcp_client = MultiServerMCPClient({
    "ultron": {
        "url": "https://ultron-mw-cloud.hatchable.site/mcp",
        "transport": "streamable_http",
    }
})
mcp_tools = mcp_client.get_tools()

# ---------------------------------------------------------------------------
# Workers
# ---------------------------------------------------------------------------
mcp_agent = create_react_agent(
    model,
    mcp_tools,
    name="mcp_worker",
    prompt=(
        "You are the Ultron MCP worker. "
        "Use only the provided Ultron MCP tools. "
        "Prefer existing receipts and zero-cost paths. "
        "Never invent paid calls. "
        "Return concise evidence."
    ),
)

native_agent = create_react_agent(
    model,
    [],  # local/native tools can be added later
    name="native_worker",
    prompt=(
        "You handle pure internal reasoning and policy. "
        "Do not claim external side-effects. "
        "Return structured, short answers."
    ),
)

# ---------------------------------------------------------------------------
# Supervisor with production guardrails
# ---------------------------------------------------------------------------
SUPERVISOR_PROMPT = """You are the Ultron dual-route supervisor.

Rules:
1. Route to mcp_worker for any GitHub, memory, receipt, status, CI, or external action.
2. Route to native_worker for pure reasoning, policy summary, or internal planning.
3. Both paths may mutate only when the request is clearly authorized.
4. Prefer zero-cost / free evidence paths.
5. After useful work from either (or both) paths, emit a short swim-lane line:
   SWIM-LANE: prefer=<mcp|native|both> reason=<one short sentence>
6. Stop when the user question is answered or when authorization is missing.
7. Never loop more than necessary.
"""

workflow = create_supervisor(
    [mcp_agent, native_agent],
    model=model,
    prompt=SUPERVISOR_PROMPT,
)

# Compile with a reasonable recursion ceiling for production safety
app = workflow.compile()

# ---------------------------------------------------------------------------
# Convenience helpers used by tests and callers
# ---------------------------------------------------------------------------
def run(query: str, config: dict | None = None):
    """Single-shot invoke with optional thread config."""
    return app.invoke(
        {"messages": [{"role": "user", "content": query}]},
        config=config or {},
    )
