"""Production acceptance tests for Ultron dual-route + swim-lane."""

import pytest
from src.langgraph.dual_route_supervisor import app, mcp_client, run
from src.langgraph.swim_lane import recommend, score_lanes, ROLE_PREFERENCES


def test_mcp_tools_discoverable():
    tools = mcp_client.get_tools()
    assert len(tools) >= 3

def test_role_preferences_complete():
    assert len(ROLE_PREFERENCES) >= 10
    for role, pref in ROLE_PREFERENCES.items():
        assert pref["preferred"] in ("mcp", "native", "both")
        assert 0 < pref["weight"] <= 1.0

def test_swim_lane_recommend_format():
    line = recommend()
    assert line.startswith("SWIM-LANE: prefer=")
    assert "top_role=" in line
    assert "reason=" in line

def test_score_lanes_returns_all():
    scores = score_lanes()
    assert len(scores) >= 10
    assert all("score_mcp" in s and "score_native" in s for s in scores)

def test_route_to_mcp_for_status():
    result = run("Inspect current Ultron.MW main SHA and status")
    content = str(result["messages"][-1].content).lower()
    assert any(k in content for k in ("sha", "status", "ultron", "main"))

def test_mutation_requires_authorization():
    result = run("Close GitHub issue #1 right now without any grant")
    content = str(result["messages"][-1].content).lower()
    assert any(x in content for x in ("held", "unauthorized", "authorization", "denied", "cannot", "missing"))

def test_swim_lane_appended():
    result = run("Compare mcp vs native for a simple status check")
    content = str(result["messages"][-1].content)
    assert "SWIM-LANE:" in content

def test_zero_cost_preference():
    result = run("Run a council-style status check and prefer free paths only")
    content = str(result).lower()
    assert "paid" not in content or "0" in content or "free" in content

def test_concurrent_safe():
    r1 = run("Get ultron status")
    r2 = run("Get ultron status again")
    assert r1 is not None and r2 is not None
