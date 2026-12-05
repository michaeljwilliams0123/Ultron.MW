import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildSentinelObservation, verifySentinelObservation} from '../src/council-sentinel-observation.mjs';

const repository='michaeljwilliams0123/Ultron.MW';
const id=1424939667;
const endpoint='/repos/'+repository+'/git/ref/heads/main';
const sha='a'.repeat(40);
const attempt={id:'d'.repeat(64),startedAt:'2026-12-03T01:00:00.000Z',expiresAt:'2026-12-03T01:02:00.000Z'};
const read=(n)=>({attemptId:attempt.id,readId:String(n).repeat(64),
 observedAt:'2026-12-03T01:00:0'+n+'.000Z'});
const request={role:'Sentinel',op:'github.repo.inspect',objectiveId:'sentinel-read-12',sourceSha:sha,attempt};
const ref={ref:'refs/heads/main',object:{type:'commit',sha}};
const evidence={first:{endpoint,response:ref,...read(1)},metadata:{endpoint:'/repos/'+repository,
 response:{id,full_name:repository,default_branch:'main'},...read(2)},last:{endpoint,response:ref,...read(3)}};
test('matching exact-main reads produce a verifiable observation, not identity or authority',()=>{
 const first=buildSentinelObservation(request,evidence);
 assert.equal(first.ok,true);
 assert.equal(verifySentinelObservation(first.receipt,request,evidence),true);
 assert.equal(first.receipt.repositoryId,id);
 assert.equal(first.receipt.observedSha,sha);
 assert.equal(first.receipt.provenance,'worker-observation');
 assert.equal(first.receipt.independentReview,false);
 assert.equal(first.receipt.appReceipt,false);
 assert.equal(first.receipt.authorizesExecution,false);
});
test('reject endpoint substitution, repository mismatch, ref drift, and tag objects',()=>{
 const cases=[
  {...evidence,last:{...evidence.last,endpoint:endpoint+'?x=1'}},
  {...evidence,metadata:{...evidence.metadata,response:{...evidence.metadata.response,id:1}}},
  {...evidence,metadata:{...evidence.metadata,response:{...evidence.metadata.response,full_name:'another/repo'}}},
  {...evidence,metadata:{...evidence.metadata,response:{...evidence.metadata.response,default_branch:'stable'}}},
  {...evidence,last:{...evidence.last,response:{...ref,ref:'refs/heads/dev'}}},
  {...evidence,last:{...evidence.last,response:{...ref,object:{type:'commit',sha:'b'.repeat(40)}}}},
  {...evidence,first:{...evidence.first,response:{...ref,object:{type:'tag',sha}}}},
 ];
 for(const reads of cases) assert.equal(buildSentinelObservation(request,reads).ok,false);
 assert.equal(buildSentinelObservation({...request,sourceSha:'b'.repeat(40)},evidence).ok,false);
 assert.equal(buildSentinelObservation({...request,role:'Builder'},evidence).ok,false);
});
test('reconciliation rejects tampered provenance and copied receipts for another objective',()=>{
 const {receipt}=buildSentinelObservation(request,evidence);
 assert.equal(verifySentinelObservation({...receipt,appReceipt:true},request,evidence),false);
 assert.equal(verifySentinelObservation({...receipt,verified:true},request,evidence),false);
 assert.equal(verifySentinelObservation(receipt,{...request,objectiveId:'sentinel-read-99'},evidence),false);
 assert.equal(verifySentinelObservation({...receipt,observationDigest:'c'.repeat(64)},request,evidence),false);
});


test('sandbox stores a Sentinel observation only after three distinct ordered reads',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ultron-sentinel-attempt-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 async function persist(reads,key){
  const result=buildSentinelObservation(request,reads);
  if(result.ok)await writeFile(join(dir,key+'.json'),JSON.stringify(result.receipt),{flag:'wx'});
  return result.ok;
 }
 assert.equal(await persist(evidence,'accepted'),true);
 const cases=[
  {...evidence,metadata:{...evidence.metadata,observedAt:evidence.last.observedAt}},
  {...evidence,last:{...evidence.last,readId:evidence.first.readId}},
  {...evidence,last:{...evidence.last,attemptId:'e'.repeat(64)}},
  {...evidence,last:{...evidence.last,observedAt:attempt.expiresAt}}
 ];
 for(let i=0;i<cases.length;i++)assert.equal(await persist(cases[i],'deny-'+i),false);
 const record=JSON.parse(await readFile(join(dir,'accepted.json'),'utf8'));
 assert.equal(record.attemptId,attempt.id);
 assert.equal(record.independentReview,false);
 assert.ok(verifySentinelObservation(record,request,evidence));
 assert.deepEqual(await readdir(dir),['accepted.json']);
});
