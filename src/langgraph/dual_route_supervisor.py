"""Ultron dual-route LangGraph supervisor with council swim-lane scoring.

Routes between live Ultron MCP tools and native reasoning.
Mutation allowed only when authorized. Zero-cost preferred.
Emits structured swim-lane recommendation after dual execution.
"""

from __future__ import annotations

from langgraph.prebuilt import create_react_agent
from langgraph_supervisor import create_supervisor
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_openai import ChatOpenAI

from .swim_lane import recommend, score_lanes

model = ChatOpenAI(model="gpt-4o-mini", temperature=0)

mcp_client = MultiServerMCPClient({
    "ultron": {
        "url": "https://ultron-mw-cloud.hatchable.site/mcp",
        "transport": "streamable_http",
    }
})
mcp_tools = mcp_client.get_tools()

mcp_agent = create_react_agent(
    model, mcp_tools, name="mcp_worker",
    prompt=(
        "You are the Ultron MCP worker. "
        "Use only the provided Ultron MCP tools. "
        "Prefer existing receipts and zero-cost paths. "
        "Never invent paid calls. Return concise evidence."
    ),
)

native_agent = create_react_agent(
    model, [], name="native_worker",
    prompt=(
        "You handle pure internal reasoning and policy. "
        "Do not claim external side-effects. Return structured, short answers."
    ),
)

SUPERVISOR_PROMPT = """You are the Ultron dual-route supervisor.

Rules:
1. Route to mcp_worker for any GitHub, memory, receipt, status, CI, or external action.
2. Route to native_worker for pure reasoning, policy summary, or internal planning.
3. Both paths may mutate only when the request is clearly authorized.
4. Prefer zero-cost / free evidence paths.
5. After useful work, always end with the swim-lane line produced by the scoring module:
   SWIM-LANE: prefer=<mcp|native|both> top_role=<role> reason=<short>
6. Stop when the user question is answered or when authorization is missing.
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
    # Append deterministic swim-lane recommendation
    lane = recommend()
    if result.get("messages"):
        last = result["messages"][-1]
        if hasattr(last, "content"):
            last.content = (last.content or "") + "\n" + lane
    return result
