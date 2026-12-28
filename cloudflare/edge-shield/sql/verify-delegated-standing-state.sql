-- Issue #668: Idempotent, read-only verification script for delegated standing state
-- and merge-queue lease schema.
--
-- Safety properties:
-- - Zero mutations, zero live passkey enrollment, zero elevation.
-- - Safe to run repeatedly before and after owner-authorized activation.
-- - Raises an exception on any missing object, missing security_barrier option,
--   or unexpected write/DDL grant to ultron_cutover_archive_reader.

BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL statement_timeout = '5s';

DO $verify$
DECLARE
  missing_obj text;
  leaked_priv text;
BEGIN
  -- 1. Required tables exist.
  SELECT t INTO missing_obj
  FROM unnest(ARRAY[
    'public.delegated_enrollment_activations',
    'public.delegated_enrollment_revocations',
    'public.merge_queue_leases'
  ]) AS t
  WHERE to_regclass(t) IS NULL
  LIMIT 1;
  IF missing_obj IS NOT NULL THEN
    RAISE EXCEPTION 'delegated-state-missing-table: %', missing_obj;
  END IF;

  -- 2. Append-only triggers exist on activation and revocation tables.
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'delegated_enrollment_activations_append_only_trg'
      AND tgrelid = 'public.delegated_enrollment_activations'::regclass
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'delegated-state-missing-trigger: delegated_enrollment_activations_append_only_trg';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'delegated_enrollment_revocations_append_only_trg'
      AND tgrelid = 'public.delegated_enrollment_revocations'::regclass
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'delegated-state-missing-trigger: delegated_enrollment_revocations_append_only_trg';
  END IF;

  -- 3. Single-active merge lease partial unique index exists.
  IF to_regclass('public.merge_queue_leases_single_active_idx') IS NULL THEN
    RAISE EXCEPTION 'delegated-state-missing-index: merge_queue_leases_single_active_idx';
  END IF;

  -- 4. Scoped read-only view exists with security_barrier=true.
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'migration_archive'
      AND c.relname = 'delegated_standing_status'
      AND c.relkind = 'v'
      AND 'security_barrier=true' = ANY(c.reloptions)
  ) THEN
    RAISE EXCEPTION 'delegated-state-missing-security-barrier-view';
  END IF;

  -- 5. Reader ACL verification: SELECT on view allowed, zero write privileges on base tables.
  IF NOT has_table_privilege('ultron_cutover_archive_reader', 'migration_archive.delegated_standing_status', 'SELECT') THEN
    RAISE EXCEPTION 'delegated-state-reader-missing-select';
  END IF;

  SELECT tbl INTO leaked_priv
  FROM unnest(ARRAY[
    'public.delegated_enrollment_activations',
    'public.delegated_enrollment_revocations',
    'public.merge_queue_leases'
  ]) AS tbl
  WHERE has_table_privilege('ultron_cutover_archive_reader', tbl, 'INSERT')
     OR has_table_privilege('ultron_cutover_archive_reader', tbl, 'UPDATE')
     OR has_table_privilege('ultron_cutover_archive_reader', tbl, 'DELETE')
     OR has_table_privilege('ultron_cutover_archive_reader', tbl, 'TRUNCATE')
  LIMIT 1;
  IF leaked_priv IS NOT NULL THEN
    RAISE EXCEPTION 'delegated-state-reader-write-leak: %', leaked_priv;
  END IF;
END
$verify$;

-- Readback summary (safe to inspect; returns counts only, no credential secrets).
SELECT
  count(*)::integer AS total_activations,
  count(*) FILTER (WHERE active)::integer AS currently_active,
  count(*) FILTER (WHERE revoked)::integer AS revoked_count,
  COALESCE(sum(daily_merges_used), 0)::integer AS merges_used_today_utc
FROM migration_archive.delegated_standing_status;

ROLLBACK;
