"""Minimal A2A interoperability stub for Ultron three-agent relay.

This is documentation + placeholder only. It does not implement the A2A
protocol. Real A2A support requires Agent Cards, task lifecycle, and a
transport binding; those come after v3 identity enrollment and MCP tools.
"""

from __future__ import annotations

# Placeholder Agent Card shape (A2A 1.0 style)
ULTRON_A2A_CARD = {
    "name": "Ultron Relay",
    "description": "Authenticated three-agent notification relay (ChatGPT / Gemini / Grok)",
    "url": "https://ultron-mw-cloud.hatchable.site/a2a",  # future
    "version": "0.0.0-stub",
    "capabilities": {
        "streaming": False,
        "pushNotifications": True,
    },
    "skills": [
        {
            "id": "notify",
            "name": "Authenticated notification",
            "description": "Send a fenced, nonce-protected notification to an enrolled agent",
        }
    ],
}

def get_agent_card() -> dict:
    """Return the stub Agent Card. Not yet served over A2A transport."""
    return dict(ULTRON_A2A_CARD)
