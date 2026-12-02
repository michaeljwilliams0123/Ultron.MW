# Ultron dual-route LangGraph supervisor
# Routes between live Ultron MCP tools and native reasoning. Mutation allowed when authorized.

from langgraph.prebuilt import create_react_agent
from langgraph_supervisor import create_supervisor
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_openai import ChatOpenAI

model = ChatOpenAI(model="gpt-4o-mini", temperature=0)

# Live Ultron MCP (preserves all current connections)
mcp_client = MultiServerMCPClient({
    "ultron": {
        "url": "https://ultron-mw-cloud.hatchable.site/mcp",
        "transport": "streamable_http",
    }
})
mcp_tools = mcp_client.get_tools()

mcp_agent = create_react_agent(
    model, mcp_tools, name="mcp_worker",
    prompt="Use Ultron MCP tools. Prefer existing receipts and zero-cost paths."
)

native_agent = create_react_agent(
    model, [], name="native_worker",
    prompt="Handle pure reasoning or local state when MCP is not needed."
)

workflow = create_supervisor(
    [mcp_agent, native_agent],
    model=model,
    prompt=(
        "You are the Ultron dual-route supervisor. "
        "Route to mcp_worker for any GitHub, memory, receipt, or external action. "
        "Route to native_worker for pure internal reasoning. "
        "Both paths may mutate when authorized. "
        "After both complete a task, emit a short swim-lane recommendation: "
        "which path produced better evidence / lower cost / higher confidence."
    )
)

app = workflow.compile()
