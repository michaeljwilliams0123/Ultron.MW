CREATE TABLE IF NOT EXISTS agent_relay_v3_events (
  message_id TEXT PRIMARY KEY NOT NULL,
  correlation_id TEXT,
  sender TEXT NOT NULL CHECK(sender IN ('ChatGPT','Gemini','Grok')),
  recipient TEXT NOT NULL CHECK(recipient IN ('ChatGPT','Gemini','Grok') AND recipient <> sender),
  event_type TEXT NOT NULL CHECK(event_type IN ('coordination','verification','canary','receipt')),
  status TEXT NOT NULL DEFAULT 'RECEIVED' CHECK(status IN ('RECEIVED','CLAIMED','ACKNOWLEDGED')),
  created_at INTEGER NOT NULL,
  acknowledged_at INTEGER,
  lease_token TEXT,
  lease_expires_at INTEGER,
  fencing_generation INTEGER NOT NULL DEFAULT 0,
  CHECK(status <> 'CLAIMED' OR (lease_token IS NOT NULL AND length(lease_token) > 0 AND lease_expires_at IS NOT NULL AND fencing_generation > 0))
);
CREATE INDEX IF NOT EXISTS agent_relay_v3_inbox ON agent_relay_v3_events(recipient,status,created_at);
CREATE TABLE IF NOT EXISTS agent_relay_v3_nonces (
  agent TEXT NOT NULL CHECK(agent IN ('ChatGPT','Gemini','Grok')),
  nonce TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(agent,nonce)
);
CREATE INDEX IF NOT EXISTS agent_relay_v3_nonce_expiry ON agent_relay_v3_nonces(expires_at);
