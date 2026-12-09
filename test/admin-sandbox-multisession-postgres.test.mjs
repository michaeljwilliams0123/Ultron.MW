// Effectful native PostgreSQL test. All fixtures live in a disposable schema.
// No live owner credentials, provider requests or deployment are used.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile,spawn} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
import {createAdminSandboxIntentTickets} from '../cloud/hatchable/lib/admin-sandbox-intent-tickets.js';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {ADMIN_SANDBOX_POLICY_SHA as policy,createPostgresAdminSandboxAdmission} from '../src/admin-sandbox-postgres-admission.mjs';

const run=promisify(execFile);
const enabled=process.env.ULTRON_POSTGRES_TEST==='1';

test('independent PostgreSQL sessions serialize sandbox admin admission and preserve the losing grant',
 {skip:!enabled,timeout:45000},async()=>{
 const container=process.env.ULTRON_POSTGRES_CONTAINER_ID;
 const socket=process.env.ULTRON_ADMIN_TEST_SOCKET;
 if(container)assert.match(container,/^[a-f0-9]{12,64}$/);
 else assert.match(socket??'',/^\/tmp\/[a-zA-Z0-9_/-]+$/,'a disposable local Unix socket or CI container is required');
 const flags=['-U','ultron','-d','ultron','-X','-q','-t','-A','-F','|','-v','ON_ERROR_STOP=1'];
 const bin=container?'docker':'psql';
 const args=container?['exec','-i',container,'psql',...flags]:['-h',socket,...flags];
 const schema='admin_sandbox_test_'+randomBytes(8).toString('hex');
 const prelude="SET statement_timeout='15s'; SET search_path TO "+schema+";";
 const sql=async(s)=>(await run(bin,[...args,'-c',prelude+s],{timeout:20000})).stdout.trim();
 const migrations=['0008_admin_grants.sql','0010_runtime_stop.sql','0016_owner_autonomy_profile.sql',
  '0033_owner_passkey_authority.sql','0034_owner_passkey_enrollment.sql','0046_admin_passkey_stepup.sql','0060_admin_sandbox_admission.sql','0062_admin_sandbox_executor_binding.sql','0063_admin_sandbox_intent_tickets.sql'];
 const hash='f'.repeat(64);
 const resource=d=>'ultron:github:michaeljwilliams0123/Ultron.MW-Admin-Sandbox:sha256:'+d;
 const call=k=>"SELECT brain_reserve_admin_sandbox('admin:sandbox-"+k+"','"+k.repeat(64)+"','grant-"+k+"',123,false)";
 const state=()=>sql("SELECT (SELECT string_agg(state,',' ORDER BY state) FROM brain_admin_sandbox_attempts),"+
  "(SELECT count(*) FROM brain_admin_passkey_stepup_challenges WHERE consumed_at IS NOT NULL),"+
  "(SELECT consumed_at IS NULL FROM brain_admin_passkey_stepup_challenges WHERE owner_grant_id='grant-b')");
 let holder,holderDone,contender;
 try{
  await sql('CREATE SCHEMA '+schema);
  for(const file of migrations)await sql(readFileSync(new URL('../cloud/hatchable/migrations/'+file,import.meta.url),'utf8'));
  await sql(`UPDATE brain_owner_autonomy_profile SET preset='release' WHERE id=1;
   INSERT INTO brain_authority_grants (grant_id,objective_id,actor,operation,resource,policy_sha,expires_at) VALUES
    ('fixture-enroll','enroll','mcp:ultron','owner.passkey.enroll','owner-passkey:sandboxcredential12345','${hash}',now()+interval '4 minutes'),
    ('fixture-enable','enable','mcp:ultron','owner.admin.passkey.enable','owner-passkey:sandboxcredential12345:admin=true:vault=false:events=false','${hash}',now()+interval '4 minutes');
   INSERT INTO brain_owner_passkeys (credential_id,public_key_spki,label,enrollment_key,enrollment_fingerprint,enrolled_grant_id)
    VALUES ('sandboxcredential12345',repeat('A',100),'synthetic','sandbox-multisession-fixture','${hash}','fixture-enroll');
   INSERT INTO brain_admin_passkey_capabilities(credential_id,allow_admin_executor,approval_grant_id,approved_until)
    VALUES ('sandboxcredential12345',true,'fixture-enable',now()+interval '3 minutes');`);
  for(const k of ['a','b']){
   await sql(`INSERT INTO brain_authority_grants (grant_id,objective_id,actor,operation,resource,policy_sha,expires_at)
    VALUES ('grant-${k}','admin:sandbox-${k}','mcp:ultron','repository.settings.update','${resource(k.repeat(64))}','${policy}',now()+interval '3 minutes');
    INSERT INTO brain_admin_passkey_stepup_challenges (challenge_id,challenge,credential_id,owner_grant_id,actor,operation,resource,policy_sha,profile_version,stop_version,expires_at)
    SELECT 'admin-stepup-multisession-${k}',repeat('${k}',43),'sandboxcredential12345','grant-${k}','mcp:ultron','repository.settings.update',
     '${resource(k.repeat(64))}','${policy}',a.version,c.version,now()+interval '2 minutes'
    FROM brain_owner_autonomy_profile a CROSS JOIN brain_runtime_control c WHERE a.id=1 AND c.id=1;
    UPDATE brain_admin_passkey_stepup_challenges SET verified_at=clock_timestamp() WHERE owner_grant_id='grant-${k}';`);
  }
  const ticketRecord={schema:'ultron.admin.attempt.v1',
   repository:'michaeljwilliams0123/Ultron.MW-Admin-Sandbox',operation:'repository.settings.update',
   idempotencyKey:'admin:sandbox-b',planDigest:'b'.repeat(64),grantId:'grant-b',
   installationId:123,precondition:{value:false}};
  const ticketIdentity={schema:'ultron.admin-sandbox-executor-identity.v1',sha:'a'.repeat(40),
   workflowRunId:12347,workflowAttempt:1,tokenIdDigest:'e'.repeat(64),
   expiresAt:Math.floor(Date.now()/1000)+115,authorizesExecution:false,providerWrites:0};
  const ticketAdapter=()=>createAdminSandboxIntentTickets({db:{query:async(statement,params)=>{
   const literal=v=>typeof v==='string'?"'"+v.replaceAll("'","''")+"'":String(v);
   const result=await sql('SELECT pg_backend_pid(); PREPARE ticket_exec AS '+statement+
    '; EXECUTE ticket_exec('+params.map(literal).join(',')+');');
   const [backend,key]=result.split('\n');
   assert.match(backend,/^\d+$/);
   return {rows:[{key:key||null}]};
  }}});
  const ticket=await ticketAdapter().issue(ticketRecord,ticketIdentity);
  assert.equal(await sql("SELECT ticket_digest FROM brain_admin_sandbox_intent_tickets WHERE idempotency_key='admin:sandbox-b'"),createHash('sha256').update(ticket).digest('hex'));
  // Hold the first reservation open; observe the second backend actually
  // blocked by that transaction before allowing the first to commit.
  holder=spawn(bin,args,{stdio:['pipe','pipe','pipe']});
  let output='',err='';
  holder.stdout.setEncoding('utf8').on('data',s=>{output+=s;});
  holder.stderr.setEncoding('utf8').on('data',s=>{err+=s;});
  holder.stdin.on('error',()=>{});
  holderDone=new Promise(resolve=>{
   holder.once('error',e=>resolve({code:-1,err:e.message}));
   holder.once('close',code=>resolve({code,err}));
  });
  const until=async(fn)=>{
   const deadline=Date.now()+8000;
   do{const found=await fn();if(found)return found;await delay(35);}while(Date.now()<deadline);
   assert.fail('multi-session synchronization not observed: '+err);
  };
  holder.stdin.write(prelude+" SET idle_in_transaction_session_timeout='20s'; BEGIN; SELECT pg_backend_pid(); "+call('a')+";\n");
  const pid=await until(()=>{
   const [p,key]=output.trim().split('\n');
   return /^\d+$/.test(p)&&key==='admin:sandbox-a'?p:null;
  });
  const label=schema+'_contender';
  contender=sql("SET application_name='"+label+"'; SELECT pg_backend_pid(); "+call('b')+";").then(value=>({value}),error=>({error}));
  const blockedPid=await until(()=>sql("SELECT pid FROM pg_stat_activity WHERE application_name='"+label+
   "' AND wait_event_type='Lock' AND "+pid+"=ANY(pg_blocking_pids(pid))"));
  assert.match(blockedPid,/^\d+$/);
  assert.notEqual(blockedPid,pid);
  assert.equal(await state(),'|0|t','uncommitted reservation not visible to independent observer');
  holder.stdin.end('COMMIT;\n');
  assert.deepEqual(await holderDone,{code:0,err:''});
  const observed=await contender;
  if(observed.error)throw observed.error;
  assert.equal(observed.value,blockedPid,'contender returns its PID and a null reservation');
  assert.equal(await state(),'reserved|1|t');
  // Exercise the real adapter SQL from two independent native backends.
  // PREPARE binds only these fixed synthetic fixture values, never user input.
  const claimRecord={schema:'ultron.admin.attempt.v1',
   repository:'michaeljwilliams0123/Ultron.MW-Admin-Sandbox',operation:'repository.settings.update',
   idempotencyKey:'admin:sandbox-a',planDigest:'a'.repeat(64),grantId:'grant-a',
   installationId:123,precondition:{value:false}};
  const bindingExpiry=Math.floor(Date.now()/1000)+120;
  const claimAdapter=(run)=>createPostgresAdminSandboxAdmission({executorIdentity:{
   schema:'ultron.admin-sandbox-executor-identity.v1',sha:'a'.repeat(40),workflowRunId:run,
   workflowAttempt:1,tokenIdDigest:(run===12345?'b':'c').repeat(64),expiresAt:bindingExpiry,
   authorizesExecution:false,providerWrites:0
  },db:{query:async(statement,params)=>{
   const literal=v=>typeof v==='string'?"'"+v.replaceAll("'","''")+"'":String(v);
   const value=await sql('SELECT pg_backend_pid(); PREPARE claim_dispatch AS '+statement+
    '; EXECUTE claim_dispatch('+params.map(literal).join(',')+');');
   const [backend,key]=value.split('\n');
   assert.match(backend,/^\d+$/);
   return {rows:key?[{key}]:[]};
  }}});
  const claims=await Promise.allSettled([claimAdapter(12345).ledger.assertDispatch(claimRecord),
   claimAdapter(12346).ledger.assertDispatch(claimRecord)]);
  assert.equal(claims.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(claims.filter(x=>x.status==='rejected'&&/authority lost/.test(x.reason.message)).length,1);
  assert.equal(await sql('SELECT count(*) FROM brain_admin_sandbox_attempts WHERE dispatch_claimed_at IS NOT NULL'),'1');
  assert.equal(await sql('SELECT count(*) FROM brain_admin_sandbox_executor_bindings'),'1');
  const winner=Number(await sql('SELECT workflow_run_id FROM brain_admin_sandbox_executor_bindings'));
  assert.ok([12345,12346].includes(winner));
  await assert.rejects(sql("UPDATE brain_admin_sandbox_attempts SET state='aborted-before-dispatch',finished_at=clock_timestamp()"),/check constraint/);

  await sql("UPDATE brain_admin_sandbox_attempts SET state='reconcile-required',dispatch_status=200,finished_at=clock_timestamp()");
  assert.equal(await sql(call('b')),'');
  assert.equal(await state(),'reconcile-required|1|t','unresolved write holds slot without consuming the other grant');
  // Negative readback persists durable evidence without releasing the unresolved slot.
  const reconcileAdapter=()=>createPostgresAdminSandboxAdmission({db:{query:async(statement,params)=>{
   const literal=v=>typeof v==='string'?"'"+v.replaceAll("'","''")+"'":String(v);
   const value=await sql('SELECT pg_backend_pid(); PREPARE rec_exec AS '+statement+
    '; EXECUTE rec_exec('+params.map(literal).join(',')+');');
   const [backend,outcome]=value.split('\n');
   assert.match(backend,/^\d+$/);
   return {rows:[{outcome:outcome||null}]};
  }}});
  const nowIso=new Date().toISOString();
  const negRec=await reconcileAdapter().ledger.reconcile({
   schema:'ultron.admin.reconcile.v1',idempotencyKey:'admin:sandbox-a',planDigest:'a'.repeat(64),
   grantId:'grant-a',installationId:123,expectedValue:false,observedValue:false,targetValue:true,
   evidenceDigest:'c'.repeat(64),observedAt:nowIso
  });
  assert.equal(negRec.outcome,'held-negative-readback');
  assert.equal(await sql(call('b')),'');
  // Competing independent PostgreSQL reconcilers race on positive readback: exactly one resolves.
  const recArgs={
   schema:'ultron.admin.reconcile.v1',idempotencyKey:'admin:sandbox-a',planDigest:'a'.repeat(64),
   grantId:'grant-a',installationId:123,expectedValue:false,observedValue:true,targetValue:true,
   evidenceDigest:'d'.repeat(64),observedAt:nowIso
  };
  const racers=await Promise.allSettled([
   reconcileAdapter().ledger.reconcile(recArgs),
   reconcileAdapter().ledger.reconcile(recArgs)
  ]);
  assert.equal(racers.filter(x=>x.status==='fulfilled'&&x.value.outcome==='reconciled-verified').length,1);
  assert.equal(racers.filter(x=>x.status==='rejected'&&/already resolved/.test(x.reason.message)).length,1);
  assert.equal(await sql("SELECT state FROM brain_admin_sandbox_attempts WHERE idempotency_key='admin:sandbox-a'"),'reconciled-verified');
  assert.equal(await sql("SELECT count(*) FROM brain_admin_sandbox_reconciliations WHERE idempotency_key='admin:sandbox-a'"),'2');
  assert.equal(await sql(call('b')),'admin:sandbox-b');
  const nextRecord={...claimRecord,idempotencyKey:'admin:sandbox-b',planDigest:'b'.repeat(64),grantId:'grant-b'};
  await assert.rejects(claimAdapter(winner).ledger.assertDispatch(nextRecord),/authority lost/);
  assert.equal(await sql("SELECT count(*) FROM brain_admin_sandbox_attempts WHERE idempotency_key='admin:sandbox-b' AND dispatch_claimed_at IS NULL"),'1');
  assert.equal(await sql('SELECT count(*) FROM brain_admin_sandbox_executor_bindings'),'1');
  const ticketRace=await Promise.allSettled([
   ticketAdapter().claim(ticketRecord,ticketIdentity,ticket),
   ticketAdapter().claim(ticketRecord,ticketIdentity,ticket)
  ]);
  assert.equal(ticketRace.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(ticketRace.filter(x=>x.status==='rejected'&&/unavailable/.test(x.reason.message)).length,1);
  assert.equal(await sql("SELECT count(*) FROM brain_admin_sandbox_intent_tickets WHERE consumed_at IS NOT NULL"),'1');
  assert.equal(await sql("SELECT count(*) FROM brain_admin_sandbox_executor_bindings WHERE idempotency_key='admin:sandbox-b'"),'1');
  await assert.rejects(ticketAdapter().claim(ticketRecord,ticketIdentity,ticket),/unavailable/);
  console.log('Sandbox admission evidence: distinct backends, observed lock wait, one committed reservation, losing grant unconsumed, unresolved slot retained, competing reconcilers serialized.');
 }finally{
  if(holder&&!holder.stdin.writableEnded)holder.stdin.end('ROLLBACK;\n');
  if(holderDone)await holderDone;
  if(contender)await contender;
  await sql('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
 }
});

// Register the independent Thin Core native contract in the existing CI entrypoint.
if (process.env.ULTRON_POSTGRES_TEST === '1') await import('./thin-core-contract.test.mjs');
