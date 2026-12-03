import {createHash} from 'node:crypto';
import {bindCouncilReadSequence} from './council-observation-attempt.mjs';

const REPOSITORY='michaeljwilliams0123/Ultron.MW';
const REPOSITORY_ID=1424939667;
const REPOSITORY_ENDPOINT='/repos/'+REPOSITORY;
const REF='refs/heads/main';
const REF_ENDPOINT=REPOSITORY_ENDPOINT+'/git/ref/heads/main';
const SHA=/^[a-f0-9]{40}$/;
const OBJECTIVE=/^[A-Za-z0-9._:-]{3,80}$/;
const digest=(payload,sequence)=>createHash('sha256')
 .update('ultron.council.worker-observation.v2\n').update(JSON.stringify({payload,sequence})).digest('hex');

/**
 * Pure comparison of parsed GitHub responses supplied by the caller. This is
 * not a GitHub App receipt or a signature: ingress must authenticate the
 * workflow and obtain an independent readback before it stores any envelope.
 */
export function buildSentinelObservation(request, evidence){
 if(request?.op!=='github.repo.inspect'||request.role!=='Sentinel'||
  typeof request.sourceSha!=='string'||!SHA.test(request.sourceSha)||
  typeof request.objectiveId!=='string'||!OBJECTIVE.test(request.objectiveId))
  return {ok:false,reason:'sentinel-task-invalid'};
 const {first,metadata,last}=evidence??{};
 if(first?.endpoint!==REF_ENDPOINT||metadata?.endpoint!==REPOSITORY_ENDPOINT||last?.endpoint!==REF_ENDPOINT)
  return {ok:false,reason:'sentinel-endpoint-mismatch'};
 const sequence=bindCouncilReadSequence(request.attempt,[first,metadata,last]);
 if(!sequence)return {ok:false,reason:'sentinel-attempt-or-order-unverified'};
 const repo=metadata.response;
 if(repo?.id!==REPOSITORY_ID||repo.full_name!==REPOSITORY||repo.default_branch!=='main')
  return {ok:false,reason:'sentinel-repository-mismatch'};
 if([first,last].some(({response:r})=>
  r?.ref!==REF||r.object?.type!=='commit'||r.object.sha!==request.sourceSha))
  return {ok:false,reason:'sentinel-exact-main-mismatch'};
 const payload={
  schema:'ultron.council.worker-observation.v2',attemptId:sequence.attemptId,
  provenance:'worker-observation',role:'Sentinel',operation:'github.repo.inspect',
  objectiveId:request.objectiveId,repository:REPOSITORY,repositoryId:REPOSITORY_ID,
  repositoryEndpoint:REPOSITORY_ENDPOINT,ref:REF,refEndpoint:REF_ENDPOINT,
  admittedSha:request.sourceSha,observedSha:first.response.object.sha,
  method:'exact-repository-ref-double-read',
  independentReview:false,appReceipt:false,authorizesExecution:false
 };
 return {ok:true,receipt:Object.freeze({...payload,observationDigest:digest(payload,sequence)})};
}

/** Rebuild from independently provided request and reads; no trust in a self-reported digest. */
export function verifySentinelObservation(receipt, request, evidence){
 if(!receipt||typeof receipt!=='object'||Array.isArray(receipt))return false;
 const expected=buildSentinelObservation(request,evidence).receipt;
 if(!expected)return false;
 const fields=Object.getOwnPropertyDescriptors(receipt);
 return Reflect.ownKeys(fields).length===Object.keys(expected).length&&
  Object.entries(expected).every(([key,value])=>{
   const field=fields[key];
   return field?.enumerable===true&&Object.hasOwn(field,'value')&&field.value===value;
  });
}
