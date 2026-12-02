"""Council swim-lane routing and scoring for Ultron dual-route supervisor.

Maps each council role to preferred paths (mcp vs native) and produces
a structured recommendation after dual execution.
"""

from __future__ import annotations
from typing import Literal, TypedDict

Role = Literal[
    "planner", "skeptic", "sentinel", "verifier",
    "Builder", "Skeptic", "Steward", "Predictor",
    "Generator", "Sentinel", "Companion", "Core"
]

Path = Literal["mcp", "native", "both"]

class SwimLaneScore(TypedDict):
    role: Role
    preferred: Path
    score_mcp: float
    score_native: float
    reason: str

# Explicit per-role preferences derived from live council receipts +
# Ultron design (evidence, zero-cost, mutation fences)
ROLE_PREFERENCES: dict[Role, dict] = {
    "planner":     {"preferred": "mcp",    "weight": 0.8, "reason": "needs live PR/repo inventory"},
    "skeptic":     {"preferred": "both",   "weight": 0.7, "reason": "cross-check site + evidence"},
    "sentinel":    {"preferred": "mcp",    "weight": 0.9, "reason": "CI and failure signals live only"},
    "verifier":    {"preferred": "mcp",    "weight": 0.95,"reason": "main SHA and receipts are MCP-native"},
    "Builder":     {"preferred": "mcp",    "weight": 0.85,"reason": "implementation requires GitHub write paths"},
    "Skeptic":     {"preferred": "both",   "weight": 0.75,"reason": "challenge both evidence and reasoning"},
    "Steward":     {"preferred": "native", "weight": 0.6, "reason": "policy and ownership reasoning"},
    "Predictor":   {"preferred": "both",   "weight": 0.7, "reason": "forecast from receipts + internal models"},
    "Generator":   {"preferred": "native", "weight": 0.65,"reason": "draft generation is local-first"},
    "Sentinel":    {"preferred": "mcp",    "weight": 0.9, "reason": "live monitoring and alerts"},
    "Companion":   {"preferred": "native", "weight": 0.55,"reason": "owner dialogue and context"},
    "Core":        {"preferred": "both",   "weight": 1.0, "reason": "supervisor synthesis of both lanes"},
}

def score_lanes(roles: list[Role] | None = None) -> list[SwimLaneScore]:
    """Return scored preference for each role."""
    roles = roles or list(ROLE_PREFERENCES.keys())
    out: list[SwimLaneScore] = []
    for role in roles:
        pref = ROLE_PREFERENCES.get(role, {"preferred": "both", "weight": 0.5, "reason": "default"})
        preferred = pref["preferred"]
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

def recommend(roles: list[Role] | None = None) -> str:
    """Produce a single swim-lane recommendation line."""
    scores = score_lanes(roles)
    mcp_total = sum(s["score_mcp"] for s in scores)
    native_total = sum(s["score_native"] for s in scores)
    if mcp_total > native_total * 1.15:
        prefer = "mcp"
    elif native_total > mcp_total * 1.15:
        prefer = "native"
    else:
        prefer = "both"
    top = max(scores, key=lambda s: max(s["score_mcp"], s["score_native"]))
    return f"SWIM-LANE: prefer={prefer} top_role={top['role']} reason={top['reason']}"
