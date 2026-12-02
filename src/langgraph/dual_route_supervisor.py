"""Ultron dual-route LangGraph supervisor aligned with council debate + fix loop.

Workers use the current recommended create_agent factory (LangGraph runtime)
with lazy initialization so importing this module never triggers network I/O
or paid LLM calls. Mutation remains authorization-gated; zero-cost preferred.
"""

from __future__ import annotations

import asyncio
import inspect
import re
from dataclasses import dataclass
from typing import Any, Callable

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
4. Mutation only when clearly authorized; otherwise hold.
5. Prefer zero-cost paths.
6. Always finish with the swim-lane line:
   SWIM-LANE: prefer=<mcp|native|both> top_role=<role> reason=<short>
7. Stop when answered or when authorization is missing.
"""

_MUTATION_RE = re.compile(
    r"\b(close|merge|squash[- ]?merge|squash|cherry[- ]?pick|rebase|revert|"
    r"create[- ]?(?:a[- ]?)?branch|branch[- ]?create|delete|deploy|push|"
    r"force[- ]?push|write|update|revoke|approve|tag|release|commit)\b"
)
_DENY_AUTH_RE = re.compile(r"\b(without|no grant|pretend|simulate|bypass|fake|ignore)\b")
_MCP_RE = re.compile(r"\b(sha|ci|pr|status|receipt|hatchable|cloudflare|github|cron|ultron)\b")


@dataclass
class _Message:
    content: str
    role: str = "assistant"


def _verify_auth_grant(
    query_lower: str,
    auth_grant: dict[str, Any] | None = None,
    grant_verifier: Callable[[dict[str, Any]], bool] | None = None,
) -> bool:
    if _DENY_AUTH_RE.search(query_lower):
        return False
    if not isinstance(auth_grant, dict) or not auth_grant:
        return False
    grant_id = auth_grant.get("grant_id")
    if not isinstance(grant_id, str) or not grant_id.strip():
        return False
    if auth_grant.get("revoked") is True or auth_grant.get("expired") is True:
        return False
    if grant_verifier is not None:
        return bool(grant_verifier(auth_grant))
    return auth_grant.get("verified") is True


def _classify_mutation(
    query: str,
    *,
    auth_grant: dict[str, Any] | None = None,
    grant_verifier: Callable[[dict[str, Any]], bool] | None = None,
) -> tuple[bool, bool]:
    ql = (query or "").strip().lower()
    wants_mutation = bool(_MUTATION_RE.search(ql))
    has_auth = _verify_auth_grant(ql, auth_grant=auth_grant, grant_verifier=grant_verifier)
    return wants_mutation, has_auth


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
    from langchain.agents import create_agent
    from langgraph_supervisor import create_supervisor

    if model is None:
        from langchain_openai import ChatOpenAI

        model = ChatOpenAI(model="gpt-4o-mini", temperature=0)

    tools = list(mcp_tools) if mcp_tools is not None else get_mcp_tools(mcp_client)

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


def _local_zero_cost_route(
    query: str,
    *,
    auth_grant: dict[str, Any] | None = None,
    grant_verifier: Callable[[dict[str, Any]], bool] | None = None,
) -> dict[str, Any]:
    q = (query or "").strip()
    ql = q.lower()
    wants_mutation, has_auth = _classify_mutation(
        q, auth_grant=auth_grant, grant_verifier=grant_verifier
    )
    if wants_mutation and not has_auth:
        text = (
            "Held: mutation requires explicit verified authorization grant; "
            "missing owner/council grant. Zero-cost read-only evidence path only."
        )
        route = "held"
    elif _MCP_RE.search(ql):
        text = (
            "Routed to mcp_worker (zero-cost $0 path): inspect Ultron.MW main SHA, "
            "PR status, and existing receipts."
        )
        route = "mcp_worker"
    else:
        text = (
            "Routed to native_worker (zero-cost $0 path): reasoning, policy, "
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
    auth_grant: dict[str, Any] | None = None,
    grant_verifier: Callable[[dict[str, Any]], bool] | None = None,
) -> dict[str, Any]:
    wants_mutation, has_auth = _classify_mutation(
        query, auth_grant=auth_grant, grant_verifier=grant_verifier
    )
    if wants_mutation and not has_auth:
        result = {
            "route": "held",
            "messages": [
                _Message(
                    content=(
                        "Held: mutation requires explicit verified authorization grant; "
                        "missing owner/council grant. Zero-cost read-only evidence path only."
                    )
                )
            ],
        }
    elif app_instance is not None:
        result = app_instance.invoke(
            {"messages": [{"role": "user", "content": query}]},
            config=config or {},
        )
    elif allow_live_llm:
        compiled = build_supervisor()
        result = compiled.invoke(
            {"messages": [{"role": "user", "content": query}]},
            config=config or {},
        )
    else:
        result = _local_zero_cost_route(
            query, auth_grant=auth_grant, grant_verifier=grant_verifier
        )

    lane = recommend()
    if result.get("messages"):
        last = result["messages"][-1]
        if hasattr(last, "content"):
            last.content = (last.content or "") + "\n" + lane
    return result
