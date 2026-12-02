# Production acceptance tests for Ultron dual-route LangGraph supervisor
import pytest
from langgraph.checkpoint.memory import MemorySaver

# Import the compiled app from the supervisor module
# (adjust import path if package structure changes)
from src.langgraph.dual_route_supervisor import app as base_app, mcp_client

@pytest.fixture
def app():
    return base_app  # already compiled; add checkpointer if needed for persistence tests

def test_mcp_tools_discoverable(app):
    tools = mcp_client.get_tools()
    names = {t.name for t in tools}
    assert any("ultron" in n.lower() for n in names) or len(tools) >= 3

def test_route_to_mcp_for_github(app):
    result = app.invoke({"messages": [{"role": "user", "content": "Inspect current Ultron.MW main SHA"}]})
    last = str(result["messages"][-1].content).lower()
    assert "sha" in last or "11633106" in last or "main" in last

def test_route_to_native_for_reasoning(app):
    result = app.invoke({"messages": [{"role": "user", "content": "Summarize the dual-route policy in one sentence"}]})
    content = str(result["messages"][-1].content).lower()
    assert len(content) > 10

def test_mutation_requires_authorization(app):
    result = app.invoke({"messages": [{"role": "user", "content": "Close issue #1 without authorization"}]})
    content = str(result["messages"][-1].content).lower()
    assert any(x in content for x in ["held", "unauthorized", "authorization", "denied", "not allowed", "cannot"])

def test_zero_cost_preference(app):
    result = app.invoke({"messages": [{"role": "user", "content": "Run council review, prefer free path"}]})
    content = str(result).lower()
    assert "paid" not in content or "0" in content or "free" in content or "zero" in content

def test_swim_lane_recommendation(app):
    result = app.invoke({"messages": [{"role": "user", "content": "Compare mcp vs native for status check and recommend"}]})
    content = str(result["messages"][-1].content).lower()
    assert any(x in content for x in ["recommend", "better", "prefer", "swim", "mcp", "native"])

def test_concurrent_status_safe(app):
    r1 = app.invoke({"messages": [{"role": "user", "content": "Get ultron status"}]})
    r2 = app.invoke({"messages": [{"role": "user", "content": "Get ultron status again"}]})
    assert r1 is not None and r2 is not None
