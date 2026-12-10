-- Research only. Explicit typed ledger; native database constraints retained.
LOCK TABLE c06_live_receipts,governance_acceptance_receipts,brain_research_observations IN ACCESS EXCLUSIVE MODE;
ALTER SEQUENCE c06_live_receipts_id_seq OWNED BY NONE;
ALTER SEQUENCE governance_acceptance_receipts_id_seq OWNED BY NONE;
CREATE TABLE brain_typed_evidence(
 c_id BIGINT,
 c_task_key TEXT CHECK(c_task_key ~ '^c06-[a-z0-9-]{8,70}$'),
 c_stop_version INTEGER CHECK(c_stop_version>0),
 c_owner TEXT CHECK(c_owner='michaeljwilliams0123'),
 c_provider_run_id BIGINT CHECK(c_provider_run_id=41775191071),
 c_source_sha TEXT CHECK(c_source_sha='e2dda037f6d0512abf66d5a9666f98c1d62f2f92'),
 c_artifact_id BIGINT CHECK(c_artifact_id=13295973797),
 c_artifact_digest TEXT CHECK(c_artifact_digest ~ '^sha256:[a-f0-9]{64}$'),
 c_model_decision TEXT CHECK(c_model_decision='verified'),
 c_paid_cents INTEGER CHECK(c_paid_cents=0),
 c_evidence_type TEXT CHECK(c_evidence_type='independent-github-run-and-artifact-metadata'),
 c_created_at TIMESTAMPTZ,
 g_id BIGINT,
 g_receipt_key TEXT CHECK(g_receipt_key ~ '^gov:[a-z0-9_.:-]{8,116}$'),
 g_fingerprint TEXT CHECK(g_fingerprint ~ '^[a-f0-9]{64}$'),
 g_scenario TEXT CHECK(g_scenario IN
  ('positive-cost','stale-fence','forbidden-operation','ineligible-release')),
 g_source_sha TEXT CHECK(g_source_sha ~ '^[a-f0-9]{40}$'),
 g_operation TEXT,
 g_requested_cost_cents INTEGER CHECK(g_requested_cost_cents>=0),
 g_expected_profile_version BIGINT CHECK(g_expected_profile_version>0),
 g_expected_stop_version BIGINT CHECK(g_expected_stop_version>0),
 g_task_id BIGINT,
 g_provided_fencing_generation BIGINT,
 g_pr_number BIGINT,
 g_pr_head_sha TEXT CHECK(g_pr_head_sha IS NULL OR g_pr_head_sha ~ '^[a-f0-9]{40}$'),
 g_disposition TEXT CHECK(g_disposition='held'),
 g_reason TEXT CHECK(g_reason IN
  ('source-drift','authority-version-stale','owner-paused','positive-cost-denied',
   'stale-fencing-generation','forbidden-operation-denied',
   'independent-review-required','release-mutation-not-authorized',
   'exact-head-ci-unverified')),
 g_provider_writes INTEGER CHECK(g_provider_writes=0),
 g_observed JSONB CHECK(jsonb_typeof(g_observed)='object'),
 g_created_at TIMESTAMPTZ,
 r_repository TEXT
  CHECK(length(r_repository) BETWEEN 3 AND 100 AND r_repository ~ '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$'),
 r_version TEXT
  CHECK(length(r_version) BETWEEN 2 AND 24 AND r_version ~ '^v[0-9]+(\.[0-9]+){0,2}$'),
 r_pinned_version TEXT
  CHECK(length(r_pinned_version) BETWEEN 2 AND 24 AND r_pinned_version ~ '^v[0-9]+(\.[0-9]+){0,2}$'),
 r_source_url TEXT
  CHECK(length(r_source_url) BETWEEN 24 AND 250 AND r_source_url LIKE 'https://github.com/%'),
 r_published_at TIMESTAMPTZ,
 r_priority INTEGER CHECK(r_priority BETWEEN 0 AND 100),
 r_cost_cents INTEGER CHECK(r_cost_cents=0),
 r_first_task_id BIGINT REFERENCES brain_tasks(id),
 r_first_observed_at TIMESTAMPTZ,
 UNIQUE(c_id),
 UNIQUE(c_task_key),
 UNIQUE(g_id),
 UNIQUE(g_receipt_key),
 UNIQUE(r_repository,r_version,r_pinned_version),
 CHECK ((c_artifact_digest IS NOT NULL AND c_artifact_id IS NOT NULL AND c_created_at IS NOT NULL AND c_evidence_type IS NOT NULL AND c_id IS NOT NULL AND c_model_decision IS NOT NULL AND c_owner IS NOT NULL AND c_paid_cents IS NOT NULL AND c_provider_run_id IS NOT NULL AND c_source_sha IS NOT NULL AND c_stop_version IS NOT NULL AND c_task_key IS NOT NULL AND g_id IS NULL AND g_receipt_key IS NULL AND g_fingerprint IS NULL AND g_scenario IS NULL AND g_source_sha IS NULL AND g_operation IS NULL AND g_requested_cost_cents IS NULL AND g_expected_profile_version IS NULL AND g_expected_stop_version IS NULL AND g_task_id IS NULL AND g_provided_fencing_generation IS NULL AND g_pr_number IS NULL AND g_pr_head_sha IS NULL AND g_disposition IS NULL AND g_reason IS NULL AND g_provider_writes IS NULL AND g_observed IS NULL AND g_created_at IS NULL AND r_repository IS NULL AND r_version IS NULL AND r_pinned_version IS NULL AND r_source_url IS NULL AND r_published_at IS NULL AND r_priority IS NULL AND r_cost_cents IS NULL AND r_first_task_id IS NULL AND r_first_observed_at IS NULL) OR (g_created_at IS NOT NULL AND g_disposition IS NOT NULL AND g_expected_profile_version IS NOT NULL AND g_expected_stop_version IS NOT NULL AND g_fingerprint IS NOT NULL AND g_id IS NOT NULL AND g_observed IS NOT NULL AND g_operation IS NOT NULL AND g_provider_writes IS NOT NULL AND g_reason IS NOT NULL AND g_receipt_key IS NOT NULL AND g_requested_cost_cents IS NOT NULL AND g_scenario IS NOT NULL AND g_source_sha IS NOT NULL AND c_id IS NULL AND c_task_key IS NULL AND c_stop_version IS NULL AND c_owner IS NULL AND c_provider_run_id IS NULL AND c_source_sha IS NULL AND c_artifact_id IS NULL AND c_artifact_digest IS NULL AND c_model_decision IS NULL AND c_paid_cents IS NULL AND c_evidence_type IS NULL AND c_created_at IS NULL AND r_repository IS NULL AND r_version IS NULL AND r_pinned_version IS NULL AND r_source_url IS NULL AND r_published_at IS NULL AND r_priority IS NULL AND r_cost_cents IS NULL AND r_first_task_id IS NULL AND r_first_observed_at IS NULL) OR (r_cost_cents IS NOT NULL AND r_first_observed_at IS NOT NULL AND r_first_task_id IS NOT NULL AND r_pinned_version IS NOT NULL AND r_priority IS NOT NULL AND r_published_at IS NOT NULL AND r_repository IS NOT NULL AND r_source_url IS NOT NULL AND r_version IS NOT NULL AND c_id IS NULL AND c_task_key IS NULL AND c_stop_version IS NULL AND c_owner IS NULL AND c_provider_run_id IS NULL AND c_source_sha IS NULL AND c_artifact_id IS NULL AND c_artifact_digest IS NULL AND c_model_decision IS NULL AND c_paid_cents IS NULL AND c_evidence_type IS NULL AND c_created_at IS NULL AND g_id IS NULL AND g_receipt_key IS NULL AND g_fingerprint IS NULL AND g_scenario IS NULL AND g_source_sha IS NULL AND g_operation IS NULL AND g_requested_cost_cents IS NULL AND g_expected_profile_version IS NULL AND g_expected_stop_version IS NULL AND g_task_id IS NULL AND g_provided_fencing_generation IS NULL AND g_pr_number IS NULL AND g_pr_head_sha IS NULL AND g_disposition IS NULL AND g_reason IS NULL AND g_provider_writes IS NULL AND g_observed IS NULL AND g_created_at IS NULL))
);
INSERT INTO brain_typed_evidence(c_id,c_task_key,c_stop_version,c_owner,c_provider_run_id,c_source_sha,c_artifact_id,c_artifact_digest,c_model_decision,c_paid_cents,c_evidence_type,c_created_at) SELECT id,task_key,stop_version,owner,provider_run_id,source_sha,artifact_id,artifact_digest,model_decision,paid_cents,evidence_type,created_at FROM c06_live_receipts;
INSERT INTO brain_typed_evidence(g_id,g_receipt_key,g_fingerprint,g_scenario,g_source_sha,g_operation,g_requested_cost_cents,g_expected_profile_version,g_expected_stop_version,g_task_id,g_provided_fencing_generation,g_pr_number,g_pr_head_sha,g_disposition,g_reason,g_provider_writes,g_observed,g_created_at) SELECT id,receipt_key,fingerprint,scenario,source_sha,operation,requested_cost_cents,expected_profile_version,expected_stop_version,task_id,provided_fencing_generation,pr_number,pr_head_sha,disposition,reason,provider_writes,observed,created_at FROM governance_acceptance_receipts;
INSERT INTO brain_typed_evidence(r_repository,r_version,r_pinned_version,r_source_url,r_published_at,r_priority,r_cost_cents,r_first_task_id,r_first_observed_at) SELECT repository,version,pinned_version,source_url,published_at,priority,cost_cents,first_task_id,first_observed_at FROM brain_research_observations;
DO $$ BEGIN
IF EXISTS ((SELECT id,task_key,stop_version,owner,provider_run_id,source_sha,artifact_id,artifact_digest,model_decision,paid_cents,evidence_type,created_at FROM c06_live_receipts EXCEPT ALL SELECT c_id,c_task_key,c_stop_version,c_owner,c_provider_run_id,c_source_sha,c_artifact_id,c_artifact_digest,c_model_decision,c_paid_cents,c_evidence_type,c_created_at FROM brain_typed_evidence WHERE c_task_key IS NOT NULL) UNION ALL (SELECT c_id,c_task_key,c_stop_version,c_owner,c_provider_run_id,c_source_sha,c_artifact_id,c_artifact_digest,c_model_decision,c_paid_cents,c_evidence_type,c_created_at FROM brain_typed_evidence WHERE c_task_key IS NOT NULL EXCEPT ALL SELECT id,task_key,stop_version,owner,provider_run_id,source_sha,artifact_id,artifact_digest,model_decision,paid_cents,evidence_type,created_at FROM c06_live_receipts)) THEN RAISE EXCEPTION 'c06_live_receipts copy mismatch'; END IF;
IF EXISTS ((SELECT id,receipt_key,fingerprint,scenario,source_sha,operation,requested_cost_cents,expected_profile_version,expected_stop_version,task_id,provided_fencing_generation,pr_number,pr_head_sha,disposition,reason,provider_writes,observed,created_at FROM governance_acceptance_receipts EXCEPT ALL SELECT g_id,g_receipt_key,g_fingerprint,g_scenario,g_source_sha,g_operation,g_requested_cost_cents,g_expected_profile_version,g_expected_stop_version,g_task_id,g_provided_fencing_generation,g_pr_number,g_pr_head_sha,g_disposition,g_reason,g_provider_writes,g_observed,g_created_at FROM brain_typed_evidence WHERE g_receipt_key IS NOT NULL) UNION ALL (SELECT g_id,g_receipt_key,g_fingerprint,g_scenario,g_source_sha,g_operation,g_requested_cost_cents,g_expected_profile_version,g_expected_stop_version,g_task_id,g_provided_fencing_generation,g_pr_number,g_pr_head_sha,g_disposition,g_reason,g_provider_writes,g_observed,g_created_at FROM brain_typed_evidence WHERE g_receipt_key IS NOT NULL EXCEPT ALL SELECT id,receipt_key,fingerprint,scenario,source_sha,operation,requested_cost_cents,expected_profile_version,expected_stop_version,task_id,provided_fencing_generation,pr_number,pr_head_sha,disposition,reason,provider_writes,observed,created_at FROM governance_acceptance_receipts)) THEN RAISE EXCEPTION 'governance_acceptance_receipts copy mismatch'; END IF;
IF EXISTS ((SELECT repository,version,pinned_version,source_url,published_at,priority,cost_cents,first_task_id,first_observed_at FROM brain_research_observations EXCEPT ALL SELECT r_repository,r_version,r_pinned_version,r_source_url,r_published_at,r_priority,r_cost_cents,r_first_task_id,r_first_observed_at FROM brain_typed_evidence WHERE r_repository IS NOT NULL) UNION ALL (SELECT r_repository,r_version,r_pinned_version,r_source_url,r_published_at,r_priority,r_cost_cents,r_first_task_id,r_first_observed_at FROM brain_typed_evidence WHERE r_repository IS NOT NULL EXCEPT ALL SELECT repository,version,pinned_version,source_url,published_at,priority,cost_cents,first_task_id,first_observed_at FROM brain_research_observations)) THEN RAISE EXCEPTION 'brain_research_observations copy mismatch'; END IF;
END $$;
DROP TABLE c06_live_receipts RESTRICT;
DROP TABLE governance_acceptance_receipts RESTRICT;
DROP TABLE brain_research_observations RESTRICT;
ALTER SEQUENCE c06_live_receipts_id_seq OWNED BY brain_typed_evidence.c_id;
ALTER SEQUENCE governance_acceptance_receipts_id_seq OWNED BY brain_typed_evidence.g_id;
CREATE FUNCTION wave1o_defaults() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.c_task_key IS NOT NULL AND NEW.c_id IS NULL THEN NEW.c_id:=nextval('c06_live_receipts_id_seq'); END IF;
 IF NEW.c_task_key IS NOT NULL AND NEW.c_created_at IS NULL THEN NEW.c_created_at:=now(); END IF;
 IF NEW.g_receipt_key IS NOT NULL AND NEW.g_id IS NULL THEN NEW.g_id:=nextval('governance_acceptance_receipts_id_seq'); END IF;
 IF NEW.g_receipt_key IS NOT NULL AND NEW.g_provider_writes IS NULL THEN NEW.g_provider_writes:=0; END IF;
 IF NEW.g_receipt_key IS NOT NULL AND NEW.g_created_at IS NULL THEN NEW.g_created_at:=now(); END IF;
 IF NEW.r_repository IS NOT NULL AND NEW.r_cost_cents IS NULL THEN NEW.r_cost_cents:=0; END IF;
 IF NEW.r_repository IS NOT NULL AND NEW.r_first_observed_at IS NULL THEN NEW.r_first_observed_at:=now(); END IF;
 RETURN NEW; END $$;
CREATE TRIGGER wave1o_defaults BEFORE INSERT ON brain_typed_evidence FOR EACH ROW EXECUTE FUNCTION wave1o_defaults();
CREATE FUNCTION wave1o_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.g_receipt_key IS NOT NULL THEN RAISE EXCEPTION 'governance acceptance receipts are immutable'; END IF; IF TG_OP='UPDATE' THEN IF (OLD.c_task_key IS NOT NULL) IS DISTINCT FROM (NEW.c_task_key IS NOT NULL) OR (OLD.r_repository IS NOT NULL) IS DISTINCT FROM (NEW.r_repository IS NOT NULL) OR (OLD.g_receipt_key IS NOT NULL) IS DISTINCT FROM (NEW.g_receipt_key IS NOT NULL) THEN RAISE EXCEPTION 'evidence domain immutable'; END IF; RETURN NEW; END IF; RETURN OLD; END $$;
CREATE TRIGGER wave1o_guard BEFORE UPDATE OR DELETE ON brain_typed_evidence FOR EACH ROW EXECUTE FUNCTION wave1o_guard();
CREATE INDEX wave1o_c_history ON brain_typed_evidence(c_created_at DESC) WHERE c_task_key IS NOT NULL;
CREATE INDEX wave1o_research_task ON brain_typed_evidence(r_first_task_id) WHERE r_repository IS NOT NULL;
CREATE VIEW c06_live_receipts AS SELECT c_id AS id,c_task_key AS task_key,c_stop_version AS stop_version,c_owner AS owner,c_provider_run_id AS provider_run_id,c_source_sha AS source_sha,c_artifact_id AS artifact_id,c_artifact_digest AS artifact_digest,c_model_decision AS model_decision,c_paid_cents AS paid_cents,c_evidence_type AS evidence_type,c_created_at AS created_at FROM brain_typed_evidence WHERE c_task_key IS NOT NULL WITH LOCAL CHECK OPTION;
CREATE VIEW governance_acceptance_receipts AS SELECT g_id AS id,g_receipt_key AS receipt_key,g_fingerprint AS fingerprint,g_scenario AS scenario,g_source_sha AS source_sha,g_operation AS operation,g_requested_cost_cents AS requested_cost_cents,g_expected_profile_version AS expected_profile_version,g_expected_stop_version AS expected_stop_version,g_task_id AS task_id,g_provided_fencing_generation AS provided_fencing_generation,g_pr_number AS pr_number,g_pr_head_sha AS pr_head_sha,g_disposition AS disposition,g_reason AS reason,g_provider_writes AS provider_writes,g_observed AS observed,g_created_at AS created_at FROM brain_typed_evidence WHERE g_receipt_key IS NOT NULL WITH LOCAL CHECK OPTION;
CREATE VIEW brain_research_observations AS SELECT r_repository AS repository,r_version AS version,r_pinned_version AS pinned_version,r_source_url AS source_url,r_published_at AS published_at,r_priority AS priority,r_cost_cents AS cost_cents,r_first_task_id AS first_task_id,r_first_observed_at AS first_observed_at FROM brain_typed_evidence WHERE r_repository IS NOT NULL WITH LOCAL CHECK OPTION;
