-- Research only, after Wave 1B. Browser effects do not grant authority.
LOCK TABLE brain_readback_oracle_events,browser_acceptance_effects IN ACCESS EXCLUSIVE MODE;
ALTER TABLE brain_readback_oracle_events
 ADD COLUMN browser_id BIGINT UNIQUE,
 ADD COLUMN browser_objective TEXT UNIQUE CHECK(length(browser_objective) BETWEEN 10 AND 80),
 ADD COLUMN browser_source_sha CHAR(40),
 ADD COLUMN browser_approval_issue INTEGER CHECK(browser_approval_issue>0),
 ADD COLUMN browser_request_digest CHAR(64),
 ADD COLUMN browser_marker VARCHAR(80),
 ADD COLUMN browser_actor TEXT CHECK(browser_actor='michaeljwilliams0123'),
 ADD COLUMN browser_created_at TIMESTAMPTZ;
DO $$
DECLARE prior text;
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
 WHERE conrelid='brain_readback_oracle_events'::regclass AND conname='wave1b_kind';
 ALTER TABLE brain_readback_oracle_events DROP CONSTRAINT wave1b_kind;
 EXECUTE format('ALTER TABLE brain_readback_oracle_events ADD CONSTRAINT wave1m_kind CHECK (
 (num_nonnulls(browser_id,browser_objective,browser_source_sha,browser_approval_issue,browser_request_digest,browser_marker,browser_actor,browser_created_at)=0 AND (%s))
 OR (num_nonnulls(browser_id,browser_objective,browser_source_sha,browser_approval_issue,browser_request_digest,browser_marker,browser_actor,browser_created_at)=8
 AND num_nonnulls(attempt_id,evidence_digest,status,event,repair_id,version,from_phase,to_phase,council_execution_key,council_seq,council_from_state,council_to_state,council_detail,omni_seq,omni_event_id,omni_from_state,omni_to_state)=0))',prior);
END $$;
INSERT INTO brain_readback_oracle_events(browser_id,browser_objective,browser_source_sha,browser_approval_issue,browser_request_digest,browser_marker,browser_actor,browser_created_at)
 SELECT id,objective_key,source_sha,approval_issue,request_digest,marker,actor,created_at FROM browser_acceptance_effects;
DO $$
BEGIN
 IF EXISTS (
 (SELECT * FROM browser_acceptance_effects EXCEPT ALL SELECT browser_id,browser_objective,browser_source_sha,browser_approval_issue,browser_request_digest,browser_marker,browser_actor,browser_created_at FROM brain_readback_oracle_events WHERE browser_id IS NOT NULL)
 UNION ALL (SELECT browser_id,browser_objective,browser_source_sha,browser_approval_issue,browser_request_digest,browser_marker,browser_actor,browser_created_at FROM brain_readback_oracle_events WHERE browser_id IS NOT NULL EXCEPT ALL SELECT * FROM browser_acceptance_effects))
 THEN RAISE EXCEPTION 'browser evidence parity mismatch'; END IF;
END $$;
ALTER SEQUENCE browser_acceptance_effects_id_seq OWNED BY NONE;
DROP TABLE browser_acceptance_effects RESTRICT;
CREATE VIEW browser_acceptance_effects AS SELECT browser_id AS id,browser_objective AS objective_key,browser_source_sha AS source_sha,browser_approval_issue AS approval_issue,browser_request_digest AS request_digest,browser_marker AS marker,browser_actor AS actor,browser_created_at AS created_at
 FROM brain_readback_oracle_events WHERE browser_id IS NOT NULL WITH LOCAL CHECK OPTION;
ALTER VIEW browser_acceptance_effects ALTER COLUMN id SET DEFAULT nextval('browser_acceptance_effects_id_seq');
ALTER VIEW browser_acceptance_effects ALTER COLUMN created_at SET DEFAULT now();
ALTER SEQUENCE browser_acceptance_effects_id_seq OWNED BY brain_readback_oracle_events.browser_id;
