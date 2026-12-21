-- #524 / #757. One-time upgrade from 40a4101, only in an approved maintenance
-- window, with an existing authorized DDL role. Never use the runtime writer.
-- Stop on any error. No new grants, replay, backfill or changes to stored keys.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '1500ms';
SET LOCAL statement_timeout = '5s';

DO $upgrade$
DECLARE
  expected record;
  target oid;
  body text;
  definition text;
BEGIN
  IF current_database() <> 'ultron' THEN
    RAISE EXCEPTION 'scheduler-upgrade-wrong-database';
  END IF;
  IF NOT pg_has_role(current_user, 'ultron_scheduler_executor', 'USAGE')
     OR NOT has_schema_privilege(current_user, 'ultron_scheduler', 'USAGE')
     OR NOT has_schema_privilege(current_user, 'ultron_scheduler', 'CREATE')
     OR NOT has_table_privilege(current_user, 'ultron_scheduler.open_claims', 'SELECT')
     OR NOT has_table_privilege(current_user, 'public.brain_runtime_control', 'SELECT')
     OR NOT has_any_column_privilege(current_user, 'public.brain_runtime_control', 'UPDATE') THEN
    RAISE EXCEPTION 'scheduler-upgrade-maintainer-required';
  END IF;
  -- Serialize with guard() without changing the runtime control row.
  PERFORM 1 FROM public.brain_runtime_control WHERE id=1 FOR UPDATE NOWAIT;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM ultron_scheduler.open_claims) THEN
    RAISE EXCEPTION 'scheduler-upgrade-not-quiescent';
  END IF;
  -- Each digest pins the exact previous function body, including whitespace.
  -- CREATE OR REPLACE preserves the existing OID, owner and execution grants.
  FOR expected IN SELECT * FROM (VALUES
    ('claim_hour(timestamptz,bigint,bigint,text)', '48ac6b5c483e7ce4a95592fce96cd0e7c9a74f0349be4438fa0a82b1d816f6b4'),
    ('finish_hour(timestamptz,bigint,bigint,text,jsonb)', '1a930b1c91936b1e0ebf57e1a860190fe3a4d5d15b203eccaec514042d730722'),
    ('verify_hour(timestamptz,bigint,bigint,text)', '9f516064401128c6e8f5b3cdd2f4dc03a281be4758f66133057b3e33248fe04b')
  ) AS approved(signature, digest)
  LOOP
    SELECT p.oid, p.prosrc, pg_get_functiondef(p.oid)
      INTO STRICT target, body, definition
      FROM pg_proc p
      WHERE p.oid = ('ultron_scheduler.' || expected.signature)::regprocedure
        AND p.proowner = 'ultron_scheduler_executor'::regrole
        AND p.prosecdef AND 'TimeZone=UTC' = ANY(p.proconfig)
        AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = expected.digest;
    EXECUTE replace(definition, '''YYYYMMDDHH''', '''YYYYMMDDHH24''');
    IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=target AND
        prosrc=replace(body, '''YYYYMMDDHH''', '''YYYYMMDDHH24''') AND prosrc<>body) THEN
      RAISE EXCEPTION 'scheduler-upgrade-verification-failed';
    END IF;
  END LOOP;
END
$upgrade$;
COMMIT;
