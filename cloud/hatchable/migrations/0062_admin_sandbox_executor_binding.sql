-- Candidate private executor binding. Does not enroll an environment or activate any route.
-- One immutable binding per dispatch, workflow run/attempt and verified token identifier.
CREATE TABLE IF NOT EXISTS brain_admin_sandbox_executor_bindings(
 idempotency_key TEXT PRIMARY KEY REFERENCES brain_admin_sandbox_attempts(idempotency_key) ON DELETE RESTRICT,
 source_sha TEXT NOT NULL CHECK(source_sha ~ '^[a-f0-9]{40}$'),
 workflow_run_id BIGINT NOT NULL CHECK(workflow_run_id>0),
 workflow_attempt INTEGER NOT NULL CHECK(workflow_attempt=1),
 token_id_digest TEXT NOT NULL UNIQUE CHECK(token_id_digest ~ '^[a-f0-9]{64}$'),
 token_expires_at TIMESTAMPTZ NOT NULL,
 claimed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(workflow_run_id,workflow_attempt),
 CHECK(token_expires_at>claimed_at)
);
CREATE OR REPLACE FUNCTION brain_admin_sandbox_executor_binding_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'admin-sandbox-executor-binding-immutable';
END $$;
DROP TRIGGER IF EXISTS brain_admin_sandbox_executor_binding_guard ON brain_admin_sandbox_executor_bindings;
CREATE TRIGGER brain_admin_sandbox_executor_binding_guard BEFORE UPDATE OR DELETE
 ON brain_admin_sandbox_executor_bindings FOR EACH ROW EXECUTE FUNCTION brain_admin_sandbox_executor_binding_immutable();

-- Identity claims are verified in trusted server code. This function binds that
-- identity to the already reserved, separately owner-authorized operation.
CREATE OR REPLACE FUNCTION brain_claim_bound_admin_sandbox_dispatch(
 p_key TEXT,p_digest TEXT,p_grant TEXT,p_installation BIGINT,p_expected BOOLEAN,
 p_source TEXT,p_run BIGINT,p_attempt INTEGER,p_token_digest TEXT,p_expiry BIGINT
) RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $$
DECLARE inserted TEXT;
DECLARE admitted_at TIMESTAMPTZ;
BEGIN
 IF p_source IS NULL OR p_source !~ '^[a-f0-9]{40}$' OR p_run IS NULL OR p_run<=0
  OR p_attempt IS DISTINCT FROM 1 OR p_token_digest IS NULL OR p_token_digest !~ '^[a-f0-9]{64}$'
  OR p_expiry IS NULL OR p_expiry<=0 OR p_expiry>9007199254740 THEN RETURN NULL; END IF;
 -- Lock the attempt and current owner authority; re-evaluate clocks after locks.
 PERFORM 1 FROM brain_admin_sandbox_attempts t
 JOIN brain_authority_grants g ON g.grant_id=t.grant_id
 JOIN brain_admin_passkey_stepup_challenges ch ON ch.owner_grant_id=g.grant_id
 JOIN brain_owner_passkeys k ON k.credential_id=ch.credential_id
 JOIN brain_admin_passkey_capabilities cap ON cap.credential_id=k.credential_id
 JOIN brain_owner_autonomy_profile a ON a.id=1
 JOIN brain_runtime_control c ON c.id=1
 WHERE t.idempotency_key=p_key AND t.plan_digest=p_digest AND t.grant_id=p_grant
  AND t.installation_id=p_installation AND t.expected_value=p_expected
  AND t.state='reserved' AND t.dispatch_claimed_at IS NULL
 FOR UPDATE OF t FOR SHARE OF g,ch,k,cap,a,c;
 IF NOT FOUND THEN RETURN NULL; END IF;
 admitted_at:=clock_timestamp();
 IF to_timestamp(p_expiry)<=admitted_at OR to_timestamp(p_expiry)>admitted_at+interval '10 minutes' THEN RETURN NULL; END IF;
 IF NOT EXISTS(
  SELECT 1 FROM brain_admin_passkey_stepup_challenges ch
  JOIN brain_authority_grants g ON g.grant_id=ch.owner_grant_id
  JOIN brain_owner_passkeys k ON k.credential_id=ch.credential_id
  JOIN brain_admin_passkey_capabilities cap ON cap.credential_id=k.credential_id
  JOIN brain_owner_autonomy_profile a ON a.id=1
  JOIN brain_runtime_control c ON c.id=1
  WHERE g.grant_id=p_grant AND g.objective_id=p_key
   AND ch.resource='ultron:github:michaeljwilliams0123/Ultron.MW-Admin-Sandbox:sha256:'||p_digest
   AND ch.operation='repository.settings.update'
   AND ch.policy_sha='b0142d77afb574aa567c885d973341f5ab34d146897f9b4bf25dcbf837bc8134'
   AND g.actor=ch.actor AND g.operation=ch.operation AND g.resource=ch.resource AND g.policy_sha=ch.policy_sha
   AND g.expires_at>admitted_at AND ch.verified_at IS NOT NULL AND ch.consumed_at IS NOT NULL
   AND ch.expires_at>admitted_at AND k.revoked_at IS NULL AND cap.allow_admin_executor
   AND cap.approved_until>admitted_at AND a.owner='michaeljwilliams0123' AND a.preset='release'
   AND a.max_paid_cents=0 AND ch.profile_version=a.version AND ch.stop_version=c.version AND NOT c.paused
 ) THEN RETURN NULL; END IF;
 INSERT INTO brain_admin_sandbox_executor_bindings(idempotency_key,source_sha,workflow_run_id,workflow_attempt,token_id_digest,token_expires_at,claimed_at)
 VALUES(p_key,p_source,p_run,p_attempt,p_token_digest,to_timestamp(p_expiry),admitted_at)
 ON CONFLICT DO NOTHING RETURNING idempotency_key INTO inserted;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- An error rolls the binding and fence back together. Never report an
 -- unclaimed dispatch as successful; no fallback to the unbound candidate.
 IF to_timestamp(p_expiry)<=clock_timestamp() THEN RAISE EXCEPTION 'admin-sandbox-executor-expired'; END IF;
 UPDATE brain_admin_sandbox_attempts SET dispatch_claimed_at=clock_timestamp()
 WHERE idempotency_key=p_key AND state='reserved' AND dispatch_claimed_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'admin-sandbox-executor-fence-lost'; END IF;
 RETURN inserted;
END $$;
