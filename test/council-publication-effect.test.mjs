import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ownerCouncilDecisionStillCurrent,ownerCouncilPublicationWindow} from '../src/council-trusted-gate.mjs';
import {publishBoundCouncilDecision} from '../src/council-publication-snapshot.mjs';
import {verifiedCouncilCheckInventory} from '../src/council-check-attempts.mjs';

const head='a'.repeat(40),base='b'.repeat(40);
const repo={id:1424939667,full_name:'michaeljwilliams0123/Ultron.MW'};
const pr={number:674,state:'open',head:{sha:head,ref:'fix/test',repo},base:{sha:base,ref:'main',repo}};
const names=['test','fixed-comparison','reef-runtime-probe','attested-receipt'];
const rows=names.map((name,i)=>({id:i+1,name,head_sha:head,app:{id:15368,slug:'github-actions'},
 status:'completed',conclusion:'success',started_at:'2026-12-02T10:00:00Z',completed_at:'2026-12-02T10:01:00Z'}));
const inventory=check_runs=>({total_count:check_runs.length,check_runs});
const comparison={status:'ahead',behind_by:0,merge_base_commit:{sha:base}};
const expected={pr,comparison,checkRuns:inventory(rows)};
const decision={prNumber:674,sourceSha:head,baseSha:base};

test('gate publication creates exactly one sandbox receipt only for the original PR and CI snapshot',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ultron-gate-publish-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const freshGreen={...rows[0],id:99,started_at:'2026-12-02T11:00:00Z',completed_at:'2026-12-02T11:01:00Z'};
 const cases=[
  ['rerun',{pr,checkRuns:inventory([...rows,freshGreen])}],
  ['retarget',{pr:{...pr,base:{...pr.base,ref:'other'}},checkRuns:inventory(rows)}],
  ['foreign',{pr:{...pr,head:{...pr.head,repo:{...repo,id:1}}},checkRuns:inventory(rows)}],
  ['head-drift',{pr:{...pr,head:{...pr.head,sha:'c'.repeat(40)}},checkRuns:inventory(rows)}],
  ['partial',{pr,checkRuns:{check_runs:rows,total_count:5}}],
  ['mismatched-decision',{pr,checkRuns:inventory(rows),decision:{...decision,baseSha:'c'.repeat(40)}}]
 ];
 for(const [key,after] of cases){
  const outcome=await publishBoundCouncilDecision({observed:expected,snapshot:after,decision:after.decision??decision,
    publish:()=>writeFile(join(dir,key),'unexpected',{flag:'wx'})});
  assert.equal(outcome.published,false,key);
 }
 assert.deepEqual(await readdir(dir),[]);
 const success=await publishBoundCouncilDecision({observed:expected,snapshot:{pr,checkRuns:inventory([...rows].reverse()),ciReadStartedAt:20000},clock:()=>20000,
    decision,publish:receipt=>writeFile(join(dir,'published.json'),JSON.stringify(receipt),{flag:'wx'})});
 assert.equal(success.published,true);
 assert.deepEqual(await readdir(dir),['published.json']);
 const artifact=JSON.parse(await readFile(join(dir,'published.json'),'utf8'));
 assert.deepEqual(artifact.checks.map(check=>check.id),[1,2,3,4]);
 assert.equal(artifact.target.baseRef,'main');
 assert.equal(artifact.target.headRepoId,1424939667);
});


test('sandbox publication writes an owner-exception receipt only while its directive is current',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ultron-owner-publication-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const time='2026-12-02T10:01:00Z', now='2026-12-02T10:04:00Z';
 const original={id:123,user:{login:'michaeljwilliams0123',id:308995719,type:'User'},
  created_at:time,updated_at:time,body:'/council authorize 674 '+head+' '+base+' -- Exact candidate reviewed for testing'};
 const selected={...decision,status:'owner-authorized-native',ownerNativeCommentId:original.id,overrideUsed:true};
 const run=async (name,comments,at,selectedDecision=selected)=>{
  const ok=ownerCouncilDecisionStillCurrent(selectedDecision,{evaluated:original,comments,now:at});
  return publishBoundCouncilDecision({observed:expected,snapshot:{pr,checkRuns:inventory(rows),ciReadStartedAt:20000},clock:()=>20000,
   decision:selectedDecision,verifyOwnerAtPublish:()=>ok,
   publish:receipt=>writeFile(join(dir,name+'.json'),JSON.stringify(receipt),{flag:'wx'})});
 };
 const blocked=[
  ['deleted',[],now],['read-unavailable',undefined,now],
  ['edited',[{...original,updated_at:now}],now],
  ['superseded',[original,{...original,id:124}],now],
  ['expired',[original],'2026-12-04T10:00:00Z'],
  ['not-owner',[{...original,user:{...original.user,id:8}}],now],
  ['other-comment',[original],now,{...selected,ownerNativeCommentId:124}],
  ['signed-mismatch',[original],now,{...selected,status:'owner-overridden',overrideCommentId:123}]
 ];
 for(const [name,comments,at,result] of blocked)
  assert.deepEqual(await run(name,comments,at,result),{published:false,reason:'owner-authorization-stale'});
 assert.equal((await run('accepted',[original],now)).published,true);
 assert.deepEqual(await readdir(dir),['accepted.json']);
 const written=JSON.parse(await readFile(join(dir,'accepted.json'),'utf8'));
 assert.equal(written.target.headSha,head);
 assert.equal(written.target.baseSha,base);
});


test('sandbox writes a replacement hold on stale evidence, never on a changed target',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ultron-gate-hold-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 async function run(label,readback,admission=decision,verifyOwnerAtPublish,clock=()=>20000){
  return publishBoundCouncilDecision({observed:expected,snapshot:readback,decision:admission,
   verifyOwnerAtPublish,clock,
   publish:record=>writeFile(join(dir,label+'-pass.json'),JSON.stringify(record),{flag:'wx'}),
   publishHold:record=>writeFile(join(dir,label+'-hold.json'),JSON.stringify(record),{flag:'wx'})});
 }
 const unchanged={pr,checkRuns:inventory(rows),ciReadStartedAt:20000};
 const ciChanged={...unchanged,checkRuns:inventory([...rows,{...rows[0],id:99,status:'in_progress',conclusion:null}])};
 assert.deepEqual(await run('ci',ciChanged),{published:false,holdPublished:true,reason:'ci-snapshot-superseded'});
 let checksAtPublication=0;
 const owner={...decision,status:'owner-authorized-native',overrideUsed:true,ownerNativeCommentId:42};
 assert.deepEqual(await run('owner',unchanged,owner,()=>{checksAtPublication++; return false;}),
  {published:false,holdPublished:true,reason:'owner-authorization-stale'});
 assert.equal(checksAtPublication,1);
 const created_at='2026-12-02T10:00:00.000Z', now=Date.parse('2026-12-03T09:59:55.000Z');
 const original={id:42,user:{login:'michaeljwilliams0123',id:308995719,type:'User'},
  created_at,updated_at:created_at,body:'/council authorize 674 '+head+' '+base+' -- Candidate reviewed for the publication window fixture'};
 const proof={evaluated:original,comments:[original],readAt:now};
 assert.equal(ownerCouncilDecisionStillCurrent(owner,{...proof,now:new Date(now).toISOString()}),true);
 assert.deepEqual(await run('margin',unchanged,owner,()=>ownerCouncilPublicationWindow(owner,proof,now)),
  {published:false,holdPublished:true,reason:'owner-authorization-stale'});
 assert.deepEqual(await run('ci-stale',unchanged,owner,()=>true,()=>35001),
  {published:false,holdPublished:true,reason:'ci-snapshot-stale'});
 assert.deepEqual(await run('ci-missing',{...unchanged,ciReadStartedAt:undefined}),
  {published:false,holdPublished:true,reason:'ci-snapshot-stale'});
 assert.deepEqual(await run('ci-read-failed',{...unchanged,checkRuns:undefined}),
  {published:false,holdPublished:true,reason:'ci-snapshot-superseded'});
 assert.deepEqual(await run('ci-clock-rollback',unchanged,decision,undefined,()=>19999),
  {published:false,holdPublished:true,reason:'ci-snapshot-stale'});
 const moved={...unchanged,pr:{...pr,head:{...pr.head,sha:'c'.repeat(40)}}};
 assert.deepEqual(await run('moved',moved,owner,()=>assert.fail('moved PR called owner verifier')),
  {published:false,reason:'pr-snapshot-superseded'});
 const holds=['ci','ci-clock-rollback','ci-missing','ci-read-failed','ci-stale','margin','owner'];
 assert.deepEqual((await readdir(dir)).sort(),holds.map(label=>label+'-hold.json').sort());
 for(const label of holds){
  const out=JSON.parse(await readFile(join(dir,label+'-hold.json'),'utf8'));
  assert.equal(out.target.headSha,head);
  assert.equal(out.target.baseSha,base);
  if(['ci-clock-rollback','ci-missing','ci-stale'].includes(label))assert.equal(out.reason,'ci-snapshot-stale');
 }
});

test('trusted workflow lineage writes a verified receipt or a same-target hold',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ultron-lineage-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const root='/repos/michaeljwilliams0123/Ultron.MW';
 const records=rows.map(row=>({...row,details_url:'https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/'+(row.name==='reef-runtime-probe'?701:700)+'/job/'+row.id}));
 const input=inventory(records);
 const buildReader=({wrongAttempt=false,wrongWorkflow=false,running=false,truncated=false}={})=>async endpoint=>{
  const match=new RegExp('^'+root+'/actions/runs/(700|701)(/attempts/2/jobs\\?per_page=100)?$').exec(endpoint);
  assert.ok(match,'only canonical Actions reads');
  const id=Number(match[1]);
  const reef=id===701;
  if(!match[2])return {id,workflow_id:reef?414195978:wrongWorkflow?414195978:388875616,
   repository:repo,head_repository:repo,head_sha:head,event:'pull_request',run_attempt:2,
   status:!reef&&running?'in_progress':'completed',conclusion:!reef&&running?null:'success'};
  const jobs=records.filter(row=>(row.name==='reef-runtime-probe')===reef).map(row=>({
   id:row.id,name:row.name,run_id:id,run_attempt:!reef&&wrongAttempt?1:2,
   head_sha:head,check_run_url:'https://api.github.com'+root+'/check-runs/'+row.id,
   status:'completed',conclusion:'success'
  }));
  return {total_count:jobs.length+(!reef&&truncated?1:0),jobs};
 };
 const observed={...expected,checkRuns:await verifiedCouncilCheckInventory(input,head,buildReader())};
 assert.ok(observed.checkRuns);
 const cases=[
  ['verified',input,{}],
  ['active-verify',input,{running:true}],
  ['wrong-attempt',input,{wrongAttempt:true}],
  ['wrong-workflow',input,{wrongWorkflow:true}],
  ['incomplete-jobs',input,{truncated:true}],
  ['mixed-run',inventory(records.map(row=>row.name==='fixed-comparison'?
    {...row,details_url:row.details_url.replace('/runs/700/','/runs/702/')}:row)),{}]
 ];
 for(const [label,inventoryToRead,options] of cases){
  const checkRuns=await verifiedCouncilCheckInventory(inventoryToRead,head,buildReader(options));
  const result=await publishBoundCouncilDecision({observed,
   snapshot:{pr,checkRuns,ciReadStartedAt:20000},clock:()=>20000,decision,
   publish:record=>writeFile(join(dir,label+'-pass.json'),JSON.stringify(record),{flag:'wx'}),
   publishHold:record=>writeFile(join(dir,label+'-hold.json'),JSON.stringify(record),{flag:'wx'})});
  assert.equal(result.published,label==='verified',label);
  const receipt=JSON.parse(await readFile(join(dir,label+(result.published?'-pass.json':'-hold.json')),'utf8'));
  assert.equal(receipt.target.headSha,head);
  if(!result.published)assert.equal(receipt.reason,'ci-snapshot-superseded');
 }
 assert.deepEqual((await readdir(dir)).filter(name=>name.endsWith('-pass.json')),['verified-pass.json']);
});
