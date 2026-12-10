-- Research only. Atomic cutover; preserve all original keys and domain constraints.
LOCK TABLE brain_composio_sessions,brain_composio_read_receipts IN ACCESS EXCLUSIVE MODE;
CREATE TABLE brain_composio_ledger (
 domain TEXT GENERATED ALWAYS AS (CASE WHEN receipt_key IS NULL THEN 'session' ELSE 'receipt' END) STORED,
 session_id TEXT NOT NULL CHECK(session_id ~ '^[A-Za-z0-9_-]{8,160}$'),
 receipt_key TEXT UNIQUE CHECK(receipt_key ~ '^[a-z0-9][a-z0-9_-]{7,100}$'),
 session_key TEXT GENERATED ALWAYS AS (CASE WHEN receipt_key IS NULL THEN session_id END) STORED UNIQUE,
 parent_key TEXT GENERATED ALWAYS AS (CASE WHEN receipt_key IS NOT NULL THEN session_id END) STORED,
 principal_key TEXT NOT NULL REFERENCES brain_composio_principals(principal_key) ON DELETE RESTRICT,
 session_profile TEXT CHECK(session_profile IN ('primary-direct','multi-account','primary-proxy')),
 user_id TEXT CHECK(length(user_id) BETWEEN 8 AND 128),
 config_digest CHAR(64) CHECK(config_digest ~ '^[a-f0-9]{64}$'),
 source_sha CHAR(40) NOT NULL CHECK(source_sha ~ '^[a-f0-9]{40}$'),
 status TEXT CHECK(status IN ('reserved','active','reconcile-required','revoked')),
 version INTEGER CHECK(version>=0),
 last_verified_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ,
 updated_at TIMESTAMPTZ,
 repository_id BIGINT CHECK(repository_id=1424939667),
 github_user_id BIGINT CHECK(github_user_id IN (308995719,354634860)),
 observation_digest CHAR(64) CHECK(observation_digest ~ '^[a-f0-9]{64}$'),
 operation TEXT CHECK(operation IN ('GITHUB_GET_THE_AUTHENTICATED_USER','GITHUB_GET_A_REPOSITORY','github.proxy.get')),
 result TEXT CHECK(result IN ('verified','reconcile-required')),
 recorded_at TIMESTAMPTZ,
 FOREIGN KEY(parent_key) REFERENCES brain_composio_ledger(session_key) ON DELETE RESTRICT,
 CHECK(
 (receipt_key IS NULL AND session_profile IS NOT NULL AND user_id IS NOT NULL AND config_digest IS NOT NULL
 AND status IS NOT NULL AND version IS NOT NULL AND created_at IS NOT NULL AND updated_at IS NOT NULL
 AND (session_profile='primary-direct' OR principal_key='mw-primary') AND (status<>'active' OR last_verified_at IS NOT NULL)
 AND repository_id IS NULL AND github_user_id IS NULL AND observation_digest IS NULL AND operation IS NULL AND result IS NULL AND recorded_at IS NULL)
 OR
 (receipt_key IS NOT NULL AND repository_id IS NOT NULL AND github_user_id IS NOT NULL AND observation_digest IS NOT NULL AND operation IS NOT NULL AND result IS NOT NULL AND recorded_at IS NOT NULL
 AND session_profile IS NULL AND user_id IS NULL AND config_digest IS NULL AND status IS NULL AND version IS NULL AND last_verified_at IS NULL AND created_at IS NULL AND updated_at IS NULL))
);
CREATE UNIQUE INDEX wave1l_one_unsettled ON brain_composio_ledger(principal_key,session_profile) WHERE receipt_key IS NULL AND status IN ('reserved','active','reconcile-required');
CREATE INDEX wave1l_session_updated ON brain_composio_ledger(status,updated_at) WHERE receipt_key IS NULL;
CREATE INDEX wave1l_receipt_session ON brain_composio_ledger(session_id,recorded_at DESC) WHERE receipt_key IS NOT NULL;
INSERT INTO brain_composio_ledger(session_id,principal_key,session_profile,user_id,config_digest,source_sha,status,version,last_verified_at,created_at,updated_at)
 SELECT session_id,principal_key,session_profile,user_id,config_digest,source_sha,status,version,last_verified_at,created_at,updated_at FROM brain_composio_sessions;
INSERT INTO brain_composio_ledger(receipt_key,session_id,principal_key,repository_id,github_user_id,source_sha,observation_digest,operation,result,recorded_at)
 SELECT receipt_key,session_id,principal_key,repository_id,github_user_id,source_sha,observation_digest,operation,result,recorded_at FROM brain_composio_read_receipts;
DO $$
BEGIN
 IF EXISTS ((SELECT * FROM brain_composio_sessions EXCEPT ALL SELECT session_id,principal_key,session_profile,user_id,config_digest,source_sha,status,version,last_verified_at,created_at,updated_at FROM brain_composio_ledger WHERE receipt_key IS NULL)
 UNION ALL (SELECT session_id,principal_key,session_profile,user_id,config_digest,source_sha,status,version,last_verified_at,created_at,updated_at FROM brain_composio_ledger WHERE receipt_key IS NULL EXCEPT ALL SELECT * FROM brain_composio_sessions))
 OR EXISTS ((SELECT * FROM brain_composio_read_receipts EXCEPT ALL SELECT receipt_key,session_id,principal_key,repository_id,github_user_id,source_sha,observation_digest,operation,result,recorded_at FROM brain_composio_ledger WHERE receipt_key IS NOT NULL)
 UNION ALL (SELECT receipt_key,session_id,principal_key,repository_id,github_user_id,source_sha,observation_digest,operation,result,recorded_at FROM brain_composio_ledger WHERE receipt_key IS NOT NULL EXCEPT ALL SELECT * FROM brain_composio_read_receipts))
 THEN RAISE EXCEPTION 'Composio ledger parity mismatch'; END IF;
END $$;
DROP TABLE brain_composio_read_receipts RESTRICT;
DROP TABLE brain_composio_sessions RESTRICT;
CREATE VIEW brain_composio_sessions AS SELECT session_id,principal_key,session_profile,user_id,config_digest,source_sha,status,version,last_verified_at,created_at,updated_at FROM brain_composio_ledger WHERE receipt_key IS NULL WITH LOCAL CHECK OPTION;
ALTER VIEW brain_composio_sessions ALTER COLUMN version SET DEFAULT 0;
ALTER VIEW brain_composio_sessions ALTER COLUMN created_at SET DEFAULT now();
ALTER VIEW brain_composio_sessions ALTER COLUMN updated_at SET DEFAULT now();
CREATE VIEW brain_composio_read_receipts AS SELECT receipt_key,session_id,principal_key,repository_id,github_user_id,source_sha,observation_digest,operation,result,recorded_at FROM brain_composio_ledger WHERE receipt_key IS NOT NULL WITH LOCAL CHECK OPTION;
ALTER VIEW brain_composio_read_receipts ALTER COLUMN recorded_at SET DEFAULT now();
