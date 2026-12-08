import test from 'node:test';
import assert from 'node:assert/strict';
import {executeAdminSandboxOperation} from '../src/admin-executor.mjs';

const repository='michaeljwilliams0123/Ultron.MW-Admin-Sandbox';
const now='2026-12-05T12:00:00Z', expiresAt='2026-12-05T12:05:00Z';
const plan={schema:'ultron.admin.plan.v1',owner:'michaeljwilliams0123',
 repository,operation:'repository.settings.update',params:{setting:'delete_branch_on_merge',value:true},
 expected:{value:false},idempotencyKey:'admin:sandbox-ack-recovery',expiresAt,maxCostCents:0};

for(const acknowledged of [true,false])test('sandbox '+(acknowledged?'acknowledged PATCH with failed readback retains 200':'lost PATCH acknowledgement remains unknown'),async()=>{
 let writes=0,setting=false,receipt;
 const services={
  clock:()=>now,
  control:{read:async()=>({paused:false,revoked:false})},
  identity:{read:async()=>({source:'github-installation-token-readback',verified:true,principal:'admin-app',
   repository,repositoryId:1475989901,installationId:123,actorRef:'github-app:admin-sandbox',
   expiresAt,permissions:{metadata:'read',administration:'write'}})},
  authority:{verify:async(p,planDigest)=>({verified:true,source:'owner-step-up-authorization',
   actor:p.owner,planDigest,grantId:'grant-ack-test',expiresAt})},
  ledger:{reserve:async()=>({created:true}),assertDispatch:async()=>{},mark:async(r)=>{receipt=structuredClone(r)}},
  github:{request:async(method)=>{
   if(method==='PATCH'){writes++;setting=true;if(!acknowledged)throw Error('lost acknowledgement');return {status:200}}
   if(setting)throw Error('readback unavailable');
   return {id:1475989901,full_name:repository,delete_branch_on_merge:setting};
  }}
 };
 const result=await executeAdminSandboxOperation(plan,services);
 assert.equal(result.state,'reconcile-required');
 assert.equal(receipt.state,'reconcile-required');
 assert.equal(receipt.dispatchStatus,acknowledged?200:undefined);
 assert.equal(writes,1);
});
