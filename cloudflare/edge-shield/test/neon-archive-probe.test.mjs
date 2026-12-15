import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const load=()=>import('../src/neon-archive-probe.ts');
test('binding is pinned to restricted rehearsal configuration',()=>{
  const config=readFileSync(new URL('../wrangler.toml',import.meta.url),'utf8');
  assert.match(config,/\[\[hyperdrive\]\]\s+binding\s*=\s*"NEON_ARCHIVE"\s+id\s*=\s*"43582d1a435b4b91bfe1c4512f658d25"/);
});
test('fixed probe accepts only exact archive witness and closes client',async()=>{
  const {probeNeonArchive}=await load();let closed=0;let calls=0;
  const result=await probeNeonArchive({connectionString:'fixture'},async()=>({query:async(sql)=>{calls++;assert.match(sql,/migration_archive\.fast_track_event_inventory/);return {rows:[{records:'303',digest:'936fa6721e0ca618032926d5ffae6bec054018d767f66d732d48794b0401ca70'}]};},end:async()=>{closed++;}}));
  assert.deepEqual(result,{ok:true,scope:'migration-archive',records:303,authoritative:false});
  assert.equal(calls,1);assert.equal(closed,1);
});
test('unbound, mismatched and unavailable archive fail closed with redacted result',async()=>{
  const {probeNeonArchive}=await load();let opened=0;let closed=0;
  const fail={ok:false,scope:'migration-archive',authoritative:false};
  assert.deepEqual(await probeNeonArchive(undefined,async()=>{opened++;throw Error('private');}),fail);
  assert.equal(opened,0);
  for(const row of [{records:'304',digest:'936fa6721e0ca618032926d5ffae6bec054018d767f66d732d48794b0401ca70'},{records:'303',digest:'x'},null]){
    assert.deepEqual(await probeNeonArchive({connectionString:'fixture'},async()=>({query:async()=>{if(!row)throw Error('private');return {rows:[row]};},end:async()=>{closed++;}})),fail);
  }
  assert.equal(closed,3);
});


test('probe verifies all rows rather than filtering corrupt rows out',async()=>{
 const {probeNeonArchive}=await load();
 let statement;const result=await probeNeonArchive({connectionString:'fixture'},async()=>({query:async(sql)=>{statement=sql;return {rows:[{records:'303',digest:null}]};},end:async()=>{}}));assert.match(statement,/bool_and/i);assert.doesNotMatch(statement,/\bWHERE\b/i);
 assert.deepEqual(result,{ok:false,scope:'migration-archive',authoritative:false});
});
test('client close failure never reports success',async()=>{
 const {probeNeonArchive}=await load();
 assert.deepEqual(await probeNeonArchive({connectionString:'fixture'},async()=>({query:async()=>({rows:[{records:'303',digest:'936fa6721e0ca618032926d5ffae6bec054018d767f66d732d48794b0401ca70'}]}),end:async()=>{throw Error('private');}})),{ok:false,scope:'migration-archive',authoritative:false});
});


test('malformed binding values are rejected without opening a connection',async()=>{
 const {probeNeonArchive}=await load();
 let opened=0;
 for(const binding of [{connectionString:123},{connectionString:{}},{connectionString:'   '},null]){
  assert.deepEqual(await probeNeonArchive(binding,async()=>{opened++;throw Error('private');}),{ok:false,scope:'migration-archive',authoritative:false});
 }
 assert.equal(opened,0);
});
