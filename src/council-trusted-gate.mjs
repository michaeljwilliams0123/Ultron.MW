/**
 * Trusted Council 7/7 gate, v2 (rebuild of #397 after the Skeptic review).
 *
 * Runs ONLY from code checked out from default `main` by
 * .github/workflows/council-required-status.yml. PR title, body, files and
 * comments are data; nothing from the PR branch is imported or executed.
 *
 * - Owner is Michael's numeric account only. Bots and delegated accounts are
 *   never owner (Skeptic H1).
 * - Security sensitivity comes from the GitHub-reported changed-file list,
 *   not PR text, so a PR cannot talk its way out of a hold (H2).
 * - Sensitive changes need explicit GitHub owner authorization or a legacy
 *   signed exception. Green CI alone never lifts a security hold.
 * - The owner verification key is pinned in config on main, not in repo
 *   variables (H3).
 * - The result is published as a check run by a dedicated GitHub App, not a
 *   generic Actions commit status (C2). Without that App configured the gate
 *   publishes nothing and stays closed.
 */
import {createHash} from 'node:crypto';
import {selectCouncilCheckAttempts} from './council-check-attempts.mjs';
import {evaluateCouncilAcceptance,validateOwnerOverride} from './council-release-gate.mjs';

import {canPresentRoutineCouncilAdvisory} from './council-advisory-pilot.mjs';
export const GATE_CHECK_NAME='ultron/council-7of7';
export const OWNER=Object.freeze({login:'michaeljwilliams0123',id:308995719});
const REPO='michaeljwilliams0123/Ultron.MW';
const REPO_ID=1424939667;
const SHA=/^[a-f0-9]{40}$/;
const MAX_FILES=3000; // GitHub's PR files API hard limit.

// Paths whose change can alter governance, CI, credentials or supply chain.
const SECURITY_PATHS=Object.freeze([
 /^\.gitlab-ci\.yml$/,
 /^src\/(?:merge-change-inventory|merge-inventory-provider|local-merge-inventory|merge-inventory-admission)\.mjs$/,
 /^cloud\/hatchable\/lib\/(?:standing-merge-[^/]+|chat-executor|gitlab-branch-write)\.js$/,
 /^cloud\/hatchable\/migrations\/[^/]*merge_enrollment[^/]*\.sql$/,
 /^\.github\//,
 /^src\/council-(?:release-gate|trusted-gate|members|publication(?:-snapshot)?|check-attempts|exact-head-evidence|reasoning|governance-repair-admission|advisory-pilot)\.mjs$/,
 /^scripts\/(?:enforce-council-acceptance|council-debate|council-act)\.mjs$/,
 /^config\//,
 /^src\/security\//,
 /(?:^|\/)[^/]*(?:auth|credential|secret|token|signing|signature|capabilit|permission|ruleset|admin|oidc|passkey)[^/]*$/i,
 /^package(?:-lock)?\.json$/,
 /^scripts\/(?:verify|lint-workflows|verify-audited-lockfile)\b/,
 /(?:^|\/)(?:standing-release-policy|standing-policy|release-(?:owner|proof|github-readback|standing-policy|authoriz[^/]*|receipt[^/]*|attest[^/]*)|deployment-release[^/]*|autonomous-release[^/]*|github-operator-release-fetch|council-adaptive-governance|council-hold-remediation)(?:[./-]|$)/i,
 /^SECURITY\.md$/
]);
const INFRA_PATHS=Object.freeze([/^\.github\//,/^cloud\//,/^scripts\//,/^hubs\//]);

const canonical=repo=>repo?.id===REPO_ID&&repo?.full_name===REPO;

export function isOwnerAccount(user){
 return user?.login===OWNER.login&&user?.id===OWNER.id&&
  (user?.type===undefined||user.type==='User');
}

/** Owner intent: owner-authored PR, or an owner APPROVED review on the exact head. */
export function ownerIntent(pr,reviews=[]){
 if(!pr||!SHA.test(pr.head?.sha||''))return {owner:false,via:null};
 if(isOwnerAccount(pr.user))return {owner:true,via:'owner-authored'};
 const approved=Array.isArray(reviews)&&reviews.some(r=>
  isOwnerAccount(r?.user)&&r?.state==='APPROVED'&&r?.commit_id===pr.head.sha);
 return approved?{owner:true,via:'owner-approved-exact-head'}:{owner:false,via:null};
}


/** Explicit native owner merge authorization; no cryptographic signature.
 * The owner account is the trust boundary. Not autonomous release authority. */
export function validateNativeOwnerAuthorization(comment,{sourceSha,baseSha,prNumber,now}={}){
 if(!comment||!isOwnerAccount(comment.user)||comment.user.type!=='User'||
  !Number.isSafeInteger(comment.id)||comment.id<1||!SHA.test(sourceSha||'')||
  !SHA.test(baseSha||'')||!Number.isSafeInteger(prNumber)||prNumber<1||
  typeof comment.body!=='string'||typeof comment.created_at!=='string'||
  comment.created_at!==comment.updated_at)return null;
 const match=new RegExp('^/council authorize ([1-9][0-9]{0,8}) ([a-f0-9]{40}) ([a-f0-9]{40}) -- ([ -~]{20,240})$').exec(comment.body);
 if(!match||match[0]!==comment.body||Number(match[1])!==prNumber||match[2]!==sourceSha||match[3]!==baseSha||!match[4].trim())return null;
 const issued=Date.parse(comment.created_at),when=Date.parse(now||'');
 if(!Number.isFinite(issued)||!Number.isFinite(when)||issued>when+60000||when-issued>86400000)return null;
 return Object.freeze({commentId:comment.id,sourceSha,baseSha,prNumber});
}


// Use the same owner-directive selection for evaluation and publication.
export function latestOwnerCouncilDirective(comments){
 return Array.isArray(comments)?[...comments].reverse().find(c=>
  isOwnerAccount(c?.user)&&typeof c.body==='string'&&
  (c.body.startsWith('/council authorize ')||c.body.startsWith('/council override ')))??null:null;
}
export function ownerCouncilDecisionStillCurrent(result,{evaluated,comments,ownerPublicJwk,now}={}){
 const live=latestOwnerCouncilDirective(comments);
 if(!live||!evaluated||result?.overrideUsed!==true||
  live.id!==evaluated.id||live.body!==evaluated.body||
  live.created_at!==evaluated.created_at||live.updated_at!==evaluated.updated_at)
  return false;
 const target={sourceSha:result.sourceSha,baseSha:result.baseSha,prNumber:result.prNumber,now};
 if(result.status==='owner-authorized-native')
  return validateNativeOwnerAuthorization(live,target)?.commentId===result.ownerNativeCommentId&&
   Number.isSafeInteger(result.ownerNativeCommentId);
 if(result.status==='owner-overridden')
  return validateOwnerOverride(live,{...target,ownerPublicJwk})?.commentId===result.overrideCommentId&&
   Number.isSafeInteger(result.overrideCommentId);
 return false;
}

// Leave a short safety margin for the final GitHub write. This is not an
// atomic cross-API guarantee; it prevents knowingly publishing near expiry.
export function ownerCouncilPublicationWindow(result,evidence,nowMs=Date.now()){
 const margin=15000;
 if(!Number.isSafeInteger(nowMs)||!Number.isSafeInteger(evidence?.readAt)||
  nowMs<evidence.readAt||nowMs-evidence.readAt>margin)return false;
 return ownerCouncilDecisionStillCurrent(result,{...evidence,now:new Date(nowMs).toISOString()})&&
  ownerCouncilDecisionStillCurrent(result,{...evidence,now:new Date(nowMs+margin).toISOString()});
}

/** Classify risk from the trusted GitHub changed-file list only. */
export function classifyTrustedRisk({files,filesComplete}={}){
 if(filesComplete!==true||!Array.isArray(files)||files.length<1||files.length>=MAX_FILES)
  return Object.freeze({security:true,infra:true,complete:false,
   securityPaths:Object.freeze([]),reason:'changed-file-list-incomplete'});
 if(!files.every(f=>f&&typeof f.filename==='string'&&f.filename.length>0&&
   (f.previous_filename===undefined||
    (typeof f.previous_filename==='string'&&f.previous_filename.length>0))))
  return Object.freeze({security:true,infra:true,complete:false,
   securityPaths:Object.freeze([]),reason:'changed-file-list-invalid'});
 const names=new Set();
 for(const f of files){
  for(const name of [f?.filename,f?.previous_filename]){
   if(typeof name==='string'&&name)names.add(name);
  }
 }
 if(names.size<1)return Object.freeze({security:true,infra:true,complete:false,
  securityPaths:Object.freeze([]),reason:'changed-file-list-invalid'});
 const securityPaths=[...names].filter(n=>SECURITY_PATHS.some(r=>r.test(n))).sort();
 const infra=[...names].some(n=>INFRA_PATHS.some(r=>r.test(n)));
 return Object.freeze({security:securityPaths.length>0,infra,complete:true,
  securityPaths:Object.freeze(securityPaths),reason:null});
}

function held(reason,extra={}){
 return Object.freeze({schema:'ultron.council-trusted-gate.v2',status:'held',
  reason,approvedCount:extra.approvedCount??0,requiredCount:7,
  holdRoles:Object.freeze([...(extra.holdRoles||[])]),
  modelHoldRoles:Object.freeze([...(extra.modelHoldRoles||[])]),
  overrideUsed:false,...extra});
}

/** A PR snapshot is usable only while the same open PR still has the exact
 * head and base that were read. A changed snapshot is superseded by the
 * newer pull_request_target run and must not turn the obsolete run red. */
export function exactHeadReadState(expected,observed){
 return expected&&observed&&observed.state==='open'&&
  observed.number===expected.number&&observed.head?.sha===expected.head?.sha&&
  observed.base?.sha===expected.base?.sha?'current':'superseded';
}

export function evaluateTrustedCouncilGate({report,receipt,pr,files,filesComplete,
 overrideComment=null,ownerPublicJwk=null,reviews=[],ci=null,now=new Date().toISOString()}={}){
 if(!pr||pr.state!=='open'||!Number.isSafeInteger(pr.number)||pr.number<1||
   !SHA.test(pr.head?.sha||'')||!SHA.test(pr.base?.sha||'')||
   pr.base?.ref!=='main'||!canonical(pr.head?.repo)||!canonical(pr.base?.repo))
  return held('pr-provenance-unverified');
 const sourceSha=pr.head.sha,baseSha=pr.base.sha,prNumber=pr.number;
 const risk=classifyTrustedRisk({files,filesComplete});
 const common={sourceSha,baseSha,prNumber,
  securitySensitive:risk.security,securityPaths:risk.securityPaths};
 const base=evaluateCouncilAcceptance({report,receipt,sourceSha,baseSha,prNumber,
  overrideComment,ownerPublicJwk,now});
 const native=validateNativeOwnerAuthorization(overrideComment,{sourceSha,baseSha,prNumber,now});
 const ciReady=ci?.pr?.number===prNumber&&ci.pr.head?.sha===sourceSha&&ci.pr.base?.sha===baseSha&&
  ci.comparison?.behind_by===0&&councilExactHeadCiReady(ci.checkRuns,sourceSha);
 const nativeEvidenceReady=risk.complete&&ciReady&&(base.status==='accepted'||
  (base.status==='held'&&base.reason==='council-not-unanimous'));
 if(native&&nativeEvidenceReady){
  return Object.freeze({...base,...common,schema:'ultron.council-trusted-gate.v2',
   status:'owner-authorized-native',reason:'explicit-github-owner-merge-authorization',
   overrideUsed:true,ownerNativeCommentId:native.commentId,ownerNativeAuthorizationVerified:true});
 }
 if(base.status==='accepted'&&risk.security){
  const override=validateOwnerOverride(overrideComment,{sourceSha,baseSha,prNumber,
   ownerPublicJwk,now});
  if(!override)return held(risk.complete?
    'security-sensitive-change-requires-owner-authorization':risk.reason,
   {...common,approvedCount:base.approvedCount,ownerReviewReady:nativeEvidenceReady});
  return Object.freeze({...base,...common,schema:'ultron.council-trusted-gate.v2',
   status:'owner-overridden',reason:'signed-owner-exception-for-security-change',
   overrideUsed:true,overrideCommentId:override.commentId,
   overrideReason:override.reason,overrideSignatureVerified:true});
 }
 // Constant prompt-free owner-routine path: non-security-sensitive PRs authored
 // or exact-head-approved by the owner with 7/7 deterministic Council approvals
 // do not require a per-PR P-256 signature solely for transient model outages
 // (when no model explicitly returned hold/revise).
 if(!risk.security&&base.status==='held'&&base.reason==='council-not-unanimous'&&
   base.approvedCount===7&&Array.isArray(base.holdRoles)&&base.holdRoles.length===0&&
   Array.isArray(base.modelHoldRoles)&&base.modelHoldRoles.length>0&&
   report?.hold===false&&receipt?.decision==='proceed'){
  const results=receipt?.modelReview?.results||{};
  const explicitModelHold=base.modelHoldRoles.some(role=>{
   const m=results[role];
   return m?.source==='model'&&m?.modelInvoked===true&&m?.verdict!=='proceed';
  });
  const intent=ownerIntent(pr,reviews);
  if(intent.owner&&!explicitModelHold){
   return Object.freeze({...base,...common,schema:'ultron.council-trusted-gate.v2',
    status:'accepted-owner-routine',reason:'owner-routine-non-security-7of7',
    ownerRoutineVia:intent.via});
  }
 }
 return Object.freeze({...base,...common,schema:'ultron.council-trusted-gate.v2',
  ownerReviewReady:risk.security&&nativeEvidenceReady});
}

// Trusted main alone chooses activation; candidate content is never consulted.
export function applyAdaptivePolicy(legacy,shadow,policy){
 if(policy?.schema!=='ultron.council-adaptive-policy.v3'||policy.policyVersion!==3||
  policy.mode!=='active'||policy.maxPaidSpendUsd!==0||!legacy||
  legacy.securitySensitive!==false||legacy.overrideUsed!==false||
  !['accepted','accepted-owner-routine','held'].includes(legacy.status)||
  (legacy.status==='held'&&legacy.reason!=='council-not-unanimous'))return legacy;
 const next={...legacy,status:'accepted-adaptive',reason:'adaptive-quorum-satisfied',
  requiredCount:shadow?.requiredCount,adaptiveShadow:shadow};
 return adaptiveAccepted(next,legacy.sourceSha,legacy.prNumber)?Object.freeze(next):legacy;
}
function adaptiveAccepted(result,sha,prNumber){
 const s=result?.adaptiveShadow;
 return result?.status==='accepted-adaptive'&&result.securitySensitive===false&&result.overrideUsed===false&&
  Array.isArray(result.securityPaths)&&result.securityPaths.length===0&&s?.decision==='eligible'&&
  s.riskTier<=2&&s.requiredCount===result.requiredCount&&s.approvedCount===result.approvedCount&&
  Array.isArray(result.holdRoles)&&Array.isArray(result.modelHoldRoles)&&
  result.holdRoles.join(',')===s.nonApprovals?.join(',')&&result.modelHoldRoles.join(',')===s.unavailableModels?.join(',')&&
  shadowLines(result,sha,prNumber).length===2;
}
function activeLines(result,sha,prNumber){
 if(!adaptiveAccepted(result,sha,prNumber))return [];
 const s=result.adaptiveShadow, shadowDigest=shadowLines(result,sha,prNumber)[1].split(':** ')[1];
 const payload=JSON.stringify({schema:'ultron.council-adaptive-decision.v1',policyVersion:3,mode:'active',
  authorizesMerge:true,sourceSha:sha,baseSha:s.baseSha,prNumber,shadowDigest});
 return ['**Adaptive active:** '+payload,'**Adaptive active SHA-256:** '+createHash('sha256').update(payload).digest('hex')];
}
export function gatePasses(result,sha,prNumber){
 return !!result&&SHA.test(sha||'')&&SHA.test(result.baseSha||'')&&
  result.sourceSha===sha&&result.prNumber===prNumber&&
  result.schema==='ultron.council-trusted-gate.v2'&&
  (adaptiveAccepted(result,sha,prNumber)||(result.status==='accepted'&&result.approvedCount===7&&
    result.securitySensitive===false)||
   (result.status==='accepted-owner-routine'&&result.approvedCount===7&&
    result.securitySensitive===false&&Array.isArray(result.holdRoles)&&
    result.holdRoles.length===0)||
   (result.status==='owner-authorized-native'&&result.overrideUsed===true&&
    result.ownerNativeAuthorizationVerified===true&&Number.isSafeInteger(result.ownerNativeCommentId)&&result.ownerNativeCommentId>0)||
   (result.status==='owner-overridden'&&
    result.overrideUsed===true&&
    result.overrideSignatureVerified===true));
}

// Diagnostic output is additive; the required v2 check remains authoritative.
function shadowLines(result,sha,prNumber){
 const s=result?.adaptiveShadow;
 const tiers=['administrative','low','standard','high','critical'],thresholds=[4,5,6,7,7];
 if(s?.schema!=='ultron.council-adaptive-shadow.v1'||s.policyVersion!==3||s.mode!=='shadow'||s.authorizesMerge!==false||
  s.sourceSha!==sha||s.baseSha!==result.baseSha||s.prNumber!==prNumber||!SHA.test(s.baseSha||'')||
  !Number.isInteger(s.riskTier)||s.riskTier<0||s.riskTier>4||s.riskName!==tiers[s.riskTier]||
  s.requiredCount!==thresholds[s.riskTier]||s.paidSpendAuthorizedUsd!==0||
  !Number.isInteger(s.approvedCount)||s.approvedCount<0||s.approvedCount>7||
  !['eligible','held'].includes(s.decision)||typeof s.reason!=='string'||!/^[a-z0-9-]{1,100}$/.test(s.reason)||
  (s.decision==='eligible'&&(s.approvedCount<s.requiredCount||s.riskTier>2||s.reason!=='shadow-quorum-satisfied')))return [];
 const roles=['Builder','Skeptic','Steward','Predictor','Generator','Sentinel','Companion'];
 const modelRoles=['Builder','Skeptic','Sentinel'];
 const list=(a,allowed)=>Array.isArray(a)&&a.length<=allowed.length&&new Set(a).size===a.length&&a.every(x=>allowed.includes(x));
 if(!list(s.nonApprovals,roles)||!list(s.unavailableModels,modelRoles)||
   (s.decision==='eligible'&&(s.approvedCount+s.nonApprovals.length!==7||
    (s.unavailableModels.length>1&&!(s.unavailableModels.length===3&&s.approvedCount===7&&s.nonApprovals.length===0)))))return [];
 const payload=JSON.stringify({schema:s.schema,policyVersion:3,mode:'shadow',authorizesMerge:false,sourceSha:sha,
  baseSha:s.baseSha,prNumber,riskTier:s.riskTier,riskName:s.riskName,requiredCount:s.requiredCount,
  approvedCount:s.approvedCount,nonApprovals:s.nonApprovals,unavailableModels:s.unavailableModels,
  paidSpendAuthorizedUsd:0,decision:s.decision,reason:s.reason});
 return ['**Adaptive shadow:** '+payload,'**Adaptive shadow SHA-256:** '+createHash('sha256').update(payload).digest('hex')];
}

/** Check-run body for the dedicated gate App. Advisory text never changes the trusted check conclusion. */
export function buildGateCheckRun(result,{sha,baseSha,prNumber,detailsUrl}={}){
 if(!SHA.test(sha||''))throw Error('Council gate check target invalid');
 const pass=gatePasses(result,sha,prNumber);
 const advisory=!pass&&canPresentRoutineCouncilAdvisory(result,{sha,baseSha,prNumber});
 // Presentation only. The Gate App still verifies the owner's real comment and its exact target.
 const ownerHandoff=!pass&&result?.schema==='ultron.council-trusted-gate.v2'&&
  result.status==='held'&&result.securitySensitive===true&&result.ownerReviewReady===true&&
  Number.isSafeInteger(prNumber)&&prNumber>0&&result.prNumber===prNumber&&
  result.sourceSha===sha&&SHA.test(baseSha||'')&&result.baseSha===baseSha;
 // GitHub accepts neutral required checks. Keep advisory text separate from gate status.
 const title=advisory?'Council advisory (documentation pilot; no authority)':pass?(result.status==='accepted-adaptive'?
   'Adaptive Council v3 decision on exact head':
   result.status==='accepted'?
   '7/7 Council roles and model reviews on exact head':
   result.status==='accepted-owner-routine'?
   '7/7 Council roles on exact head (owner-routine non-security)':
   result.status==='owner-authorized-native'?
   'GitHub owner authorization #'+result.ownerNativeCommentId+' (merge only)':
   'Signed owner exception #'+result.overrideCommentId):
  'Council HOLD: '+String(result?.reason||'no-trusted-result');
 const lines=[
  '**Decision:** '+String(result?.status||'held'),
  '**PR:** #'+String(prNumber),
  '**Head:** '+sha,
  ...(ownerHandoff?[
   '**Owner action:** After reviewing this exact revision, the repository owner may post this as a new PR comment with their reason after the separator:',
   '`/council authorize '+prNumber+' '+sha+' '+baseSha+' --`',
   'This is a draft instruction, not approval or deployment authorization.'
  ]:[]),
  '**Role approvals:** '+String(result?.approvedCount??0)+'/7',
  '**Held roles:** '+((result?.holdRoles||[]).join(', ')||'none'),
  '**Model hold/unavailable:** '+((result?.modelHoldRoles||[]).join(', ')||'none'),
  '**Security-sensitive paths:** '+((result?.securityPaths||[]).join(', ')||'none'),
  ...shadowLines(result,sha,prNumber),
  ...activeLines(result,sha,prNumber),
  ...(advisory?['Documentation pilot: '+result.routineAdvisory.reason+'. Not merge or release authorization.']:[]),
  'Evaluated by main-branch code only. Green CI never lifts a security hold.'
 ];
 return Object.freeze({name:GATE_CHECK_NAME,head_sha:sha,status:'completed',
  conclusion:pass?'success':'failure',
  ...(detailsUrl?{details_url:detailsUrl}:{}),
  output:{title:title.slice(0,240),summary:lines.join('\n').slice(0,60000)}});
}

/**
 * The gate may publish only through its dedicated App. Returns null (publish
 * nothing, stay closed) unless the App id and slug are configured and the
 * slug of the token actually minted matches the configured slug.
 */
export function resolveGatePublisher({appId,expectedSlug,mintedSlug}={}){
 if(!/^[1-9][0-9]{0,11}$/.test(String(appId||''))||
   !/^[a-z0-9][a-z0-9-]{1,38}$/.test(String(expectedSlug||''))||
   mintedSlug!==expectedSlug)
  return null;
 return Object.freeze({appId:Number(appId),slug:expectedSlug});
}

// Pin the existing trusted verify.yml workflow ID, not workflow_run.name:
// run-name is intentionally the PR title and cannot identify its publisher.
const CORE_CI_WORKFLOW_ID=388875616;
export function councilExactHeadCiReady(inventory,sourceSha){
 return selectCouncilCheckAttempts(inventory,sourceSha)!==null;
}
/** Only a completed successful same-repo run of a PINNED prerequisite workflow
 * can trigger a post-CI recheck. PR head/base are later independently
 * reread, and all code still comes exclusively from trusted main.
 */
function completedPrerequisitePrNumber(payload){
 const run=payload?.workflow_run,prs=run?.pull_requests;
 if(payload?.action!=='completed'||![CORE_CI_WORKFLOW_ID,414195978,401204437].includes(run?.workflow_id)||
  run?.event!=='pull_request'||run?.status!=='completed'||
  run?.conclusion!=='success'||run?.head_repository?.id!==REPO_ID||
  !SHA.test(run?.head_sha||'')||!Array.isArray(prs)||prs.length!==1)
  return null;
 const p=prs[0];
 if(p?.head?.sha!==run.head_sha||p.head?.repo?.id!==REPO_ID||
  p?.base?.ref!=='main'||p.base?.repo?.id!==REPO_ID||
  !SHA.test(p.base?.sha||''))return null;
 return p.number;
}
// Resolve a target from trusted GitHub event metadata, never issue/PR prose.
// Includes verified completed prerequisite CI; never trusts workflow_run.run-name.
export function selectCouncilTargetNumber(eventName,payload={}){
 const raw=eventName==='pull_request_target'?payload?.pull_request?.number:
  eventName==='issue_comment'?payload?.issue?.number:
  eventName==='workflow_dispatch'?payload?.inputs?.pr_number:
  eventName==='workflow_run'?completedPrerequisitePrNumber(payload):null;
 if(typeof raw==='number')return Number.isSafeInteger(raw)&&raw>0?raw:null;
 if(typeof raw!=='string'||!/^[1-9][0-9]*$/.test(raw))return null;
 const number=Number(raw);
 return Number.isSafeInteger(number)&&number>0?number:null;
}
