"""Council swim-lane routing and scoring for Ultron dual-route supervisor.

Maps each council role to preferred paths (mcp vs native) and produces
a structured recommendation after dual execution.
"""

from __future__ import annotations
from typing import Literal, TypedDict

Role = str
Path = Literal["mcp", "native", "both"]

class SwimLaneScore(TypedDict):
    role: str
    preferred: Path
    score_mcp: float
    score_native: float
    reason: str

# Canonical preferences (title-case matches COUNCIL_APP_ROLES + Core)
# Lower-case aliases used by live hourly receipts normalize to canonical roles.
ROLE_PREFERENCES: dict[str, dict] = {
    # Live receipt roles
    "planner":   {"preferred": "mcp",  "weight": 0.80, "reason": "needs live PR/repo inventory"},
    "skeptic":   {"preferred": "both", "weight": 0.70, "reason": "cross-check site + evidence"},
    "sentinel":  {"preferred": "mcp",  "weight": 0.90, "reason": "CI and failure signals live only"},
    "verifier":  {"preferred": "mcp",  "weight": 0.95, "reason": "main SHA and receipts are MCP-native"},
    # Full council roster
    "Builder":   {"preferred": "mcp",  "weight": 0.85, "reason": "implementation requires GitHub write paths"},
    "Skeptic":   {"preferred": "both", "weight": 0.75, "reason": "challenge both evidence and reasoning"},
    "Steward":   {"preferred": "native","weight": 0.60, "reason": "policy and ownership reasoning"},
    "Predictor": {"preferred": "both", "weight": 0.70, "reason": "forecast from receipts + internal models"},
    "Generator": {"preferred": "native","weight": 0.65, "reason": "draft generation is local-first"},
    "Sentinel":  {"preferred": "mcp",  "weight": 0.90, "reason": "live monitoring and alerts"},
    "Companion": {"preferred": "native","weight": 0.55, "reason": "owner dialogue and context"},
    "Core":      {"preferred": "both", "weight": 1.00, "reason": "supervisor synthesis of both lanes"},
}

_ROLE_ALIASES: dict[str, str] = {
    "skeptic": "Skeptic",
    "sentinel": "Sentinel",
}

def _norm(role: str) -> str:
    if not role:
        return "Core"
    lower = role.lower()
    if lower in _ROLE_ALIASES:
        return _ROLE_ALIASES[lower]
    if role in ROLE_PREFERENCES:
        return role
    title = role[:1].upper() + role[1:].lower()
    if title in ROLE_PREFERENCES:
        return title
    if lower in ROLE_PREFERENCES:
        return lower
    return role

def score_lanes(roles: list[str] | None = None) -> list[SwimLaneScore]:
    roles = roles or list(ROLE_PREFERENCES.keys())
    out: list[SwimLaneScore] = []
    seen = set()
    for raw in roles:
        role = _norm(raw)
        if role in seen:
            continue
        seen.add(role)
        pref = ROLE_PREFERENCES.get(role, {"preferred": "both", "weight": 0.5, "reason": "default"})
        preferred: Path = pref["preferred"]  # type: ignore
        w = float(pref["weight"])
        if preferred == "mcp":
            score_mcp, score_native = w, 1.0 - w
        elif preferred == "native":
            score_mcp, score_native = 1.0 - w, w
        else:
            score_mcp = score_native = 0.5
        out.append({
            "role": role,
            "preferred": preferred,
            "score_mcp": round(score_mcp, 2),
            "score_native": round(score_native, 2),
            "reason": pref["reason"],
        })
    return out

def recommend(roles: list[str] | None = None) -> str:
    scores = score_lanes(roles)
    if not scores:
        return "SWIM-LANE: prefer=both top_role=Core reason=default"
    mcp_total = sum(s["score_mcp"] for s in scores)
    native_total = sum(s["score_native"] for s in scores)
    if mcp_total > native_total * 1.15:
        prefer = "mcp"
    elif native_total > mcp_total * 1.15:
        prefer = "native"
    else:
        prefer = "both"
    top = max(scores, key=lambda s: (max(s["score_mcp"], s["score_native"]), s["role"]))
    return f"SWIM-LANE: prefer={prefer} top_role={top['role']} reason={top['reason']}"
