import {createHash} from 'node:crypto';
import {CANONICAL_REPO,CANONICAL_REPO_ID,CANONICAL_BRANCH_REF,CANONICAL_COUNCIL_APP_ID} from './standing-release-policy.js';

export const MERGE_POLICY_SCHEMA='ultron.merge-standing-policy.v1';
const OPERATION='github.pull_request.squash';
const DAY=86400000;
const SHA=/^[a-f0-9]{40}$/;
const DIGEST=/^[a-f0-9]{64}$/;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const denied=reason=>Object.freeze({ok:false,reason,authorizesMerge:false});
const fields=['schema','policyId','policyVersion','ownerCredentialId','repository','repositoryId','branchRef','operation','delegateAppId','gateAppId','notBefore','expiresAt','stopVersion','maxCostUsd','batch'];
function exactFields(value,keys){
 if(value===null||typeof value!=='object'||Array.isArray(value))return false;
 const proto=Object.getPrototypeOf(value);
 if(proto!==Object.prototype&&proto!==null)return false;
 if(Reflect.ownKeys(value).length!==keys.length)return false;
 for(const key of keys){
  const descriptor=Object.getOwnPropertyDescriptor(value,key);
  if(!descriptor||descriptor.enumerable!==true||!Object.hasOwn(descriptor,'value'))return false;
 }
 return true;
}
// The external boundary is JSON data. Reject sparse, accessor-bearing and
// custom-iterator arrays before reading their elements.
function denseDataArray(value,max){
 if(!Array.isArray(value)||Object.getPrototypeOf(value)!==Array.prototype)return false;
 const length=value.length;
 if(length<1||length>max||Reflect.ownKeys(value).length!==length+1)return false;
 for(let i=0;i<length;i++){
  const descriptor=Object.getOwnPropertyDescriptor(value,String(i));
  if(!descriptor||descriptor.enumerable!==true||!Object.hasOwn(descriptor,'value'))return false;
 }
 return true;
}

function timestamp(value){
 if(typeof value!=='string')return NaN;
 const ms=Date.parse(value);
 return Number.isFinite(ms)&&new Date(ms).toISOString().replace('.000Z','Z')===value.replace('.000Z','Z')?ms:NaN;
}

// Proposal only: no WebAuthn challenge, enrollment, grant, database mutation,
// check publication or GitHub write. A separate reviewed enrollment must verify
// the identity, inventory, scope, and signature before any admission can occur.
export function prepareMergePolicyProposal(policy,{now=Date.now()}={}){
 if(!exactFields(policy,fields)||policy.schema!==MERGE_POLICY_SCHEMA)return denied('proposal-schema-invalid');
 if(typeof policy.policyId!=='string'||!/^smp-[a-z0-9-]{8,64}$/.test(policy.policyId)||!positive(policy.policyVersion)||!positive(policy.stopVersion)||
  typeof policy.ownerCredentialId!=='string'||!/^[A-Za-z0-9_-]{16,1024}$/.test(policy.ownerCredentialId))return denied('proposal-identity-invalid');
 if(policy.repository!==CANONICAL_REPO||policy.repositoryId!==CANONICAL_REPO_ID||policy.branchRef!==CANONICAL_BRANCH_REF||policy.operation!==OPERATION)return denied('proposal-scope-invalid');
 if(!positive(policy.delegateAppId)||policy.gateAppId!==CANONICAL_COUNCIL_APP_ID||policy.delegateAppId===policy.gateAppId)return denied('proposal-actor-invalid');
 if(policy.maxCostUsd!==0)return denied('proposal-budget-invalid');
 const start=timestamp(policy.notBefore),end=timestamp(policy.expiresAt);
 if(!Number.isFinite(now)||!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>31*DAY||now<start||now>=end)return denied('proposal-window-invalid');
 if(!denseDataArray(policy.batch,100))return denied('proposal-batch-invalid');
 const seen=new Set(),batch=[];
 for(let i=0;i<policy.batch.length;i++){
  const item=Object.getOwnPropertyDescriptor(policy.batch,String(i)).value;
  if(!exactFields(item,['prNumber','approvedBaseSha','inventoryDigest'])||!positive(item.prNumber)||seen.has(item.prNumber)||
   typeof item.approvedBaseSha!=='string'||!SHA.test(item.approvedBaseSha)||/^0+$/.test(item.approvedBaseSha)||
   typeof item.inventoryDigest!=='string'||!DIGEST.test(item.inventoryDigest)||/^0+$/.test(item.inventoryDigest))return denied('proposal-batch-invalid');
  seen.add(item.prNumber);
  batch.push({prNumber:item.prNumber,approvedBaseSha:item.approvedBaseSha,inventoryDigest:item.inventoryDigest});
 }
 const payload={schema:MERGE_POLICY_SCHEMA,policyId:policy.policyId,policyVersion:policy.policyVersion,ownerCredentialId:policy.ownerCredentialId,
  repository:CANONICAL_REPO,repositoryId:CANONICAL_REPO_ID,branchRef:CANONICAL_BRANCH_REF,operation:OPERATION,
  delegateAppId:policy.delegateAppId,gateAppId:CANONICAL_COUNCIL_APP_ID,notBefore:new Date(start).toISOString(),expiresAt:new Date(end).toISOString(),stopVersion:policy.stopVersion,maxCostUsd:0,batch};
 const digest=createHash('sha256').update(JSON.stringify(payload)).digest('hex');
 return Object.freeze({ok:true,schema:MERGE_POLICY_SCHEMA,digest,prCount:batch.length,authorizesMerge:false});
}
