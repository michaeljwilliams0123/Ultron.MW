/**
 * Executable, opt-in GitHub Admin App operations.
 *
 * Does not mint tokens, impersonate the owner, modify protected main,
 * or authorize itself. A trusted composition root must inject independently
 * observed installation identity, owner grant verification, durable ledger,
 * stop state, and an authenticated GitHub transport.
 *
 * Reserve-before-write prevents an uncertain API response from causing a
 * second external mutation. The normal caller MUST NOT retry an uncertain
 * write: reconcile its expected postcondition by independent readback.
 */
import {createHash} from 'node:crypto';

const REPO='michaeljwilliams0123/Ultron.MW';
const REPO_ID=1424939667;
const PRIMARY=Object.freeze({repository:REPO,repositoryId:REPO_ID});
const SANDBOX=Object.freeze({repository:'michaeljwilliams0123/Ultron.MW-Admin-Sandbox',repositoryId:1475989901});
const SHA=/^[a-f0-9]{40}$/;
const ID_KEY=/^admin:[a-z0-9][a-z0-9-]{7,90}$/;
const ALLOWED_WORKFLOWS=new Set([
 // The Continuum supervisor now runs inside council-debate.yml (26 -> 8
 // consolidation); its retired standalone filename is no longer a target.
 'verify.yml','council-debate.yml'
]);
const METHODS=Object.freeze({
 'actions.dispatch':{permission:'actions',mode:'routine'},
 'actions.rerun_failed':{permission:'actions',mode:'routine'},
 'actions.cancel':{permission:'actions',mode:'routine'},
 'actions.enable':{permission:'actions',mode:'step-up'},
 'actions.disable':{permission:'actions',mode:'step-up'},
 'repository.settings.update':{permission:'administration',mode:'step-up'},
 'webhooks.ping':{permission:'webhooks',mode:'step-up'},
});
export const ADMIN_OPERATIONS=Object.freeze(Object.keys(METHODS));
const PLAN_KEYS=new Set(['schema','owner','repository','operation','params',
 'expected','idempotencyKey','expiresAt','maxCostCents']);
const SETTINGS=new Set(['allow_squash_merge','delete_branch_on_merge']);

function check(ok,message='Admin plan rejected'){
 if(!ok)throw Error(message);
}
function exactKeys(value,keys){
 return value && typeof value==='object' && !Array.isArray(value) &&
  Object.keys(value).length===keys.length &&
  Object.keys(value).every(x=>keys.includes(x));
}
function instant(value){
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT/.test(value))return NaN;
 return Date.parse(value);
}
function deepFreeze(value){
 if(value&&typeof value==='object'&&!Object.isFrozen(value)){
  Object.freeze(value);
  for(const child of Object.values(value))deepFreeze(child);
 }
 return value;
}
function snapshotPlan(plan){
 try{return deepFreeze(structuredClone(plan))}
 catch{throw Error('Admin plan must be plain data')}
}
function validWorkflow(name){return typeof name==='string'&&ALLOWED_WORKFLOWS.has(name);}
function runWorkflowAllowed(run){
 // GitHub run.path identifies the workflow file for rerun/cancel requests.
 // Missing paths or unexpected refs/paths cannot authorize a mutation.
 if(typeof run?.path!=='string')return false;
 const match=/^\.github\/workflows\/([a-zA-Z0-9._-]+)(?:@[^@\s]+)?$/.exec(run.path);
 return Boolean(match && validWorkflow(match[1]));
}
function positiveId(n){return Number.isSafeInteger(n)&&n>0;}
function requiredExpectedRun(plan,kind){
 return exactKeys(plan.expected,kind==='cancel'?['runAttempt','headSha','status']:
  ['runAttempt','headSha','conclusion']) &&
  positiveId(plan.expected.runAttempt) && SHA.test(plan.expected.headSha) &&
  (kind==='cancel'?plan.expected.status==='in_progress':
   plan.expected.conclusion==='failure');
}
export function validateAdminPlan(plan,now){return validatePlan(plan,now,PRIMARY);}
export function validateAdminSandboxPlan(plan,now){return validatePlan(plan,now,SANDBOX);}
function validatePlan(plan,now,scope){
 const time=instant(now),expires=instant(plan?.expiresAt);
 check(Number.isFinite(time),'Admin plan time invalid');
 check(plan&&typeof plan==='object'&&!Array.isArray(plan) &&
  Object.keys(plan).every(k=>PLAN_KEYS.has(k))&&
  Object.keys(plan).length===PLAN_KEYS.size &&
  plan.schema==='ultron.admin.plan.v1' &&
  plan.owner==='michaeljwilliams0123' && plan.repository===scope.repository &&
  Object.hasOwn(METHODS,plan.operation) &&
  ID_KEY.test(plan.idempotencyKey||'') &&
  plan.maxCostCents===0 &&
  Number.isFinite(expires)&&expires>time&&expires<=time+10*60*1000,
  'Admin plan rejected: scope, cost or expiry');
 let ok=false;
 const p=plan.params;
 switch(plan.operation){
  case 'actions.dispatch':
   ok=validWorkflow(p?.workflow)&&p.ref==='main'&&
    exactKeys(plan.expected,[])&&
    (p.workflow==='council-debate.yml'
     ? exactKeys(p,['workflow','ref','itemNumber'])&&positiveId(p.itemNumber)
     : exactKeys(p,['workflow','ref']));break;
  case 'actions.rerun_failed':
   ok=exactKeys(p,['runId'])&&positiveId(p.runId)&&
    requiredExpectedRun(plan,'rerun');break;
  case 'actions.cancel':
   ok=exactKeys(p,['runId'])&&positiveId(p.runId)&&
    requiredExpectedRun(plan,'cancel');break;
  case 'actions.enable':
  case 'actions.disable':
   ok=exactKeys(p,['workflow'])&&validWorkflow(p.workflow)&&
    !(plan.operation==='actions.disable'&&p.workflow==='verify.yml')&&
    exactKeys(plan.expected,['state']) &&
    (plan.operation==='actions.enable'
     ?plan.expected.state==='disabled_manually'
     :plan.expected.state==='active');break;
  case 'repository.settings.update':
   ok=exactKeys(p,['setting','value'])&&SETTINGS.has(p.setting)&&
    typeof p.value==='boolean'&&exactKeys(plan.expected,['value'])&&
    typeof plan.expected.value==='boolean'&&
    plan.expected.value!==p.value;break;
  case 'webhooks.ping':
   ok=exactKeys(p,['webhookId'])&&positiveId(p.webhookId)&&
    exactKeys(plan.expected,['active'])&&plan.expected.active===true;break;
 }
 check(ok && (scope!==SANDBOX || (plan.operation==='repository.settings.update' &&
  p.setting==='delete_branch_on_merge')),'Admin plan rejected: operation or scope mismatch');
 return Object.freeze({planDigest:createHash('sha256')
  .update(JSON.stringify(plan)).digest('hex'),
  operation:plan.operation,
  requiresStepUp:METHODS[plan.operation].mode==='step-up'});
}
function assertIdentity(identity,operation,now,scope){
 const permission=METHODS[operation].permission;
 const valid=identity&&identity.source==='github-installation-token-readback'&&
  identity.verified===true&&identity.principal==='admin-app'&&
  identity.repository===scope.repository&&identity.repositoryId===scope.repositoryId&&
  positiveId(identity.installationId)&&
  /^github-app:[a-z0-9][a-z0-9-]{2,70}$/.test(identity.actorRef||'')&&
  instant(identity.expiresAt)>now&&
  identity.permissions?.metadata==='read'&&
  identity.permissions?.[permission]==='write';
 check(valid,'Admin identity or permission readback invalid');
}
function assertApproval(approval,planDigest,requiresStepUp,now){
 const valid=approval&&approval.verified===true&&
  approval.actor==='michaeljwilliams0123'&&
  approval.planDigest===planDigest&&
  typeof approval.grantId==='string'&&approval.grantId.length>5&&
  instant(approval.expiresAt)>now&&
  (approval.source==='owner-step-up-authorization'||
   (!requiresStepUp && approval.source==='owner-standing-authorization'));
 check(valid,'Admin authorization invalid or missing');
}
function getPreconditionPath(plan,scope){
 const REST='/repos/'+scope.repository;
 switch(plan.operation){
  case 'actions.dispatch':
  case 'actions.enable':
  case 'actions.disable':
   return REST+'/actions/workflows/'+plan.params.workflow;
  case 'actions.rerun_failed':
  case 'actions.cancel':
   return REST+'/actions/runs/'+plan.params.runId;
  case 'repository.settings.update':return REST;
  case 'webhooks.ping':return REST+'/hooks/'+plan.params.webhookId;
 }
}
function assertPrecondition(plan,observed,scope){
 if(scope===SANDBOX)check(observed?.id===scope.repositoryId&&observed?.full_name===scope.repository,
  'Admin precondition failed: sandbox repository identity mismatch');
 let ok=false;
 switch(plan.operation){
  case 'actions.dispatch':ok=observed?.state==='active';break;
  case 'actions.rerun_failed':
   ok=runWorkflowAllowed(observed)&&observed?.status==='completed' &&
    observed.conclusion===plan.expected.conclusion &&
    observed.run_attempt===plan.expected.runAttempt &&
    observed.head_sha===plan.expected.headSha;break;
  case 'actions.cancel':
   ok=runWorkflowAllowed(observed)&&observed?.status===plan.expected.status &&
    observed.run_attempt===plan.expected.runAttempt &&
    observed.head_sha===plan.expected.headSha;break;
  case 'actions.enable':
  case 'actions.disable':
   ok=observed?.state===plan.expected.state;break;
  case 'repository.settings.update':
   ok=observed?.[plan.params.setting]===plan.expected.value;break;
  case 'webhooks.ping':ok=observed?.active===true;break;
 }
 check(ok,'Admin precondition failed: stale or changed GitHub state');
}
function mutation(plan,scope){
 const REST='/repos/'+scope.repository;
 const p=plan.params;
 switch(plan.operation){
  case 'actions.dispatch':
   return {method:'POST',path:REST+'/actions/workflows/'+p.workflow+'/dispatches',
    data:{ref:'main',inputs:p.workflow==='council-debate.yml'
     ? {item_number:String(p.itemNumber),is_pr:'false'}:{}}};
  case 'actions.rerun_failed':
   return {method:'POST',path:REST+'/actions/runs/'+p.runId+'/rerun-failed-jobs'};
  case 'actions.cancel':
   return {method:'POST',path:REST+'/actions/runs/'+p.runId+'/cancel'};
  case 'actions.enable':
   return {method:'PUT',path:REST+'/actions/workflows/'+p.workflow+'/enable'};
  case 'actions.disable':
   return {method:'PUT',path:REST+'/actions/workflows/'+p.workflow+'/disable'};
  case 'repository.settings.update':
   return {method:'PATCH',path:REST,data:{[p.setting]:p.value}};
  case 'webhooks.ping':
   return {method:'POST',path:REST+'/hooks/'+p.webhookId+'/pings'};
 }
}
function verifiedPostcondition(plan,observed,scope){
 if(scope===SANDBOX&&(observed?.id!==scope.repositoryId||observed?.full_name!==scope.repository))return false;
 switch(plan.operation){
  case 'actions.enable':return observed?.state==='active';
  case 'actions.disable':return observed?.state==='disabled_manually';
  case 'repository.settings.update':
   return observed?.[plan.params.setting]===plan.params.value;
  default:return false; // asynchronous results need separate evidence
 }
}
async function markOrResidual(services,record,response){
 try{
  await services.ledger.mark(record);
  return Object.freeze(response);
 }catch{
  // A write may have succeeded even though its ledger receipt failed.
  // Preserve an unknown outcome, never surface a retryable exception.
  return Object.freeze({...response,state:'reconcile-required',ledgerMarkFailed:true});
 }
}

/**
 * An authorized executable path, not a planner grant.
 * Services come from trusted runtime construction and have interfaces:
 *  clock() -> ISO time, control.read(), identity.read(), authority.verify(plan,digest),
 *  ledger.reserve(record) -> {created:boolean}, ledger.mark(record),
 *  github.request(method,path,optionalJson) -> HTTP-like response.
 */
export async function executeAdminOperation(plan,services){return execute(plan,services,PRIMARY);}

// Trusted composition only: a separate fixed target, never selected by plan data.
export async function executeAdminSandboxOperation(plan,services){return execute(plan,services,SANDBOX);}
async function execute(plan,services,scope){
 check(services?.clock&&services?.control?.read&&services?.identity?.read&&
  services?.authority?.verify&&services?.ledger?.reserve&&
  services?.ledger?.mark&&services?.github?.request,
  'Admin trusted service adapter missing');
 if(scope===SANDBOX)check(typeof services.ledger.assertDispatch==='function',
  'Admin sandbox durable dispatch fence required');
 plan=snapshotPlan(plan);
 const now=services.clock(),time=instant(now);
 const validation=validatePlan(plan,now,scope);
 const controls=await services.control.read();
 check(controls?.paused===false&&controls.revoked===false,
  'Admin stopped: paused or revoked');
 const identity=await services.identity.read();
 assertIdentity(identity,plan.operation,time,scope);
 const approval=await services.authority.verify(plan,validation.planDigest);
 assertApproval(approval,validation.planDigest,validation.requiresStepUp,time);
 const path=getPreconditionPath(plan,scope);
 const before=await services.github.request('GET',path);
 assertPrecondition(plan,before,scope);
 const assertCurrentAuthority=async()=>{
  // An initial valid installation is not a permanent authorization. Refresh
  // the trusted identity after each asynchronous boundary, including reserve.
  const currentIdentity=await services.identity.read();
  const controls=await services.control.read();
  check(controls?.paused===false&&controls.revoked===false,
   'Admin stopped: paused or revoked');
  // Sample the clock after asynchronous reads so expired grants cannot race.
  const checkedAt=services.clock(),checkedTime=instant(checkedAt);
  validatePlan(plan,checkedAt,scope);
  assertIdentity(identity,plan.operation,checkedTime,scope);
  assertIdentity(currentIdentity,plan.operation,checkedTime,scope);
  check(currentIdentity.installationId===identity.installationId&&
   currentIdentity.actorRef===identity.actorRef,
   'Admin identity changed before dispatch');
  assertApproval(approval,validation.planDigest,validation.requiresStepUp,checkedTime);
  return checkedAt;
 };
 const beforeReserve=await assertCurrentAuthority();
 const intent={schema:'ultron.admin.attempt.v1',
  idempotencyKey:plan.idempotencyKey,planDigest:validation.planDigest,
  repository:scope.repository,operation:plan.operation,installationId:identity.installationId,
  grantId:approval.grantId,precondition:plan.expected,
  state:'reserved',observedAt:beforeReserve};
 const claim=await services.ledger.reserve(intent);
 if(claim?.created!==true)
  return Object.freeze({state:'reconcile-required',reason:'duplicate-or-unknown-attempt',
   idempotencyKey:plan.idempotencyKey});
 try{
  // Reservation may itself wait long enough for authority to change.
  await assertCurrentAuthority();
 }catch{
  const state=scope===SANDBOX?'aborted-before-dispatch':'reconcile-required';
  return markOrResidual(services,{...intent,state},
   {state,reason:'authority-changed-before-dispatch',
    operation:plan.operation,idempotencyKey:plan.idempotencyKey});
 }
 if(scope===SANDBOX){
  try{
   assertPrecondition(plan,await services.github.request('GET',path),scope);
   await assertCurrentAuthority();
  }catch{
   // No provider mutation has been invoked. Preserve the consumed grant
   // and close only this exact reservation; a fresh attempt needs a new grant.
   return markOrResidual(services,{...intent,state:'aborted-before-dispatch'},
    {state:'aborted-before-dispatch',reason:'sandbox-precondition-or-authority-changed-before-dispatch',
     operation:plan.operation,idempotencyKey:plan.idempotencyKey});
  }
  try{
   await services.ledger.assertDispatch(intent);
   const checkedAt=services.clock(),checkedTime=instant(checkedAt);
   validatePlan(plan,checkedAt,scope);
   assertIdentity(identity,plan.operation,checkedTime,scope);
   assertApproval(approval,validation.planDigest,validation.requiresStepUp,checkedTime);
  }catch{
   // The claim may have committed or belong to a competing execution.
   // Never mark another claim aborted, even when this caller sent nothing.
   return Object.freeze({state:'reconcile-required',reason:'sandbox-dispatch-claim-unavailable',
    operation:plan.operation,idempotencyKey:plan.idempotencyKey});
  }
 }
 const request=mutation(plan,scope);
 let acknowledgedStatus;
 try{
  const result=await services.github.request(request.method,request.path,request.data);
  const code=Number(result?.status);
  if(!Number.isInteger(code)||code<200||code>=300)
   throw Error('GitHub mutation returned invalid status');
  acknowledgedStatus=code;
  let state='dispatched-unverified';
  if(['actions.enable','actions.disable','repository.settings.update'].includes(plan.operation)){
   const after=await services.github.request('GET',path);
   if(verifiedPostcondition(plan,after,scope))state='verified';
   else state='reconcile-required';
  }
  return markOrResidual(services,{...intent,state,dispatchStatus:code},
   {state,operation:plan.operation,idempotencyKey:plan.idempotencyKey,
    planDigest:validation.planDigest});
 }catch(error){
  // The effect may have committed. Never automatically repeat a POST/PATCH/PUT.
  const status=Number(error?.status);
  return markOrResidual(services,{...intent,state:'reconcile-required',
   errorName:String(error?.name??'Error').slice(0,80),
   ...(acknowledgedStatus!==undefined?{dispatchStatus:acknowledgedStatus}:
    Number.isInteger(status)&&status>=400&&status<=599?{dispatchStatus:status}:{})},
   {state:'reconcile-required',operation:plan.operation,
    reason:acknowledgedStatus!==undefined?'write-acknowledged-readback-unavailable':'write-outcome-unknown',
    idempotencyKey:plan.idempotencyKey});
 }
}


export async function reconcileAdminSandboxAttempt(attempt,services){
 check(services?.clock&&services?.control?.read&&services?.identity?.read&&
  services?.ledger?.reconcile&&services?.github?.request,
  'Admin trusted service adapter missing');
 check(attempt?.schema==='ultron.admin.attempt.v1'&&
  attempt.repository===SANDBOX.repository&&
  attempt.operation==='repository.settings.update'&&
  ID_KEY.test(attempt.idempotencyKey||'')&&
  /^[a-f0-9]{64}$/.test(attempt.planDigest||'')&&
  typeof attempt.grantId==='string'&&attempt.grantId.length>=6&&attempt.grantId.length<=256&&
  positiveId(attempt.installationId)&&
  exactKeys(attempt.precondition,['value'])&&
  typeof attempt.precondition.value==='boolean',
  'Admin reconciliation attempt invalid');
 let minObservedTime=-Infinity;
 for(const stamp of [attempt.observedAt,attempt.createdAt,attempt.dispatchClaimedAt]){
  if(stamp!==undefined){
   const parsed=instant(stamp);
   check(Number.isFinite(parsed),'Admin reconciliation attempt timestamp invalid');
   if(parsed>minObservedTime)minObservedTime=parsed;
  }
 }
 const now=services.clock(),time=instant(now);
 check(Number.isFinite(time),'Admin reconciliation time invalid');
 const controls=await services.control.read();
 check(controls?.paused===false&&controls.revoked===false,'Admin stopped: paused or revoked');
 const identity=await services.identity.read();
 assertIdentity(identity,'repository.settings.update',time,SANDBOX);
 check(identity.installationId===attempt.installationId,
  'Admin reconciliation installation identity mismatch');
 const observed=await services.github.request('GET','/repos/'+SANDBOX.repository);
 check(observed?.id===SANDBOX.repositoryId&&
  observed?.full_name===SANDBOX.repository&&
  typeof observed?.delete_branch_on_merge==='boolean',
  'Admin reconciliation provider readback invalid');
 const checkedAt=services.clock(),checkedTime=instant(checkedAt);
 check(Number.isFinite(checkedTime),'Admin reconciliation time invalid');
 const observedAt=observed.observedAt!==undefined?observed.observedAt:checkedAt;
 const observedTime=instant(observedAt);
 check(Number.isFinite(observedTime)&&
  observedTime>=minObservedTime&&
  observedTime<=checkedTime+5000&&
  checkedTime-observedTime<=60*1000,
  'Admin reconciliation evidence stale or invalid');
 const currentControls=await services.control.read();
 check(currentControls?.paused===false&&currentControls.revoked===false,'Admin stopped: paused or revoked');
 const currentIdentity=await services.identity.read();
 assertIdentity(identity,'repository.settings.update',checkedTime,SANDBOX);
 assertIdentity(currentIdentity,'repository.settings.update',checkedTime,SANDBOX);
 check(currentIdentity.installationId===identity.installationId&&
  currentIdentity.actorRef===identity.actorRef,
  'Admin identity changed during reconciliation');
 const expectedValue=attempt.precondition.value;
 const targetValue=!expectedValue;
 const observedValue=observed.delete_branch_on_merge;
 const evidenceDigest=createHash('sha256').update(JSON.stringify({
  schema:'ultron.admin.sandbox-reconcile-evidence.v1',
  repository:SANDBOX.repository,repositoryId:SANDBOX.repositoryId,
  idempotencyKey:attempt.idempotencyKey,planDigest:attempt.planDigest,
  grantId:attempt.grantId,installationId:identity.installationId,
  actorRef:identity.actorRef,expectedValue,observedValue,targetValue,observedAt
 })).digest('hex');
 const persisted=await services.ledger.reconcile({
  schema:'ultron.admin.reconcile.v1',
  idempotencyKey:attempt.idempotencyKey,
  planDigest:attempt.planDigest,
  grantId:attempt.grantId,
  installationId:identity.installationId,
  expectedValue,observedValue,targetValue,evidenceDigest,observedAt
 });
 if(observedValue===targetValue&&persisted?.outcome==='reconciled-verified'){
  return Object.freeze({
   state:'reconciled-verified',resolved:true,
   operation:attempt.operation,idempotencyKey:attempt.idempotencyKey,
   planDigest:attempt.planDigest,observedValue,evidenceDigest,
   reconciliationId:persisted.reconciliationId??null
  });
 }
 const heldOutcome=observedValue===targetValue?'held-unattributed-readback':'held-negative-readback';
 check(persisted?.outcome===heldOutcome,
  'Admin sandbox reconciliation unavailable or already resolved');
 return Object.freeze({
  state:'reconcile-required',resolved:false,reason:heldOutcome==='held-unattributed-readback'?'provider-effect-unattributed':'provider-effect-not-observed',
  operation:attempt.operation,idempotencyKey:attempt.idempotencyKey,
  planDigest:attempt.planDigest,observedValue,evidenceDigest,
  reconciliationId:persisted.reconciliationId??null
 });
}
