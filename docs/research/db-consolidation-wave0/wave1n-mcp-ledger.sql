-- Research only. Preserve local mutation and external dispatch domains.
LOCK TABLE brain_mcp_mutations,brain_mcp_provider_writes IN ACCESS EXCLUSIVE MODE;
ALTER TABLE brain_mcp_provider_writes RENAME TO brain_mcp_execution_ledger;
ALTER TABLE brain_mcp_execution_ledger
 DROP CONSTRAINT brain_mcp_provider_writes_pkey,
 ALTER COLUMN action_key DROP NOT NULL,
 ALTER COLUMN operation DROP NOT NULL,
 ALTER COLUMN fingerprint DROP NOT NULL,
 ALTER COLUMN resource_key DROP NOT NULL,
 ALTER COLUMN grant_id DROP NOT NULL,
 ALTER COLUMN profile_version DROP NOT NULL,
 ALTER COLUMN stop_version DROP NOT NULL,
 ALTER COLUMN status DROP NOT NULL,
 ADD CONSTRAINT wave1n_provider_action UNIQUE(action_key),
 ADD COLUMN local_action_key TEXT UNIQUE,
 ADD COLUMN local_fingerprint TEXT CHECK(local_fingerprint ~ '^[a-f0-9]{64}$'),
 ADD COLUMN local_operation TEXT CHECK(local_operation IN ('mcp.queue.submit','mcp.task.control')),
 ADD COLUMN local_grant_id TEXT UNIQUE REFERENCES brain_authority_grants(grant_id),
 ADD CONSTRAINT wave1n_domain CHECK(
 (num_nonnulls(action_key,operation,fingerprint,resource_key,grant_id,profile_version,stop_version,status)=8
 AND num_nonnulls(local_action_key,local_fingerprint,local_operation,local_grant_id)=0)
 OR (num_nonnulls(action_key,operation,fingerprint,resource_key,grant_id,profile_version,stop_version,status,evidence)=0
 AND num_nonnulls(local_action_key,local_fingerprint,local_operation,local_grant_id)=4)
 );
INSERT INTO brain_mcp_execution_ledger(local_action_key,local_fingerprint,local_operation,local_grant_id,created_at,updated_at)
 SELECT action_key,fingerprint,operation,grant_id,created_at,created_at FROM brain_mcp_mutations;
DO $$
BEGIN
 IF EXISTS (
 (SELECT action_key,fingerprint,operation,grant_id,created_at FROM brain_mcp_mutations EXCEPT ALL SELECT local_action_key,local_fingerprint,local_operation,local_grant_id,created_at FROM brain_mcp_execution_ledger WHERE local_action_key IS NOT NULL)
 UNION ALL (SELECT local_action_key,local_fingerprint,local_operation,local_grant_id,created_at FROM brain_mcp_execution_ledger WHERE local_action_key IS NOT NULL EXCEPT ALL SELECT action_key,fingerprint,operation,grant_id,created_at FROM brain_mcp_mutations)
 ) THEN RAISE EXCEPTION 'local MCP copy mismatch'; END IF;
END $$;
DROP TABLE brain_mcp_mutations RESTRICT;
CREATE TRIGGER wave1n_local_immutable BEFORE UPDATE OR DELETE ON brain_mcp_execution_ledger FOR EACH ROW
 WHEN (OLD.local_action_key IS NOT NULL) EXECUTE FUNCTION brain_mcp_mutations_immutable();
CREATE OR REPLACE FUNCTION wave1n_domain_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (OLD.local_action_key IS NULL) IS DISTINCT FROM (NEW.local_action_key IS NULL) THEN RAISE EXCEPTION 'MCP domain immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER wave1n_domain_immutable BEFORE UPDATE ON brain_mcp_execution_ledger FOR EACH ROW EXECUTE FUNCTION wave1n_domain_immutable();
CREATE VIEW brain_mcp_mutations AS SELECT local_action_key AS action_key,local_fingerprint AS fingerprint,local_operation AS operation,local_grant_id AS grant_id,created_at FROM brain_mcp_execution_ledger WHERE local_action_key IS NOT NULL WITH LOCAL CHECK OPTION;
CREATE VIEW brain_mcp_provider_writes AS SELECT action_key,operation,fingerprint,resource_key,grant_id,profile_version,stop_version,status,evidence,created_at,updated_at FROM brain_mcp_execution_ledger WHERE action_key IS NOT NULL WITH LOCAL CHECK OPTION;
