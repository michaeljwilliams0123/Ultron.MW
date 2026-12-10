-- RESEARCH ONLY; requires wave1-prototype.sql in a disposable database.
LOCK TABLE brain_readback_oracle_events, brain_council_execution_events,
 brain_omni_transition_events IN ACCESS EXCLUSIVE MODE;
ALTER TABLE brain_readback_oracle_events
 DROP CONSTRAINT wave1_event_kind_guard,
 ADD COLUMN council_execution_key TEXT REFERENCES brain_council_executions(execution_key) ON DELETE RESTRICT,
 ADD COLUMN council_seq INTEGER CHECK(council_seq>=1),
 ADD COLUMN council_from_state TEXT,
 ADD COLUMN council_to_state TEXT,
 ADD COLUMN council_detail JSONB CHECK(jsonb_typeof(council_detail)='object'),
 ADD COLUMN omni_seq BIGINT,
 ADD COLUMN omni_event_id UUID REFERENCES brain_omni_shadow_events(id) ON DELETE RESTRICT,
 ADD COLUMN omni_from_state TEXT,
 ADD COLUMN omni_to_state TEXT,
 ADD CONSTRAINT wave1b_council_key UNIQUE(council_execution_key,council_seq),
 ADD CONSTRAINT wave1b_omni_key UNIQUE(omni_seq),
 ADD CONSTRAINT wave1b_kind CHECK (
  (
   num_nonnulls(council_execution_key,council_seq,council_from_state,council_to_state,council_detail,omni_seq,omni_event_id,omni_from_state,omni_to_state)=0
   AND (
    (num_nonnulls(attempt_id,evidence_digest,status,event)=4 AND num_nonnulls(repair_id,version,from_phase,to_phase)=0
     AND (event->>'attemptId'=attempt_id) IS TRUE AND (event->>'evidenceDigest'=evidence_digest) IS TRUE AND (event->>'status'=status) IS TRUE)
    OR (num_nonnulls(attempt_id,evidence_digest,status,event)=0 AND num_nonnulls(repair_id,version,from_phase,to_phase)=4)
   )
  ) OR (
    num_nonnulls(attempt_id,evidence_digest,status,event,repair_id,version,from_phase,to_phase,omni_seq,omni_event_id,omni_from_state,omni_to_state)=0
    AND num_nonnulls(council_execution_key,council_seq,council_to_state,council_detail)=4
  ) OR (
    num_nonnulls(attempt_id,evidence_digest,status,event,repair_id,version,from_phase,to_phase,council_execution_key,council_seq,council_from_state,council_to_state,council_detail)=0
    AND num_nonnulls(omni_seq,omni_event_id,omni_from_state,omni_to_state)=4
  )
 );
CREATE INDEX wave1b_omni_by_event ON brain_readback_oracle_events(omni_event_id,omni_seq);
INSERT INTO brain_readback_oracle_events(council_execution_key,council_seq,council_from_state,council_to_state,council_detail,recorded_at)
 SELECT execution_key,seq,from_state,to_state,detail,recorded_at FROM brain_council_execution_events;
INSERT INTO brain_readback_oracle_events(omni_seq,omni_event_id,omni_from_state,omni_to_state,recorded_at)
 SELECT seq,event_id,from_state,to_state,recorded_at FROM brain_omni_transition_events;
DO $$
BEGIN
 IF EXISTS (
 (SELECT execution_key,seq,from_state,to_state,detail,recorded_at FROM brain_council_execution_events
 EXCEPT ALL SELECT council_execution_key,council_seq,council_from_state,council_to_state,council_detail,recorded_at FROM brain_readback_oracle_events WHERE council_execution_key IS NOT NULL)
 UNION ALL
 (SELECT council_execution_key,council_seq,council_from_state,council_to_state,council_detail,recorded_at FROM brain_readback_oracle_events WHERE council_execution_key IS NOT NULL
 EXCEPT ALL SELECT execution_key,seq,from_state,to_state,detail,recorded_at FROM brain_council_execution_events)
 ) THEN RAISE EXCEPTION 'council-copy-mismatch'; END IF;
 IF EXISTS (
 (SELECT seq,event_id,from_state,to_state,recorded_at FROM brain_omni_transition_events
 EXCEPT ALL SELECT omni_seq,omni_event_id,omni_from_state,omni_to_state,recorded_at FROM brain_readback_oracle_events WHERE omni_event_id IS NOT NULL)
 UNION ALL
 (SELECT omni_seq,omni_event_id,omni_from_state,omni_to_state,recorded_at FROM brain_readback_oracle_events WHERE omni_event_id IS NOT NULL
 EXCEPT ALL SELECT seq,event_id,from_state,to_state,recorded_at FROM brain_omni_transition_events)
 ) THEN RAISE EXCEPTION 'omni-copy-mismatch'; END IF;
END $$;
-- Detach existing sequence before dropping its old owner; preserve allocated values.
ALTER SEQUENCE brain_omni_transition_events_seq_seq OWNED BY NONE;
DROP TABLE brain_council_execution_events;
DROP TABLE brain_omni_transition_events;
CREATE VIEW brain_council_execution_events AS
 SELECT council_execution_key AS execution_key,council_seq AS seq,council_from_state AS from_state,
 council_to_state AS to_state,council_detail AS detail,recorded_at
 FROM brain_readback_oracle_events WHERE council_execution_key IS NOT NULL WITH LOCAL CHECK OPTION;
ALTER VIEW brain_council_execution_events ALTER COLUMN detail SET DEFAULT '{}'::jsonb;
CREATE VIEW brain_omni_transition_events AS
 SELECT omni_seq AS seq,omni_event_id AS event_id,omni_from_state AS from_state,omni_to_state AS to_state,recorded_at
 FROM brain_readback_oracle_events WHERE omni_event_id IS NOT NULL WITH LOCAL CHECK OPTION;
ALTER VIEW brain_omni_transition_events ALTER COLUMN seq SET DEFAULT nextval('brain_omni_transition_events_seq_seq');
ALTER VIEW brain_omni_transition_events ALTER COLUMN recorded_at SET DEFAULT statement_timestamp();
ALTER SEQUENCE brain_omni_transition_events_seq_seq OWNED BY brain_readback_oracle_events.omni_seq;
