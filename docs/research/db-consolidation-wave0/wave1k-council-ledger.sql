-- Prototype only; execute as one transaction on a disposable DB.
LOCK TABLE brain_council_memory_entries,brain_council_scorecard_rows IN ACCESS EXCLUSIVE MODE;
ALTER SEQUENCE brain_council_memory_entries_id_seq OWNED BY NONE;
ALTER SEQUENCE brain_council_scorecard_rows_id_seq OWNED BY NONE;
CREATE TABLE brain_council_ledger (
 domain TEXT GENERATED ALWAYS AS (CASE WHEN entry_key IS NOT NULL THEN 'entry' ELSE 'scorecard' END) STORED,
 id BIGINT NOT NULL,
 entry_key TEXT UNIQUE CHECK(entry_key ~ '^[a-f0-9]{64}$'),
 member_id TEXT NOT NULL,
 written_by TEXT,
 kind TEXT CHECK(kind IN ('fact','journal','shared','outcome')),
 fact_key TEXT CHECK(fact_key IS NULL OR fact_key ~ '^[a-z][a-z0-9_.-]{1,63}$'),
 at_iso TEXT CHECK(at_iso ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$'),
 body JSONB CHECK(jsonb_typeof(body)='object' AND octet_length(body::text)<=8000),
 lane TEXT CHECK(lane IN ('agentic','generative','predictive','self-improvement','reasoning','reliability','governance','continuity')),
 attempts INTEGER CHECK(attempts>=0),
 successes INTEGER CHECK(successes>=0 AND successes<=attempts),
 rate NUMERIC(5,4) CHECK(rate>0 AND rate<1),
 snapshot_sha256 TEXT REFERENCES brain_council_memory_snapshots(sha256) ON DELETE RESTRICT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(domain,id),
 UNIQUE(snapshot_sha256,member_id,lane),
 CHECK (
 (domain='entry' AND entry_key IS NOT NULL AND written_by IS NOT NULL AND kind IS NOT NULL AND at_iso IS NOT NULL AND body IS NOT NULL
 AND lane IS NULL AND attempts IS NULL AND successes IS NULL AND rate IS NULL AND snapshot_sha256 IS NULL
 AND member_id IN ('ultron-core','ultron-builder','ultron-skeptic','ultron-steward','ultron-predictor','ultron-generator','ultron-sentinel','ultron-companion')
 AND ((kind='fact')=(fact_key IS NOT NULL))
 AND (written_by=member_id OR (kind='outcome' AND written_by='ultron-core'))
 AND (kind<>'outcome' OR written_by='ultron-core')
 AND (kind<>'shared' OR (body->>'by'=member_id) IS TRUE))
 OR (domain='scorecard' AND entry_key IS NULL AND written_by IS NULL AND kind IS NULL AND fact_key IS NULL AND at_iso IS NULL AND body IS NULL
 AND lane IS NOT NULL AND attempts IS NOT NULL AND successes IS NOT NULL AND rate IS NOT NULL AND snapshot_sha256 IS NOT NULL))
);
CREATE INDEX wave1k_by_member ON brain_council_ledger(member_id,kind,id) WHERE domain='entry';
INSERT INTO brain_council_ledger(id,entry_key,member_id,written_by,kind,fact_key,at_iso,body,created_at)
 SELECT id,entry_key,member_id,written_by,kind,fact_key,at_iso,body,created_at FROM brain_council_memory_entries;
INSERT INTO brain_council_ledger(id,member_id,lane,attempts,successes,rate,snapshot_sha256,created_at)
 SELECT id,member_id,lane,attempts,successes,rate,snapshot_sha256,created_at FROM brain_council_scorecard_rows;
DO $$
BEGIN
 IF EXISTS ((SELECT id,entry_key,member_id,written_by,kind,fact_key,at_iso,body,created_at FROM brain_council_memory_entries EXCEPT ALL SELECT id,entry_key,member_id,written_by,kind,fact_key,at_iso,body,created_at FROM brain_council_ledger WHERE domain='entry')
 UNION ALL (SELECT id,entry_key,member_id,written_by,kind,fact_key,at_iso,body,created_at FROM brain_council_ledger WHERE domain='entry' EXCEPT ALL SELECT id,entry_key,member_id,written_by,kind,fact_key,at_iso,body,created_at FROM brain_council_memory_entries))
 OR EXISTS ((SELECT id,member_id,lane,attempts,successes,rate,snapshot_sha256,created_at FROM brain_council_scorecard_rows EXCEPT ALL SELECT id,member_id,lane,attempts,successes,rate,snapshot_sha256,created_at FROM brain_council_ledger WHERE domain='scorecard')
 UNION ALL (SELECT id,member_id,lane,attempts,successes,rate,snapshot_sha256,created_at FROM brain_council_ledger WHERE domain='scorecard' EXCEPT ALL SELECT id,member_id,lane,attempts,successes,rate,snapshot_sha256,created_at FROM brain_council_scorecard_rows))
 THEN RAISE EXCEPTION 'council ledger parity mismatch'; END IF;
END $$;
DROP TABLE brain_council_memory_entries RESTRICT;
DROP TABLE brain_council_scorecard_rows RESTRICT;
CREATE TRIGGER wave1k_append_only BEFORE UPDATE OR DELETE ON brain_council_ledger FOR EACH ROW EXECUTE FUNCTION brain_council_memory_append_only();
CREATE VIEW brain_council_memory_entries AS SELECT id,entry_key,member_id,written_by,kind,fact_key,at_iso,body,created_at FROM brain_council_ledger WHERE domain='entry' WITH LOCAL CHECK OPTION;
ALTER VIEW brain_council_memory_entries ALTER COLUMN id SET DEFAULT nextval('brain_council_memory_entries_id_seq');
CREATE VIEW brain_council_scorecard_rows AS SELECT id,member_id,lane,attempts,successes,rate,snapshot_sha256,created_at FROM brain_council_ledger WHERE domain='scorecard' WITH LOCAL CHECK OPTION;
ALTER VIEW brain_council_scorecard_rows ALTER COLUMN id SET DEFAULT nextval('brain_council_scorecard_rows_id_seq');
