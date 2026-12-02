-- Candidate enrollment only: activation requires separately reviewed migration and authority.
CREATE TABLE IF NOT EXISTS brain_merge_policy_challenges (
 policy_id TEXT PRIMARY KEY CHECK(policy_id ~ '^smp-[a-z0-9-]{8,64}$'),
 policy_sha256 CHAR(64) NOT NULL CHECK(policy_sha256 ~ '^[a-f0-9]{64}$'),
 nonce TEXT NOT NULL UNIQUE,
 credential_id TEXT NOT NULL REFERENCES brain_owner_passkeys(credential_id),
 policy_version BIGINT NOT NULL CHECK(policy_version>0),
 stop_version BIGINT NOT NULL CHECK(stop_version>0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 expires_at TIMESTAMPTZ NOT NULL,
 used_at TIMESTAMPTZ,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '5 minutes 1 second')
);
CREATE TABLE IF NOT EXISTS brain_standing_merge_policies (
 policy_id TEXT PRIMARY KEY REFERENCES brain_merge_policy_challenges(policy_id),
 policy_version BIGINT NOT NULL UNIQUE CHECK(policy_version>0),
 policy_sha256 CHAR(64) NOT NULL UNIQUE CHECK(policy_sha256 ~ '^[a-f0-9]{64}$'),
 owner_credential_id TEXT NOT NULL REFERENCES brain_owner_passkeys(credential_id),
 stop_version BIGINT NOT NULL CHECK(stop_version>0),
 delegate_app_id BIGINT NOT NULL CHECK(delegate_app_id>0 AND delegate_app_id<>5765239),
 policy_json JSONB NOT NULL,
 proof_sha256 CHAR(64) NOT NULL CHECK(proof_sha256 ~ '^[a-f0-9]{64}$'),
 enabled BOOLEAN NOT NULL DEFAULT FALSE CHECK(enabled=FALSE),
 enrolled_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- An enrollment receipt is evidence, never an editable grant.
CREATE OR REPLACE FUNCTION brain_standing_merge_enrollment_immutable() RETURNS TRIGGER AS $$
BEGIN
 RAISE EXCEPTION 'merge-enrollment-immutable';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS brain_standing_merge_enrollment_immutable_trg ON brain_standing_merge_policies;
CREATE TRIGGER brain_standing_merge_enrollment_immutable_trg BEFORE UPDATE OR DELETE ON brain_standing_merge_policies FOR EACH ROW EXECUTE FUNCTION brain_standing_merge_enrollment_immutable();
