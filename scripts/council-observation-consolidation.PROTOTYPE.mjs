// THROWAWAY: isolated in-memory PGlite only, never a deployment migration.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
const db=new PGlite();
const dir=new URL('../cloud/hatchable/migrations/',import.meta.url);
const count=async()=> (await db.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")).rows[0].n;
const checks=[];
try {
 for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync(new URL(f,dir),'utf8'));
 const before=await count();assert.equal(before,73);
 // Fresh scratch chain; there are no real receipts to migrate.
 await db.exec(`
 ALTER TABLE brain_council_observation_attempts
 ADD COLUMN observation_digest TEXT UNIQUE CHECK(observation_digest ~ '^[a-f0-9]{64}$'),
 ADD COLUMN schema_version TEXT CHECK(schema_version IN ('ultron.council.effect-observation.v2','ultron.council.worker-observation.v2')),
 ADD COLUMN observation JSONB CHECK(jsonb_typeof(observation)='object'),
 ADD COLUMN read_sequence JSONB CHECK(jsonb_typeof(read_sequence)='array'),
 ADD COLUMN oidc_actor TEXT CHECK(char_length(oidc_actor) BETWEEN 1 AND 80),
 ADD COLUMN oidc_workflow TEXT CHECK(char_length(oidc_workflow) BETWEEN 1 AND 200),
 ADD COLUMN recorded_at TIMESTAMPTZ,
 ADD CONSTRAINT observation_receipt_complete CHECK(
 (observation_digest IS NULL AND schema_version IS NULL AND observation IS NULL AND read_sequence IS NULL AND oidc_actor IS NULL AND oidc_workflow IS NULL AND recorded_at IS NULL)
 OR (observation_digest IS NOT NULL AND schema_version IS NOT NULL AND observation IS NOT NULL AND read_sequence IS NOT NULL AND oidc_actor IS NOT NULL AND oidc_workflow IS NOT NULL AND recorded_at IS NOT NULL));
 CREATE FUNCTION prototype_observation_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'attempt-immutable'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.observation_digest IS NOT NULL THEN RAISE EXCEPTION 'receipt-on-insert-denied'; END IF;
  RETURN NEW;
 END IF;
 IF (OLD.attempt_id,OLD.execution_key,OLD.role_id,OLD.operation,OLD.objective_id,OLD.source_sha,OLD.scope,OLD.issued_by_actor,OLD.started_at,OLD.expires_at,OLD.before_snapshot,OLD.before_read_id,OLD.before_observed_at)
 IS DISTINCT FROM (NEW.attempt_id,NEW.execution_key,NEW.role_id,NEW.operation,NEW.objective_id,NEW.source_sha,NEW.scope,NEW.issued_by_actor,NEW.started_at,NEW.expires_at,NEW.before_snapshot,NEW.before_read_id,NEW.before_observed_at) THEN RAISE EXCEPTION 'attempt-identity-immutable'; END IF;
 IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN RAISE EXCEPTION 'revoke-immutable'; END IF;
 IF OLD.observation_digest IS NOT NULL AND (OLD.observation_digest,OLD.schema_version,OLD.observation,OLD.read_sequence,OLD.oidc_actor,OLD.oidc_workflow,OLD.recorded_at) IS DISTINCT FROM (NEW.observation_digest,NEW.schema_version,NEW.observation,NEW.read_sequence,NEW.oidc_actor,NEW.oidc_workflow,NEW.recorded_at) THEN RAISE EXCEPTION 'receipt-immutable'; END IF;
 IF OLD.observation_digest IS NULL AND NEW.observation_digest IS NOT NULL AND (OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NOT NULL OR NEW.recorded_at>=OLD.expires_at OR clock_timestamp()>=OLD.expires_at) THEN RAISE EXCEPTION 'lease-inactive'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER prototype_observation_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON brain_council_observation_attempts FOR EACH ROW EXECUTE FUNCTION prototype_observation_guard();
 DROP TABLE brain_council_observations;
 `);
 assert.equal(await count(),72);checks.push('73 to 72 physical tables in scratch');
 const issue=async(n,expired=false)=>db.query("INSERT INTO brain_council_observation_attempts(attempt_id,role_id,operation,objective_id,source_sha,issued_by_actor,started_at,expires_at) VALUES($1,'Sentinel','github.repo.inspect','prototype-obj',$2,'fixture',now()-interval '2 hour',now()+$3::interval)",[n.repeat(64),'a'.repeat(40),expired?'-1 hour':'1 hour']);
 const record=async(n,d)=>db.query("UPDATE brain_council_observation_attempts SET observation_digest=$2,schema_version='ultron.council.worker-observation.v2',observation='{}',read_sequence='[]',oidc_actor='fixture',oidc_workflow='fixture',recorded_at=clock_timestamp() WHERE attempt_id=$1 AND observation_digest IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp() RETURNING observation_digest",[n.repeat(64),d.repeat(64)]);
 await issue('1');await issue('2');await issue('3',true);await issue('4');
 assert.equal((await record('1','b')).rows.length,1);checks.push('valid lease records once');
 assert.equal((await record('1','b')).rows.length,0);checks.push('same attempt replay no write');
 await assert.rejects(record('2','b'),e=>e.code==='23505');checks.push('cross-attempt duplicate digest denied');
 assert.equal((await record('3','c')).rows.length,0);checks.push('expired lease denied');
 await db.query("UPDATE brain_council_observation_attempts SET revoked_at=now() WHERE attempt_id=$1",['4'.repeat(64)]);
 assert.equal((await record('4','d')).rows.length,0);checks.push('revoked lease denied');
 await assert.rejects(db.query("UPDATE brain_council_observation_attempts SET observation='{\"tampered\":true}' WHERE attempt_id=$1",['1'.repeat(64)]),/receipt-immutable/);checks.push('terminal receipt mutation denied');
 await assert.rejects(db.query("DELETE FROM brain_council_observation_attempts WHERE attempt_id=$1",['1'.repeat(64)]),/attempt-immutable/);checks.push('receipt deletion denied');
 await assert.rejects(db.query("UPDATE brain_council_observation_attempts SET source_sha=$2 WHERE attempt_id=$1",['1'.repeat(64),'f'.repeat(40)]),/attempt-identity-immutable/);checks.push('identity mutation denied');
 await assert.rejects(db.query("UPDATE brain_council_observation_attempts SET observation_digest=$2 WHERE attempt_id=$1",['2'.repeat(64),'e'.repeat(64)]),e=>e.code==='23514');checks.push('partial receipt denied');
 console.log(JSON.stringify({scope:'scratch sentinel storage shape only',before,after:await count(),checks,productionAccepted:false}));
}finally{await db.close()}
