import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ownerCouncilDecisionStillCurrent} from '../src/council-trusted-gate.mjs';
import {publishBoundCouncilDecision} from '../src/council-publication-snapshot.mjs';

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
 const success=await publishBoundCouncilDecision({observed:expected,snapshot:{pr,checkRuns:inventory([...rows].reverse())},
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
  return publishBoundCouncilDecision({observed:expected,snapshot:{pr,checkRuns:inventory(rows)},
   decision:selectedDecision,ownerDecisionCurrent:ok,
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
