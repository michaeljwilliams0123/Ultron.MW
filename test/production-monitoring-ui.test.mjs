import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const read = name => readFileSync(new URL('../cloud/hatchable/public/'+name,import.meta.url),'utf8');
const html=read('monitoring.html');
const inline=html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
const window=(h,overrides={})=>({windowHours:h,windowEndSlot:'2026-12-10T01:00Z',expectedSlots:h,recordedSlots:h,missingSlots:0,completedSlots:h,pendingSlots:0,historicalReconciled:0,pickupSloBreaches:0,onTimeFirstAttemptCandidates:h,onTime60sFirstAttemptCandidates:h,...overrides});
const payload=(last24h=window(24),last7d=window(168))=>({schema:'ultron.scheduler-audit.v1',last24h,last7d,acceptance:'not-established'});
async function render(body,status=200){
 const nodes=new Map();
 const document={getElementById(id){if(!nodes.has(id))nodes.set(id,{dataset:{},textContent:'',disabled:false,addEventListener(){}});return nodes.get(id);}};
 const fetch=async(path,options)=>{
  assert.equal(options.method,'GET');
  assert.equal(options.credentials,'same-origin');
  if(path==='/api/brain/scheduler-audit')return {ok:status===200,status,json:async()=>body};
  return {ok:false,status:401};
 };
 runInNewContext(inline,{document,fetch});
 await new Promise(resolve=>setImmediate(resolve));
 return {state:nodes.get('monitor-scheduler-state').textContent,detail:nodes.get('monitor-scheduler-detail').textContent,level:nodes.get('monitor-scheduler').dataset.state};
}
test('completed recovery windows never conceal the scheduler pickup breach',async()=>{
 const r=await render(payload(window(24,{pickupSloBreaches:24,onTimeFirstAttemptCandidates:0,onTime60sFirstAttemptCandidates:0}),window(168,{recordedSlots:167,missingSlots:1,completedSlots:167,pickupSloBreaches:164,onTimeFirstAttemptCandidates:3,onTime60sFirstAttemptCandidates:3})));
 assert.equal(r.state,'Timing gaps observed');assert.equal(r.level,'hold');
 assert.match(r.detail,/24\/24 completed; 24 pickup breaches; 0 missing; 0\/24 within 60s/);
 assert.match(r.detail,/167\/168 completed; 164 pickup breaches; 1 missing; 3\/168 within 60s/);
});
test('perfect timing candidates are not full acceptance',async()=>{
 const r=await render(payload());assert.equal(r.state,'Timing candidates observed');assert.equal(r.level,'unknown');assert.match(r.detail,/do not establish acceptance/);
});
test('historically reconciled slots remain a hold',async()=>{
 const r=await render(payload(window(24,{historicalReconciled:1})));assert.equal(r.level,'hold');
});
test('malformed or inconsistent scheduler evidence fails closed',async()=>{
 for(const bad of [{},payload(window(24,{recordedSlots:23})),payload(window(24,{pickupSloBreaches:25})),payload(window(24,{onTime60sFirstAttemptCandidates:'24'}))]){
 const r=await render(bad);assert.equal(r.state,'Unverified');assert.equal(r.level,'unknown');
 }
});
test('owner authentication failures remain distinct',async()=>{
 assert.equal((await render({},401)).state,'Owner sign-in required');
 assert.equal((await render({},403)).state,'Owner access required');
 assert.equal((await render({},503)).state,'Readback unavailable');
});
test('shared sign-in and admin sandbox route are wired into the existing shell',()=>{
 assert.match(html,/data-sign-in-card id="monitor-sign-in"/);
 assert.match(html,/<script src="\/sign-in.js" defer><\/script>/);
 assert.match(read('workspace-shell.js'),/\['\/admin-sandbox-owner.html','Admin sandbox proof'\]/);
 assert.match(read('admin-sandbox-owner.html'),/<script src="\/workspace-shell.js" defer><\/script>/);
});
