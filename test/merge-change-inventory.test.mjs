import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeChangeInventory } from '../src/merge-change-inventory.mjs';
const a='a'.repeat(40), b='b'.repeat(40), c='c'.repeat(40), zero='0'.repeat(40);
const row={path:'src/example.mjs',oldMode:'100644',newMode:'100644',oldSha:a,newSha:b};
const added={path:'test/example.test.mjs',oldMode:'000000',newMode:'100644',oldSha:zero,newSha:c};
test('identical full change inventory has stable order-independent fingerprint without authority',()=>{
 const x=mergeChangeInventory([row,added]);
 const y=mergeChangeInventory([added,row]);
 assert.match(x.digest,/^[a-f0-9]{64}$/);
 assert.equal(x.digest,y.digest);
 assert.equal(x.count,2);
 assert.equal(x.authorizesMerge,false);
});


test('old bytes, new bytes, and executable mode each change the fingerprint',()=>{
 const digest=mergeChangeInventory([row]).digest;
 assert.notEqual(digest,mergeChangeInventory([{...row,oldSha:c}]).digest);
 assert.notEqual(digest,mergeChangeInventory([{...row,newSha:c}]).digest);
 assert.notEqual(digest,mergeChangeInventory([{...row,newMode:'100755'}]).digest);
});
test('ambiguous, incomplete-shaped or unsupported inventories fail closed',()=>{
 for(const entries of [[],[row,row],[row,,],[{...row,path:'../escape'}],[{...row,path:'src//x'}],[{...row,newMode:'120000'}],[{...row,newMode:'160000'}],[{...row,newSha:zero}],[{...row,oldMode:'000000'}],[{...row,newSha:a}],[{...row,newSha:undefined}]]){
  assert.throws(()=>mergeChangeInventory(entries),/merge-inventory-invalid/);
 }
});
test('deleting a file and adding it are different changes',()=>{
 const removed={path:added.path,oldMode:added.newMode,newMode:added.oldMode,oldSha:added.newSha,newSha:added.oldSha};
 assert.notEqual(mergeChangeInventory([added]).digest,mergeChangeInventory([removed]).digest);
});
test('inventory size is bounded to the existing eighty-file screening cap',()=>{
 const many=Array.from({length:81},(_,i)=>({...row,path:'src/file'+i+'.mjs'}));
 assert.throws(()=>mergeChangeInventory(many),/merge-inventory-invalid/);
});


test('inventory rejects accessor, extra fields and paths outside the gate grammar',()=>{
 let reads=0;
 const accessor={...row};
 Object.defineProperty(accessor,'path',{enumerable:true,get(){reads++;return row.path;}});
 assert.throws(()=>mergeChangeInventory([accessor]),/merge-inventory-invalid/);
 assert.equal(reads,0);
 assert.throws(()=>mergeChangeInventory([{...row,override:true}]),/merge-inventory-invalid/);
 assert.throws(()=>mergeChangeInventory([{...row,path:'src/a+b.mjs'}]),/merge-inventory-invalid/);
});


test('inventory rejects custom iteration, accessors and extra array metadata without invoking them',()=>{
 let reads=0;
 const custom=[row];
 Object.defineProperty(custom,Symbol.iterator,{value:function*(){reads++;yield row;}});
 const accessor=[row];
 Object.defineProperty(accessor,'0',{enumerable:true,get(){reads++;return row;}});
 const extra=[row];extra.metadata=true;
 for(const entries of [custom,accessor,extra])assert.throws(()=>mergeChangeInventory(entries),/merge-inventory-invalid/);
 assert.equal(reads,0);
});
