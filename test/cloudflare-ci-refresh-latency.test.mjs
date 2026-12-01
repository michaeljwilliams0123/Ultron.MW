import test from 'node:test';
import assert from 'node:assert/strict';
import {handleQueue} from '../cloudflare/edge-shield/src/queue.ts';
const repo='michaeljwilliams0123/Ultron.MW';
const base={repo,kind:'check_suite',branch:'main',conclusion:'success',sha:'a'.repeat(40),delivery:'d06bcf83-79a3-4cba-842a-0be70e958a35',receivedAt:'2026-11-24T22:00:00Z'};
function fixture(){
 const instances=new Map(),result={ack:0,retry:0,instances};
 const env={GITHUB_REPO:repo,RELEASE_PROOF:{async create(request){if(instances.has(request.id))throw Object.assign(Error('already exists'),{code:10200});instances.set(request.id,request.params);}}};
 return {result,async deliver(body){await handleQueue({messages:[{body,ack(){result.ack++},retry(){result.retry++}}]},env);}};
}
test('later successful check inside same ten-minute interval starts a fresh watch',async()=>{
 const f=fixture();await f.deliver(base);await f.deliver({...base,delivery:'another-delivery-0001',receivedAt:'2026-11-24T22:00:30Z'});
 assert.equal(f.result.instances.size,2);assert.equal(f.result.ack,2);assert.equal(f.result.retry,0);
 for(const p of f.result.instances.values())assert.deepEqual(p,{mode:'watch',reason:'check_suite',repo,sourceSha:base.sha});
});
test('same GitHub delivery remains idempotent across time windows',async()=>{
 const f=fixture();await f.deliver(base);await f.deliver({...base,receivedAt:'2026-11-24T22:12:00Z'});
 assert.equal(f.result.instances.size,1);assert.equal(f.result.ack,2);assert.equal(f.result.retry,0);
});
test('invalid or missing delivery identity never creates a CI wakeup',async()=>{
 const f=fixture();for(const delivery of [undefined,'','bad!'])await f.deliver({...base,delivery});
 assert.equal(f.result.instances.size,0);assert.equal(f.result.ack,3);
});
test('foreign, failed and non-main checks remain ignored',async()=>{
 const f=fixture();for(const item of [{repo:'other/repo'},{conclusion:'failure'},{branch:'feature'},{sha:'bad'}])await f.deliver({...base,...item});
 assert.equal(f.result.instances.size,0);assert.equal(f.result.ack,4);
});
