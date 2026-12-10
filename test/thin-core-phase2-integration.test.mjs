// Phase 2 Transactional Thin Core Integration Suite (#725)
// Combines Wave 1 consolidation + writer cutover (G6-G10) with the 32-public-table
// Thin Core target schema and T1-T10 transactional invariants in PGlite and
// native PostgreSQL 16 (ULTRON_POSTGRES_TEST=1).

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { assertEphemeralPostgresService } from '../src/repair-postgres-preflight.mjs';

const MIGRATIONS_DIR = new URL('../cloud/hatchable/migrations/', import.meta.url);
const CLOUD_DIR = new URL('../cloud/hatchable/', import.meta.url);

function readCloudFile(relPath) {
  return readFileSync(new URL(relPath, CLOUD_DIR), 'utf8');
}

// Release and provider-effect controls stay physically separate until replacement contracts are verified.
// This is a synthetic retention candidate, not deployable DDL.
const RETIRED_TABLES = [
  'brain_admin_passkey_capabilities',
  'brain_admin_passkey_stepup_challenges',
  'brain_admin_sandbox_executor_bindings',
  'brain_admin_sandbox_intent_tickets',
  'brain_autonomous_repair_events',
  'brain_autonomous_repairs',
  'brain_composio_principals',
  'brain_composio_read_receipts',
  'brain_composio_sessions',
  'brain_continuum_receipts',
  'brain_deep_objectives',
  'brain_destiny_completions',
  'brain_github_approval_nonces',
  'brain_github_deep_mutations',
  'brain_mcp_mutations',
  'brain_merge_policy_challenges',
  'brain_omni_advisory_signatures',
  'brain_omni_candidate_tools',
  'brain_omni_execution_state',
  'brain_omni_shadow_events',
  'brain_omni_transition_events',
  'brain_owner_passkey_challenges',
  'brain_owner_passkey_enrollments',
  'brain_owner_passkeys',
  'brain_research_observations',
  'brain_standing_merge_policies',
  'brain_standing_policy_challenges',
  'browser_acceptance_effects',
  'council_room_jobs',
  'council_room_messages',
  'council_room_threads',
  'github_idempotent_executions',
  'github_pr_comment_executions',
  'github_pr_merge_executions',
  'hf_github_receipts',
  'hf_lab_cache',
  'mahoraga_mcp_authority',
  'owner_vault',
  'repair_pr_attempts',
];

async function counts(db) {
  const res = await db.query(`
    SELECT
      count(*) FILTER (WHERE table_type = 'BASE TABLE')::int AS physical,
      count(*) FILTER (WHERE table_type = 'BASE TABLE' AND table_name <> '__hatchable_migrations')::int AS app,
      count(*) FILTER (WHERE table_type = 'VIEW')::int AS views
    FROM information_schema.tables
    WHERE table_schema = 'public'
  `);
  return res.rows[0];
}

async function applyReceiptHub(db) {
  const domains = [
    { kind: 'c06', table: 'c06_live_receipts', key: 'task_key', seq: 'wave1_c06_id_seq' },
    { kind: 'governance', table: 'governance_acceptance_receipts', key: 'receipt_key', seq: 'wave1_gov_id_seq' },
    { kind: 'oracle', table: 'brain_readback_oracle_events', key: 'attempt_id', seq: null },
  ];

  const allCols = new Map();
  const defs = [];
  for (const d of domains) {
    d.cols = (
      await db.query(
        `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, attnotnull AS required
         FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`,
        [d.table]
      )
    ).rows;
    const constraints = (
      await db.query(
        'SELECT conname, contype, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = $1::regclass ORDER BY conname',
        [d.table]
      )
    ).rows;
    for (const c of constraints) {
      if (c.contype === 'n') continue;
      if (c.contype === 'c') {
        defs.push(`CHECK (kind <> '${d.kind}' OR (${c.def.slice(7, -1)}))`);
      } else {
        const col = c.def.match(/\(([a-z_]+)\)/)[1];
        defs.push(`UNIQUE (kind, "${col}")`);
      }
    }
    for (const col of d.cols) {
      if (allCols.has(col.name)) assert.equal(allCols.get(col.name), col.type);
      allCols.set(col.name, col.type);
      if (col.required) defs.push(`CHECK (kind <> '${d.kind}' OR "${col.name}" IS NOT NULL)`);
    }
    if (d.seq) {
      const seqName = (await db.query("SELECT pg_get_serial_sequence($1, 'id') AS seq", [d.table])).rows[0].seq;
      const seqState = (await db.query(`SELECT last_value::text, is_called FROM ${seqName}`)).rows[0];
      await db.exec(`CREATE SEQUENCE "${d.seq}"`);
      await db.query('SELECT setval($1::regclass, $2::bigint, $3)', [d.seq, seqState.last_value, seqState.is_called]);
    }
  }
  for (const d of domains) {
    for (const colName of allCols.keys()) {
      if (!d.cols.some((c) => c.name === colName)) {
        defs.push(`CHECK (kind <> '${d.kind}' OR "${colName}" IS NULL)`);
      }
    }
    defs.push(`UNIQUE ("${d.key}")`);
  }

  await db.exec(
    `CREATE TABLE brain_evidence_receipt_hub (
      kind TEXT NOT NULL CHECK (kind IN ('c06', 'governance', 'oracle')),
      migration_content_digest TEXT,
      ${[...allCols].map(([n, t]) => `"${n}" ${t}`).join(', ')},
      ${[...new Set(defs)].join(', ')}
    )`
  );

  for (const d of domains) {
    const colList = d.cols.map((c) => `"${c.name}"`).join(', ');
    await db.exec(
      `INSERT INTO brain_evidence_receipt_hub (kind, migration_content_digest, ${colList})
       SELECT '${d.kind}', encode(sha256(to_jsonb(t)::text::bytea), 'hex'), ${colList} FROM "${d.table}" t`
    );
    await db.exec(`DROP TABLE "${d.table}"`);
  }

  await db.exec(`
    CREATE FUNCTION wave1_receipt_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'receipt-immutable'; END $$;
    CREATE TRIGGER wave1_receipt_immutable_trg
      BEFORE UPDATE OR DELETE ON brain_evidence_receipt_hub
      FOR EACH ROW EXECUTE FUNCTION wave1_receipt_immutable();

    CREATE FUNCTION wave1_receipt_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      existing brain_evidence_receipt_hub%ROWTYPE;
      receipt_key_value TEXT;
      stable_payload JSONB;
    BEGIN
      IF NEW.kind IS NULL THEN
        IF num_nonnulls(NEW.task_key, NEW.receipt_key, NEW.attempt_id) <> 1 THEN
          RAISE EXCEPTION 'ambiguous-domain';
        END IF;
        IF NEW.task_key IS NOT NULL THEN NEW.kind := 'c06';
        ELSIF NEW.receipt_key IS NOT NULL THEN NEW.kind := 'governance';
        ELSE NEW.kind := 'oracle';
        END IF;
      END IF;
      IF NEW.kind = 'c06' THEN
        NEW.id := coalesce(NEW.id, nextval('wave1_c06_id_seq'));
        NEW.created_at := coalesce(NEW.created_at, now());
      ELSIF NEW.kind = 'governance' THEN
        NEW.id := coalesce(NEW.id, nextval('wave1_gov_id_seq'));
        NEW.created_at := coalesce(NEW.created_at, now());
        NEW.provider_writes := coalesce(NEW.provider_writes, 0);
      ELSIF NEW.kind = 'oracle' THEN
        NEW.recorded_at := coalesce(NEW.recorded_at, now());
      END IF;
      receipt_key_value := CASE NEW.kind WHEN 'c06' THEN NEW.task_key WHEN 'governance' THEN NEW.receipt_key WHEN 'oracle' THEN NEW.attempt_id END;
      IF receipt_key_value IS NULL THEN RAISE EXCEPTION 'missing-receipt-key'; END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended(NEW.kind || ':' || receipt_key_value, 0));
      SELECT * INTO existing FROM brain_evidence_receipt_hub h
        WHERE h.kind = NEW.kind AND CASE NEW.kind WHEN 'c06' THEN h.task_key WHEN 'governance' THEN h.receipt_key WHEN 'oracle' THEN h.attempt_id END = receipt_key_value;
      stable_payload := to_jsonb(NEW) - ARRAY['id','created_at','recorded_at','migration_content_digest'];
      IF FOUND AND stable_payload IS DISTINCT FROM
        (to_jsonb(existing) - ARRAY['id','created_at','recorded_at','migration_content_digest']) THEN
        RAISE EXCEPTION 'CONFLICT_ABORT: divergent receipt content';
      END IF;
      NEW.migration_content_digest := coalesce(NEW.migration_content_digest, encode(sha256(stable_payload::text::bytea), 'hex'));
      RETURN NEW;
    END $$;
    CREATE TRIGGER wave1_receipt_defaults_trg
      BEFORE INSERT ON brain_evidence_receipt_hub
      FOR EACH ROW EXECUTE FUNCTION wave1_receipt_defaults();
  `);
}

const councilAndThinCoreSql = `
  DO $$ BEGIN
    IF EXISTS (
      SELECT 1 FROM brain_council_observations o
      LEFT JOIN brain_council_observation_attempts a ON a.attempt_id = o.attempt_id
      WHERE a.attempt_id IS NULL OR
        (o.execution_key,o.role_id,o.operation,o.objective_id,o.source_sha)
        IS DISTINCT FROM (a.execution_key,a.role_id,a.operation,a.objective_id,a.source_sha)
    ) THEN RAISE EXCEPTION 'historical-observation-identity-mismatch'; END IF;
  END $$;
  ALTER TABLE brain_council_observation_attempts
    ADD COLUMN observation_digest TEXT UNIQUE CHECK (observation_digest ~ '^[a-f0-9]{64}$'),
    ADD COLUMN schema_version TEXT CHECK (schema_version IN ('ultron.council.effect-observation.v2', 'ultron.council.worker-observation.v2')),
    ADD COLUMN observation JSONB CHECK (jsonb_typeof(observation) = 'object'),
    ADD COLUMN read_sequence JSONB CHECK (jsonb_typeof(read_sequence) = 'array'),
    ADD COLUMN oidc_actor TEXT CHECK (char_length(oidc_actor) BETWEEN 1 AND 80),
    ADD COLUMN oidc_workflow TEXT CHECK (char_length(oidc_workflow) BETWEEN 1 AND 200),
    ADD COLUMN recorded_at TIMESTAMPTZ,
    ADD CONSTRAINT wave1_observation_receipt_complete CHECK (
      (observation_digest IS NULL AND schema_version IS NULL AND observation IS NULL AND read_sequence IS NULL AND oidc_actor IS NULL AND oidc_workflow IS NULL AND recorded_at IS NULL)
      OR
      (observation_digest IS NOT NULL AND schema_version IS NOT NULL AND observation IS NOT NULL AND read_sequence IS NOT NULL AND oidc_actor IS NOT NULL AND oidc_workflow IS NOT NULL AND recorded_at IS NOT NULL)
    );
  UPDATE brain_council_observation_attempts a
  SET observation_digest = o.observation_digest,
      schema_version = o.schema_version,
      observation = o.observation,
      read_sequence = o.read_sequence,
      oidc_actor = o.oidc_actor,
      oidc_workflow = o.oidc_workflow,
      recorded_at = o.recorded_at
  FROM brain_council_observations o
  WHERE a.attempt_id = o.attempt_id;
  CREATE FUNCTION wave1_observation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'attempt-immutable'; END IF;
    IF TG_OP = 'INSERT' THEN
      IF NEW.observation_digest IS NOT NULL THEN RAISE EXCEPTION 'receipt-on-insert-denied'; END IF;
      RETURN NEW;
    END IF;
    IF (OLD.attempt_id, OLD.execution_key, OLD.role_id, OLD.operation, OLD.objective_id, OLD.source_sha, OLD.scope, OLD.issued_by_actor, OLD.started_at, OLD.expires_at, OLD.before_snapshot, OLD.before_read_id, OLD.before_observed_at)
       IS DISTINCT FROM
       (NEW.attempt_id, NEW.execution_key, NEW.role_id, NEW.operation, NEW.objective_id, NEW.source_sha, NEW.scope, NEW.issued_by_actor, NEW.started_at, NEW.expires_at, NEW.before_snapshot, NEW.before_read_id, NEW.before_observed_at) THEN
      RAISE EXCEPTION 'attempt-identity-immutable';
    END IF;
    IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
      RAISE EXCEPTION 'revoke-immutable';
    END IF;
    IF OLD.observation_digest IS NOT NULL AND
       (OLD.observation_digest, OLD.schema_version, OLD.observation, OLD.read_sequence, OLD.oidc_actor, OLD.oidc_workflow, OLD.recorded_at)
       IS DISTINCT FROM
       (NEW.observation_digest, NEW.schema_version, NEW.observation, NEW.read_sequence, NEW.oidc_actor, NEW.oidc_workflow, NEW.recorded_at) THEN
      RAISE EXCEPTION 'receipt-immutable';
    END IF;
    IF OLD.observation_digest IS NULL AND NEW.observation_digest IS NOT NULL AND
       (OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NOT NULL OR NEW.recorded_at >= OLD.expires_at OR clock_timestamp() >= OLD.expires_at) THEN
      RAISE EXCEPTION 'lease-inactive';
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER wave1_observation_guard_trg
    BEFORE INSERT OR UPDATE OR DELETE ON brain_council_observation_attempts
    FOR EACH ROW EXECUTE FUNCTION wave1_observation_guard();
  DROP TABLE brain_council_observations;
  DROP VIEW IF EXISTS brain_admin_passkey_effective_capabilities;
  ${RETIRED_TABLES.map((t) => `DROP TABLE IF EXISTS "${t}" CASCADE;`).join('\n  ')}
`;

const thinCoreContractDdl = `
CREATE SCHEMA IF NOT EXISTS thin_core_contract;
SET LOCAL search_path TO thin_core_contract;
CREATE TABLE control(id integer PRIMARY KEY CHECK(id=1), paused boolean NOT NULL, version integer NOT NULL);
INSERT INTO control VALUES(1,false,1);
CREATE TABLE approvals(id text PRIMARY KEY, principal text NOT NULL CHECK(principal='fixture-owner'),
  resource text NOT NULL, head text NOT NULL CHECK(head ~ '^[a-f0-9]{40}$'),
  operation text NOT NULL CHECK(operation='squash'), paid_cents integer NOT NULL CHECK(paid_cents=0),
  version integer NOT NULL, expires_at timestamptz NOT NULL, consumed boolean NOT NULL DEFAULT false,
  revoked boolean NOT NULL DEFAULT false);
CREATE FUNCTION guard_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'approval immutable'; END IF;
 IF (NEW.id,NEW.principal,NEW.resource,NEW.head,NEW.operation,NEW.paid_cents,NEW.version,NEW.expires_at)
 IS DISTINCT FROM (OLD.id,OLD.principal,OLD.resource,OLD.head,OLD.operation,OLD.paid_cents,OLD.version,OLD.expires_at)
 OR (OLD.consumed AND NOT NEW.consumed) OR (OLD.revoked AND NOT NEW.revoked)
 THEN RAISE EXCEPTION 'approval immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER approval_immutable BEFORE UPDATE OR DELETE ON approvals FOR EACH ROW EXECUTE FUNCTION guard_approval();
CREATE TABLE attempts(id text PRIMARY KEY, approval_id text UNIQUE NOT NULL REFERENCES approvals(id),
  resource text NOT NULL, head text NOT NULL, executor text NOT NULL CHECK(executor='fixture-executor'),
  state text NOT NULL CHECK(state IN ('reserved','dispatching','reconcile','verified','aborted')));
CREATE UNIQUE INDEX one_active_resource ON attempts(resource) WHERE state IN ('reserved','dispatching','reconcile');
CREATE TABLE receipts(attempt_id text PRIMARY KEY REFERENCES attempts(id), verifier text NOT NULL CHECK(verifier='fixture-verifier'),
  head text NOT NULL CHECK(head ~ '^[a-f0-9]{40}$'), effect_sha text NOT NULL CHECK(effect_sha ~ '^[a-f0-9]{40}$'));
CREATE FUNCTION deny_receipt_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'immutable receipt'; END $$;
CREATE TRIGGER receipt_immutable BEFORE UPDATE OR DELETE ON receipts FOR EACH ROW EXECUTE FUNCTION deny_receipt_mutation();

CREATE FUNCTION reserve(p_id text,p_approval text,p_resource text,p_head text,p_operation text,p_cost integer)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE c thin_core_contract.control%ROWTYPE; a thin_core_contract.approvals%ROWTYPE; old thin_core_contract.attempts%ROWTYPE;
BEGIN
 SELECT * INTO c FROM thin_core_contract.control WHERE id=1 FOR UPDATE;
 SELECT * INTO old FROM thin_core_contract.attempts WHERE id=p_id;
 IF FOUND THEN
   IF (old.approval_id,old.resource,old.head) IS DISTINCT FROM (p_approval,p_resource,p_head)
     OR p_operation IS DISTINCT FROM 'squash' OR p_cost IS DISTINCT FROM 0 THEN RETURN 'CONFLICT'; END IF;
   RETURN 'REPLAY:'||old.state;
 END IF;
 SELECT * INTO a FROM thin_core_contract.approvals WHERE id=p_approval FOR UPDATE;
 IF NOT FOUND OR c.paused OR a.consumed OR a.revoked OR a.version<>c.version OR a.expires_at<=clock_timestamp()
   OR (a.resource,a.head,a.operation,a.paid_cents) IS DISTINCT FROM (p_resource,p_head,p_operation,p_cost)
 THEN RETURN 'DENIED'; END IF;
 IF EXISTS(SELECT 1 FROM thin_core_contract.attempts WHERE resource=p_resource AND state IN ('reserved','dispatching','reconcile')) THEN RETURN 'HELD'; END IF;
 INSERT INTO thin_core_contract.attempts VALUES(p_id,p_approval,p_resource,p_head,'fixture-executor','reserved');
 UPDATE thin_core_contract.approvals SET consumed=true WHERE id=p_approval;
 RETURN 'RESERVED';
END $$;

CREATE FUNCTION claim(p_id text,p_live_head text,p_executor text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE c thin_core_contract.control%ROWTYPE; x thin_core_contract.attempts%ROWTYPE; a thin_core_contract.approvals%ROWTYPE;
BEGIN
 SELECT * INTO c FROM thin_core_contract.control WHERE id=1 FOR UPDATE;
 SELECT * INTO x FROM thin_core_contract.attempts WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR x.state<>'reserved' OR p_executor IS DISTINCT FROM x.executor THEN RETURN 'DENIED'; END IF;
 SELECT * INTO a FROM thin_core_contract.approvals WHERE id=x.approval_id FOR UPDATE;
 IF c.paused OR a.revoked OR a.version<>c.version OR a.expires_at<=clock_timestamp() OR p_live_head IS DISTINCT FROM x.head THEN
  UPDATE thin_core_contract.attempts SET state='aborted' WHERE id=p_id; RETURN 'ABORTED';
 END IF;
 UPDATE thin_core_contract.attempts SET state='dispatching' WHERE id=p_id;
 RETURN 'DISPATCH';
END $$;

CREATE FUNCTION verify_effect(p_id text,p_verifier text,p_resource text,p_head text,p_effect text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE x thin_core_contract.attempts%ROWTYPE; r thin_core_contract.receipts%ROWTYPE;
BEGIN
 SELECT * INTO x FROM thin_core_contract.attempts WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR x.state NOT IN ('dispatching','reconcile','verified') OR p_verifier IS DISTINCT FROM 'fixture-verifier'
 OR p_verifier=x.executor OR (p_resource,p_head) IS DISTINCT FROM (x.resource,x.head)
 OR p_effect IS NULL OR p_effect !~ '^[a-f0-9]{40}$' THEN RETURN 'HELD'; END IF;
 SELECT * INTO r FROM thin_core_contract.receipts WHERE attempt_id=p_id;
 IF FOUND THEN
  IF (r.verifier,r.head,r.effect_sha) IS DISTINCT FROM (p_verifier,p_head,p_effect) THEN RETURN 'CONFLICT'; END IF;
  RETURN 'REPLAY';
 END IF;
 INSERT INTO thin_core_contract.receipts VALUES(p_id,p_verifier,p_head,p_effect);
 UPDATE thin_core_contract.attempts SET state='verified' WHERE id=p_id;
 RETURN 'VERIFIED';
END $$;
`;

test('Phase 2 release-retention candidate (74 -> 32, focused synthetic contracts)', async () => {
  const db = new PGlite();
  try {
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    await db.exec('CREATE TABLE __hatchable_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const f of files) {
      await db.exec(readFileSync(new URL(f, MIGRATIONS_DIR), 'utf8'));
      await db.query('INSERT INTO __hatchable_migrations(filename) VALUES($1)', [f]);
    }
    assert.deepEqual(await counts(db), { physical: 74, app: 73, views: 1 });

    // Seed historical rows using current v191 writers
    const c06Sql = readCloudFile('api/brain/c06-live-canary.js')
      .match(/const INSERT=`([\s\S]+?)`;/)[1]
      .replace('c.version=$2', 'c.version=$2::integer');
    const govSql = readCloudFile('lib/governance-acceptance.js').match(/const INSERT=`([\s\S]+?)`;/)[1];
    const oracleSql = readCloudFile('lib/readback-oracle-reporter.js').match(/`(INSERT INTO brain_readback_oracle_events[\s\S]+?)`/)[1];

    const c06Row0 = [
      'c06-phase2-001', 1, 'michaeljwilliams0123', 41775191071,
      'e2dda037f6d0512abf66d5a9666f98c1d62f2f92', 13295973797,
      'sha256:' + 'a'.repeat(64), 'verified', 0, 'independent-github-run-and-artifact-metadata',
    ];
    const govRow0 = [
      'gov:phase2-001', 'b'.repeat(64), 'positive-cost', 'a'.repeat(40),
      'test.local', 1, 1, 1, null, null, null, null, 'positive-cost-denied', '{}',
    ];
    const oracleRow0 = [
      'attempt-phase2-001', 'c'.repeat(64), 'observed-only',
      JSON.stringify({ attemptId: 'attempt-phase2-001', evidenceDigest: 'c'.repeat(64), status: 'observed-only' }),
    ];

    assert.equal((await db.query(c06Sql, c06Row0)).rows.length, 1);
    assert.equal((await db.query(govSql, govRow0)).rows.length, 1);
    assert.equal((await db.query(oracleSql, oracleRow0)).rows.length, 1);

    await db.query(
      `INSERT INTO brain_council_observation_attempts
       (attempt_id, execution_key, role_id, operation, objective_id, source_sha, issued_by_actor, started_at, expires_at)
       VALUES ($1,NULL,'Sentinel','github.repo.inspect','obj-phase2',$2,'fixture',now() - interval '5 minutes',now() + interval '1 hour')`,
      ['2'.repeat(64), 'a'.repeat(40)]
    );
    await db.query(
      `INSERT INTO brain_council_observations
       (observation_digest,attempt_id,execution_key,role_id,operation,objective_id,source_sha,schema_version,observation,read_sequence,oidc_actor,oidc_workflow,recorded_at)
       VALUES ($1,$2,NULL,'Sentinel','github.repo.inspect','obj-phase2',$3,'ultron.council.effect-observation.v2','{"ok":true}'::jsonb,'["read-1"]'::jsonb,'github-actions[bot]','.github/workflows/verify.yml',now() - interval '1 minute')`,
      ['3'.repeat(64), '2'.repeat(64), 'a'.repeat(40)]
    );

    // Apply Phase 2 74 -> 32 consolidation
    await applyReceiptHub(db);
    await db.exec(councilAndThinCoreSql);
    assert.deepEqual(await counts(db), { physical: 32, app: 31, views: 0 });

    // Verify historical rows conserved in hub + observation attempts
    assert.equal((await db.query("SELECT count(*)::int AS n FROM brain_evidence_receipt_hub")).rows[0].n, 3);
    assert.equal(
      (await db.query("SELECT observation_digest FROM brain_council_observation_attempts WHERE attempt_id = $1", ['2'.repeat(64)])).rows[0].observation_digest,
      '3'.repeat(64)
    );

    // G8 Hub-targeted writer cutover SQL
    const c06HubSql = c06Sql
      .replace('INSERT INTO c06_live_receipts', 'INSERT INTO brain_evidence_receipt_hub')
      .replace('FROM c06_live_receipts', 'FROM brain_evidence_receipt_hub');
    const govHubSql = govSql.replace('INSERT INTO governance_acceptance_receipts', 'INSERT INTO brain_evidence_receipt_hub');
    const oracleHubSql = oracleSql.replace('INSERT INTO brain_readback_oracle_events', 'INSERT INTO brain_evidence_receipt_hub');

    const c06Row1 = [...c06Row0]; c06Row1[0] = 'c06-phase2-002';
    const govRow1 = [...govRow0]; govRow1[0] = 'gov:phase2-002';
    const oracleRow1 = [...oracleRow0]; oracleRow1[0] = 'attempt-phase2-002';
    oracleRow1[3] = JSON.stringify({ attemptId: 'attempt-phase2-002', evidenceDigest: oracleRow1[1], status: oracleRow1[2] });

    assert.equal((await db.query(c06HubSql, c06Row1)).rows.length, 1);
    assert.equal((await db.query(c06HubSql, c06Row1)).rows.length, 0);
    assert.equal((await db.query(govHubSql, govRow1)).rows.length, 1);
    assert.equal((await db.query(govHubSql, govRow1)).rows.length, 0);
    assert.equal((await db.query(oracleHubSql, oracleRow1)).rows.length, 1);
    assert.equal((await db.query(oracleHubSql, oracleRow1)).rows.length, 0);

    // Direct attempt-row writer cutover for council_observation_ingress
    await db.query(
      `INSERT INTO brain_council_observation_attempts
       (attempt_id, execution_key, role_id, operation, objective_id, source_sha, issued_by_actor, started_at, expires_at)
       VALUES ($1,NULL,'Sentinel','github.repo.inspect','obj-phase2',$2,'fixture',now() - interval '1 minute',now() + interval '1 hour')`,
      ['4'.repeat(64), 'a'.repeat(40)]
    );
    const updatedAttempt = await db.query(
      `UPDATE brain_council_observation_attempts
       SET observation_digest = $1, schema_version = $3, observation = $4::jsonb,
           read_sequence = $5::jsonb, oidc_actor = $6, oidc_workflow = $7, recorded_at = $8::timestamptz
       WHERE attempt_id = $2 AND observation_digest IS NULL AND revoked_at IS NULL
         AND expires_at > GREATEST($8::timestamptz, clock_timestamp())
       RETURNING attempt_id, observation_digest`,
      ['5'.repeat(64), '4'.repeat(64), 'ultron.council.effect-observation.v2', '{"ok":true}', '["read-1"]', 'github-actions[bot]', '.github/workflows/verify.yml', new Date().toISOString()]
    );
    assert.equal(updatedAttempt.rows.length, 1);

    // T1-T10 Transactional Thin Core invariants alongside the 32-public-table schema
    await db.exec(thinCoreContractDdl);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') AND table_type='BASE TABLE'")).rows[0].n,36,'all user schemas, including four separate test-contract tables');
    const head = 'a'.repeat(40), effect = 'c'.repeat(40), res = 'fixture/repo#1';
    await db.query(
      "INSERT INTO thin_core_contract.approvals(id,principal,resource,head,operation,paid_cents,version,expires_at) VALUES('a','fixture-owner',$1,$2,'squash',0,1,clock_timestamp()+interval '1 hour')",
      [res, head]
    );
    assert.equal((await db.query("SELECT thin_core_contract.reserve('x','a',$1,$2,'squash',0) AS r", [res, head])).rows[0].r, 'RESERVED');
    assert.equal((await db.query("SELECT thin_core_contract.claim('x',$1,'fixture-executor') AS r", [head])).rows[0].r, 'DISPATCH');
    assert.equal((await db.query("SELECT thin_core_contract.verify_effect('x','fixture-verifier',$1,$2,$3) AS r", [res, head, effect])).rows[0].r, 'VERIFIED');
  } finally {
    await db.close();
  }
});

test('Phase 2 native PostgreSQL 16: synthetic retention, rollback and reservation contention', { skip: process.env.ULTRON_POSTGRES_TEST !== '1', timeout: 180000 }, async () => {
  const run = promisify(execFile);
  const container = assertEphemeralPostgresService({
    containerId: process.env.ULTRON_POSTGRES_CONTAINER_ID,
    runDocker: (args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 10000 }),
  });
  const name = 'phase2_' + randomBytes(6).toString('hex');
  const clone = name + '_rollback';
  const flags = ['-U', 'ultron', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
  const sql = async (db, statement) =>
    (await run('docker', ['exec', container, 'psql', ...flags, '-d', db, '-c', statement], {
      timeout: 25000, maxBuffer: 4 * 1024 * 1024,
    })).stdout.trim();
  const literal = (v) => {
    if (v === null) return 'NULL';
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'string') return "'" + v.replaceAll("'", "''") + "'";
    throw Error('unsupported-fixture');
  };
  const captured = [];
  const adapter = {
    exec: async (s) => { await sql(name, s); captured.push(s); },
    query: async (s, p = []) => {
      const bound = s.replace(/\$(\d+)/g, (_, i) => literal(p[Number(i) - 1]));
      const rows = JSON.parse(await sql(name, "SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM (" + bound + ") q"));
      if (/^SELECT setval\(/i.test(s)) captured.push(bound);
      return { rows };
    },
  };

  let created = false, cloned = false;
  try {
    await sql('postgres', 'CREATE DATABASE ' + name); created = true;
    assert.match(await sql(name, 'SHOW server_version'), /^16\./);
    await sql(name, 'CREATE TABLE __hatchable_migrations(filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      await sql(name, readFileSync(new URL(file, MIGRATIONS_DIR), 'utf8'));
      await sql(name, 'INSERT INTO __hatchable_migrations(filename) VALUES(' + literal(file) + ')');
    }
    assert.equal(await sql(name, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"), '74');

    await sql('postgres', 'CREATE DATABASE ' + clone + ' TEMPLATE ' + name); cloned = true;
    await applyReceiptHub(adapter);
    await adapter.exec(councilAndThinCoreSql);
    assert.equal(await sql(name, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"), '32');
    assert.equal(await sql(name, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> '__hatchable_migrations'"), '31');

    // G10 full-wave 74 -> 32 transactional rollback on cloned DB
    await sql(clone, 'BEGIN;\n' + captured.join(';\n') + `;\nDO $$ BEGIN
      IF (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE') <> 32
      THEN RAISE EXCEPTION 'unexpected-phase2-count'; END IF;
    END $$;\nROLLBACK;`);
    assert.equal(await sql(clone, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"), '74');

    // T1-T10 multi-session contention in native PostgreSQL 16
    await sql(name, thinCoreContractDdl);
    const head = 'a'.repeat(40), res = 'fixture/repo#1';
    await sql(name, `
      INSERT INTO thin_core_contract.approvals(id,principal,resource,head,operation,paid_cents,version,expires_at)
      VALUES('a','fixture-owner','${res}','${head}','squash',0,1,clock_timestamp()+interval '1 hour'),
            ('b','fixture-owner','${res}','${head}','squash',0,1,clock_timestamp()+interval '1 hour');
    `);
    const holder = spawn('docker', ['exec', '-i', container, 'psql', ...flags, '-d', name], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', closed = false;
    holder.stdout.setEncoding('utf8').on('data', (s) => (out += s));
    holder.stderr.setEncoding('utf8').on('data', (s) => (err += s));
    const done = new Promise((resolve) => holder.once('close', (code) => { closed = true; resolve({ code, err }); }));
    holder.stdin.write(`BEGIN; SELECT pg_backend_pid(); SELECT thin_core_contract.reserve('x','a','${res}','${head}','squash',0); SELECT 'holder-ready';\n`);
    const deadline = Date.now() + 8000;
    let holderPid = null;
    while (Date.now() < deadline && !holderPid) {
      const lines = out.trim().split('\n');
      if (/^\d+$/.test(lines[0] ?? '') && lines.includes('RESERVED') && lines.includes('holder-ready')) holderPid = lines[0];
      else await delay(40);
    }
    assert.ok(holderPid, 'holder ready');
    const contender = sql(name, `SET application_name='phase2_race'; SELECT thin_core_contract.reserve('y','b','${res}','${head}','squash',0);`);
    let blocked = '';
    while (Date.now() < deadline && !blocked) {
      blocked = await sql(name, `SELECT pid FROM pg_stat_activity WHERE application_name='phase2_race' AND wait_event_type='Lock' AND ${holderPid}=ANY(pg_blocking_pids(pid))`);
      if (!blocked) await delay(40);
    }
    assert.match(blocked, /^\d+$/);
    holder.stdin.end('COMMIT;\n');
    assert.equal((await done).code, 0);
    assert.equal(await contender, 'HELD');
    console.log(JSON.stringify({ productionAccepted: false, publicPhysicalTables: 32, appTables: 31, nativeRollback: true, nativeMultiSessionContention: true }));
  } finally {
    if (cloned) await sql('postgres', 'DROP DATABASE ' + clone + ' WITH (FORCE)');
    if (created) await sql('postgres', 'DROP DATABASE ' + name + ' WITH (FORCE)');
  }
});

test('Phase 2 retirement must preserve historical release attestation and its immutable guard', async()=>{
 const db=new PGlite();
 try{
  await db.exec('CREATE TABLE __hatchable_migrations(filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  for(const file of readdirSync(MIGRATIONS_DIR).filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync(new URL(file,MIGRATIONS_DIR),'utf8'));
  await db.query("INSERT INTO brain_authority_grants(grant_id,objective_id,actor,operation,resource,policy_sha,expires_at) VALUES('fixture-grant','fixture-objective','fixture-owner','cloud.deploy','hatchable-v191',$1,now()+interval '1 hour')",['a'.repeat(64)]);
  await db.query("INSERT INTO brain_deployment_release_receipts(receipt_key,target,source_sha,artifact_digest,manifest_file_count,independent_readback,grant_id,policy_sha,profile_version,stop_version) VALUES('fixture-release','hatchable-v191',$1,$2,326,true,'fixture-grant',$3,7,5)",['b'.repeat(40),'sha256:'+'c'.repeat(64),'a'.repeat(64)]);
  const before=(await db.query("SELECT to_jsonb(r) AS row FROM brain_deployment_release_receipts r")).rows;
  assert.equal(before.length,1);
  await applyReceiptHub(db);
  await db.exec(councilAndThinCoreSql);
  const exists=(await db.query("SELECT to_regclass('public.brain_deployment_release_receipts') IS NOT NULL AS present")).rows[0].present;
  assert.equal(exists,true,'historical release receipt table vanished without a replacement adapter');
  assert.deepEqual((await db.query("SELECT to_jsonb(r) AS row FROM brain_deployment_release_receipts r")).rows,before);
  await assert.rejects(db.query("DELETE FROM brain_deployment_release_receipts WHERE receipt_key='fixture-release'"),/deployment-release-receipt-immutable/);
  await assert.rejects(db.query("DELETE FROM brain_authority_grants WHERE grant_id='fixture-grant'"),/foreign key/i);
  for(const t of ["brain_deployment_release_receipts","brain_autonomous_release_claims","brain_standing_release_policies","brain_release_dispatch_nonces","brain_release_dispatch_windows","brain_mcp_provider_writes"])assert.equal((await db.query("SELECT to_regclass($1) IS NOT NULL AS present",['public.'+t])).rows[0].present,true);
 }finally{await db.close();}
});
