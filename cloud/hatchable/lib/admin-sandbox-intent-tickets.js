import {createHash} from 'node:crypto';
import {verifyAdminSandboxExecutorIdentity} from './admin-sandbox-executor-identity.js';
import {validateAdminSandboxPlanBinding} from './admin-sandbox-passkey.js';
const hex=(v,n)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v);
const unavailable=()=>Error('Admin sandbox intent ticket unavailable');
const digest=v=>createHash('sha256').update(v).digest('hex');
// Private trusted coordinator adapter, never a public route or caller-selected DB.
export function createAdminSandboxIntentTickets({db,clock=()=>new Date().toISOString()}={}){
 if(typeof db?.query!=='function'||typeof clock!=='function')throw unavailable();
 const params=(r,x)=>{
  if(r?.schema!=='ultron.admin.attempt.v1'||r.repository!=='michaeljwilliams0123/Ultron.MW-Admin-Sandbox'||
   r.operation!=='repository.settings.update'||!/^admin:[a-z0-9][a-z0-9-]{7,90}$/.test(r.idempotencyKey||'')||
   !hex(r.planDigest,64)||typeof r.grantId!=='string'||r.grantId.length<6||r.grantId.length>256||
   !Number.isSafeInteger(r.installationId)||r.installationId<1||typeof r.precondition?.value!=='boolean'||
   Object.keys(r.precondition).length!==1||x?.schema!=='ultron.admin-sandbox-executor-identity.v1'||
   x.authorizesExecution!==false||x.providerWrites!==0||!hex(x.sha,40)||!hex(x.tokenIdDigest,64)||
   !Number.isSafeInteger(x.workflowRunId)||x.workflowRunId<1||x.workflowAttempt!==1||
   !Number.isSafeInteger(x.expiresAt)||!(x.expiresAt*1000>Date.parse(clock())))throw unavailable();
  return [r.idempotencyKey,r.planDigest,r.grantId,r.installationId,r.precondition.value,
   x.sha,x.workflowRunId,x.workflowAttempt,x.tokenIdDigest,x.expiresAt];
 };
 const query=async(sql,args)=>{
  try{const result=await db.query(sql,args);if(result?.rows?.length===1)return result.rows[0].key;}catch{}
  throw unavailable();
 };
 return Object.freeze({
  async issue(record,identity){
   const args=params(record,identity);
   const ticket=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''),hash=digest(ticket);
   if(await query('SELECT brain_issue_admin_sandbox_ticket($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS key',[hash,...args])!==hash)throw unavailable();
   return ticket;
  },
  async claim(record,identity,ticket){
   const args=params(record,identity);
   if(!hex(ticket,64))throw unavailable();
   if(await query('SELECT brain_claim_admin_sandbox_ticket($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS key',[digest(ticket),...args])!==args[0])throw unavailable();
  }
 });
}
// Source-only authenticated coordinator. The host must supply all dependencies
// from trusted configuration. No route invokes this handler yet.
export function createAdminSandboxIntentCoordinator({db,installationId,readMain,fetchJwks}={}){
 if(!Number.isSafeInteger(installationId)||installationId<1||installationId===179066535||
    typeof readMain!=='function')throw unavailable();
 const tickets=createAdminSandboxIntentTickets({db});
 return Object.freeze({
  async handle({body,token}={}){
   try{
    const serialized=JSON.stringify(body);
    if(typeof serialized!=='string'||serialized.length>12000)throw unavailable();
    const request=JSON.parse(serialized);
    const keys=request?.mode==='issue'?['mode','plan','grantId']:
     request?.mode==='claim'?['mode','plan','grantId','ticket']:null;
    if(!keys||Object.keys(request).length!==keys.length||
     !keys.every(k=>Object.hasOwn(request,k))||
     typeof request.grantId!=='string'||!/^[A-Za-z0-9_-]{6,256}$/.test(request.grantId))throw unavailable();
    const bound=await validateAdminSandboxPlanBinding(request.plan);
    if(!bound)throw unavailable();
    const identity=await verifyAdminSandboxExecutorIdentity({token,fetchJwks,readMain});
    const record={schema:'ultron.admin.attempt.v1',repository:request.plan.repository,
     operation:request.plan.operation,idempotencyKey:request.plan.idempotencyKey,
     planDigest:bound.digest,grantId:request.grantId,installationId,precondition:request.plan.expected};
    if(request.mode==='issue'){
     const ticket=await tickets.issue(record,identity);
     return Object.freeze({status:'ticket-issued',ticket,authorizesExecution:false,providerWrites:0});
    }
    await tickets.claim(record,identity,request.ticket);
    return Object.freeze({status:'dispatch-claimed',idempotencyKey:record.idempotencyKey,
     planDigest:record.planDigest,providerWrites:0});
   }catch{throw unavailable();}
  }
 });
}
