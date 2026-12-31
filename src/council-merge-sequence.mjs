import {classifyTrustedRisk} from './council-trusted-gate.mjs';

/** Owner-opted squash queue: one stale same-repo PR per main advance. */
export function selectNextQueuedPr(prs) {
 const owners=new Set([308995719,354634860]), repoId=1424939667, priority=[618,614,615];
 if(!Array.isArray(prs)||prs.length>=100)throw Error("queue-inventory-incomplete");
 const eligible=prs.filter(p=>Number.isSafeInteger(p?.number)&&p.number>0&&p.state==="open"&&p.draft===false&&p.base?.ref==="main"&&p.base?.repo?.id===repoId&&p.head?.repo?.id===repoId&&typeof p.head.ref==="string"&&p.head.ref!=="main"&&/^[a-f0-9]{40}$/.test(p.head.sha??"")&&owners.has(p.user?.id)&&p.auto_merge?.merge_method==="squash"&&owners.has(p.auto_merge?.enabled_by?.id));
 const rank=p=>{const i=priority.indexOf(p.number);return i<0?priority.length:i};
 return eligible.sort((a,b)=>rank(a)-rank(b)||a.number-b.number)[0]??null;
}
export function planSequenceRefresh(pr, mainSha) {
 if(!/^[a-f0-9]{40}$/.test(mainSha??""))throw Error("invalid-main");
 if(!pr||selectNextQueuedPr([pr])===null)return {state:"not-eligible"};
 if(pr.mergeable_state==="dirty"||pr.mergeable===false)return {state:"conflict",number:pr.number};
 if(pr.mergeable_state!=="behind"||pr.mergeable!==true)return {state:"wait",number:pr.number};
 return {state:"refresh",number:pr.number,expectedHeadSha:pr.head.sha,mainSha};
}

/** Standing routine refresh is an action, not a merge grant. The owner opted
 * into native auto-merge already; never advance a sensitive or incomplete PR. */
export function planAutomaticSequenceRefresh(pr,mainSha,files){
 const plan=planSequenceRefresh(pr,mainSha);
 if(plan.state!=='refresh')return plan;
 if(pr.head.repo.full_name!=='michaeljwilliams0123/Ultron.MW'||
    pr.base.repo.full_name!=='michaeljwilliams0123/Ultron.MW'||
    pr.base.sha!==mainSha)
  return {state:'superseded',number:pr.number};
 const filesComplete=Array.isArray(files)&&files.length<100&&files.length===pr.changed_files;
 const risk=classifyTrustedRisk({files,filesComplete});
 if(!risk.complete||risk.security)return {state:'owner-boundary',number:pr.number};
 return plan;
}
