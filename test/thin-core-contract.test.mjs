// Independent Thin Core contract fixture. NOT production DDL or an identity adapter.
// Synthetic trusted identities; no network, secrets or provider writes.
// Single PGlite instance: native independent sessions are a separate integration gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import {execFile,execFileSync,spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {assertEphemeralPostgresService} from '../src/repair-postgres-preflight.mjs';


const ddl = `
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

CREATE FUNCTION guard_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'attempt immutable'; END IF;
 IF (NEW.id,NEW.approval_id,NEW.resource,NEW.head,NEW.executor)
 IS DISTINCT FROM (OLD.id,OLD.approval_id,OLD.resource,OLD.head,OLD.executor)
 THEN RAISE EXCEPTION 'attempt immutable'; END IF;
 IF NEW.state IS DISTINCT FROM OLD.state AND NOT (
 (OLD.state='reserved' AND NEW.state IN ('dispatching','aborted')) OR
 (OLD.state='dispatching' AND NEW.state IN ('reconcile','verified')) OR
 (OLD.state='reconcile' AND NEW.state='verified'))
 THEN RAISE EXCEPTION 'attempt transition'; END IF;
 IF NEW.state='verified' AND NOT EXISTS (
 SELECT 1 FROM receipts WHERE attempt_id=NEW.id AND head=NEW.head)
 THEN RAISE EXCEPTION 'attempt receipt required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER attempt_immutable BEFORE UPDATE OR DELETE ON attempts FOR EACH ROW EXECUTE FUNCTION guard_attempt();

CREATE FUNCTION reserve(p_id text,p_approval text,p_resource text,p_head text,p_operation text,p_cost integer)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE c control%ROWTYPE; a approvals%ROWTYPE; old attempts%ROWTYPE;
BEGIN
 SELECT * INTO c FROM control WHERE id=1 FOR UPDATE;
 SELECT * INTO old FROM attempts WHERE id=p_id;
 IF FOUND THEN
   IF (old.approval_id,old.resource,old.head) IS DISTINCT FROM (p_approval,p_resource,p_head)
     OR p_operation IS DISTINCT FROM 'squash' OR p_cost IS DISTINCT FROM 0 THEN RETURN 'CONFLICT'; END IF;
   RETURN 'REPLAY:'||old.state;
 END IF;
 SELECT * INTO a FROM approvals WHERE id=p_approval FOR UPDATE;
 IF NOT FOUND OR c.paused OR a.consumed OR a.revoked OR a.version<>c.version OR a.expires_at<=clock_timestamp()
   OR (a.resource,a.head,a.operation,a.paid_cents) IS DISTINCT FROM (p_resource,p_head,p_operation,p_cost)
 THEN RETURN 'DENIED'; END IF;
 IF EXISTS(SELECT 1 FROM attempts WHERE resource=p_resource AND state IN ('reserved','dispatching','reconcile')) THEN RETURN 'HELD'; END IF;
 INSERT INTO attempts VALUES(p_id,p_approval,p_resource,p_head,'fixture-executor','reserved');
 UPDATE approvals SET consumed=true WHERE id=p_approval;
 RETURN 'RESERVED';
END $$;

CREATE FUNCTION claim(p_id text,p_live_head text,p_executor text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE c control%ROWTYPE; x attempts%ROWTYPE; a approvals%ROWTYPE;
BEGIN
 SELECT * INTO c FROM control WHERE id=1 FOR UPDATE;
 SELECT * INTO x FROM attempts WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR x.state<>'reserved' OR p_executor IS DISTINCT FROM x.executor THEN RETURN 'DENIED'; END IF;
 SELECT * INTO a FROM approvals WHERE id=x.approval_id FOR UPDATE;
 IF c.paused OR a.revoked OR a.version<>c.version OR a.expires_at<=clock_timestamp() OR p_live_head IS DISTINCT FROM x.head THEN
  UPDATE attempts SET state='aborted' WHERE id=p_id; RETURN 'ABORTED';
 END IF;
 UPDATE attempts SET state='dispatching' WHERE id=p_id;
 RETURN 'DISPATCH';
END $$;

CREATE FUNCTION verify_effect(p_id text,p_verifier text,p_resource text,p_head text,p_effect text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE x attempts%ROWTYPE; r receipts%ROWTYPE;
BEGIN
 SELECT * INTO x FROM attempts WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR x.state NOT IN ('dispatching','reconcile','verified') OR p_verifier IS DISTINCT FROM 'fixture-verifier'
 OR p_verifier=x.executor OR (p_resource,p_head) IS DISTINCT FROM (x.resource,x.head)
 OR p_effect IS NULL OR p_effect !~ '^[a-f0-9]{40}$' THEN RETURN 'HELD'; END IF;
 SELECT * INTO r FROM receipts WHERE attempt_id=p_id;
 IF FOUND THEN
  IF (r.verifier,r.head,r.effect_sha) IS DISTINCT FROM (p_verifier,p_head,p_effect) THEN RETURN 'CONFLICT'; END IF;
  RETURN 'REPLAY';
 END IF;
 INSERT INTO receipts VALUES(p_id,p_verifier,p_head,p_effect);
 UPDATE attempts SET state='verified' WHERE id=p_id;
 RETURN 'VERIFIED';
END $$;
`;
const resource='fixture/repo#1', head='a'.repeat(40), other='b'.repeat(40), effect='c'.repeat(40);
async function fixture(fn){
 const db=new PGlite();
 try{
  await db.exec(ddl);
  const query=async(sql,params=[]) => (await db.query(sql,params)).rows;
  const call=async(name,args)=>(await query('SELECT '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS result',args))[0].result;
  const approve=async(id='a',principal='fixture-owner',cost=0)=>query("INSERT INTO approvals(id,principal,resource,head,operation,paid_cents,version,expires_at) VALUES($1,$2,$3,$4,'squash',$5,1,clock_timestamp()+interval '1 hour')",[id,principal,resource,head,cost]);
  const reserve=(id='x',approval='a',h=head,op='squash',cost=0,res=resource)=>call('reserve',[id,approval,res,h,op,cost]);
  const claim=(id='x',h=head,actor='fixture-executor')=>call('claim',[id,h,actor]);
  const verify=(id='x',actor='fixture-verifier',h=head,e=effect,res=resource)=>call('verify_effect',[id,actor,res,h,e]);
  const start=async()=>{await approve();assert.equal(await reserve(),'RESERVED');assert.equal(await claim(),'DISPATCH');};
  await fn({db,query,approve,reserve,claim,verify,start});
 }finally{await db.close();}
}

test('Thin Core T1/T2: non-owner and paid approval fixtures rejected, scope bound',()=>fixture(async f=>{
 await assert.rejects(f.approve('bad','fixture-agent'),/check constraint/i);
 await assert.rejects(f.approve('paid','fixture-owner',1),/check constraint/i);
 await f.approve();
 assert.equal(await f.reserve('x','a',other),'DENIED');
 assert.equal(await f.reserve('x','a',head,'deploy'),'DENIED');
 assert.equal(await f.reserve('x','a',head,'squash',1),'DENIED');
 assert.equal(await f.reserve('x','a',head,'squash',0,'other/repo#1'),'DENIED');
 assert.equal(await f.reserve(),'RESERVED');
}));
test('Thin Core T3/T4: consume once, reject divergent same-key replay and serialize active resource',()=>fixture(async f=>{
 await f.approve(); await f.approve('b');
 assert.equal(await f.reserve(),'RESERVED');
 assert.equal(await f.reserve(),'REPLAY:reserved');
 assert.equal(await f.reserve('x','a',other),'CONFLICT');
 assert.equal(await f.reserve('y','a'),'DENIED');
 assert.equal(await f.reserve('y','b'),'HELD');
 assert.equal((await f.query("SELECT consumed FROM approvals WHERE id='b'"))[0].consumed,false);
 assert.equal(await f.claim('x',head,'fixture-agent'),'DENIED');
 assert.equal(await f.claim(),'DISPATCH');
 assert.equal(await f.claim(),'DENIED');
}));
test('Thin Core T4: stop/version or head changes fence a previously reserved dispatch',()=>fixture(async f=>{
 await f.approve();assert.equal(await f.reserve(),'RESERVED');
 await f.query("UPDATE control SET paused=true,version=version+1 WHERE id=1");
 assert.equal(await f.claim(),'ABORTED');
}));
test('Thin Core T4: stale head aborts without dispatch',()=>fixture(async f=>{
 await f.approve();await f.reserve();
 assert.equal(await f.claim('x',other),'ABORTED');
}));
test('Thin Core T5/T6: lost acknowledgement holds scope; independent exact effect unlocks it',()=>fixture(async f=>{
 await f.start();await f.query("UPDATE attempts SET state='reconcile' WHERE id='x'");
 await f.approve('b');assert.equal(await f.reserve('y','b'),'HELD');
 assert.equal(await f.verify('x','fixture-executor'),'HELD');
 assert.equal(await f.verify('x','fixture-verifier',other),'HELD');
 assert.equal(await f.verify('x','fixture-verifier',head,'invalid'),'HELD');
 assert.equal(await f.verify(),'VERIFIED');
 assert.equal(await f.verify(),'REPLAY');
 assert.equal(await f.verify('x','fixture-verifier',head,other),'CONFLICT');
 await assert.rejects(f.query("DELETE FROM receipts WHERE attempt_id='x'"),/immutable receipt/);
 assert.equal(await f.reserve('y','b'),'RESERVED');
}));
test('Thin Core T3/T8: actual transaction rollback restores consumed approval and reservation',()=>fixture(async f=>{
 await f.approve();await f.db.exec('BEGIN');
 assert.equal(await f.reserve(),'RESERVED');
 await f.db.exec('ROLLBACK');
 assert.equal((await f.query("SELECT consumed FROM approvals WHERE id='a'"))[0].consumed,false);
 assert.equal((await f.query('SELECT count(*)::int AS n FROM attempts'))[0].n,0);
 assert.equal(await f.reserve(),'RESERVED');
}));

test('Thin Core T2/T3: reserved approval scope cannot be rewritten or consumption reset',()=>fixture(async f=>{
 await f.approve();assert.equal(await f.reserve(),'RESERVED');
 await assert.rejects(f.query("UPDATE approvals SET head=$1 WHERE id='a'",[other]),/approval immutable/);
 await assert.rejects(f.query("UPDATE approvals SET consumed=false WHERE id='a'"),/approval immutable/);
 await assert.rejects(f.query("UPDATE approvals SET resource='other/repo#2' WHERE id='a'"),/approval immutable/);
 assert.equal(await f.claim(),'DISPATCH');
}));
test('Thin Core T3: revocation is irreversible and blocks reserved dispatch',()=>fixture(async f=>{
 await f.approve();await f.reserve();
 await f.query("UPDATE approvals SET revoked=true WHERE id='a'");
 await assert.rejects(f.query("UPDATE approvals SET revoked=false WHERE id='a'"),/approval immutable/);
 assert.equal(await f.claim(),'ABORTED');
}));

test('Thin Core native PostgreSQL: independent reservations, dispatch, and reconciliation', {skip:process.env.ULTRON_POSTGRES_TEST!=='1',timeout:90000},async()=>{
 const container=assertEphemeralPostgresService({
  containerId:process.env.ULTRON_POSTGRES_CONTAINER_ID,
  runDocker:args=>execFileSync('docker',args,{encoding:'utf8',timeout:10000})
 });
 const run=promisify(execFile);
 const schema='thin_core_'+randomBytes(8).toString('hex');
 const args=['exec','-i',container,'psql','-U','ultron','-d','ultron','-X','-q','-t','-A','-v','ON_ERROR_STOP=1'];
 const prelude="SET statement_timeout='15s'; SET search_path TO "+schema+";";
 const sql=async(statement)=>(await run('docker',[...args,'-c',prelude+statement],{timeout:20000,maxBuffer:1024*1024})).stdout.trim();
 const quote=x=>"'"+x.replaceAll("'","''")+"'";
 const reserveSql=(id,a)=>"SELECT reserve("+[id,a,resource,head,'squash'].map(quote).join(',')+",0);";
 const claimSql=id=>"SELECT claim("+[id,head,'fixture-executor'].map(quote).join(',')+");";
 const verifySql=(id,sha=effect)=>"SELECT verify_effect("+[id,'fixture-verifier',resource,head,sha].map(quote).join(',')+");";
 const approvalSql=id=>"INSERT INTO approvals(id,principal,resource,head,operation,paid_cents,version,expires_at) VALUES("+[id,'fixture-owner',resource,head,'squash'].map(quote).join(',')+",0,1,clock_timestamp()+interval '1 hour');";
 const evidence=[];
 async function until(fn){
  const deadline=Date.now()+8000;
  do{const v=await fn();if(v)return v;await delay(40);}while(Date.now()<deadline);
  assert.fail('native contention wait was not observed');
 }
 async function race(label,first,second,winner,loser){
  const holder=spawn('docker',args,{stdio:['pipe','pipe','pipe']});
  let out='',err='',closed=false,contender;
  holder.stdout.setEncoding('utf8').on('data',v=>out+=v);
  holder.stderr.setEncoding('utf8').on('data',v=>err+=v);
  holder.stdin.on('error',()=>{});
  const done=new Promise(resolve=>{holder.once('error',e=>{closed=true;resolve({code:-1,err:e.message});});holder.once('close',code=>{closed=true;resolve({code,err});});});
  try{
   holder.stdin.write(prelude+"SET idle_in_transaction_session_timeout='20s'; BEGIN; SELECT pg_backend_pid(); "+first+" SELECT 'holder-ready';\n");
   const holderPid=await until(()=>{const l=out.trim().split('\n');return /^\d+$/.test(l[0]??'')&&l[1]===winner&&l.includes('holder-ready')?l[0]:null;});
   const app=schema+'_'+label;
   contender=sql("SET application_name="+quote(app)+"; SELECT pg_backend_pid(); "+second).then(value=>({value}),error=>({error}));
   const blocked=await until(()=>sql("SELECT pid FROM pg_stat_activity WHERE application_name="+quote(app)+" AND wait_event_type='Lock' AND "+holderPid+"=ANY(pg_blocking_pids(pid));"));
   assert.match(blocked,/^\d+$/);
   assert.notEqual(blocked,holderPid);
   holder.stdin.end('COMMIT;\n');
   assert.equal((await done).code,0);
   const r=await contender;if(r.error)throw r.error;
   assert.deepEqual(r.value.split('\n'),[blocked,loser]);
   evidence.push({label,distinctBackends:true,observedLockWait:true,winner,loser});
  }finally{
   if(!closed){holder.stdin.end('ROLLBACK;\n');holder.kill();await done;}
   if(contender)await contender;
  }
 }
 let created=false;
 try{
  await sql('CREATE SCHEMA '+schema);created=true;
  await sql(ddl);
  assert.match(await sql('SHOW server_version'),/^16\./);
  await sql(approvalSql('a')+approvalSql('b'));
  await race('reserve',reserveSql('x','a'),reserveSql('y','b'),'RESERVED','HELD');
  assert.equal(await sql("SELECT count(*) FROM approvals WHERE consumed"),'1');
  assert.equal(await sql("SELECT consumed FROM approvals WHERE id='b'"),'f');
  await race('claim',claimSql('x'),claimSql('x'),'DISPATCH','DENIED');
  await sql("UPDATE attempts SET state='reconcile' WHERE id='x';");
  assert.equal(await sql(reserveSql('y','b')),'HELD');
  await race('verify',verifySql('x'),verifySql('x',other),'VERIFIED','CONFLICT');
  assert.equal(await sql("SELECT count(*) FROM receipts"),'1');
  assert.equal(await sql(verifySql('x')),'REPLAY');
  assert.equal(await sql("SELECT consumed FROM approvals WHERE id='b'"),'f');
  await assert.rejects(sql("UPDATE approvals SET consumed=false WHERE id='a'"),/approval immutable/);
  await assert.rejects(sql("DELETE FROM receipts WHERE attempt_id='x'"),/immutable receipt/);
  console.log(JSON.stringify({scope:'synthetic-native-transaction-contract',productionAccepted:false,nativePostgres:true,contention:evidence}));
 }finally{if(created)await sql('DROP SCHEMA '+schema+' CASCADE');}
});

test('Thin Core T2/T4: attempt scope cannot diverge from consumed approval',()=>fixture(async f=>{
 await f.approve();assert.equal(await f.reserve(),'RESERVED');
 await assert.rejects(f.query("UPDATE attempts SET head=$1 WHERE id='x'",[other]),/attempt immutable/);
 await assert.rejects(f.query("UPDATE attempts SET resource='other/repo#2' WHERE id='x'"),/attempt immutable/);
 assert.equal(await f.claim(),'DISPATCH');
}));
test('Thin Core T4/T6: verified attempts cannot reopen or disappear',()=>fixture(async f=>{
 await f.start();assert.equal(await f.verify(),'VERIFIED');
 await assert.rejects(f.query("UPDATE attempts SET state='reserved' WHERE id='x'"),/attempt transition/);
 await assert.rejects(f.query("DELETE FROM attempts WHERE id='x'"),/attempt immutable/);
 assert.equal(await f.claim(),'DENIED');assert.equal(await f.verify(),'REPLAY');
}));
test('Thin Core T5/T6: a dispatch cannot become verified without receipt',()=>fixture(async f=>{
 await f.start();
 await assert.rejects(f.query("UPDATE attempts SET state='verified' WHERE id='x'"),/attempt receipt required/);
 await f.approve('b');assert.equal(await f.reserve('y','b'),'HELD');
 assert.equal(await f.verify(),'VERIFIED');
}));
