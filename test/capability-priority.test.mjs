import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreCapability, prioritize, retirementEligible } from '../scripts/capability-priority.mjs';
const base={ability:4,usefulness:4,security:1,dependency:2,uniqueness:2,reliability:4,protected:false};
const recent={kind:'retained-record',count30:100,last:'2026-12-10T00:00:00Z',asOf:'2026-12-10T12:00:00Z'};
test('active capability ranks above same capability with no recorded activity',()=> {
 assert.ok(scoreCapability({...base,usage:recent}).score>scoreCapability({...base,usage:{...recent,count30:0,last:null}}).score);
});
test('unknown usage is explicit and cannot imply inactivity',()=>{
 const r=scoreCapability(base);assert.equal(r.usageKnown,false);assert.equal(r.retainedActivityOnly,false);assert.ok(r.scoreRange[1]>r.scoreRange[0]);assert.equal(r.retirementEligible,false);
});
test('mandatory control remains S0 even with no records',()=>{
 const r=scoreCapability({...base,protected:true,usage:{...recent,count30:0,last:null}});
 assert.equal(r.severity,'S0');assert.equal(r.retirementEligible,false);
});
test('retained activity is not invocation telemetry',()=>assert.equal(scoreCapability({...base,usage:recent}).retainedActivityOnly,true));
test('release blocker gets P0 regardless of capability score',()=>assert.equal(prioritize({releaseBlocker:true,impact:1,urgency:1,readiness:1,savings:1}).priority,'P0'));
test('blocked dependency prevents action from being ready',()=>assert.equal(prioritize({releaseBlocker:true,blocked:true,impact:5,urgency:5,readiness:5,savings:5}).ready,false));
test('retirement requires affirmative coverage, no dependency, replacement, backup and approval',()=>{
 const proof={protected:false,usageKind:'invocation',coverageDays:90,invocations90:0,dependencyCount:0,replacementVerified:true,retentionApproved:true,rollbackVerified:true,ownerApproved:true};
 assert.equal(retirementEligible(proof),true);
 for(const k of ['replacementVerified','retentionApproved','rollbackVerified','ownerApproved'])assert.equal(retirementEligible({...proof,[k]:false}),false);
 assert.equal(retirementEligible({...proof,usageKind:'retained-record'}),false);assert.equal(retirementEligible({...proof,protected:true}),false);
});
test('invalid scores, future timestamps and inconsistent usage fail closed',()=>{
 assert.throws(()=>scoreCapability({...base,ability:6}));
 assert.throws(()=>scoreCapability({...base,usage:{...recent,last:'2027-01-01T00:00:00Z'}}));
 assert.throws(()=>scoreCapability({...base,usage:{...recent,last:null}}));
});
test('work priority ranks impact separately from asset importance',()=>{
 assert.ok(prioritize({impact:5,urgency:5,readiness:5,savings:5}).score>prioritize({impact:1,urgency:1,readiness:1,savings:1}).score);
});
test('current invocation evidence vetoes contradictory retirement proof',()=>{
 const proof={protected:false,usageKind:'invocation',coverageDays:90,invocations90:0,dependencyCount:0,replacementVerified:true,retentionApproved:true,rollbackVerified:true,ownerApproved:true};
 assert.equal(scoreCapability({...base,usage:{...recent,kind:'invocation'},retirementProof:proof}).retirementEligible,false);
 assert.equal(scoreCapability({...base,retirementProof:proof}).retirementEligible,false);
 assert.equal(scoreCapability({...base,usage:recent,retirementProof:proof}).retirementEligible,false);
});
