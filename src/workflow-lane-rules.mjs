import {createHash} from 'node:crypto';
/** Lane rules that fix the two cheapest recurring red X's without touching
 * the legacy workflows. Phase 1 uses them only to project what a lane would
 * have reported (shadow); at cutover the lane preflight calls them directly.
 *
 * 1. pr-conversation: an owner comment on an open `ultron/` PR that is not an
 *    admitted Ultron PR is a no-op, not a failed agent. pr-brain.mjs exits 1
 *    with "Unadmitted PR cannot access Ultron brain" (~99 lifetime failures).
 * 2. codex-trigger-audit: a `/codex run` with nothing admitted is a neutral
 *    audit result, not a red X. The script exits 2 by design (fail-closed);
 *    the lane keeps fail-closed semantics but reports `neutral`.
 */
const REPO='michaeljwilliams0123/Ultron.MW';
const SHA=/^[a-f0-9]{40}$/;

/** Mirrors the PR checks in handlePrConversation (src/pr-brain.mjs). The
 * contract test runs both on the same fixtures so the two cannot drift. */
export function prConversationAdmission(pr,{number}={}){
  if(!pr||pr.number!==number)return Object.freeze({admit:false,status:'skipped-unreadable'});
  if(pr.state==='closed')return Object.freeze({admit:false,status:'ignored-closed'});
  if(pr.state==='open'&&typeof pr.head?.ref==='string'&&!pr.head.ref.startsWith('ultron/'))
    return Object.freeze({admit:false,status:'ignored-unmanaged'});
  if(pr.state!=='open'||pr.base?.ref!=='main'||pr.base?.repo?.full_name!==REPO||
    pr.head?.repo?.full_name!==REPO||!pr.head?.ref?.startsWith('ultron/')||!SHA.test(pr.head?.sha||''))
    return Object.freeze({admit:false,status:'skipped-not-ultron-branch'});
  const body=String(pr.body||'');
  const marked=body.startsWith('<!-- ULTRON_SELF_SCAN_PR_V1 -->')||body.includes('Manifest digest: ')||
    body.includes('## Ultron issue #')||pr.head.ref.startsWith('ultron/framework-');
  if(!marked)return Object.freeze({admit:false,status:'skipped-unadmitted'});
  return Object.freeze({admit:true,status:'admitted'});
}

const RULES=Object.freeze([
  {workflow:'owner-comment-router.yml',match:/Unadmitted PR cannot access Ultron brain/,
    projected:'skipped',reason:'unadmitted Ultron PR: lane preflight skips pr-conversation'},
  {workflow:'pr-brain.yml',match:/Unadmitted PR cannot access Ultron brain/,
    projected:'skipped',reason:'unadmitted Ultron PR: lane preflight skips converse'},
  {workflow:'codex-trigger-audit.yml',match:/C03 trigger admission not established/,
    projected:'neutral',reason:'nothing admitted: audit reports neutral, no executor claim'},
  {workflow:'*',match:/Internal server error|job was not acquired by Runner|The hosted runner encountered an error|lost communication with the server/i,
    projected:'rerun',reason:'GitHub service-side failure: rerun the whole workflow once on the same head'},
]);

/** Projects how a lane would report one failed legacy run. `log` is the
 * failed job's log tail; `jobCount` 0 means GitHub never created jobs. */
export function classifyLegacyFailure({workflow,log='',jobCount}={}){
  if(jobCount===0)return Object.freeze({projected:'rerun',
    reason:'no jobs created (#351 pattern): unknown-missing, rerun whole workflow'});
  for(const rule of RULES)
    if((rule.workflow==='*'||rule.workflow===workflow)&&rule.match.test(String(log)))
      return Object.freeze({projected:rule.projected,reason:rule.reason});
  return Object.freeze({projected:'red',reason:'real failure: stays red and goes to the self-repair loop'});
}

/** Lane exit policy: only a real failure is red. */
export function laneConclusion(outcomes){
  const list=Array.isArray(outcomes)?outcomes:[];
  if(list.some(o=>o==='red'))return 'failure';
  if(list.some(o=>o==='admitted'||o==='success'))return 'success';
  return 'neutral';
}

// Versioned, advisory-only module planner. Keep the existing lane rules and
// trusted required-check contract authoritative; never dispatch or skip work
// based on this output. A = preflight, B = source regression, C = governance.
const PLAN_SCHEMA='ultron.workflow-module-shadow.v1';
const PLAN_MODULES=Object.freeze(['A','B','C']);
const DOC_ONLY=new Set(['README.md','docs/CHANGELOG.md']);
const CODE_ONLY=new Set(['src/observability.mjs','test/observability.test.mjs']);

function shadowModulesForPath(path){
  if(DOC_ONLY.has(path))return ['A'];
  if(CODE_ONLY.has(path))return ['A','B'];
  if(/^docs\/[A-Za-z0-9._/-]+\.md$/.test(path)||
     /^\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml$/.test(path))return ['A','C'];
  if(/^(?:src|test|scripts|cloud|cloudflare)\//.test(path))return PLAN_MODULES;
  return null;
}

function heldShadowPlan(reason){
  return Object.freeze({schema:PLAN_SCHEMA,mode:'shadow',
    authorizesExecution:false,eligibleForReduction:false,
    modules:PLAN_MODULES,planDigest:null,reason});
}

/** A conservative projection from a complete, exact-head inventory.
 * Manual requests can only add modules. Unknown paths, destructive changes,
 * incomplete evidence or invalid identities never propose a reduced plan.
 * Completeness is an assertion supplied by the caller, NOT proof of provenance.
 */
function plainInventoryRecord(value,required,optional=[]){
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const proto=Object.getPrototypeOf(value);
  if(proto!==Object.prototype&&proto!==null)return false;
  const keys=Reflect.ownKeys(value);
  if(keys.some(k=>!required.includes(k)&&!optional.includes(k)))return false;
  return required.every(k=>Object.hasOwn(value,k))&&keys.every(k=>{
    const d=Object.getOwnPropertyDescriptor(value,k);
    return d?.enumerable===true&&Object.hasOwn(d,'value');
  });
}

export function planWorkflowModules(input){
  if(!plainInventoryRecord(input,['baseSha','headSha','inventoryComplete','changes'],['requestedModules']))
    return heldShadowPlan('invalid-input');
  const {baseSha,headSha,inventoryComplete,changes,requestedModules=[]}=input;
  if(typeof baseSha!=='string'||typeof headSha!=='string'||
     !SHA.test(baseSha)||!SHA.test(headSha)||baseSha===headSha)
    return heldShadowPlan('invalid-exact-head');
  if(inventoryComplete!==true||!Array.isArray(changes)||changes.length===0||changes.length>3000)
    return heldShadowPlan('incomplete-inventory');
  if(!Array.isArray(requestedModules)||requestedModules.length>64||[...requestedModules].some(m=>!PLAN_MODULES.includes(m)))
    return heldShadowPlan('invalid-requested-modules');
  const selected=new Set(['A',...requestedModules]);
  const normalized=[],seen=new Set();
  for(const change of changes){
    if(!plainInventoryRecord(change,['path','status']))
      return heldShadowPlan('invalid-change');
    const {path,status}=change;
    if(typeof path!=='string'||path.length>1024||!/^[A-Za-z0-9._/-]+$/.test(path)||
       path.split('/').some(segment=>!segment||segment==='.'||segment==='..')||
       seen.has(path)||!['added','modified'].includes(status)||
       Object.hasOwn(change,'previousPath')||Object.hasOwn(change,'previous_filename'))
      return heldShadowPlan('ambiguous-change-inventory');
    seen.add(path);
    const modules=shadowModulesForPath(path);
    if(!modules)return heldShadowPlan('unclassified-path');
    for(const module of modules)selected.add(module);
    normalized.push({path,status});
  }
  normalized.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  const modules=Object.freeze(PLAN_MODULES.filter(m=>selected.has(m)));
  const requested=PLAN_MODULES.filter(m=>requestedModules.includes(m));
  const contract={schema:PLAN_SCHEMA,baseSha,headSha,inventoryComplete:true,
    changes:normalized,requestedModules:requested,modules};
  return Object.freeze({schema:PLAN_SCHEMA,mode:'shadow',
    authorizesExecution:false,eligibleForReduction:modules.length<PLAN_MODULES.length,
    baseSha,headSha,modules,planDigest:createHash('sha256').update(JSON.stringify(contract)).digest('hex'),
    reason:modules.length===PLAN_MODULES.length?'full-module-plan':'advisory-module-projection'});
}
