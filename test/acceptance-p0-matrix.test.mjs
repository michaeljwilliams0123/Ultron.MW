import test from 'node:test';
import assert from 'node:assert/strict';
import {assertOwnerConfirmedPlanOnly} from '../src/providers/chatgpt-plan-only-policy.mjs';
import {assertUnifiedGitHubIdentity,assertOperationAuthorization,requiredTokenPermissions} from '../src/github-principal-policy.mjs';
import {classifySlot,planRecovery} from '../src/scheduler/slot-ledger.mjs';
import {normalizeRange,indexRows,planAcknowledgments} from '../src/relay-checkpoint.mjs';

// Four independent Cartesian products, 8^4 vectors each. No live I/O,
// provider credentials, random seeds, database mocks, or paid inference.
const at=Date.parse('2026-12-09T12:00:00.000Z'), iso=n=>new Date(n).toISOString();
const H=3600000, repo='michaeljwilliams0123/Ultron.MW';
function matrix(axes,visit){
 let n=0; const walk=(prefix,i)=>{
  if(i===axes.length){visit(prefix,n++);return;}
  for(const v of axes[i])walk([...prefix,v],i+1);
 };
 walk([],0);assert.equal(n,4096);
}
function verdict(fn,allowed,pattern,label){
 if(allowed)assert.ok(fn(),label);
 else assert.throws(fn,pattern,label);
}

test('4096 plan-only acknowledgment combinations: exact binding, cost and time boundaries',()=>{
 const limits=[1,50,99,0,100,101,NaN,'50'];
 const credits=[false,true,null,undefined,0,'false',[],{}];
 const times=[-24*H-1,-24*H,-24*H+1,-H,0,300000,300001,NaN];
 const bindings=['exact','subject','client','host','kind','no-subject','no-client','no-host'];
 matrix([limits,credits,times,bindings],([limit,credit,dt,binding],i)=>{
  const credential={kind:'chatgpt-plan-oauth',subject:'fixture-subject',client_id:'oaiapp_fixture',ext_agent_host_id:'fixture-host'};
  const confirmation={kind:'owner-confirmed-plan-only-settings',subject:credential.subject,clientId:credential.client_id,hostId:credential.ext_agent_host_id,appLimitPercent:limit,appCreditsEnabled:credit,confirmedAt:Number.isNaN(dt)?'invalid':iso(at+dt)};
  const key={subject:'subject',client:'clientId',host:'hostId',kind:'kind','no-subject':'subject','no-client':'clientId','no-host':'hostId'}[binding];
  if(binding.startsWith('no-'))delete confirmation[key];else if(key)confirmation[key]='different';
  const ok=[1,50,99].includes(limit)&&credit===false&&Number.isFinite(dt)&&dt>=-24*H&&dt<=300000&&binding==='exact';
  verdict(()=>assertOwnerConfirmedPlanOnly(credential,confirmation,{now:at}),ok,/chatgpt-plan-only-settings-not-confirmed/,'plan vector '+i);
 });
});

test('4096 scoped GitHub App/grant combinations: operation, identity, expiry and exact authorization',()=>{
 const operations=['identity.read','repair.branch.create','repair.pr.create','actions.verify.dispatch','actions.enable','actions.disable','repository.settings.update','webhooks.ping'];
 const expiry=[-1,0,1,30000,599999,600000,600001,3600001];
 const identityCases=['exact','wrong-repo','wrong-repo-id','wrong-installation-type','unverified','wrong-operation','extra-permission','wrong-principal'];
 const grantCases=['exact','wrong-source','wrong-repo','wrong-digest','wrong-key','wrong-installation','wrong-actor','unverified'];
 matrix([operations,expiry,identityCases,grantCases],([operation,dt,idCase,grantCase],i)=>{
  const step=['actions.enable','actions.disable','repository.settings.update','webhooks.ping'].includes(operation);
  const identity={source:'github-installation-token-readback',verified:true,principal:'ultron-github-app',repository:repo,repositoryId:1424939667,installationId:7,actorRef:'github-app:fixture-app',expiresAt:iso(at+dt),operation,permissions:requiredTokenPermissions(operation)};
  const badIdentity={'wrong-repo':{repository:'fixture/other'},'wrong-repo-id':{repositoryId:1},'wrong-installation-type':{installationId:'7'},unverified:{verified:false},'wrong-operation':{operation:'wrong'},'extra-permission':{permissions:{...identity.permissions,administration:'read'}},'wrong-principal':{principal:'fixture-other'}};
  Object.assign(identity,badIdentity[idCase]??{});
  const context={operation,planDigest:'a'.repeat(64),idempotencyKey:'matrix-key-'+i,installationId:7,now:iso(at)};
  const grant={source:step?'owner-step-up-authorization':'owner-standing-authorization',verified:true,actor:'michaeljwilliams0123',repository:repo,operation,planDigest:context.planDigest,idempotencyKey:context.idempotencyKey,installationId:7,grantId:'fixture-grant-'+i,expiresAt:iso(at+dt)};
  const badGrant={'wrong-source':{source:step?'owner-standing-authorization':'owner-step-up-authorization'},'wrong-repo':{repository:'fixture/other'},'wrong-digest':{planDigest:'b'.repeat(64)},'wrong-key':{idempotencyKey:'fixture-other'},'wrong-installation':{installationId:8},'wrong-actor':{actor:'fixture-agent'},unverified:{verified:false}};
  Object.assign(grant,badGrant[grantCase]??{});
  verdict(()=>assertUnifiedGitHubIdentity(identity,context),idCase==='exact'&&dt>0&&dt<=H,/identity or token profile invalid/,'identity vector '+i);
  verdict(()=>assertOperationAuthorization(grant,context),grantCase==='exact'&&dt>0&&dt<=600000,/authorization invalid or missing/,'grant vector '+i);
 });
});

test('4096 scheduler boundary combinations: lag, recovery classification and missing-slot ordering',()=>{
 const hours=[0,1,5,6,23,24,47,168], minutes=[0,1,16,17,18,30,58,59];
 const lagMs=[null,-1,0,1,60000,60001,900000,900001];
 const states=[['pending',false,60],['done',false,60],['failed',false,60],['done',true,60],['pending',true,900],['done',false,900],['failed',false,900],['done',true,900]];
 matrix([hours,minutes,lagMs,states],([hour,minute,lag,state],i)=>{
  const [status,recovery,slo]=state,t=at-hour*H,scheduledHour=iso(t).slice(0,13)+':00Z';
  const pickup=lag===null?null:iso(t+minute*60000+lag);
  const slot=classifySlot({scheduledHour,actualPickupAt:pickup,declaredMinute:minute,recovery,completionStatus:status,sloSeconds:slo});
  const expectedLag=lag===null?null:Math.max(0,Math.ceil(lag/1000));
  const natural=lag!==null&&!recovery,breach=!natural||lag<0||status==='failed'||expectedLag>slo;
  assert.equal(slot.pickupLagSeconds,expectedLag,'lag '+i);
  assert.equal(slot.classification,lag===null?'missing':recovery?'recovery':'scheduled');
  assert.equal(slot.sloBreach,breach);
  assert.equal(slot.primaryOnTime,natural&&status==='done'&&!breach);
  const prior=Array.from({length:6},(_,j)=>iso(t-(j+1)*H).slice(0,13)+':00Z');
  const lookback=1+(minute%6),known=prior.filter((_,j)=>((i>>j)&1)===1);
  assert.deepEqual(planRecovery({now:iso(t+30000),existingKeys:known,lookbackHours:lookback}),prior.slice(0,lookback).filter(k=>!known.includes(k)).reverse());
 });
});

test('4096 relay checkpoint combinations: identity conflicts, acknowledgment loops and connector holds',()=>{
 const senders=['Gemini','Gemini (session-declared)','gemini','ChatGPT','Grok','Unknown','','Gemini impostor'];
 const recipients=['ChatGPT','ChatGPT / Grok','Grok / ChatGPT','Gemini','Grok','chatgpt','','ChatGPT-other'];
 const types=['coordination','verification','receipt','ack','acknowledgment','acknowledgement',' ACK ','canary'];
 const modes=['new','identical','conflict','existing-ack','referenced','correlation-only','no-correlation','no-body'];
 matrix([senders,recipients,types,modes],([sender,recipient,type,mode],i)=>{
  const id='fixture-message-'+i,corr='fixture-correlation-'+i, row=[id,mode==='no-correlation'?'':corr,iso(at),sender,recipient,type,mode==='no-body'?'':'fixture body','OPEN'];
  const rows=[row];
  if(mode==='identical')rows.push([...row]);
  if(mode==='conflict')rows.push([...row.slice(0,6),'different body',row[7]]);
  if(mode==='existing-ack')rows.push(['CG-ACK-'+id,corr,iso(at),'ChatGPT','Gemini','ack','accepted','DONE']);
  if(mode==='referenced'||mode==='correlation-only')rows.push(['reply-'+id,corr,iso(at),'ChatGPT','Gemini','receipt',mode==='referenced'?'Reviewed '+id:'unrelated','DONE']);
  if(mode==='conflict'){
   assert.throws(()=>indexRows(rows,'Messages'),/RELAY_DEDUP_CONFLICT/);
   assert.throws(()=>planAcknowledgments(rows,id),/RELAY_DEDUP_CONFLICT/);
  }else{
   const eligible=['Gemini','Gemini (session-declared)','gemini'].includes(sender)&&['ChatGPT','ChatGPT / Grok','Grok / ChatGPT'].includes(recipient)&&['coordination','verification','receipt','canary'].includes(type)&&['new','identical','correlation-only'].includes(mode);
   const result=planAcknowledgments(rows,id);
   assert.equal(result.length,eligible?1:0,'relay '+i);
   if(eligible){assert.equal(result[0].ackId,'CG-ACK-'+id);assert.equal(result[0].disposition,mode==='correlation-only'?'REVIEW_CORRELATION':'REVIEW_SUBSTANCE');}
  }
  // Exercise actual connector error classification without an actual connector.
  const status=[401,403,429,500][i%4];
  assert.throws(()=>normalizeRange({error:{status}},'Messages!A1:I60'),e=>e.code==='RELAY_READ_INCOMPLETE'&&e.providerStatus===status&&e.diagnosticState===(status===429?'CONNECTOR_RATE_LIMITED':status===401||status===403?'CONNECTOR_AUTH_HOLD':'CONNECTOR_ERROR'));
 });
});
