-- Issue #668: Backward-compatible, additive Neon SQL migration for delegated standing state
-- and serialized merge-queue lease tracking.
--
-- Safety properties:
-- - Schema-only, additive, and fail-closed. Does NOT enroll, activate, or elevate any passkey.
-- - Reuses existing public.brain_owner_passkeys and public.brain_authority_grants without
--   altering existing columns, triggers, or rows.
-- - Activation and revocation records are append-only (UPDATE/DELETE blocked by trigger).
-- - Exposes only read-only effective status to ultron_cutover_archive_reader via a
--   security_barrier view (zero DDL or write escalation).
-- - Rollback: DROP VIEW migration_archive.delegated_standing_status; (tables remain safe
--   to retain while legacy Workers continue running undisturbed).

BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '1500ms';
SET LOCAL statement_timeout = '5s';

CREATE OR REPLACE FUNCTION public.delegated_append_only_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $guard$
BEGIN
  RAISE EXCEPTION 'delegated-standing-record-immutable: % not permitted on %.%',
    TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$guard$;

-- Append-only activation records separate from immutable passkey enrollment.
CREATE TABLE IF NOT EXISTS public.delegated_enrollment_activations (
  activation_id TEXT PRIMARY KEY,
  enrollment_id TEXT NOT NULL,
  credential_id TEXT NOT NULL
    REFERENCES public.brain_owner_passkeys(credential_id) ON DELETE RESTRICT,
  approval_grant_id TEXT NOT NULL UNIQUE
    REFERENCES public.brain_authority_grants(grant_id) ON DELETE RESTRICT,
  publisher_app_slug TEXT NOT NULL
    CHECK (publisher_app_slug = 'ultron-council-gate'),
  scope TEXT NOT NULL
    CHECK (scope = 'tier0-2-routine'),
  max_risk_tier SMALLINT NOT NULL
    CHECK (max_risk_tier BETWEEN 0 AND 2),
  daily_merge_limit SMALLINT NOT NULL DEFAULT 10
    CHECK (daily_merge_limit BETWEEN 1 AND 50),
  activated_by TEXT NOT NULL
    CHECK (activated_by = 'owner:michaeljwilliams0123'),
  activated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT delegated_enrollment_activations_window_valid
    CHECK (expires_at > activated_at)
);

CREATE INDEX IF NOT EXISTS delegated_enrollment_activations_enrollment_idx
  ON public.delegated_enrollment_activations (enrollment_id, activated_at DESC);

DROP TRIGGER IF EXISTS delegated_enrollment_activations_append_only_trg
  ON public.delegated_enrollment_activations;
CREATE TRIGGER delegated_enrollment_activations_append_only_trg
  BEFORE UPDATE OR DELETE ON public.delegated_enrollment_activations
  FOR EACH ROW EXECUTE FUNCTION public.delegated_append_only_guard();

-- Append-only revocation records (revoking either activation or parent passkey denies standing).
CREATE TABLE IF NOT EXISTS public.delegated_enrollment_revocations (
  revocation_id TEXT PRIMARY KEY,
  activation_id TEXT NOT NULL
    REFERENCES public.delegated_enrollment_activations(activation_id) ON DELETE RESTRICT,
  revoked_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS delegated_enrollment_revocations_activation_idx
  ON public.delegated_enrollment_revocations (activation_id, revoked_at DESC);

DROP TRIGGER IF EXISTS delegated_enrollment_revocations_append_only_trg
  ON public.delegated_enrollment_revocations;
CREATE TRIGGER delegated_enrollment_revocations_append_only_trg
  BEFORE UPDATE OR DELETE ON public.delegated_enrollment_revocations
  FOR EACH ROW EXECUTE FUNCTION public.delegated_append_only_guard();

-- Serialized merge-queue leases with daily limit tracking and idempotent retry deduplication.
CREATE TABLE IF NOT EXISTS public.merge_queue_leases (
  lease_id TEXT PRIMARY KEY,
  repo TEXT NOT NULL
    CHECK (repo = 'michaeljwilliams0123/Ultron.MW'),
  pr_number INTEGER NOT NULL CHECK (pr_number > 0),
  head_sha TEXT NOT NULL CHECK (head_sha ~ '^[a-f0-9]{40}$'),
  base_sha TEXT NOT NULL CHECK (base_sha ~ '^[a-f0-9]{40}$'),
  activation_id TEXT NOT NULL
    REFERENCES public.delegated_enrollment_activations(activation_id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'held'
    CHECK (status IN ('held', 'released', 'committed', 'expired', 'aborted')),
  attempt_date DATE NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
  daily_sequence_no INTEGER NOT NULL CHECK (daily_sequence_no > 0),
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_expires_at TIMESTAMPTZ NOT NULL,
  released_at TIMESTAMPTZ,
  merge_commit_sha TEXT CHECK (merge_commit_sha IS NULL OR merge_commit_sha ~ '^[a-f0-9]{40}$'),
  CONSTRAINT merge_queue_leases_window_valid
    CHECK (lease_expires_at > acquired_at),
  CONSTRAINT merge_queue_leases_commit_requires_status
    CHECK (merge_commit_sha IS NULL OR status = 'committed')
);

-- At most one active ('held') merge lease per repository at a time.
CREATE UNIQUE INDEX IF NOT EXISTS merge_queue_leases_single_active_idx
  ON public.merge_queue_leases (repo)
  WHERE status = 'held';

CREATE INDEX IF NOT EXISTS merge_queue_leases_daily_usage_idx
  ON public.merge_queue_leases (repo, attempt_date, status);

-- Scoped read-only view for ultron_cutover_archive_reader (no DDL or write grants).
CREATE OR REPLACE VIEW migration_archive.delegated_standing_status
  WITH (security_barrier = true) AS
SELECT
  a.activation_id,
  a.enrollment_id,
  a.credential_id,
  a.publisher_app_slug,
  a.scope,
  a.max_risk_tier,
  a.daily_merge_limit,
  a.activated_at,
  a.expires_at,
  (EXISTS (
    SELECT 1 FROM public.delegated_enrollment_revocations r
    WHERE r.activation_id = a.activation_id
  ) OR p.revoked_at IS NOT NULL) AS revoked,
  (NOT EXISTS (
    SELECT 1 FROM public.delegated_enrollment_revocations r
    WHERE r.activation_id = a.activation_id
  )
    AND p.revoked_at IS NULL
    AND a.expires_at > clock_timestamp()
  ) AS active,
  (
    SELECT count(*)::integer
    FROM public.merge_queue_leases l
    WHERE l.activation_id = a.activation_id
      AND l.attempt_date = (clock_timestamp() AT TIME ZONE 'UTC')::date
      AND l.status = 'committed'
  ) AS daily_merges_used
FROM public.delegated_enrollment_activations a
JOIN public.brain_owner_passkeys p ON p.credential_id = a.credential_id;

GRANT SELECT ON migration_archive.delegated_standing_status TO ultron_cutover_archive_reader;

COMMIT;
