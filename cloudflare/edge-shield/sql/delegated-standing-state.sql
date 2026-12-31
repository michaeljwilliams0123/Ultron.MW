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
  daily_merge_limit SMALLINT
    CHECK (daily_merge_limit BETWEEN 1 AND 50),
  activated_by TEXT NOT NULL
    CHECK (activated_by = 'owner:michaeljwilliams0123'),
  activated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  CONSTRAINT delegated_enrollment_activations_window_valid
    CHECK (expires_at > activated_at)
);

-- NULL is explicitly signed as unlimited; a missing or unsigned JSON field
-- cannot activate because the runtime revalidates the exact signed policy.
-- Existing finite legacy rows remain unchanged.
ALTER TABLE public.delegated_enrollment_activations
 ALTER COLUMN daily_merge_limit DROP NOT NULL,
 ALTER COLUMN daily_merge_limit DROP DEFAULT,
 ALTER COLUMN expires_at DROP NOT NULL;

-- V2 records explicitly bind the existing signed owner grant to the standing
-- policy, current owner profile and stop fence. Legacy rows stay inert.
ALTER TABLE public.delegated_enrollment_activations
 ADD COLUMN IF NOT EXISTS policy_version BIGINT CHECK (policy_version>0),
 ADD COLUMN IF NOT EXISTS policy_sha256 TEXT CHECK (policy_sha256 ~ '^[a-f0-9]{64}$'),
 ADD COLUMN IF NOT EXISTS profile_version BIGINT CHECK (profile_version>0),
 ADD COLUMN IF NOT EXISTS stop_version BIGINT CHECK (stop_version>0),
 ADD COLUMN IF NOT EXISTS delegate_app_id BIGINT CHECK (delegate_app_id=5633654),
 ADD COLUMN IF NOT EXISTS policy_json JSONB,
 ADD COLUMN IF NOT EXISTS activation_envelope JSONB;
CREATE UNIQUE INDEX IF NOT EXISTS delegated_enrollment_policy_version_idx
 ON public.delegated_enrollment_activations(policy_version) WHERE policy_version IS NOT NULL;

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

-- Serialized merge-queue leases with daily attempt telemetry and retry deduplication.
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

-- Persist exact verified source before any effect. Expiry does not prove
-- non-execution: do not release a dispatched lease without reconciliation.
ALTER TABLE public.merge_queue_leases
 ADD COLUMN IF NOT EXISTS inventory_digest TEXT CHECK (inventory_digest ~ '^[a-f0-9]{64}$'),
 ADD COLUMN IF NOT EXISTS head_tree_sha TEXT CHECK (head_tree_sha ~ '^[a-f0-9]{40}$'),
 ADD COLUMN IF NOT EXISTS gate_check_id BIGINT CHECK (gate_check_id>0),
 ADD COLUMN IF NOT EXISTS actor_app_id BIGINT CHECK (actor_app_id=5633654),
 ADD COLUMN IF NOT EXISTS dispatch_started_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS merge_queue_leases_daily_sequence_idx
 ON public.merge_queue_leases(repo,attempt_date,daily_sequence_no);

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
    AND a.policy_sha256 IS NOT NULL AND a.activation_envelope IS NOT NULL
    AND a.delegate_app_id=5633654
    AND NOT EXISTS(SELECT 1 FROM public.delegated_enrollment_activations newer WHERE newer.policy_version>a.policy_version)
    AND EXISTS(SELECT 1 FROM public.brain_owner_autonomy_profile profile
      JOIN public.brain_runtime_control c ON c.id=1
      WHERE profile.id=1 AND profile.owner='michaeljwilliams0123' AND profile.preset='release'
        AND profile.version=a.profile_version AND profile.max_paid_cents=0
        AND jsonb_exists(profile.allowed_operations,'pr.squash.merge')
        AND c.version=a.stop_version AND NOT c.paused)
    AND (a.expires_at IS NULL OR a.expires_at > clock_timestamp())
  ) AS active,
  (
    SELECT count(*)::integer
    FROM public.merge_queue_leases l
    WHERE l.repo = 'michaeljwilliams0123/Ultron.MW'
      AND l.attempt_date = (clock_timestamp() AT TIME ZONE 'UTC')::date
      AND l.status IN ('held','released','committed','expired','aborted')
  ) AS daily_merges_used
FROM public.delegated_enrollment_activations a
JOIN public.brain_owner_passkeys p ON p.credential_id = a.credential_id;

GRANT SELECT ON migration_archive.delegated_standing_status TO ultron_cutover_archive_reader;

COMMIT;
