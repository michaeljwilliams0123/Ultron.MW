-- Research only. Run atomically on disposable database.
LOCK TABLE brain_omni_advisory_signatures,brain_omni_candidate_tools IN ACCESS EXCLUSIVE MODE;
CREATE TABLE brain_omni_evidence(
 domain TEXT GENERATED ALWAYS AS (CASE WHEN event_id IS NOT NULL THEN 'advisory' ELSE 'candidate' END) STORED,
 event_id UUID REFERENCES brain_omni_shadow_events(id) ON DELETE RESTRICT,
 signer_fingerprint TEXT CHECK(signer_fingerprint ~ '^[a-f0-9]{64}$'),
 signature TEXT CHECK(length(signature) BETWEEN 8 AND 4096),
 advisory_only BOOLEAN CHECK(advisory_only),
 tool_name TEXT CHECK(tool_name ~ '^[a-z][a-z0-9_.-]{2,127}$'),
 manifest JSONB CHECK(jsonb_typeof(manifest)='object'),
 manifest_sha256 TEXT CHECK(manifest_sha256 ~ '^[a-f0-9]{64}$'),
 is_active BOOLEAN CHECK(NOT is_active),
 recorded_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
 CHECK ((domain='advisory' AND event_id IS NOT NULL AND signer_fingerprint IS NOT NULL AND signature IS NOT NULL AND advisory_only IS TRUE AND tool_name IS NULL AND manifest IS NULL AND manifest_sha256 IS NULL AND is_active IS NULL)
 OR (domain='candidate' AND event_id IS NULL AND signer_fingerprint IS NULL AND signature IS NULL AND advisory_only IS NULL AND tool_name IS NOT NULL AND manifest IS NOT NULL AND manifest_sha256 IS NOT NULL AND is_active IS FALSE))
);
CREATE UNIQUE INDEX wave1j_advisory_key ON brain_omni_evidence(event_id,signer_fingerprint) WHERE domain='advisory';
CREATE UNIQUE INDEX wave1j_candidate_key ON brain_omni_evidence(tool_name) WHERE domain='candidate';
INSERT INTO brain_omni_evidence(event_id,signer_fingerprint,signature,advisory_only,recorded_at)
 SELECT event_id,signer_fingerprint,signature,advisory_only,recorded_at FROM brain_omni_advisory_signatures;
INSERT INTO brain_omni_evidence(tool_name,manifest,manifest_sha256,is_active,recorded_at)
 SELECT tool_name,manifest,manifest_sha256,is_active,created_at FROM brain_omni_candidate_tools;
DO $$
BEGIN
 IF EXISTS ((SELECT event_id,signer_fingerprint,signature,advisory_only,recorded_at FROM brain_omni_advisory_signatures EXCEPT ALL SELECT event_id,signer_fingerprint,signature,advisory_only,recorded_at FROM brain_omni_evidence WHERE domain='advisory')
 UNION ALL (SELECT event_id,signer_fingerprint,signature,advisory_only,recorded_at FROM brain_omni_evidence WHERE domain='advisory' EXCEPT ALL SELECT event_id,signer_fingerprint,signature,advisory_only,recorded_at FROM brain_omni_advisory_signatures))
 OR EXISTS ((SELECT tool_name,manifest,manifest_sha256,is_active,created_at FROM brain_omni_candidate_tools EXCEPT ALL SELECT tool_name,manifest,manifest_sha256,is_active,recorded_at FROM brain_omni_evidence WHERE domain='candidate')
 UNION ALL (SELECT tool_name,manifest,manifest_sha256,is_active,recorded_at FROM brain_omni_evidence WHERE domain='candidate' EXCEPT ALL SELECT tool_name,manifest,manifest_sha256,is_active,created_at FROM brain_omni_candidate_tools))
 THEN RAISE EXCEPTION 'omni evidence copy mismatch'; END IF;
END $$;
DROP TABLE brain_omni_advisory_signatures RESTRICT;
DROP TABLE brain_omni_candidate_tools RESTRICT;
CREATE TRIGGER wave1j_evidence_append_only BEFORE UPDATE OR DELETE ON brain_omni_evidence FOR EACH ROW EXECUTE FUNCTION brain_omni_append_only_guard();
CREATE VIEW brain_omni_advisory_signatures AS SELECT event_id,signer_fingerprint,signature,advisory_only,recorded_at FROM brain_omni_evidence WHERE domain='advisory' WITH LOCAL CHECK OPTION;
ALTER VIEW brain_omni_advisory_signatures ALTER COLUMN advisory_only SET DEFAULT TRUE;
CREATE VIEW brain_omni_candidate_tools AS SELECT tool_name,manifest,manifest_sha256,is_active,recorded_at AS created_at FROM brain_omni_evidence WHERE domain='candidate' WITH LOCAL CHECK OPTION;
ALTER VIEW brain_omni_candidate_tools ALTER COLUMN is_active SET DEFAULT FALSE;
