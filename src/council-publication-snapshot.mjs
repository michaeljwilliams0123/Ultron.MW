import {selectCouncilCheckAttempts} from './council-check-attempts.mjs';
const MAX_CI_READ_AGE_MS=15000;
const SHA=/^[a-f0-9]{40}$/;
const REPO_ID=1424939667;
const REPO='michaeljwilliams0123/Ultron.MW';
const canonical=repo=>repo?.id===REPO_ID&&repo?.full_name===REPO;
function target(pr){
 if(pr?.state!=='open'||!Number.isSafeInteger(pr.number)||pr.number<1||
    !canonical(pr.head?.repo)||!canonical(pr.base?.repo)||
    !SHA.test(pr.head?.sha||'')||!SHA.test(pr.base?.sha||'')||
    typeof pr.head?.ref!=='string'||!pr.head.ref||pr.base.ref!=='main')return null;
 return Object.freeze({number:pr.number,headSha:pr.head.sha,baseSha:pr.base.sha,
  headRef:pr.head.ref,baseRef:pr.base.ref,headRepoId:pr.head.repo.id,baseRepoId:pr.base.repo.id});
}
const same=(a,b)=>!!a&&!!b&&JSON.stringify(a)===JSON.stringify(b);

// Gate App token, re-read transport, and check publisher remain in trusted CI.
// A changed target is never written. On the identical target, stale evidence
// may publish a HOLD, never the earlier decision.
export async function publishBoundCouncilDecision({observed,snapshot,decision,verifyOwnerAtPublish,publish,publishHold,clock=Date.now}={}){
 const before=target(observed?.pr),after=target(snapshot?.pr);
 if(!same(before,after))return {published:false,reason:'pr-snapshot-superseded'};
 if(observed.comparison?.behind_by!==0||
    !['ahead','identical'].includes(observed.comparison.status)||
    observed.comparison.merge_base_commit?.sha!==before.baseSha||
    decision?.prNumber!==before.number||decision.sourceSha!==before.headSha||decision.baseSha!==before.baseSha)
  return {published:false,reason:'decision-target-unverified'};
 const used=selectCouncilCheckAttempts(observed.checkRuns,before.headSha);
 const current=selectCouncilCheckAttempts(snapshot.checkRuns,after.headSha);
 async function hold(reason){
  if(typeof publishHold!=='function')return {published:false,reason};
  await publishHold(Object.freeze({target:after,reason}));
  return {published:false,holdPublished:true,reason};
 }
 if(!same(used,current))return hold('ci-snapshot-superseded');
 if(decision.overrideUsed===true||['owner-authorized-native','owner-overridden'].includes(decision.status)){
  let ownerCurrent=false;
  try{ownerCurrent=verifyOwnerAtPublish?.()===true;}catch{}
  if(!ownerCurrent)return hold('owner-authorization-stale');
 }
 const now=clock(),readStartedAt=snapshot.ciReadStartedAt;
 if(!Number.isSafeInteger(readStartedAt)||!Number.isSafeInteger(now)||
    readStartedAt<0||now<readStartedAt||now-readStartedAt>MAX_CI_READ_AGE_MS)
  return hold('ci-snapshot-stale');
 if(typeof publish!=='function')return {published:false,reason:'publisher-unavailable'};
 await publish(Object.freeze({target:after,checks:current}));
 return {published:true,reason:'exact-snapshot'};
}
