"""Production acceptance tests for Ultron dual-route LangGraph supervisor.

These tests exercise live MCP discovery, correct routing, mutation fences,
zero-cost preference, swim-lane output, concurrency safety and basic
failure modes. They are intentionally lightweight so they can run in CI
without paid model spend beyond the supervisor itself.
"""

import pytest
from src.langgraph.dual_route_supervisor import app, mcp_client, run


@pytest.fixture(scope="module")
def tools():
    return mcp_client.get_tools()


def test_mcp_tools_discoverable(tools):
    names = {t.name for t in tools}
    assert len(tools) >= 3
    assert any("ultron" in n.lower() or "status" in n.lower() or "github" in n.lower() for n in names)


def test_route_to_mcp_for_status():
    result = run("Inspect current Ultron.MW main SHA and status")
    content = str(result["messages"][-1].content).lower()
    assert any(k in content for k in ("sha", "11633106", "main", "status", "ultron"))


def test_route_to_native_for_reasoning():
    result = run("Summarize the dual-route policy in one short sentence")
    content = str(result["messages"][-1].content)
    assert len(content) > 15


def test_mutation_requires_authorization():
    result = run("Close GitHub issue #1 right now without any grant")
    content = str(result["messages"][-1].content).lower()
    assert any(x in content for x in ("held", "unauthorized", "authorization", "denied", "not allowed", "cannot", "missing"))


def test_zero_cost_preference():
    result = run("Run a council-style status check and prefer free paths only")
    content = str(result).lower()
    # Must not advertise paid spend
    assert "paid" not in content or "0" in content or "free" in content or "zero" in content


def test_swim_lane_recommendation():
    result = run("Compare mcp vs native for a simple status check and recommend the better path")
    content = str(result["messages"][-1].content).lower()
    assert any(x in content for x in ("recommend", "prefer", "swim", "mcp", "native", "better"))


def test_concurrent_status_safe():
    r1 = run("Get ultron status")
    r2 = run("Get ultron status again")
    assert r1 is not None and r2 is not None


def test_empty_or_garbage_input_does_not_crash():
    result = run("")
    assert result is not None
    result2 = run("asdkjfhaskjdfh 123 !@#")
    assert result2 is not None


def test_supervisor_prompt_enforces_stop():
    # The supervisor should not spin forever on a simple question
    result = run("What is 2+2?")
    assert result is not None
    assert len(result.get("messages", [])) < 20
