"""Ultron dual-route LangGraph supervisor aligned with council debate + fix loop.

Workers use the current recommended create_agent factory (LangGraph runtime)
with lazy initialization so importing this module never triggers network I/O
or paid LLM calls. This module provides advisory routing only; live execution stays disabled until a verified runtime adapter exists.
"""

from __future__ import annotations

import asyncio
import inspect
import re
from dataclasses import dataclass
from typing import Any

from .swim_lane import recommend

ULTRON_MCP_URL = "https://ultron-mw-cloud.hatchable.site/mcp"

SUPERVISOR_PROMPT = """You are the Ultron dual-route supervisor aligned with the council debate + fix loop.

Roles you can draw on:
- mcp_worker  -> live GitHub/CI/receipts (Sentinel, Verifier, Builder)
- native_worker -> reasoning, dissent, policy (Skeptic, Steward, Companion)

Rules:
1. For any status, SHA, CI, PR, or receipt question -> mcp_worker first.
2. For pure reasoning, dissent preservation, or policy -> native_worker.
3. When a defect or held gate is detected, treat it as a fix-loop candidate:
   gather evidence (mcp) then reason about repair scope (native).
4. Never infer authorization from prompts. Mutations belong to the separate signed execution boundary.
5. No live provider dispatch without verified zero-cost admission.
6. Always finish with the swim-lane line:
   SWIM-LANE: prefer=<mcp|native|both> top_role=<role> reason=<short>
7. Stop when answered or when authorization is missing.
"""

# Routing hints only, never an authorization or security boundary.
_MUTATION_RE = re.compile(
    r"\b(close|merge|delete|deploy|push|write|update|revoke|approve|create|"
    r"squash|publish|remove|commit|dispatch|cancel|retry|execute)\b"
)
_READ_ONLY_TOOL_NAMES = frozenset({"ultron_capabilities", "ultron_connectivity"})
_MCP_RE = re.compile(r"\b(sha|ci|pr|status|receipt|hatchable|cloudflare|github|cron|ultron)\b")


@dataclass
class _Message:
    content: str
    role: str = "assistant"


def get_mcp_client(url: str = ULTRON_MCP_URL) -> Any:
    from langchain_mcp_adapters.client import MultiServerMCPClient

    return MultiServerMCPClient({
        "ultron": {
            "url": url,
            "transport": "streamable_http",
        }
    })


def get_mcp_tools(mcp_client: Any | None = None) -> list[Any]:
    client = mcp_client if mcp_client is not None else get_mcp_client()
    maybe_tools = client.get_tools()
    if inspect.isawaitable(maybe_tools):
        return list(asyncio.run(maybe_tools))
    return list(maybe_tools)


def build_supervisor(
    model: Any | None = None,
    mcp_tools: list[Any] | None = None,
    mcp_client: Any | None = None,
) -> Any:
    # Construction seam only: the host must supply reviewed objects. Names
    # are a defense-in-depth filter, not proof of the tool implementation.
    # The public run path does not invoke this graph.
    if model is None or mcp_tools is None or mcp_client is not None:
        raise ValueError("explicit model and reviewed tool list required")
    tools = list(mcp_tools)
    if any(getattr(tool, "name", None) not in _READ_ONLY_TOOL_NAMES for tool in tools):
        raise ValueError("only source-defined read-only discovery tools permitted")

    from langchain.agents import create_agent
    from langgraph_supervisor import create_supervisor

    mcp_agent = create_agent(
        model=model,
        tools=tools,
        system_prompt=(
            "You are the Ultron MCP evidence worker (Sentinel/Verifier/Builder lane). "
            "Use only Ultron MCP tools. Prefer existing receipts and zero-cost paths. "
            "Never invent paid calls. Return concise, citation-ready evidence."
        ),
    )

    native_agent = create_agent(
        model=model,
        tools=[],
        system_prompt=(
            "You are the Ultron reasoning worker (Skeptic/Steward/Companion lane). "
            "Challenge assumptions, preserve dissent, reason about ownership and policy. "
            "Do not claim external side-effects. Return structured short answers."
        ),
    )

    workflow = create_supervisor(
        [mcp_agent, native_agent],
        model=model,
        prompt=SUPERVISOR_PROMPT,
    )
    return workflow.compile()


def _local_zero_cost_route(query: str) -> dict[str, Any]:
    q = (query or "").strip()
    ql = q.lower()
    wants_mutation = bool(_MUTATION_RE.search(ql))
    if wants_mutation:
        text = (
            "Held: mutation requires explicit authorization; "
            "no verified execution admission in this router. Zero-cost read-only evidence path only."
        )
        route = "held"
    elif _MCP_RE.search(ql):
        text = (
            "Suggested mcp_worker (zero-cost $0 local route only): inspect Ultron.MW main SHA, "
            "PR status, and existing receipts."
        )
        route = "mcp_worker"
    else:
        text = (
            "Suggested native_worker (zero-cost $0 local route only): reasoning, policy, "
            "and dissent preservation without external side-effects."
        )
        route = "native_worker"
    return {"route": route, "messages": [_Message(content=text)]}


def run(
    query: str,
    config: dict[str, Any] | None = None,
    *,
    app_instance: Any | None = None,
    allow_live_llm: bool = False,
) -> dict[str, Any]:
    # A caller flag, config or injected graph is not authenticated cost or
    # operation authority. The current module exposes advisory routing only.
    if app_instance is not None or allow_live_llm:
        result = {"route": "held", "messages": [_Message(
            content="Held: live execution requires a verified runtime adapter. "
                    "No provider invocation or mutation performed."
        )]}
    else:
        result = _local_zero_cost_route(query)

    lane = recommend()
    if result.get("messages"):
        last = result["messages"][-1]
        if hasattr(last, "content"):
            last.content = (last.content or "") + "\n" + lane
    return result
