-- PROTOTYPE ONLY. Never install as a Hatchable migration.
-- Keep the oracle's existing unique key and append-only trigger.
LOCK TABLE brain_readback_oracle_events, brain_autonomous_repair_events IN ACCESS EXCLUSIVE MODE;
ALTER TABLE brain_readback_oracle_events
 DROP CONSTRAINT brain_readback_oracle_events_pkey,
 ALTER COLUMN attempt_id DROP NOT NULL,
 ALTER COLUMN evidence_digest DROP NOT NULL,
 ALTER COLUMN status DROP NOT NULL,
 ALTER COLUMN event DROP NOT NULL,
 ADD COLUMN repair_id TEXT REFERENCES brain_autonomous_repairs(repair_id) ON DELETE RESTRICT,
 ADD COLUMN version INTEGER CHECK(version>=1),
 ADD COLUMN from_phase TEXT,
 ADD COLUMN to_phase TEXT,
 ADD CONSTRAINT wave1_oracle_attempt_unique UNIQUE(attempt_id),
 ADD CONSTRAINT wave1_repair_version_unique UNIQUE(repair_id,version),
 ADD CONSTRAINT wave1_event_kind_guard CHECK (
  (attempt_id IS NOT NULL AND evidence_digest IS NOT NULL AND status IS NOT NULL AND event IS NOT NULL
   AND repair_id IS NULL AND version IS NULL AND from_phase IS NULL AND to_phase IS NULL
   AND (event->>'attemptId'=attempt_id) IS TRUE
   AND (event->>'evidenceDigest'=evidence_digest) IS TRUE
   AND (event->>'status'=status) IS TRUE)
  OR
  (attempt_id IS NULL AND evidence_digest IS NULL AND status IS NULL AND event IS NULL
   AND repair_id IS NOT NULL AND version IS NOT NULL AND from_phase IS NOT NULL AND to_phase IS NOT NULL)
 );
INSERT INTO brain_readback_oracle_events(repair_id,version,from_phase,to_phase,recorded_at)
 SELECT repair_id,version,from_phase,to_phase,recorded_at FROM brain_autonomous_repair_events;
DO $$
BEGIN
 IF EXISTS (
  (SELECT repair_id,version,from_phase,to_phase,recorded_at FROM brain_autonomous_repair_events
   EXCEPT ALL SELECT repair_id,version,from_phase,to_phase,recorded_at FROM brain_readback_oracle_events WHERE repair_id IS NOT NULL)
  UNION ALL
  (SELECT repair_id,version,from_phase,to_phase,recorded_at FROM brain_readback_oracle_events WHERE repair_id IS NOT NULL
   EXCEPT ALL SELECT repair_id,version,from_phase,to_phase,recorded_at FROM brain_autonomous_repair_events)
 ) THEN RAISE EXCEPTION 'wave1-evidence-mismatch'; END IF;
END $$;
-- No CASCADE: unexpected dependencies must abort the transaction.
DROP TABLE brain_autonomous_repair_events;
CREATE VIEW brain_autonomous_repair_events AS
 SELECT repair_id,version,from_phase,to_phase,recorded_at
 FROM brain_readback_oracle_events WHERE repair_id IS NOT NULL
 WITH LOCAL CHECK OPTION;
CREATE TRIGGER wave1_no_truncate BEFORE TRUNCATE ON brain_readback_oracle_events
 FOR EACH STATEMENT EXECUTE FUNCTION brain_readback_oracle_immutable();
