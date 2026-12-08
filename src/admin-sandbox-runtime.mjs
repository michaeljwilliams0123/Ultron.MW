// Trusted Node composition only; no public route, no credential material returned.
// The caller must supply server-owned configuration and database access.
import {verifyAdminSandboxExecutorIdentity} from '../cloud/hatchable/lib/admin-sandbox-executor-identity.js';
import {generateAppJwt} from '../scripts/verify-admin-operator.mjs';
import {createAdminSandboxGitHubTransport} from './admin-github-transport.mjs';
import {createPostgresAdminSandboxAdmission} from './admin-sandbox-postgres-admission.mjs';
import {executeAdminSandboxOperation,validateAdminSandboxPlan} from './admin-executor.mjs';
const OWNER='michaeljwilliams0123',REPO=OWNER+'/Ultron.MW-Admin-Sandbox',ID=1475989901;
const ROOT='/repos/'+REPO,API='https://api.github.com';
const iso=()=>new Date().toISOString();
const check=(condition)=>{if(!condition)throw Error('sandbox-installation-unverified');};
const exactPermissions=p=>p&&Object.keys(p).length===2&&p.administration==='write'&&p.metadata==='read';
const exactRepo=r=>r?.id===ID&&r.full_name===REPO;
const held=(reason)=>({state:'held',reason,productionAccepted:false});
// Existing isolated runtime candidate; not a hosted execution route.
export async function executeAdminSandboxWithInstallation(options={}){
 return executeWithInstallation(options);
}
// Source-only composition. A future server-owned route must supply its own
// trusted dependencies, OIDC token and canonical-main readback, not caller configuration.
export async function executeAuthenticatedAdminSandboxWithInstallation(options={}){
 const {oidcToken,fetchJwks,readMain,clock=iso}=options;
 let executorIdentity;
 try{
  executorIdentity=await verifyAdminSandboxExecutorIdentity({token:oidcToken,fetchJwks,readMain,clock:()=>Date.parse(clock())});
 }catch{return Object.freeze({...held('sandbox-executor-identity-unavailable'),tokenRevoked:null});}
 return executeWithInstallation(options,{executorIdentity,readMain});
}
async function executeWithInstallation({db,plan,configuration,fetchImpl=globalThis.fetch,clock=iso}={},binding){
 let token,executionStarted=false,result;
 let tokenRevoked=null;
 const send=async(path,method,credential,body)=>{
  try{return await fetchImpl(API+path,{method,headers:{
   Accept:'application/vnd.github+json',Authorization:'Bearer '+credential,
   'X-GitHub-Api-Version':'2026-03-10',
   ...(body===undefined?{}:{'Content-Type':'application/json'})
  },redirect:'error',signal:AbortSignal.timeout(15000),...(body===undefined?{}:{body:JSON.stringify(body)})});}
  catch{throw Error('sandbox-provider-unavailable');}
 };
 const read=async(path,credential)=>{
  const r=await send(path,'GET',credential);check(r?.status===200);return r.json();
 };
 try{
  plan=JSON.parse(JSON.stringify(plan));
  const validation=validateAdminSandboxPlan(plan,clock());
  const admission=createPostgresAdminSandboxAdmission({db,clock,executorIdentity:binding?.executorIdentity});
  const ledger=binding?Object.freeze({...admission.ledger,assertDispatch:async(record)=>{
   // Recheck canonical main immediately before claiming the durable dispatch.
   check(await binding.readMain()===binding.executorIdentity.sha);
   await admission.ledger.assertDispatch(record);
  }}):admission.ledger;
  const controls=await admission.control.read();check(controls.paused===false&&controls.revoked===false);
  await admission.authority.verify(plan,validation.planDigest);
  // No mint before a valid, unconsumed, owner-verified grant.
  const appId=Number(configuration?.appId),installationId=Number(configuration?.installationId);
  check(Number.isSafeInteger(appId)&&appId>0&&appId!==5633654&&
   Number.isSafeInteger(installationId)&&installationId>0&&installationId!==179066535&&
   typeof configuration?.privateKey==='string'&&typeof fetchImpl==='function');
  const privateKey=configuration.privateKey;
  const jwt=()=>generateAppJwt(String(appId),privateKey,Math.floor(Date.parse(clock())/1000));
  const exactInstallation=i=>i?.id===installationId&&i.app_id===appId&&i.account?.login===OWNER&&
   i.suspended_at===null&&i.permissions?.administration==='write'&&i.permissions?.metadata==='read';
  const app=await read('/app',jwt());
  check(app?.id===appId&&app.owner?.login===OWNER&&/^[a-z0-9][a-z0-9-]{2,70}$/.test(app.slug||''));
  const actorRef='github-app:'+app.slug;
  const verifyInstallation=async()=>{
   const credential=jwt();
   check(exactInstallation(await read('/app/installations/'+installationId,credential)));
   check(exactInstallation(await read(ROOT+'/installation',credential)));
  };
  await verifyInstallation();
  const response=await send('/app/installations/'+installationId+'/access_tokens','POST',jwt(),
   {repository_ids:[ID],permissions:{administration:'write'}});
  check(response?.status===201);
  const grant=await response.json();
  if(typeof grant?.token==='string'&&grant.token)token=grant.token;
  const expiresAt=grant?.expires_at,expiry=Date.parse(expiresAt),now=Date.parse(clock());
  check(token&&Number.isFinite(now)&&expiry>now&&expiry<=now+65*60000&&
   exactPermissions(grant.permissions)&&Array.isArray(grant.repositories)&&
   grant.repositories.length===1&&exactRepo(grant.repositories[0]));
  const observed=await read(ROOT,token);
  check(exactRepo(observed)&&typeof observed.delete_branch_on_merge==='boolean');
  const identity=Object.freeze({source:'github-installation-token-readback',verified:true,principal:'admin-app',
   repository:REPO,repositoryId:ID,installationId,actorRef,expiresAt,
   permissions:Object.freeze({administration:'write',metadata:'read'})});
  const github=createAdminSandboxGitHubTransport({fetchImpl,getToken:async()=>{
   check(Date.parse(clock())<expiry&&(!binding||Date.parse(clock())<binding.executorIdentity.expiresAt*1000));return {token};
  }});
  executionStarted=true;
  result=await executeAdminSandboxOperation(plan,{...admission,ledger,clock,github,identity:{read:async()=>{
   check(Date.parse(clock())<expiry);await verifyInstallation();return identity;
  }}});
 }catch{
  result=executionStarted?{state:'reconcile-required',reason:'sandbox-execution-outcome-unavailable'}:held('sandbox-authority-or-installation-unavailable');
 }finally{
  if(token){
   try{const revoked=await send('/installation/token','DELETE',token);tokenRevoked=revoked?.status===204;}
   catch{tokenRevoked=false;}
   token=undefined;
  }
 }
 return Object.freeze({...result,tokenRevoked,productionAccepted:false});
}
