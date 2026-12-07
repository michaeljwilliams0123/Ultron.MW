-- 0060: isolated #629 admin sandbox admission and durable attempt records.
-- Does not enroll credentials, issue grants, verify assertions, or enable routes.
-- Preserve every existing 0046 resource scope; add one operation/target only.
DO $$
DECLARE old_name text;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint
   WHERE conrelid='brain_admin_passkey_stepup_challenges'::regclass
     AND conname='brain_admin_stepup_resource_scope_v2') THEN
   SELECT conname INTO STRICT old_name FROM pg_constraint pc
    WHERE pc.conrelid='brain_admin_passkey_stepup_challenges'::regclass AND contype='c'
      AND conkey @> ARRAY[
        (SELECT attnum FROM pg_attribute WHERE attrelid=pc.conrelid AND attname='operation'),
        (SELECT attnum FROM pg_attribute WHERE attrelid=pc.conrelid AND attname='resource')
      ]::smallint[];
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
 state TEXT NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','verified','reconcile-required','aborted-before-dispatch')),
 dispatch_status INTEGER CHECK(dispatch_status BETWEEN 200 AND 599),
 dispatch_claimed_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 finished_at TIMESTAMPTZ,
 CHECK ((state='reserved')=(finished_at IS NULL)),
 CHECK (state NOT IN ('reserved','aborted-before-dispatch') OR dispatch_status IS NULL),
 CHECK (state<>'aborted-before-dispatch' OR dispatch_claimed_at IS NULL),
 CHECK (state<>'verified' OR (dispatch_claimed_at IS NOT NULL AND dispatch_status IS NOT NULL AND dispatch_status BETWEEN 200 AND 299))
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
  IF NEW.state<>'reserved' OR NEW.dispatch_claimed_at IS NOT NULL OR NOT EXISTS(
   SELECT 1 FROM brain_admin_passkey_stepup_challenges ch JOIN brain_authority_grants g
   ON g.grant_id=ch.owner_grant_id
   WHERE ch.owner_grant_id=NEW.grant_id AND g.objective_id=NEW.idempotency_key
    AND ch.operation='repository.settings.update'
    AND ch.resource='ultron:github:michaeljwilliams0123/Ultron.MW-Admin-Sandbox:sha256:'||NEW.plan_digest
    AND ch.policy_sha='b0142d77afb574aa567c885d973341f5ab34d146897f9b4bf25dcbf837bc8134'
    AND ch.verified_at IS NOT NULL AND ch.consumed_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'admin-sandbox-reservation-unbound'; END IF;
 ELSE
  IF OLD.state<>'reserved' OR
   NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR
   NEW.plan_digest IS DISTINCT FROM OLD.plan_digest OR
   NEW.grant_id IS DISTINCT FROM OLD.grant_id OR
   NEW.installation_id IS DISTINCT FROM OLD.installation_id OR
   NEW.expected_value IS DISTINCT FROM OLD.expected_value OR
   NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN RAISE EXCEPTION 'admin-sandbox-attempt-immutable'; END IF;
  IF NEW.state='reserved' THEN
   IF OLD.dispatch_claimed_at IS NOT NULL OR NEW.dispatch_claimed_at IS NULL
   THEN RAISE EXCEPTION 'admin-sandbox-dispatch-already-claimed'; END IF;
  ELSIF NEW.dispatch_claimed_at IS DISTINCT FROM OLD.dispatch_claimed_at
  THEN RAISE EXCEPTION 'admin-sandbox-attempt-immutable'; END IF;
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
