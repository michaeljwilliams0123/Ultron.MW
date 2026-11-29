-- Serialize all signed-event admissions through a dedicated single row.
-- Ordinary non-signed task producers retain their existing policies.
CREATE TABLE IF NOT EXISTS brain_signed_admission_guard (
 id INTEGER PRIMARY KEY CHECK(id=1),
 touched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO brain_signed_admission_guard(id) VALUES(1) ON CONFLICT(id) DO NOTHING;

CREATE OR REPLACE FUNCTION brain_admit_signed_event(
 p_source TEXT,p_delivery TEXT,p_task_key TEXT,p_digest TEXT,p_objective TEXT
) RETURNS TABLE(admission_status TEXT,task_id BIGINT,task_key TEXT)
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
 prior_digest TEXT;
 prior_key TEXT;
 new_task BIGINT;
BEGIN
 IF p_source IS NULL OR p_source NOT IN ('github-bridge','hatchable-bridge','composio-v3')
   OR p_delivery IS NULL OR p_delivery !~ '^[a-zA-Z0-9_.:-]{12,128}$'
   OR p_task_key IS NULL OR p_task_key !~ '^webhook-[a-f0-9]{40}$'
   OR p_digest IS NULL OR p_digest !~ '^[a-f0-9]{64}$'
   OR p_objective IS NULL OR p_objective NOT IN ('repo.inspect','repo.prs','repo.ci','site.render','council.review')
   OR (p_source='composio-v3' AND p_objective NOT IN ('repo.inspect','council.review'))
 THEN RAISE EXCEPTION 'signed-admission-invalid'; END IF;
 -- Updating the row serializes concurrent calls. Under stronger isolation
 -- a conflicting update fails rather than admitting against an old snapshot.
 UPDATE brain_signed_admission_guard SET touched_at=clock_timestamp() WHERE id=1;
 IF NOT FOUND THEN RAISE EXCEPTION 'signed-admission-guard-missing'; END IF;
 SELECT i.payload_sha256,i.task_key INTO prior_digest,prior_key
 FROM brain_signed_inbox i WHERE i.source=p_source AND i.delivery_id=p_delivery;
 IF FOUND THEN
  IF prior_digest<>p_digest OR prior_key<>p_task_key THEN
   RETURN QUERY SELECT 'delivery-id-conflict'::text,NULL::bigint,NULL::text;
  ELSE
   RETURN QUERY SELECT 'duplicate-delivery'::text,NULL::bigint,NULL::text;
  END IF;
  RETURN;
 END IF;
 IF (SELECT count(*) FROM brain_tasks t WHERE t.status='queued')>=100 THEN
  RETURN QUERY SELECT 'queue-full'::text,NULL::bigint,NULL::text;
  RETURN;
 END IF;
 INSERT INTO brain_signed_inbox(source,delivery_id,task_key,payload_sha256)
 VALUES(p_source,p_delivery,p_task_key,p_digest);
 INSERT INTO brain_tasks(task_key,objective) VALUES(p_task_key,p_objective)
 RETURNING id INTO new_task;
 INSERT INTO brain_events(task_id,event_type,details)
 VALUES(new_task,'signed-webhook-admitted',jsonb_build_object('source',p_source,'deliveryId',p_delivery));
 RETURN QUERY SELECT 'created'::text,new_task,p_task_key;
END;
$$;
