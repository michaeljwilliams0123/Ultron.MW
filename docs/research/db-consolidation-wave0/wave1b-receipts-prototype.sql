-- RESEARCH ONLY; no new physical table. Original receipt types stay distinct.
LOCK TABLE brain_continuum_receipts,brain_destiny_completions IN ACCESS EXCLUSIVE MODE;
ALTER TABLE brain_continuum_receipts RENAME TO wave1_receipt_anchor;
ALTER TABLE wave1_receipt_anchor
 ALTER COLUMN receipt_id DROP NOT NULL,
 ALTER COLUMN delivery_id DROP NOT NULL,
 ALTER COLUMN source DROP NOT NULL,
 ALTER COLUMN payload_sha256 DROP NOT NULL,
 ALTER COLUMN status DROP NOT NULL,
 ALTER COLUMN status DROP DEFAULT,
 ADD COLUMN destiny_delivery_id TEXT UNIQUE REFERENCES brain_continuum_outbox(delivery_id),
 ADD COLUMN task_id TEXT CHECK(task_id ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{11,127}$'),
 ADD COLUMN source_sha TEXT CHECK(source_sha ~ '^[a-f0-9]{40}$'),
 ADD COLUMN request_sha TEXT CHECK(request_sha ~ '^[a-f0-9]{64}$'),
 ADD COLUMN receipt_sha TEXT CHECK(receipt_sha ~ '^[a-f0-9]{64}$'),
 ADD COLUMN canonical_receipt TEXT CHECK(octet_length(canonical_receipt) BETWEEN 100 AND 8000),
 ADD COLUMN signature_base64 TEXT CHECK(signature_base64 ~ '^[A-Za-z0-9+/]{86}==$'),
 ADD COLUMN github_actor TEXT CHECK(github_actor ~ '^[a-zA-Z0-9-]{1,40}$'),
 ADD COLUMN environment_fingerprint TEXT CHECK(environment_fingerprint ~ '^[a-f0-9]{64}$'),
 ADD COLUMN key_id TEXT CHECK(key_id ~ '^[-a-z0-9]{4,64}$'),
 ADD COLUMN result_sha TEXT CHECK(result_sha ~ '^[a-f0-9]{64}$'),
 ADD COLUMN destiny_status TEXT CHECK(destiny_status='signed-executor-receipt'),
 ADD CONSTRAINT wave1_receipt_kind CHECK(
 (num_nonnulls(receipt_id,delivery_id,source,payload_sha256,status)=5
  AND num_nonnulls(destiny_delivery_id,task_id,source_sha,request_sha,receipt_sha,canonical_receipt,signature_base64,github_actor,environment_fingerprint,key_id,result_sha,destiny_status)=0)
 OR
 (num_nonnulls(receipt_id,delivery_id,source,payload_sha256,status)=0
  AND num_nonnulls(destiny_delivery_id,task_id,source_sha,request_sha,receipt_sha,canonical_receipt,signature_base64,github_actor,environment_fingerprint,key_id,result_sha,destiny_status)=12)
 );
INSERT INTO wave1_receipt_anchor(destiny_delivery_id,task_id,source_sha,request_sha,route_sha,receipt_sha,canonical_receipt,signature_base64,github_actor,environment_fingerprint,key_id,result_sha,destiny_status,created_at)
 SELECT delivery_id,task_id,source_sha,request_sha,route_sha,receipt_sha,canonical_receipt,signature_base64,github_actor,environment_fingerprint,key_id,result_sha,status,created_at FROM brain_destiny_completions;
DO $$
BEGIN
 IF EXISTS (
 (SELECT delivery_id,task_id,source_sha,request_sha,route_sha,receipt_sha,canonical_receipt,signature_base64,github_actor,environment_fingerprint,key_id,result_sha,status,created_at FROM brain_destiny_completions
 EXCEPT ALL SELECT destiny_delivery_id,task_id,source_sha,request_sha,route_sha,receipt_sha,canonical_receipt,signature_base64,github_actor,environment_fingerprint,key_id,result_sha,destiny_status,created_at FROM wave1_receipt_anchor WHERE destiny_delivery_id IS NOT NULL)
 UNION ALL
 (SELECT destiny_delivery_id,task_id,source_sha,request_sha,route_sha,receipt_sha,canonical_receipt,signature_base64,github_actor,environment_fingerprint,key_id,result_sha,destiny_status,created_at FROM wave1_receipt_anchor WHERE destiny_delivery_id IS NOT NULL
 EXCEPT ALL SELECT delivery_id,task_id,source_sha,request_sha,route_sha,receipt_sha,canonical_receipt,signature_base64,github_actor,environment_fingerprint,key_id,result_sha,status,created_at FROM brain_destiny_completions)
 ) THEN RAISE EXCEPTION 'destiny-copy-mismatch'; END IF;
END $$;
DROP TABLE brain_destiny_completions;
CREATE VIEW brain_continuum_receipts AS
 SELECT id,receipt_id,delivery_id,source,payload_sha256,route_sha,status,created_at
 FROM wave1_receipt_anchor WHERE delivery_id IS NOT NULL WITH LOCAL CHECK OPTION;
ALTER VIEW brain_continuum_receipts ALTER COLUMN status SET DEFAULT 'acknowledged';
CREATE VIEW brain_destiny_completions AS
 SELECT destiny_delivery_id AS delivery_id,task_id,source_sha,request_sha,route_sha,receipt_sha,canonical_receipt,signature_base64,github_actor,environment_fingerprint,key_id,result_sha,destiny_status AS status,created_at
 FROM wave1_receipt_anchor WHERE destiny_delivery_id IS NOT NULL WITH LOCAL CHECK OPTION;
ALTER VIEW brain_destiny_completions ALTER COLUMN status SET DEFAULT 'signed-executor-receipt';
CREATE TRIGGER wave1_receipt_no_truncate BEFORE TRUNCATE ON wave1_receipt_anchor
 FOR EACH STATEMENT EXECUTE FUNCTION continuum_receipts_immutable();
