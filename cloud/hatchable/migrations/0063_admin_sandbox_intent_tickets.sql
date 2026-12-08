-- Source-only coordinator ticket candidate; no endpoint, environment or authority enrollment.
CREATE TABLE IF NOT EXISTS brain_admin_sandbox_intent_tickets(
 ticket_digest TEXT PRIMARY KEY CHECK(ticket_digest ~ '^[a-f0-9]{64}$'),
 idempotency_key TEXT NOT NULL UNIQUE CHECK(idempotency_key ~ '^admin:[a-z0-9][a-z0-9-]{7,90}$'),
 plan_digest TEXT NOT NULL CHECK(plan_digest ~ '^[a-f0-9]{64}$'),
 grant_id TEXT NOT NULL UNIQUE REFERENCES brain_authority_grants(grant_id) ON DELETE RESTRICT,
 installation_id BIGINT NOT NULL CHECK(installation_id>0),
 expected_value BOOLEAN NOT NULL,
 source_sha TEXT NOT NULL CHECK(source_sha ~ '^[a-f0-9]{40}$'),
 workflow_run_id BIGINT NOT NULL CHECK(workflow_run_id>0),
 workflow_attempt INTEGER NOT NULL CHECK(workflow_attempt=1),
 token_id_digest TEXT NOT NULL UNIQUE CHECK(token_id_digest ~ '^[a-f0-9]{64}$'),
 expires_at TIMESTAMPTZ NOT NULL,
 issued_at TIMESTAMPTZ NOT NULL,
 consumed_at TIMESTAMPTZ,
 UNIQUE(workflow_run_id,workflow_attempt),
 CHECK(expires_at>issued_at AND expires_at<=issued_at+interval '2 minutes'),
 CHECK(consumed_at IS NULL OR (consumed_at>=issued_at AND consumed_at<expires_at))
);
CREATE OR REPLACE FUNCTION brain_admin_sandbox_ticket_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'admin-sandbox-intent-ticket-immutable'; END IF;
 IF OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL
 OR (to_jsonb(NEW)-'consumed_at') IS DISTINCT FROM (to_jsonb(OLD)-'consumed_at')
 THEN RAISE EXCEPTION 'admin-sandbox-intent-ticket-immutable'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS brain_admin_sandbox_ticket_guard_trg ON brain_admin_sandbox_intent_tickets;
CREATE TRIGGER brain_admin_sandbox_ticket_guard_trg BEFORE UPDATE OR DELETE ON brain_admin_sandbox_intent_tickets
 FOR EACH ROW EXECUTE FUNCTION brain_admin_sandbox_ticket_guard();

-- Called only by the trusted coordinator after OIDC verification and a separate
-- exact owner step-up. The ticket is not an authorization grant.
CREATE OR REPLACE FUNCTION brain_issue_admin_sandbox_ticket(
 p_ticket TEXT,p_key TEXT,p_digest TEXT,p_grant TEXT,p_installation BIGINT,p_expected BOOLEAN,
 p_source TEXT,p_run BIGINT,p_attempt INTEGER,p_token TEXT,p_expiry BIGINT
) RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $$
DECLARE admitted_at TIMESTAMPTZ;
DECLARE deadline TIMESTAMPTZ;
DECLARE inserted TEXT;
BEGIN
 IF p_ticket IS NULL OR p_ticket !~ '^[a-f0-9]{64}$' OR p_source IS NULL OR p_source !~ '^[a-f0-9]{40}$'
 OR p_token IS NULL OR p_token !~ '^[a-f0-9]{64}$' OR p_run IS NULL OR p_run<=0 OR p_attempt IS DISTINCT FROM 1
 OR p_expiry IS NULL OR p_expiry<=0 OR p_expiry>9007199254740 THEN RETURN NULL; END IF;
 PERFORM 1 FROM brain_admin_passkey_stepup_challenges ch
 JOIN brain_authority_grants g ON g.grant_id=ch.owner_grant_id
 JOIN brain_owner_passkeys k ON k.credential_id=ch.credential_id
 JOIN brain_admin_passkey_capabilities cap ON cap.credential_id=k.credential_id
 JOIN brain_owner_autonomy_profile a ON a.id=1
 JOIN brain_runtime_control c ON c.id=1
 WHERE g.grant_id=p_grant AND g.objective_id=p_key
 FOR SHARE OF ch,g,k,cap,a,c;
 IF NOT FOUND THEN RETURN NULL; END IF;
 admitted_at:=clock_timestamp();
 IF to_timestamp(p_expiry)<=admitted_at OR to_timestamp(p_expiry)>admitted_at+interval '10 minutes' THEN RETURN NULL; END IF;
 SELECT LEAST(g.expires_at,ch.expires_at,cap.approved_until,to_timestamp(p_expiry),admitted_at+interval '2 minutes')
 INTO deadline FROM brain_admin_passkey_stepup_challenges ch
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
 AND g.expires_at>admitted_at AND ch.verified_at IS NOT NULL AND ch.consumed_at IS NULL
 AND ch.expires_at>admitted_at AND k.revoked_at IS NULL AND cap.allow_admin_executor
 AND cap.approved_until>admitted_at AND a.owner='michaeljwilliams0123' AND a.preset='release'
 AND a.max_paid_cents=0 AND ch.profile_version=a.version AND ch.stop_version=c.version AND NOT c.paused;
 IF deadline IS NULL OR deadline<=admitted_at THEN RETURN NULL; END IF;
 INSERT INTO brain_admin_sandbox_intent_tickets(ticket_digest,idempotency_key,plan_digest,grant_id,installation_id,
 expected_value,source_sha,workflow_run_id,workflow_attempt,token_id_digest,expires_at,issued_at)
 VALUES(p_ticket,p_key,p_digest,p_grant,p_installation,p_expected,p_source,p_run,p_attempt,p_token,deadline,admitted_at)
 ON CONFLICT DO NOTHING RETURNING ticket_digest INTO inserted;
 IF inserted IS NOT NULL AND deadline<=clock_timestamp() THEN
  RAISE EXCEPTION 'admin-sandbox-intent-ticket-expired';
 END IF;
 RETURN inserted;
END $$;

CREATE OR REPLACE FUNCTION brain_claim_admin_sandbox_ticket(
 p_ticket TEXT,p_key TEXT,p_digest TEXT,p_grant TEXT,p_installation BIGINT,p_expected BOOLEAN,
 p_source TEXT,p_run BIGINT,p_attempt INTEGER,p_token TEXT,p_expiry BIGINT
) RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $$
DECLARE deadline TIMESTAMPTZ;
DECLARE claimed TEXT;
BEGIN
 SELECT expires_at INTO deadline FROM brain_admin_sandbox_intent_tickets
 WHERE ticket_digest=p_ticket AND idempotency_key=p_key AND plan_digest=p_digest
 AND grant_id=p_grant AND installation_id=p_installation AND expected_value=p_expected
 AND source_sha=p_source AND workflow_run_id=p_run AND workflow_attempt=p_attempt
 AND token_id_digest=p_token AND consumed_at IS NULL FOR UPDATE;
 IF NOT FOUND OR deadline<=clock_timestamp() THEN RETURN NULL; END IF;
 claimed:=brain_claim_bound_admin_sandbox_dispatch(p_key,p_digest,p_grant,p_installation,p_expected,
 p_source,p_run,p_attempt,p_token,p_expiry);
 IF claimed IS NULL THEN RETURN NULL; END IF;
 -- Raising here rolls back the bound dispatch and ticket consumption together.
 IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'admin-sandbox-intent-ticket-expired'; END IF;
 UPDATE brain_admin_sandbox_intent_tickets SET consumed_at=clock_timestamp()
 WHERE ticket_digest=p_ticket AND consumed_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'admin-sandbox-intent-ticket-lost'; END IF;
 RETURN claimed;
END $$;
