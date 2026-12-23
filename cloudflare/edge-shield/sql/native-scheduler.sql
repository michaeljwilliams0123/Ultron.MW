-- One-time, transactional installation on the target database only. No passwords,
-- public-table DDL, business writes, LOGIN capability or schedule changes here.
BEGIN;
CREATE ROLE ultron_scheduler_writer NOLOGIN NOINHERIT;
CREATE ROLE ultron_scheduler_executor NOLOGIN NOINHERIT;
CREATE SCHEMA ultron_scheduler;
REVOKE ALL ON SCHEMA ultron_scheduler FROM PUBLIC;
GRANT USAGE ON SCHEMA ultron_scheduler TO ultron_scheduler_writer;
GRANT USAGE, CREATE ON SCHEMA ultron_scheduler TO ultron_scheduler_executor;
GRANT USAGE ON SCHEMA public TO ultron_scheduler_executor;
GRANT SELECT, UPDATE (version) ON public.brain_runtime_control TO ultron_scheduler_executor;
GRANT SELECT, UPDATE (active_leases) ON public.brain_owner_autonomy_profile TO ultron_scheduler_executor;
GRANT SELECT, INSERT, UPDATE (status, last_result, lease_until, owner_token, updated_at)
  ON public.brain_tasks TO ultron_scheduler_executor;
GRANT SELECT, INSERT, UPDATE (completion_status, evidence, updated_at)
  ON public.brain_scheduler_slots TO ultron_scheduler_executor;
GRANT SELECT, INSERT ON public.brain_events TO ultron_scheduler_executor;
GRANT USAGE ON SEQUENCE public.brain_tasks_id_seq, public.brain_events_id_seq TO ultron_scheduler_executor;

-- The executor owns only fixed statements. The bound login may execute the
-- three entry points below, never the internal guard or direct table SQL.
GRANT ultron_scheduler_executor TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
SET LOCAL ROLE ultron_scheduler_executor;
CREATE FUNCTION ultron_scheduler.guard(fire timestamptz, epoch bigint, profile bigint, sha text)
RETURNS timestamptz LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE picked timestamptz;
BEGIN
  IF session_user <> 'ultron_scheduler_writer' OR current_database() <> 'ultron'
     OR epoch IS NULL OR epoch <= 10 OR profile IS NULL OR profile < 1
     OR sha IS NULL OR sha !~ '^[0-9a-f]{40}$'
     OR fire IS NULL OR NOT isfinite(fire)
     OR fire <> date_trunc('hour',fire,'UTC') + interval '17 minutes' THEN
    RAISE EXCEPTION 'scheduler-input-denied';
  END IF;
  PERFORM 1 FROM public.brain_runtime_control x
    WHERE x.id=1 AND NOT x.paused AND x.version=epoch FOR SHARE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'scheduler-fenced'; END IF;
  PERFORM 1 FROM public.brain_owner_autonomy_profile p
    WHERE p.id=1 AND p.version=profile AND p.owner='michaeljwilliams0123'
      AND p.max_paid_cents=0 AND jsonb_exists(p.allowed_operations,'repo.inspect')
      AND jsonb_exists(p.allowed_operations,'plan.create') FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'scheduler-profile-denied'; END IF;
  picked := clock_timestamp();
  IF picked < fire OR picked > fire + interval '900 seconds' THEN
    RAISE EXCEPTION 'scheduler-outside-window';
  END IF;
  RETURN picked;
END $$;

-- A client may lose its transaction or execute claim_hour in autocommit mode.
-- Only a completed pair may reach COMMIT. No trigger touches historical slots.
CREATE TABLE ultron_scheduler.open_claims (slot_key text PRIMARY KEY);
CREATE FUNCTION ultron_scheduler.require_completed_pair()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM ultron_scheduler.open_claims WHERE slot_key=NEW.slot_key) THEN
    RAISE EXCEPTION 'scheduler-incomplete-pair';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER require_completed_pair
  AFTER INSERT ON ultron_scheduler.open_claims
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ultron_scheduler.require_completed_pair();
CREATE FUNCTION ultron_scheduler.claim_hour(fire timestamptz, epoch bigint, profile bigint, sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp SET timezone='UTC' AS $$
DECLARE
  picked timestamptz := ultron_scheduler.guard(fire,epoch,profile,sha);
  slot text := to_char(fire,'YYYY-MM-DD"T"HH24:00"Z"');
  h text := to_char(fire,'YYYYMMDDHH24');
  lease text := gen_random_uuid()::text;
  task bigint; observed bigint; review bigint;
BEGIN
  -- Duplicate keys abort this statement. No historical queue scan, takeover or recovery.
  INSERT INTO public.brain_scheduler_slots
    (slot_key,declared_minute,actual_pickup_at,pickup_lag_seconds,classification,completion_status,evidence)
  VALUES (slot,17,picked,ceil(extract(epoch FROM picked-fire))::integer,'scheduled','pending',
    jsonb_build_object('sloBreach',false,'primaryOnTime',false,'writer','neon',
                       'stopVersion',epoch,'profileVersion',profile,'sourceSha',sha));
  -- The canonical capacity trigger admits each lease or suppresses the insert.
  INSERT INTO public.brain_tasks
    (task_key,objective,status,attempts,lease_until,owner_token,fencing_generation)
  VALUES ('hourly-'||h,'repo.inspect','leased',1,picked+interval '90 seconds',lease,1)
  RETURNING id INTO STRICT task;
  INSERT INTO public.brain_tasks
    (task_key,objective,status,attempts,lease_until,owner_token,fencing_generation)
  VALUES ('council-hourly-'||h,'council.review','leased',1,picked+interval '90 seconds',lease,1)
  RETURNING id INTO STRICT review;
  INSERT INTO public.brain_events(task_id,event_type,details)
    SELECT id,'scheduled-hourly',jsonb_build_object('objective',objective,'trigger','cloudflare-cron',
      'admittedAt',picked,'stopVersion',epoch,'profileVersion',profile)
    FROM public.brain_tasks WHERE id IN (task,review);
  INSERT INTO public.brain_events(task_id,event_type,details)
    SELECT id,'claimed',jsonb_build_object('objective',objective,'attempt',1,'fencingGeneration',1,
      'stopVersion',epoch,'profileVersion',profile)
    FROM public.brain_tasks WHERE id IN (task,review);
  UPDATE public.brain_tasks SET status='done',lease_until=NULL,owner_token=NULL,updated_at=picked,
    last_result=jsonb_build_object('objective','repo.inspect','at',picked,'source','github-api',
      'repository','michaeljwilliams0123/Ultron.MW','sha',sha)
    WHERE id=task AND owner_token=lease AND fencing_generation=1 AND status='leased' AND lease_until>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'scheduler-repo-fenced'; END IF;
  INSERT INTO public.brain_events(task_id,event_type,details)
    VALUES (task,'observed',jsonb_build_object('objective','repo.inspect','source','github-api',
      'sourceSha',sha,'fencingGeneration',1)) RETURNING id INTO STRICT observed;
  INSERT INTO ultron_scheduler.open_claims(slot_key) VALUES (slot);
  RETURN jsonb_build_object('slot',slot,'sha',sha,'task',task,'observed',observed,
                            'at',picked,'councilKey','council-hourly-'||h);
END $$;

CREATE FUNCTION ultron_scheduler.finish_hour(fire timestamptz, epoch bigint, profile bigint, sha text, review jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp SET timezone='UTC' AS $$
DECLARE
  completed timestamptz := ultron_scheduler.guard(fire,epoch,profile,sha);
  slot text := to_char(fire,'YYYY-MM-DD"T"HH24:00"Z"');
  h text := to_char(fire,'YYYYMMDDHH24');
  receipt jsonb := review->'assessment_receipts'->0;
  repo_id bigint; event_id bigint; council_id bigint; picked timestamptz;
BEGIN
  -- Accept only the paired transaction. A later caller cannot finish a stale lease.
  SELECT t.id,e.id,s.actual_pickup_at INTO STRICT repo_id,event_id,picked
    FROM public.brain_tasks t JOIN public.brain_events e ON e.task_id=t.id
    JOIN public.brain_scheduler_slots s ON s.slot_key=slot
    WHERE t.task_key='hourly-'||h AND t.status='done' AND t.last_result->>'sha'=sha
      AND e.event_type='observed' AND e.details->>'source'='github-api'
      AND s.completion_status='pending' AND s.evidence->>'sourceSha'=sha
      AND s.xmin::text=pg_current_xact_id()::text;
  IF (review->>'objective'='council.review' AND review->>'source'='local-evidence-only'
      AND review->>'source_sha'=sha AND jsonb_array_length(review->'assessment_receipts')=1
      AND review->'promotion_gate'->'eligibleForExecution'='false'::jsonb
      AND review->'promotion_gate'->'eligibleForProtectedPromotion'='false'::jsonb
      AND receipt->>'schema'='ultron.council-assessment.v1'
      AND receipt->>'role'='verifier' AND receipt->>'assessment'='current-main-observed'
      AND receipt->>'objectiveId'='council-hourly-'||h AND receipt->>'sourceSha'=sha
      AND receipt->'taskIds'=jsonb_build_array(repo_id) AND receipt->'taskReceiptIds'=jsonb_build_array(event_id)
      AND receipt->'creditCost'='0'::jsonb AND receipt->'modelInvocations'='0'::jsonb
      AND receipt->'paidFallback'='false'::jsonb AND receipt->'authority'->'executable'='false'::jsonb
      AND receipt->'authority'->>'mode'='advisory-only'
      AND receipt->'reviewer'->>'kind'='deterministic-role-profile'
      AND receipt->>'evidenceFreshness'='fresh'
      AND (receipt->>'evidenceObservedAt')::timestamptz=date_trunc('milliseconds',picked)
      AND (receipt->>'assessedAt')::timestamptz=date_trunc('milliseconds',picked)) IS NOT TRUE THEN
    RAISE EXCEPTION 'scheduler-assessment-denied';
  END IF;
  UPDATE public.brain_tasks SET status='done',last_result=review,lease_until=NULL,owner_token=NULL,updated_at=completed
    WHERE task_key='council-hourly-'||h AND objective='council.review' AND status='leased'
      AND fencing_generation=1 AND attempts=1 AND lease_until>completed AND owner_token IS NOT NULL
      AND xmin::text=pg_current_xact_id()::text
    RETURNING id INTO STRICT council_id;
  INSERT INTO public.brain_events(task_id,event_type,details) VALUES
    (council_id,'council-assessment',receipt),
    (council_id,'observed',jsonb_build_object('objective','council.review','source','local-evidence-only',
      'sourceSha',sha,'fencingGeneration',1));
  UPDATE public.brain_scheduler_slots SET completion_status='done',updated_at=completed,
    evidence=evidence||jsonb_build_object('primaryOnTime',true,'repoTaskId',repo_id,'councilTaskId',council_id)
    WHERE slot_key=slot AND completion_status='pending' AND evidence->>'writer'='neon'
      AND evidence->>'stopVersion'=epoch::text AND evidence->>'profileVersion'=profile::text;
  IF NOT FOUND THEN RAISE EXCEPTION 'scheduler-completion-fenced'; END IF;
  DELETE FROM ultron_scheduler.open_claims WHERE slot_key=slot;
  IF NOT FOUND THEN RAISE EXCEPTION 'scheduler-claim-missing'; END IF;
  RETURN true;
END $$;

CREATE FUNCTION ultron_scheduler.verify_hour(fire timestamptz, epoch bigint, profile bigint, sha text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp SET timezone='UTC' AS $$
 SELECT EXISTS (
   SELECT 1 FROM public.brain_scheduler_slots s
   JOIN public.brain_tasks h ON h.task_key='hourly-'||to_char(fire,'YYYYMMDDHH24')
   JOIN public.brain_tasks c ON c.task_key='council-hourly-'||to_char(fire,'YYYYMMDDHH24')
   WHERE session_user='ultron_scheduler_writer' AND current_database()='ultron'
     AND fire=date_trunc('hour',fire,'UTC')+interval '17 minutes'
     AND s.slot_key=to_char(fire,'YYYY-MM-DD"T"HH24:00"Z"') AND s.completion_status='done'
     AND s.classification='scheduled' AND s.actual_pickup_at BETWEEN fire AND fire+interval '900 seconds'
     AND s.evidence @> jsonb_build_object('writer','neon','stopVersion',epoch,'profileVersion',profile,
       'sourceSha',sha,'primaryOnTime',true,'sloBreach',false,'repoTaskId',h.id,'councilTaskId',c.id)
     AND h.status='done' AND c.status='done' AND h.attempts=1 AND c.attempts=1
     AND h.objective='repo.inspect' AND c.objective='council.review'
     AND h.last_result->>'sha'=sha AND h.last_result->>'source'='github-api'
     AND c.last_result->>'source_sha'=sha
     AND NOT EXISTS (SELECT 1 FROM (VALUES(h.id),(c.id)) AS pair(id)
       WHERE (SELECT count(*) FROM public.brain_events WHERE task_id=pair.id AND event_type='observed')<>1
          OR (SELECT count(*) FROM public.brain_events WHERE task_id=pair.id AND event_type='scheduled-hourly')<>1)
     AND (SELECT count(*) FROM public.brain_events WHERE task_id=c.id AND event_type='council-assessment')=1
     AND EXISTS (SELECT 1 FROM public.brain_events WHERE task_id=c.id AND event_type='council-assessment'
       AND details=c.last_result->'assessment_receipts'->0 AND details->>'sourceSha'=sha
       AND details->'creditCost'='0'::jsonb AND details->'paidFallback'='false'::jsonb)
 );
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ultron_scheduler FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ultron_scheduler.claim_hour(timestamptz,bigint,bigint,text),
  ultron_scheduler.finish_hour(timestamptz,bigint,bigint,text,jsonb),
  ultron_scheduler.verify_hour(timestamptz,bigint,bigint,text) TO ultron_scheduler_writer;
RESET ROLE;
REVOKE CREATE ON SCHEMA ultron_scheduler FROM ultron_scheduler_executor;
REVOKE ultron_scheduler_executor FROM CURRENT_USER;
COMMIT;
