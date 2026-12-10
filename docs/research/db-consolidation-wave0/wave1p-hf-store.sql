-- Research only: reuse the receipt physical store for the singleton HF cache.
-- Preserve existing receipt primary/unique keys, sequence, indexes and CHECKs.
LOCK TABLE hf_lab_cache,hf_github_receipts IN ACCESS EXCLUSIVE MODE;
ALTER TABLE hf_github_receipts RENAME TO hf_workflow_store;
ALTER TABLE hf_workflow_store
 ADD COLUMN cache_id text UNIQUE CHECK(cache_id='owner'),
 ADD COLUMN snapshot jsonb,
 ADD COLUMN observed_at timestamptz,
 ADD COLUMN refresh_key text,
 ALTER COLUMN delivery_id DROP NOT NULL,
 ALTER COLUMN run_id DROP NOT NULL,
 ALTER COLUMN run_attempt DROP NOT NULL,
 ALTER COLUMN workflow_key DROP NOT NULL,
 ALTER COLUMN source_sha DROP NOT NULL,
 ALTER COLUMN conclusion DROP NOT NULL,
 ALTER COLUMN payload_sha256 DROP NOT NULL,
 ALTER COLUMN state DROP NOT NULL,
 ALTER COLUMN artifact_evidence DROP NOT NULL,
 ALTER COLUMN verification_attempts DROP NOT NULL,
 ALTER COLUMN next_attempt_at DROP NOT NULL,
 ALTER COLUMN created_at DROP NOT NULL,
 ALTER COLUMN updated_at DROP NOT NULL;
ALTER TABLE hf_workflow_store ADD CONSTRAINT hf_store_domain CHECK (
 (cache_id IS NULL AND delivery_id IS NOT NULL AND run_id IS NOT NULL AND run_attempt IS NOT NULL
  AND workflow_key IS NOT NULL AND source_sha IS NOT NULL AND conclusion IS NOT NULL
  AND payload_sha256 IS NOT NULL AND state IS NOT NULL AND artifact_evidence IS NOT NULL
  AND verification_attempts IS NOT NULL AND next_attempt_at IS NOT NULL AND created_at IS NOT NULL
  AND updated_at IS NOT NULL AND snapshot IS NULL AND observed_at IS NULL AND refresh_key IS NULL AND id<>0)
 OR
 (cache_id IS NOT NULL AND id=0 AND snapshot IS NOT NULL AND observed_at IS NOT NULL
  AND delivery_id IS NULL AND run_id IS NULL AND run_attempt IS NULL AND workflow_key IS NULL
  AND source_sha IS NULL AND conclusion IS NULL AND payload_sha256 IS NULL AND state IS NULL
  AND artifact_evidence IS NULL AND verification_attempts IS NULL AND next_attempt_at IS NULL
  AND created_at IS NULL AND updated_at IS NULL AND github_verified_at IS NULL AND claim_token IS NULL AND failure_code IS NULL)
);
INSERT INTO hf_workflow_store(id,cache_id,snapshot,observed_at,lease_until,refresh_key,state,artifact_evidence,verification_attempts,next_attempt_at,created_at,updated_at)
 SELECT 0,id,snapshot,observed_at,lease_until,refresh_key,NULL,NULL,NULL,NULL,NULL,NULL FROM hf_lab_cache;
DO $$ BEGIN
 IF EXISTS ((SELECT * FROM hf_lab_cache EXCEPT ALL SELECT cache_id,snapshot,observed_at,lease_until,refresh_key FROM hf_workflow_store WHERE cache_id IS NOT NULL)
 UNION ALL (SELECT cache_id,snapshot,observed_at,lease_until,refresh_key FROM hf_workflow_store WHERE cache_id IS NOT NULL EXCEPT ALL SELECT * FROM hf_lab_cache))
 THEN RAISE EXCEPTION 'hf-cache-copy-mismatch'; END IF;
END $$;
DROP TABLE hf_lab_cache RESTRICT;
CREATE VIEW hf_lab_cache AS SELECT cache_id AS id,snapshot,observed_at,lease_until,refresh_key FROM hf_workflow_store WHERE cache_id IS NOT NULL WITH LOCAL CHECK OPTION;
CREATE VIEW hf_github_receipts AS SELECT id,delivery_id,run_id,run_attempt,workflow_key,source_sha,conclusion,payload_sha256,state,artifact_evidence,github_verified_at,verification_attempts,next_attempt_at,lease_until,claim_token,failure_code,created_at,updated_at FROM hf_workflow_store WHERE cache_id IS NULL WITH LOCAL CHECK OPTION;
