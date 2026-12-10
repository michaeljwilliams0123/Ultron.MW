import test from 'node:test';
import assert from 'node:assert/strict';
import {buildInventory} from '../scripts/capability-inventory.mjs';
const asset={id:'test.asset',group:'test',protected:false,ability:4,usefulness:4,security:1,dependency:2,uniqueness:2,reliability:2,reason:'reviewed fixture'};
const usage={id:asset.id,rows:2,count30:2,last:'2026-12-10T12:00:00Z',asOf:'2026-12-10T13:00:00Z'};
test('builds ranked inventory without exposing raw records or approving retirement',()=>{
 const r=buildInventory([asset],[usage]);assert.equal(r.assets.length,1);assert.equal(r.assets[0].retainedActivityOnly,true);assert.equal(r.assets[0].retirementEligible,false);assert.equal(r.assets[0].evidence,'retained-record');
});
test('missing or undated evidence is unknown, not zero',()=>{
 for(const records of [[],[{...usage,count30:null,last:null}]])assert.equal(buildInventory([asset],records).assets[0].evidence,'unknown');
});
test('unknown catalog entries are surfaced and block full classification',()=>{
 const r=buildInventory([asset],[usage,{...usage,id:'unclassified'}]);assert.equal(r.complete,false);assert.deepEqual(r.unclassified,['unclassified']);
});
test('duplicate input IDs fail closed',()=>assert.throws(()=>buildInventory([asset,asset],[usage])));
test('protected capability cannot be downgraded',()=>assert.equal(buildInventory([{...asset,protected:true}],[{...usage,count30:0,last:null}]).assets[0].severity,'S0'));
test('catalog omission and duplicate evidence cannot silently disappear',()=>{
 assert.equal(buildInventory([asset],[]).complete,false);assert.throws(()=>buildInventory([asset],[usage,usage]));
});
test('ranking is deterministic and separates severity from evidence gaps',()=>{
 const a={...asset,id:'a'},b={...asset,id:'b',protected:true};const r=buildInventory([a,b],[]);
 assert.equal(r.assets[0].id,'b');assert.deepEqual(r.missingEvidence,['a','b']);
});
