-- Wave 2 lossless pre-0060 table consolidation slice (#725).
-- Folds hf_lab_cache into hf_github_receipts with zero compatibility views so
-- the physical application table count drops by 1; indexes/relations are counted separately.
LOCK TABLE hf_github_receipts, hf_lab_cache IN ACCESS EXCLUSIVE MODE;

ALTER TABLE hf_github_receipts
  DROP CONSTRAINT hf_github_receipts_state_check,
  ALTER COLUMN delivery_id DROP NOT NULL,
  ALTER COLUMN run_id DROP NOT NULL,
  ALTER COLUMN run_attempt DROP NOT NULL,
  ALTER COLUMN workflow_key DROP NOT NULL,
  ALTER COLUMN source_sha DROP NOT NULL,
  ALTER COLUMN conclusion DROP NOT NULL,
  ALTER COLUMN payload_sha256 DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS cache_key TEXT UNIQUE CHECK (cache_key = 'owner'),
  ADD COLUMN IF NOT EXISTS cache_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS cache_observed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cache_refresh_key TEXT,
  ADD CONSTRAINT hf_github_receipts_state_check
    CHECK (state IN ('pending', 'retry', 'verified', 'held', 'cache')),
  ADD CONSTRAINT hf_github_receipts_kind_guard CHECK (
    (
      cache_key IS NOT NULL
      AND cache_key = 'owner'
      AND state = 'cache'
      AND cache_snapshot IS NOT NULL
      AND cache_observed_at IS NOT NULL
      AND delivery_id IS NULL
      AND run_id IS NULL
      AND run_attempt IS NULL
      AND workflow_key IS NULL
      AND source_sha IS NULL
      AND conclusion IS NULL
      AND payload_sha256 IS NULL
      AND github_verified_at IS NULL
      AND claim_token IS NULL
      AND failure_code IS NULL
      AND verification_attempts = 0
      AND artifact_evidence = '[]'::jsonb
    )
    OR
    (
      cache_key IS NULL
      AND cache_snapshot IS NULL
      AND cache_observed_at IS NULL
      AND cache_refresh_key IS NULL
      AND state IN ('pending', 'retry', 'verified', 'held')
      AND delivery_id IS NOT NULL
      AND run_id IS NOT NULL
      AND run_attempt IS NOT NULL
      AND workflow_key IS NOT NULL
      AND source_sha IS NOT NULL
      AND conclusion IS NOT NULL
      AND payload_sha256 IS NOT NULL
    )
  );

INSERT INTO hf_github_receipts (
  cache_key,
  state,
  cache_snapshot,
  cache_observed_at,
  lease_until,
  cache_refresh_key
)
SELECT
  id,
  'cache',
  snapshot,
  observed_at,
  lease_until,
  refresh_key
FROM hf_lab_cache
ON CONFLICT (cache_key) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (
    (
      SELECT id, snapshot, observed_at, lease_until, refresh_key
      FROM hf_lab_cache
      EXCEPT ALL
      SELECT cache_key, cache_snapshot, cache_observed_at, lease_until, cache_refresh_key
      FROM hf_github_receipts
      WHERE cache_key IS NOT NULL
    )
    UNION ALL
    (
      SELECT cache_key, cache_snapshot, cache_observed_at, lease_until, cache_refresh_key
      FROM hf_github_receipts
      WHERE cache_key IS NOT NULL
      EXCEPT ALL
      SELECT id, snapshot, observed_at, lease_until, refresh_key
      FROM hf_lab_cache
    )
  ) THEN
    RAISE EXCEPTION 'wave2-hf-lab-cache-copy-mismatch';
  END IF;
END $$;

DROP TABLE hf_lab_cache;
