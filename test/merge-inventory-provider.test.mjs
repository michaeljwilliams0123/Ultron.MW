import test from 'node:test';
import assert from 'node:assert/strict';
import {observeMergeInventory} from '../src/merge-inventory-provider.mjs';
import {mergeChangeInventory} from '../src/merge-change-inventory.mjs';
const base='a'.repeat(40),head='b'.repeat(40),bt='c'.repeat(40),ht='d'.repeat(40),old='e'.repeat(40),next='f'.repeat(40);
const repo={id:1424939667,full_name:'michaeljwilliams0123/Ultron.MW'};
const pr={number:670,state:'open',changed_files:1,base:{sha:base,ref:'main',repo},head:{sha:head,ref:'feature',repo}};
const entry=sha=>({path:'src/example.mjs',mode:'100644',type:'blob',sha});
function fixture(){
 const responses=new Map([
 ['/pulls/670',pr],['/git/ref/heads/main',{ref:'refs/heads/main',object:{type:'commit',sha:base}}],
 ['/compare/'+base+'...'+head,{status:'ahead',behind_by:0,ahead_by:1,merge_base_commit:{sha:base}}],
 ['/git/commits/'+base,{sha:base,tree:{sha:bt}}],['/git/commits/'+head,{sha:head,tree:{sha:ht}}],
 ['/git/trees/'+bt+'?recursive=1',{sha:bt,truncated:false,tree:[entry(old)]}],
 ['/git/trees/'+ht+'?recursive=1',{sha:ht,truncated:false,tree:[entry(next)]}]
 ]);
 return new Map(Array.from(responses,([k,v])=>[k,structuredClone(v)]));
}
const run=async (responses,read)=>observeMergeInventory({prNumber:670,baseSha:base,headSha:head,read:read??(async path=>responses.get(path))});
test('C01 observes both complete trees and verifies exact head and base',async()=>{
 const result=await run(fixture());
 assert.equal(result.ok,true);assert.equal(result.authorizesMerge,false);
 assert.equal(result.digest,mergeChangeInventory([{path:'src/example.mjs',oldMode:'100644',newMode:'100644',oldSha:old,newSha:next}]).digest);
 assert.equal(result.count,1);
});
test('C01-C03 fail closed on wrong repo, stale base, missing tree, wrong commit, truncation or count mismatch',async()=>{
 for(const [path,mutate] of [
 ['/pulls/670',v=>{v.head.repo.id=1}],['/pulls/670',v=>{v.changed_files=2}],
 ['/git/ref/heads/main',v=>{v.object.sha=head}],
 ['/compare/'+base+'...'+head,v=>{v.behind_by=1}],
 ['/compare/'+base+'...'+head,v=>{v.merge_base_commit.sha=head}],
 ['/git/commits/'+base,v=>{v.sha=head}],
 ['/git/trees/'+bt+'?recursive=1',v=>{v.truncated=true}],
 ['/git/trees/'+ht+'?recursive=1',v=>{v.tree.push(entry(next))}],
 ['/git/trees/'+ht+'?recursive=1',v=>{v.tree[0].mode='120000'}],
 ['/git/trees/'+ht+'?recursive=1',v=>{v.sha=bt}]
 ]){
  const f=fixture();mutate(f.get(path));const r=await run(f);
  assert.equal(r.ok,false,path);assert.equal(r.authorizesMerge,false);
 }
});
test('C03 a moving head on final read cannot produce inventory evidence',async()=>{
 const f=fixture();let reads=0;
 const r=await run(f,async path=>{const v=structuredClone(f.get(path));if(path==='/pulls/670'&&++reads===2)v.head.sha=base;return v;});
 assert.equal(r.ok,false);assert.equal(r.authorizesMerge,false);
});
