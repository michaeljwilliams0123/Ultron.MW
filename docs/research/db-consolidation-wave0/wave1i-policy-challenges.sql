-- RESEARCH ONLY: atomic scratch migration, never apply directly to live database.
LOCK TABLE brain_standing_policy_challenges,brain_merge_policy_challenges,brain_standing_merge_policies IN ACCESS EXCLUSIVE MODE;
ALTER TABLE brain_merge_policy_challenges RENAME TO brain_policy_challenges;
ALTER TABLE brain_policy_challenges DROP CONSTRAINT brain_merge_policy_challenges_policy_id_check,
 ALTER COLUMN nonce DROP NOT NULL,
 ALTER COLUMN policy_version DROP NOT NULL,
 ADD COLUMN release_policy_version INTEGER CHECK(release_policy_version>0),
 ADD CONSTRAINT wave1i_policy_domain CHECK(
  (policy_id ~ '^smp-[a-z0-9-]{8,64}$' AND nonce IS NOT NULL AND policy_version IS NOT NULL AND release_policy_version IS NULL)
  OR (policy_id ~ '^srp-[a-z0-9-]{8,64}$' AND nonce IS NULL AND policy_version IS NULL AND release_policy_version IS NOT NULL)
 );
-- Merge policy FK continues to reference the same physical table after rename.
-- Reject cross-domain references explicitly; existing rows are validated.
ALTER TABLE brain_standing_merge_policies ADD CONSTRAINT wave1i_merge_policy_domain CHECK(policy_id ~ '^smp-[a-z0-9-]{8,64}$');
CREATE UNIQUE INDEX wave1i_release_digest ON brain_policy_challenges(policy_sha256) WHERE nonce IS NULL;
CREATE INDEX wave1i_release_expiry ON brain_policy_challenges(expires_at) WHERE nonce IS NULL AND used_at IS NULL;
INSERT INTO brain_policy_challenges(policy_id,policy_sha256,credential_id,release_policy_version,stop_version,created_at,expires_at,used_at)
 SELECT policy_id,policy_sha256,credential_id,policy_version,stop_version,created_at,expires_at,used_at FROM brain_standing_policy_challenges;
DO $$
BEGIN
 IF EXISTS(
 (SELECT policy_id,policy_sha256,credential_id,policy_version,stop_version,created_at,expires_at,used_at FROM brain_standing_policy_challenges
 EXCEPT ALL SELECT policy_id,policy_sha256,credential_id,release_policy_version,stop_version,created_at,expires_at,used_at FROM brain_policy_challenges WHERE nonce IS NULL)
 UNION ALL
 (SELECT policy_id,policy_sha256,credential_id,release_policy_version,stop_version,created_at,expires_at,used_at FROM brain_policy_challenges WHERE nonce IS NULL
 EXCEPT ALL SELECT policy_id,policy_sha256,credential_id,policy_version,stop_version,created_at,expires_at,used_at FROM brain_standing_policy_challenges)
 ) THEN RAISE EXCEPTION 'release challenge copy mismatch'; END IF;
END $$;
DROP TABLE brain_standing_policy_challenges RESTRICT;
CREATE VIEW brain_standing_policy_challenges AS
 SELECT policy_id,policy_sha256,credential_id,release_policy_version AS policy_version,stop_version,created_at,expires_at,used_at
 FROM brain_policy_challenges WHERE policy_id ~ '^srp-[a-z0-9-]{8,64}$' WITH LOCAL CHECK OPTION;
CREATE VIEW brain_merge_policy_challenges AS
 SELECT policy_id,policy_sha256,nonce,credential_id,policy_version,stop_version,created_at,expires_at,used_at
 FROM brain_policy_challenges WHERE policy_id ~ '^smp-[a-z0-9-]{8,64}$' WITH LOCAL CHECK OPTION;
