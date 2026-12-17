import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {probeNeonWrite} from '../src/neon-write-probe.ts';
const id='neon-cutover-20261215-worker-write-v1';
const receipt={operation_id:id,state:'committed',generation:1,verified:true};
function checkBinding(){
 const config=readFileSync(new URL('../wrangler.toml',import.meta.url),'utf8');
 assert.match(config,/\[\[hyperdrive\]\]\s+binding\s*=\s*"NEON_CANARY_WRITER"\s+id\s*=\s*"588fc3f8495b4bb88483450692819b21"/);
}
const failure={ok:false,scope:'cutover-canary',authoritative:false};
const binding={connectionString:'fixture'};
function fixture(rowCount,rows=[receipt],closeError=false){
 const calls=[];
 async function open(){
  calls.push('open');
  return {
   async query(sql,params){
    calls.push({sql,params});
    if(calls.length===2)return {rowCount,rows:[]};
    return {rows};
   },
   async end(){
    calls.push('close');
    if(closeError)throw Error('private');
   }
  };
 }
 return {calls,open};
}
async function invalidBinding(){
 const db=fixture(1);
 for(const b of [undefined,null,{connectionString:12},{connectionString:'  '}]){
  assert.deepEqual(await probeNeonWrite(b,db.open),failure);
 }
 assert.deepEqual(db.calls,[]);
}
async function verifyOutcomes(){
 for(const [count,outcome] of [[1,'inserted'],[0,'replayed']]){
  const db=fixture(count);
  assert.deepEqual(await probeNeonWrite(binding,db.open),
   {ok:true,scope:'cutover-canary',authoritative:false,operationId:id,outcome});
  const [start,insert,read,end]=db.calls;
  assert.equal(db.calls.length,4);
  assert.equal(start,'open');
  assert.match(insert.sql,/INSERT INTO cutover_acceptance\.operation_canary/);
  assert.match(insert.sql,/ON CONFLICT \(operation_id\) DO NOTHING/);
  assert.match(read.sql,/^SELECT .* FROM cutover_acceptance\.operation_canary WHERE operation_id=\$1$/);
  assert.deepEqual(insert.params,[id]);
  assert.deepEqual(read.params,[id]);
  assert.equal(end,'close');
 }
}
async function rejectBadRows(){
 for(const count of [0,1]){
  for(const rows of [[],[{...receipt,state:'pending'}],[{...receipt,verified:false}],[{...receipt,generation:2}],[{...receipt,operation_id:'other'}],[receipt,receipt]]){
   const db=fixture(count,rows);
   assert.deepEqual(await probeNeonWrite(binding,db.open),failure);
   assert.equal(db.calls.at(-1),'close');
  }
  assert.deepEqual(await probeNeonWrite(binding,fixture(count,[receipt],true).open),failure);
 }
}
async function rejectInvalidCounts(){
 for(const count of [undefined,null,'1',-1,2]){
  const db=fixture(count);
  assert.deepEqual(await probeNeonWrite(binding,db.open),failure);
  assert.equal(db.calls.length,3);
  assert.equal(db.calls.at(-1),'close');
 }
}
test('writer binding uses the isolated Hyperdrive',checkBinding);
test('invalid bindings never connect',invalidBinding);
test('insert and replay require independent readback of the fixed operation',verifyOutcomes);
test('wrong receipts and cleanup failures invalidate either outcome',rejectBadRows);
test('ambiguous insert counts close without claiming success',rejectInvalidCounts);
