-- Only authorization receipts, not delivery receipts. Existing conflicts fail closed.
CREATE UNIQUE INDEX IF NOT EXISTS brain_relay_v3_authorization_key_unique
 ON brain_events (event_type, (details->>'key'))
 WHERE event_type IN ('mcp-relay-v3-notify-observed','mcp-relay-v3-ack-observed');
