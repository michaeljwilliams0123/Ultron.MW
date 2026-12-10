-- DISPOSABLE RESEARCH ONLY. Do not stage or execute in production.
-- Two physical reductions; separate unique domains and lossless old-client projections.
LOCK TABLE brain_github_approval_nonces, brain_release_dispatch_nonces,
 brain_release_dispatch_windows IN ACCESS EXCLUSIVE MODE;
ALTER TABLE brain_github_approval_nonces
 DROP CONSTRAINT brain_github_approval_nonces_pkey,
 ALTER COLUMN nonce DROP NOT NULL,
 ALTER COLUMN operation DROP NOT NULL,
 ALTER COLUMN target_resource DROP NOT NULL,
 ALTER COLUMN approval_timestamp DROP NOT NULL,
 ALTER COLUMN expires_at DROP NOT NULL,
 ADD COLUMN storage_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 ADD COLUMN dispatch_nonce TEXT UNIQUE,
 ADD COLUMN dispatch_source_sha CHAR(40) CHECK(dispatch_source_sha ~ '^[a-f0-9]{40}$'),
 ADD COLUMN dispatch_window_id BIGINT,
 ADD CONSTRAINT wave1h_approval_nonce UNIQUE(nonce),
 ADD CONSTRAINT wave1h_dispatch_window UNIQUE(dispatch_source_sha,dispatch_window_id),
 ADD CONSTRAINT wave1h_kind CHECK(
  (num_nonnulls(nonce,operation,target_resource,approval_timestamp,expires_at)=5
   AND num_nonnulls(dispatch_nonce,dispatch_source_sha,dispatch_window_id)=0)
  OR (num_nonnulls(nonce,operation,target_resource,approval_timestamp,expires_at)=0
   AND dispatch_nonce IS NOT NULL AND num_nonnulls(dispatch_source_sha,dispatch_window_id)=0)
  OR (num_nonnulls(nonce,operation,target_resource,approval_timestamp,expires_at,dispatch_nonce)=0
   AND num_nonnulls(dispatch_source_sha,dispatch_window_id)=2)
 );
INSERT INTO brain_github_approval_nonces(dispatch_nonce,consumed_at)
 SELECT nonce,created_at FROM brain_release_dispatch_nonces;
INSERT INTO brain_github_approval_nonces(dispatch_source_sha,dispatch_window_id,consumed_at)
 SELECT source_sha,window_id,created_at FROM brain_release_dispatch_windows;
DO $$
BEGIN
 IF EXISTS(
 (SELECT nonce,created_at FROM brain_release_dispatch_nonces
 EXCEPT ALL SELECT dispatch_nonce,consumed_at FROM brain_github_approval_nonces WHERE dispatch_nonce IS NOT NULL)
 UNION ALL
 (SELECT dispatch_nonce,consumed_at FROM brain_github_approval_nonces WHERE dispatch_nonce IS NOT NULL
 EXCEPT ALL SELECT nonce,created_at FROM brain_release_dispatch_nonces)
 ) THEN RAISE EXCEPTION 'dispatch nonce copy mismatch'; END IF;
 IF EXISTS(
 (SELECT source_sha,window_id,created_at FROM brain_release_dispatch_windows
 EXCEPT ALL SELECT dispatch_source_sha,dispatch_window_id,consumed_at FROM brain_github_approval_nonces WHERE dispatch_source_sha IS NOT NULL)
 UNION ALL
 (SELECT dispatch_source_sha,dispatch_window_id,consumed_at FROM brain_github_approval_nonces WHERE dispatch_source_sha IS NOT NULL
 EXCEPT ALL SELECT source_sha,window_id,created_at FROM brain_release_dispatch_windows)
 ) THEN RAISE EXCEPTION 'dispatch window copy mismatch'; END IF;
END $$;
DROP TABLE brain_release_dispatch_nonces RESTRICT;
DROP TABLE brain_release_dispatch_windows RESTRICT;
CREATE VIEW brain_release_dispatch_nonces AS
 SELECT dispatch_nonce AS nonce,consumed_at AS created_at
 FROM brain_github_approval_nonces WHERE dispatch_nonce IS NOT NULL WITH LOCAL CHECK OPTION;
ALTER VIEW brain_release_dispatch_nonces ALTER COLUMN created_at SET DEFAULT clock_timestamp();
CREATE VIEW brain_release_dispatch_windows AS
 SELECT dispatch_source_sha AS source_sha,dispatch_window_id AS window_id,consumed_at AS created_at
 FROM brain_github_approval_nonces WHERE dispatch_source_sha IS NOT NULL WITH LOCAL CHECK OPTION;
ALTER VIEW brain_release_dispatch_windows ALTER COLUMN created_at SET DEFAULT clock_timestamp();
