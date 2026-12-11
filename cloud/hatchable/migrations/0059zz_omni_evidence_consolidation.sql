-- Wave 2 slice 2: conserve Omni advisory signatures and inactive tool manifests.
-- Retain the signature table/foreign key and append-only trigger. No new authority.
-- This migration must execute as a single transaction, before 0060.
LOCK TABLE brain_omni_advisory_signatures, brain_omni_candidate_tools IN ACCESS EXCLUSIVE MODE;

-- Never broaden a source domain's access rights through consolidation.
DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_catalog.pg_class a, pg_catalog.pg_class b
  WHERE a.oid='brain_omni_advisory_signatures'::regclass
    AND b.oid='brain_omni_candidate_tools'::regclass
    AND a.relowner=b.relowner AND a.relacl IS NOT DISTINCT FROM b.relacl
    AND NOT a.relrowsecurity AND NOT b.relrowsecurity
    AND NOT a.relforcerowsecurity AND NOT b.relforcerowsecurity
 ) OR EXISTS (
  SELECT 1 FROM pg_catalog.pg_attribute
  WHERE attrelid IN ('brain_omni_advisory_signatures'::regclass,'brain_omni_candidate_tools'::regclass)
    AND attnum>0 AND NOT attisdropped AND attacl IS NOT NULL
 ) OR EXISTS (
  SELECT 1 FROM pg_catalog.pg_policy
  WHERE polrelid IN ('brain_omni_advisory_signatures'::regclass,'brain_omni_candidate_tools'::regclass)
 ) THEN RAISE EXCEPTION 'omni-evidence-access-policy-mismatch';
 END IF;
END $$;

ALTER TABLE brain_omni_advisory_signatures
 DROP CONSTRAINT brain_omni_advisory_signatures_pkey,
 ALTER COLUMN event_id DROP NOT NULL,
 ALTER COLUMN signer_fingerprint DROP NOT NULL,
 ALTER COLUMN signature DROP NOT NULL,
 ALTER COLUMN advisory_only DROP NOT NULL,
 ADD COLUMN evidence_kind TEXT NOT NULL DEFAULT 'signature',
 ADD COLUMN tool_name TEXT UNIQUE CHECK(tool_name ~ '^[a-z][a-z0-9_.-]{2,127}$'),
 ADD COLUMN manifest JSONB CHECK(jsonb_typeof(manifest)='object'),
 ADD COLUMN manifest_sha256 TEXT CHECK(manifest_sha256 ~ '^[a-f0-9]{64}$'),
 ADD COLUMN is_active BOOLEAN CHECK(NOT is_active),
 ADD CONSTRAINT omni_evidence_signature_key UNIQUE(event_id,signer_fingerprint),
 ADD CONSTRAINT omni_evidence_kind_guard CHECK ((
  (evidence_kind='signature'
   AND event_id IS NOT NULL AND signer_fingerprint IS NOT NULL
   AND signature IS NOT NULL AND advisory_only IS TRUE
   AND tool_name IS NULL AND manifest IS NULL AND manifest_sha256 IS NULL AND is_active IS NULL)
  OR
  (evidence_kind='candidate'
   AND event_id IS NULL AND signer_fingerprint IS NULL AND signature IS NULL AND advisory_only IS NULL
   AND tool_name IS NOT NULL AND manifest IS NOT NULL AND manifest_sha256 IS NOT NULL AND is_active IS FALSE)
 ) IS TRUE);

INSERT INTO brain_omni_advisory_signatures
 (evidence_kind,advisory_only,tool_name,manifest,manifest_sha256,is_active,recorded_at)
 SELECT 'candidate',NULL,tool_name,manifest,manifest_sha256,is_active,created_at
 FROM brain_omni_candidate_tools;

DO $$
BEGIN
 IF EXISTS (
  (SELECT tool_name,manifest,manifest_sha256,is_active,created_at FROM brain_omni_candidate_tools
   EXCEPT ALL
   SELECT tool_name,manifest,manifest_sha256,is_active,recorded_at FROM brain_omni_advisory_signatures WHERE evidence_kind='candidate')
  UNION ALL
  (SELECT tool_name,manifest,manifest_sha256,is_active,recorded_at FROM brain_omni_advisory_signatures WHERE evidence_kind='candidate'
   EXCEPT ALL
   SELECT tool_name,manifest,manifest_sha256,is_active,created_at FROM brain_omni_candidate_tools)
 ) THEN RAISE EXCEPTION 'omni-evidence-copy-mismatch'; END IF;
END $$;

-- No CASCADE: unexpected dependencies block this migration rather than disappear.
DROP TABLE brain_omni_candidate_tools;
