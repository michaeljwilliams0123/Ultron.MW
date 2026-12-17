import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {probeNeonWrite} from '../src/neon-write-probe.ts';
const id='neon-cutover-20261215-worker-write-v1';
const receipt={operation_id:id,state:'committed',generation:1,verified:true};
test('writer binding uses the isolated Hyperdrive',()=>{
 const config=readFileSync(new URL('../wrangler.toml',import.meta.url),'utf8');
 assert.match(config,/\[\[hyperdrive\]\]\s+binding\s*=\s*"NEON_CANARY_WRITER"\s+id\s*=\s*"588fc3f8495b4bb88483450692819b21"/);
});
test('missing binding and malformed binding do not open connections',async()=>{
 let opens=0;
 for(const b of [undefined,null,{connectionString:12},{connectionString:'  '}]){
  assert.deepEqual(await probeNeonWrite(b,async()=>{opens++;throw Error('private');}),{ok:false,scope:'cutover-canary',authoritative:false});
 }
 assert.equal(opens,0);
});
test('fixed write and independent readback verify only the acceptance operation',async()=>{
 let close=0;let calls=[];
 const result=await probeNeonWrite({connectionString:'fixture'},async()=>({query:async(sql,params)=>{calls.push({sql,params});return {rowCount:1,rows:calls.length===1?[]:[receipt]};},end:async()=>{close++;}}));
 assert.deepEqual(result,{ok:true,scope:'cutover-canary',authoritative:false,operationId:id,outcome:'inserted'});
 assert.equal(calls.length,2);assert.match(calls[0].sql,/INSERT INTO cutover_acceptance\.operation_canary/);assert.match(calls[0].sql,/ON CONFLICT \(operation_id\) DO NOTHING/);assert.deepEqual(calls[0].params,[id]);assert.deepEqual(calls[1].params,[id]);assert.equal(close,1);
});
test('wrong or missing receipt and connection cleanup errors fail closed',async()=>{
 for(const rows of [[],[{...receipt,verified:false}],[{...receipt,generation:2}],[{...receipt,operation_id:'other'}],[receipt,receipt]]){
  let count=0;let close=0;
  const r=await probeNeonWrite({connectionString:'fixture'},async()=>({query:async()=>({rowCount:0,rows:++count===1?[]:rows}),end:async()=>{close++;}}));
  assert.equal(r.ok,false);assert.equal(close,1);
 }
 const r=await probeNeonWrite({connectionString:'fixture'},async()=>({query:async()=>({rowCount:1,rows:[receipt]}),end:async()=>{throw Error('private');}}));
 assert.equal(r.ok,false);
});
test('only a verified conflict counts as replay and ambiguous insert counts fail closed',async()=>{
 for(const rowCount of [0,undefined,null,'1',-1,2]){
  let calls=0,closed=0;
  const result=await probeNeonWrite({connectionString:'fixture'},async()=>({
   query:async()=>++calls===1?{rowCount,rows:[]}:{rows:[receipt]},
   end:async()=>{closed++;}
  }));
  if(rowCount===0){
   assert.deepEqual(result,{ok:true,scope:'cutover-canary',authoritative:false,operationId:id,outcome:'replayed'});
   assert.equal(calls,2);
  }else assert.deepEqual(result,{ok:false,scope:'cutover-canary',authoritative:false});
  assert.equal(closed,1);
 }
});
