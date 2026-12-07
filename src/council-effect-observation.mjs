import {createHash} from 'node:crypto';
import {bindCouncilReadSequence} from './council-observation-attempt.mjs';

const REPO='michaeljwilliams0123/Ultron.MW', REPO_ID=1424939667;
const SHA=/^[a-f0-9]{40}$/, KEY=/^[a-f0-9]{64}$/;
const hash=(domain,value)=>createHash('sha256').update(domain+'\n').update(JSON.stringify(value)).digest('hex');
const sameRepo=x=>x?.repository===REPO&&x.repositoryId===REPO_ID;
const exact=(value,pattern)=>typeof value==='string'&&pattern.test(value);

function canonicalNames(input, limit){
 if(!Array.isArray(input)||input.length>limit)return null;
 const names=Array.from(input);
 if(names.some(n=>typeof n!=='string'||n.length<1||n.length>50||n.trim()!==n||/[\x00-\x1f\x7f]/.test(n)))return null;
 if(new Set(names.map(n=>n.toLowerCase())).size!==names.length)return null;
 return names.sort();
}
function normalize(intent){
 if(!sameRepo(intent)||!exact(intent.objectiveId,/^[A-Za-z0-9._:-]{3,80}$/)||
  !exact(intent.executionKey,KEY)||!exact(intent.sourceSha,SHA))return null;
 const task={repository:REPO,repositoryId:REPO_ID,objectiveId:intent.objectiveId,
  executionKey:intent.executionKey,sourceSha:intent.sourceSha,role:intent.role,operation:intent.operation};
 if(task.role==='Builder'&&task.operation==='branch.create'&&
  exact(intent.branch,/^ultron\/council-builder-[a-z0-9][a-z0-9-]{0,89}$/)&&
  intent.expectedSha===task.sourceSha)
  return {...task,resource:'refs/heads/'+intent.branch,expectedSha:intent.expectedSha,
   endpoint:'/repos/'+REPO+'/git/ref/heads/'+intent.branch};
 if(task.role==='Steward'&&task.operation==='issue.label'&&
  Number.isSafeInteger(intent.issueNumber)&&intent.issueNumber>0){
  const labels=canonicalNames(intent.labels,25);
  if(labels?.length)return {...task,resource:'issue:'+intent.issueNumber,labels,
   endpoint:'/repos/'+REPO+'/issues/'+intent.issueNumber+'/labels'};
 }
 return null;
}
const exactScope=(snapshot,scope)=>sameRepo(snapshot)&&
 snapshot.endpoint===scope.endpoint&&snapshot.complete===true;

/**
 * Pure verification over already scoped/authenticated, complete, ordered reads.
 * Status or data provided by an untrusted author is not evidence. The caller
 * must authenticate the lease and independently collect these reads. This
 * helper rejects out-of-order or cross-attempt read metadata but does not sign it.
 * A matching visible transition does not identify who caused it.
 */
export function buildEffectObservation(intent,readback){
 if(!readback||typeof readback!=='object'||Array.isArray(readback))
  return {ok:false,reason:'readback-scope-incomplete'};
 const {before,after}=readback;
 const scope=normalize(intent);
 if(!scope)return {ok:false,reason:'intent-out-of-scope'};
 if(!exactScope(before,scope)||!exactScope(after,scope))
  return {ok:false,reason:'readback-scope-incomplete'};
 const sequence=bindCouncilReadSequence(intent.attempt,[before,after]);
 if(!sequence)return {ok:false,reason:'readback-attempt-or-order-unverified'};
 let evidence, observation;
 if(scope.operation==='branch.create'){
  if(before.status!==404||before.body!==null||after.status!==200||
   after.body?.ref!==scope.resource||after.body?.object?.type!=='commit'||
   after.body.object.sha!==scope.expectedSha)return {ok:false,reason:'branch-absence-or-sha-unverified'};
  observation='exact-branch-sha-match';
  evidence={beforeStatus:404,afterStatus:200,observedSha:after.body.object.sha};
 }else{
  const labels=r=>r.status===200&&Array.isArray(r.body)?
   canonicalNames(Array.from(r.body,l=>l?.name),500):null;
  const prior=labels(before), current=labels(after);
  if(!prior||!current)return {ok:false,reason:'label-inventory-unverified'};
  const priorSet=new Set(prior), expected=[...new Set([...prior,...scope.labels])].sort();
  const added=scope.labels.filter(name=>!priorSet.has(name));
  if(!added.length||expected.length!==current.length||expected.some((name,i)=>name!==current[i]))
   return {ok:false,reason:'label-delta-not-exact-additive'};
  observation='additive-label-presence';
  evidence={beforeLabels:prior,afterLabels:current,addedLabels:added};
 }
 const metadata={schema:'ultron.council.effect-observation.v2',attemptId:sequence.attemptId,observation,role:scope.role,
  operation:scope.operation,repository:scope.repository,repositoryId:scope.repositoryId,
  objectiveId:scope.objectiveId,executionKey:scope.executionKey,resource:scope.resource,
  intentDigest:hash('ultron.council.effect-intent.v2',{scope,attemptId:sequence.attemptId,startedAt:sequence.startedAt,expiresAt:sequence.expiresAt}),
  observationDigest:hash('ultron.council.effect-evidence.v2',{scope,evidence,sequence}),
  actorAttributionVerified:false,appReceipt:false,authorizesExecution:false,repairsHistoricalRecord:false};
 return {ok:true,observation:Object.freeze(metadata)};
}

export function verifyEffectObservation(observation,intent,readback){
 if(!observation||typeof observation!=='object'||Array.isArray(observation))return false;
 const result=buildEffectObservation(intent,readback);
 if(!result.ok)return false;
 const given=Object.getOwnPropertyDescriptors(observation), expected=result.observation;
 return Reflect.ownKeys(given).length===Object.keys(expected).length&&
  Object.entries(expected).every(([k,v])=>Object.hasOwn(given,k)&&given[k].enumerable===true&&
   Object.hasOwn(given[k],'value')&&given[k].value===v);
}
