-- 0060: isolated #629 admin sandbox admission and durable attempt records.
-- Does not enroll credentials, issue grants, verify assertions, or enable routes.
-- Preserve every existing 0046 resource scope; add one operation/target only.
DO $$
DECLARE old_name text;
BEGIN
 -- Use project-scoped SQL metadata: Hatchable rejects direct system catalogs.
 IF NOT EXISTS (
   SELECT 1 FROM information_schema.table_constraints
   WHERE table_schema=current_schema()
     AND table_name='brain_admin_passkey_stepup_challenges'
     AND constraint_type='CHECK'
     AND constraint_name='brain_admin_stepup_resource_scope_v2'
 ) THEN
   SELECT tc.constraint_name INTO STRICT old_name
   FROM information_schema.table_constraints tc
   JOIN information_schema.constraint_column_usage ccu
     ON ccu.constraint_catalog=tc.constraint_catalog
    AND ccu.constraint_schema=tc.constraint_schema
    AND ccu.constraint_name=tc.constraint_name
    AND ccu.table_schema=tc.table_schema
    AND ccu.table_name=tc.table_name
   WHERE tc.table_schema=current_schema()
     AND tc.table_name='brain_admin_passkey_stepup_challenges'
     AND tc.constraint_type='CHECK'
   GROUP BY tc.constraint_name
   HAVING count(*) FILTER (WHERE ccu.column_name='operation')>0
      AND count(*) FILTER (WHERE ccu.column_name='resource')>0;
   EXECUTE format('ALTER TABLE brain_admin_passkey_stepup_challenges DROP CONSTRAINT %I',old_name);
   ALTER TABLE brain_admin_passkey_stepup_challenges ADD CONSTRAINT brain_admin_stepup_resource_scope_v2 CHECK (
     (operation IN ('actions.dispatch','actions.rerun_failed','actions.cancel',
       'actions.enable','actions.disable','repository.settings.update','webhooks.ping')
      AND resource ~ '^ultron:github:michaeljwilliams0123/Ultron[.]MW:sha256:[a-f0-9]{64}$')
     OR (operation='repository.settings.update'
      AND resource ~ '^ultron:github:michaeljwilliams0123/Ultron[.]MW-Admin-Sandbox:sha256:[a-f0-9]{64}$'
      AND policy_sha='b0142d77afb574aa567c885d973341f5ab34d146897f9b4bf25dcbf837bc8134')
     OR (operation='vault.custody.access' AND resource ~ '^owner-vault:sha256:[a-f0-9]{64}$')
     OR (operation='signed.event.emit' AND resource ~ '^signed-event:sha256:[a-f0-9]{64}$')
   );
 END IF;
END $$;

CREATE TABLE IF NOT EXISTS brain_admin_sandbox_attempts(
 idempotency_key TEXT PRIMARY KEY CHECK(idempotency_key ~ '^admin:[a-z0-9][a-z0-9-]{7,90}$'),
 plan_digest TEXT NOT NULL CHECK(plan_digest ~ '^[a-f0-9]{64}$'),
 grant_id TEXT NOT NULL UNIQUE REFERENCES brain_authority_grants(grant_id) ON DELETE RESTRICT,
 installation_id BIGINT NOT NULL CHECK(installation_id>0),
 expected_value BOOLEAN NOT NULL,
 state TEXT NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','verified','reconcile-required','reconciled-verified','aborted-before-dispatch')),
 dispatch_status INTEGER CHECK(dispatch_status BETWEEN 200 AND 599),
 dispatch_claimed_at TIMESTAMPTZ,
 reconciled_at TIMESTAMPTZ,
 reconcile_evidence_digest TEXT CHECK(reconcile_evidence_digest ~ '^[a-f0-9]{64}$'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 finished_at TIMESTAMPTZ,
 CHECK ((state='reserved')=(finished_at IS NULL)),
 CHECK (state NOT IN ('reserved','aborted-before-dispatch') OR dispatch_status IS NULL),
 CHECK (state<>'aborted-before-dispatch' OR dispatch_claimed_at IS NULL),
 CHECK (state<>'verified' OR (dispatch_claimed_at IS NOT NULL AND dispatch_status IS NOT NULL AND dispatch_status BETWEEN 200 AND 299)),
 CHECK ((state='reconciled-verified')=(reconciled_at IS NOT NULL AND reconcile_evidence_digest IS NOT NULL))
);
-- This ledger covers exactly one repository setting. Uncertain outcomes keep
-- occupying the slot. Verified completion or a recorded abort before the
-- executor invokes the provider write frees it; the used grant stays consumed.
CREATE UNIQUE INDEX IF NOT EXISTS brain_admin_sandbox_one_unresolved
 ON brain_admin_sandbox_attempts ((TRUE))
 WHERE state IN ('reserved','reconcile-required');

CREATE OR REPLACE FUNCTION brain_admin_sandbox_attempt_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'admin-sandbox-attempt-immutable'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'reserved' OR NEW.dispatch_claimed_at IS NOT NULL OR
   NEW.reconciled_at IS NOT NULL OR NEW.reconcile_evidence_digest IS NOT NULL OR NOT EXISTS(
   SELECT 1 FROM brain_admin_passkey_stepup_challenges ch JOIN brain_authority_grants g
   ON g.grant_id=ch.owner_grant_id
   WHERE ch.owner_grant_id=NEW.grant_id AND g.objective_id=NEW.idempotency_key
    AND ch.operation='repository.settings.update'
    AND ch.resource='ultron:github:michaeljwilliams0123/Ultron.MW-Admin-Sandbox:sha256:'||NEW.plan_digest
    AND ch.policy_sha='b0142d77afb574aa567c885d973341f5ab34d146897f9b4bf25dcbf837bc8134'
    AND ch.verified_at IS NOT NULL AND ch.consumed_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'admin-sandbox-reservation-unbound'; END IF;
 ELSE
  IF NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR
   NEW.plan_digest IS DISTINCT FROM OLD.plan_digest OR
   NEW.grant_id IS DISTINCT FROM OLD.grant_id OR
   NEW.installation_id IS DISTINCT FROM OLD.installation_id OR
   NEW.expected_value IS DISTINCT FROM OLD.expected_value OR
   NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN RAISE EXCEPTION 'admin-sandbox-attempt-immutable'; END IF;
  IF OLD.state='reserved' THEN
   IF NEW.state='reserved' THEN
    IF OLD.dispatch_claimed_at IS NOT NULL OR NEW.dispatch_claimed_at IS NULL OR
     NEW.reconciled_at IS NOT NULL OR NEW.reconcile_evidence_digest IS NOT NULL
    THEN RAISE EXCEPTION 'admin-sandbox-dispatch-already-claimed'; END IF;
   ELSE
    IF NEW.dispatch_claimed_at IS DISTINCT FROM OLD.dispatch_claimed_at THEN
     RAISE EXCEPTION 'admin-sandbox-attempt-immutable';
    END IF;
    IF NEW.state='reconciled-verified' THEN
     RAISE EXCEPTION 'admin-sandbox-attempt-immutable';
    END IF;
   END IF;
  ELSIF OLD.state='reconcile-required' THEN
   IF NEW.state<>'reconciled-verified' OR
    NEW.dispatch_status IS DISTINCT FROM OLD.dispatch_status OR
    NEW.dispatch_claimed_at IS DISTINCT FROM OLD.dispatch_claimed_at OR
    NEW.reconciled_at IS NULL OR NEW.reconcile_evidence_digest IS NULL OR
    OLD.dispatch_claimed_at IS NULL OR OLD.dispatch_status IS NULL OR OLD.dispatch_status NOT BETWEEN 200 AND 299 OR
    NEW.finished_at IS DISTINCT FROM OLD.finished_at OR NOT EXISTS(
     SELECT 1 FROM brain_admin_sandbox_reconciliations r
     WHERE r.idempotency_key=OLD.idempotency_key AND r.plan_digest=OLD.plan_digest
      AND r.grant_id=OLD.grant_id AND r.installation_id=OLD.installation_id
      AND r.expected_value=OLD.expected_value AND r.observed_value=NOT OLD.expected_value
      AND r.outcome='reconciled-verified' AND r.evidence_digest=NEW.reconcile_evidence_digest
      AND r.observed_at>=date_trunc('milliseconds',OLD.finished_at)
    ) THEN RAISE EXCEPTION 'admin-sandbox-attempt-immutable-or-evidence-missing'; END IF;
  ELSE
   RAISE EXCEPTION 'admin-sandbox-attempt-immutable';
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS brain_admin_sandbox_attempt_guard_trg ON brain_admin_sandbox_attempts;
CREATE TRIGGER brain_admin_sandbox_attempt_guard_trg
 BEFORE INSERT OR UPDATE OR DELETE ON brain_admin_sandbox_attempts
 FOR EACH ROW EXECUTE FUNCTION brain_admin_sandbox_attempt_guard();

-- Reservation is one transaction: consume the independently verified
-- exact-operation challenge and insert its unique attempt, or neither.
-- No SECURITY DEFINER or credential enrollment. Lock policy and credential
-- rows while admitting. A lost acknowledgment leaves a non-replayable claim.
CREATE OR REPLACE FUNCTION brain_reserve_admin_sandbox(
 p_key TEXT,p_digest TEXT,p_grant TEXT,p_installation BIGINT,p_expected BOOLEAN
) RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $$
DECLARE selected_challenge TEXT;
BEGIN
 -- Serialize admission before any challenge is consumed. The durable
 -- unique index is an independent backstop for competing transactions.
 LOCK TABLE brain_admin_sandbox_attempts IN SHARE ROW EXCLUSIVE MODE;
 IF EXISTS(SELECT 1 FROM brain_admin_sandbox_attempts
           WHERE state IN ('reserved','reconcile-required')) THEN RETURN NULL; END IF;
 SELECT ch.challenge_id INTO selected_challenge
 FROM brain_admin_passkey_stepup_challenges ch
 JOIN brain_authority_grants g ON g.grant_id=ch.owner_grant_id
 JOIN brain_owner_passkeys k ON k.credential_id=ch.credential_id
 JOIN brain_admin_passkey_capabilities cap ON cap.credential_id=k.credential_id
 JOIN brain_owner_autonomy_profile a ON a.id=1
 JOIN brain_runtime_control c ON c.id=1
 WHERE ch.owner_grant_id=p_grant AND g.objective_id=p_key
  AND ch.operation='repository.settings.update'
  AND ch.resource='ultron:github:michaeljwilliams0123/Ultron.MW-Admin-Sandbox:sha256:'||p_digest
  AND ch.policy_sha='b0142d77afb574aa567c885d973341f5ab34d146897f9b4bf25dcbf837bc8134'
  AND g.actor=ch.actor AND g.operation=ch.operation AND g.resource=ch.resource
  AND g.policy_sha=ch.policy_sha AND g.expires_at>clock_timestamp()
  AND ch.verified_at IS NOT NULL AND ch.consumed_at IS NULL
  AND ch.expires_at>clock_timestamp() AND k.revoked_at IS NULL
  AND cap.allow_admin_executor AND cap.approved_until>clock_timestamp()
  AND a.owner='michaeljwilliams0123' AND a.preset='release' AND a.max_paid_cents=0
  AND ch.profile_version=a.version AND ch.stop_version=c.version AND NOT c.paused
 FOR UPDATE OF ch FOR SHARE OF g,k,cap,a,c;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM brain_admin_sandbox_attempts WHERE idempotency_key=p_key) THEN
  RETURN NULL;
 END IF;
 UPDATE brain_admin_passkey_stepup_challenges SET consumed_at=clock_timestamp()
  WHERE challenge_id=selected_challenge AND consumed_at IS NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;
 INSERT INTO brain_admin_sandbox_attempts(idempotency_key,plan_digest,grant_id,installation_id,expected_value)
 VALUES(p_key,p_digest,p_grant,p_installation,p_expected);
 RETURN p_key;
END $$;


CREATE TABLE IF NOT EXISTS brain_admin_sandbox_reconciliations(
 reconciliation_id TEXT PRIMARY KEY CHECK(reconciliation_id ~ '^reconcile:[a-f0-9-]{36}$'),
 idempotency_key TEXT NOT NULL REFERENCES brain_admin_sandbox_attempts(idempotency_key) ON DELETE RESTRICT,
 plan_digest TEXT NOT NULL CHECK(plan_digest ~ '^[a-f0-9]{64}$'),
 grant_id TEXT NOT NULL REFERENCES brain_authority_grants(grant_id) ON DELETE RESTRICT,
 installation_id BIGINT NOT NULL CHECK(installation_id>0),
 expected_value BOOLEAN NOT NULL,
 observed_value BOOLEAN NOT NULL,
 target_value BOOLEAN NOT NULL CHECK(target_value<>expected_value),
 outcome TEXT NOT NULL CHECK(outcome IN ('reconciled-verified','held-negative-readback','held-unattributed-readback')),
 evidence_digest TEXT NOT NULL CHECK(evidence_digest ~ '^[a-f0-9]{64}$'),
 observed_at TIMESTAMPTZ NOT NULL,
 reconciled_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS brain_admin_sandbox_one_terminal_reconcile
 ON brain_admin_sandbox_reconciliations (idempotency_key)
 WHERE outcome='reconciled-verified';

CREATE OR REPLACE FUNCTION brain_admin_sandbox_reconcile_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'admin-sandbox-reconciliation-immutable';
END $$;
DROP TRIGGER IF EXISTS brain_admin_sandbox_reconcile_guard_trg ON brain_admin_sandbox_reconciliations;
CREATE TRIGGER brain_admin_sandbox_reconcile_guard_trg
 BEFORE UPDATE OR DELETE ON brain_admin_sandbox_reconciliations
 FOR EACH ROW EXECUTE FUNCTION brain_admin_sandbox_reconcile_guard();

-- Terminal reconciliation is atomic and serialized. Negative provider reads
-- persist durable evidence but never clear an unresolved execution slot.
CREATE OR REPLACE FUNCTION brain_reconcile_admin_sandbox(
 p_reconciliation_id TEXT,
 p_key TEXT,
 p_digest TEXT,
 p_grant TEXT,
 p_installation BIGINT,
 p_expected BOOLEAN,
 p_observed BOOLEAN,
 p_evidence_digest TEXT,
 p_observed_at TIMESTAMPTZ
) RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $$
DECLARE
 v_expected BOOLEAN;
 v_finished_at TIMESTAMPTZ;
 v_status INTEGER;
 v_outcome TEXT;
BEGIN
 LOCK TABLE brain_admin_sandbox_attempts IN SHARE ROW EXCLUSIVE MODE;
 SELECT t.expected_value,t.finished_at,t.dispatch_status
 INTO v_expected,v_finished_at,v_status
 FROM brain_admin_sandbox_attempts t
 JOIN brain_admin_passkey_stepup_challenges ch ON ch.owner_grant_id=t.grant_id
 JOIN brain_authority_grants g ON g.grant_id=ch.owner_grant_id
 JOIN brain_owner_passkeys k ON k.credential_id=ch.credential_id
 JOIN brain_admin_passkey_capabilities cap ON cap.credential_id=k.credential_id
 JOIN brain_owner_autonomy_profile a ON a.id=1
 JOIN brain_runtime_control c ON c.id=1
 WHERE t.idempotency_key=p_key AND t.plan_digest=p_digest
  AND t.grant_id=p_grant AND t.installation_id=p_installation
  AND t.expected_value=p_expected
  AND t.state='reconcile-required' AND t.dispatch_claimed_at IS NOT NULL
  AND ch.owner_grant_id=p_grant AND g.objective_id=p_key
  AND ch.operation='repository.settings.update'
  AND ch.resource='ultron:github:michaeljwilliams0123/Ultron.MW-Admin-Sandbox:sha256:'||p_digest
  AND ch.policy_sha='b0142d77afb574aa567c885d973341f5ab34d146897f9b4bf25dcbf837bc8134'
  AND g.actor=ch.actor AND g.operation=ch.operation AND g.resource=ch.resource
  AND g.policy_sha=ch.policy_sha
  AND ch.verified_at IS NOT NULL AND ch.consumed_at IS NOT NULL
  AND k.revoked_at IS NULL
  AND cap.allow_admin_executor AND cap.approved_until>clock_timestamp()
  AND a.owner='michaeljwilliams0123' AND a.preset='release' AND a.max_paid_cents=0
  AND ch.profile_version=a.version AND ch.stop_version=c.version AND NOT c.paused
 FOR UPDATE OF t FOR SHARE OF ch,g,k,cap,a,c;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_observed_at IS NULL OR
  p_observed_at < date_trunc('milliseconds',v_finished_at) OR
  p_observed_at < clock_timestamp() - interval '60 seconds' OR
  p_observed_at > clock_timestamp() + interval '5 seconds'
 THEN RETURN NULL; END IF;
 -- A GET alone cannot attribute an uncertain mutation. Only a durably
 -- acknowledged successful dispatch that has finished may be resolved here.
 v_outcome:=CASE WHEN p_observed=v_expected THEN 'held-negative-readback'
  WHEN v_status BETWEEN 200 AND 299 THEN 'reconciled-verified'
  ELSE 'held-unattributed-readback' END;
 INSERT INTO brain_admin_sandbox_reconciliations(
  reconciliation_id,idempotency_key,plan_digest,grant_id,installation_id,
  expected_value,observed_value,target_value,outcome,evidence_digest,observed_at
 ) VALUES(
  p_reconciliation_id,p_key,p_digest,p_grant,p_installation,
  v_expected,p_observed,NOT v_expected,v_outcome,p_evidence_digest,p_observed_at
 );
 IF v_outcome='reconciled-verified' THEN
  UPDATE brain_admin_sandbox_attempts
   SET state='reconciled-verified',reconciled_at=clock_timestamp(),
    reconcile_evidence_digest=p_evidence_digest
   WHERE idempotency_key=p_key;
 END IF;
 RETURN v_outcome;
END $$;
