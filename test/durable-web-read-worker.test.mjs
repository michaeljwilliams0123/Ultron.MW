import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDurableWebReadWorker} from '../src/durable-web-read-worker.mjs';
const origin='https://ultron-mw-cloud.hatchable.site';
const actorRef='owner:ultron';
const clock=()=> '2026-11-26T00:00:00Z';
const request={origin,actorRef,operation:'page.inspect',scope:'page.read',maxPaidCents:0,idempotencyKey:'read:browser001',path:'/browser-write-acceptance.html'};
function fixture(){
 let calls=0;
 const binding={id:'playwright-owner',provider:'playwright',runtime:'local-node',actorRef,authMethod:'local-owner',origins:[origin],operations:[{name:'page.inspect',effect:'read',scope:'page.read'}],expiresAt:'2026-11-27T00:00:00Z',maxCostCents:0,credentialRef:null};
 const adapter={health:async()=>({status:'ready',actorRef,grantedScopes:['page.read']}),
 execute:async({input})=>{calls++;assert.equal(input.url,origin+request.path);return {headingCount:1};},
 observe:async()=>({verified:true,origin}),unbind:async()=>({revoked:true})};
 return {routes:[{protocol:'playwright',binding,adapter,allowedPaths:[request.path]}],calls:()=>calls};
}
test('durable worker refuses missing database and non-read operations',()=>{
 assert.throws(()=>createDurableWebReadWorker({routes:[],clock}),/PostgreSQL/);
});
test('real PostgreSQL checkpoint prevents duplicate read dispatch across worker recreation',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try{
  await db.exec(readFileSync(new URL('../cloud/hatchable/migrations/0011_capability_attempts.sql',import.meta.url),'utf8'));
  const f=fixture(), opts={db,routes:f.routes,clock,authorizeRead:async()=>true};
  const a=createDurableWebReadWorker(opts);
  const denied=await a.execute({...request,path:'//example.com/'});
  assert.equal(denied.status,'held');
  assert.equal(f.calls(),0);
  const first=await a.execute(request);
  assert.equal(first.status,'completed');
  assert.equal(first.productionAccepted,false);
  const again=await createDurableWebReadWorker(opts).execute(request);
  assert.equal(again.status,'completed');
  assert.equal(again.resumed,true);
  assert.equal(f.calls(),1);
  const rows=await db.query('SELECT status,receipt FROM capability_attempts');
  assert.equal(rows.rows.length,1);
  assert.equal(rows.rows[0].status,'completed');
  assert.equal(JSON.stringify(rows.rows[0]).includes('headingCount'),false);
 }finally{await db.close();}
});

test('owner authorization denial and unknown paths never dispatch',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try{
  await db.exec(readFileSync(new URL('../cloud/hatchable/migrations/0011_capability_attempts.sql',import.meta.url),'utf8'));
  const f=fixture(), opts={db,routes:f.routes,clock};
  assert.equal((await createDurableWebReadWorker({...opts,authorizeRead:async()=>false}).execute(request)).status,'held');
  assert.equal((await createDurableWebReadWorker({...opts,authorizeRead:async()=>true}).execute({...request,path:'/unapproved.html'})).status,'held');
  assert.equal(f.calls(),0);
  assert.equal((await db.query('SELECT count(*) AS n FROM capability_attempts')).rows[0].n,0);
 }finally{await db.close();}
});

test('browser execution belongs to the local Ultron owner runtime, not CI or hosted connectors',()=>{
 const f=fixture();
 const db={query:async()=>{throw Error('No database call expected')}};
 const authorizeRead=async()=>true;
 for(const protocol of ['bidi','cdp','playwright','semantic-ui']){
  for(const identity of [{runtime:'github-actions',authMethod:'workflow-identity'},{runtime:'hosted-worker',authMethod:'oauth2'},{runtime:'cloud-api',authMethod:'app-token'},{runtime:'local-node',authMethod:'oauth2'}]){
   const route={...f.routes[0],protocol,binding:{...f.routes[0].binding,...identity}};
   assert.throws(()=>createDurableWebReadWorker({db,routes:[route],clock,authorizeRead}),/ultron-local-browser-authority-required/);
  }
 }
 assert.doesNotThrow(()=>createDurableWebReadWorker({db,routes:f.routes,clock,authorizeRead}));
});

test('an unadmitted web path cannot invoke provider health or reserve an attempt',async()=>{
 const f=fixture();
 let probes=0;
 const route=f.routes[0];
 const adapter={...route.adapter,health:async()=>{probes++;return route.adapter.health();}};
 const db={query:async()=>{throw Error('Unexpected database access');}};
 const worker=createDurableWebReadWorker({db,routes:[{...route,adapter}],clock,authorizeRead:async()=>true});
 const denied=await worker.execute({...request,path:'/unapproved.html'});
 assert.equal(denied.status,'held');
 assert.equal(probes,0);
 assert.equal(f.calls(),0);
});

test('a preferred provider denial or failed health check prevents browser provider contact',async()=>{
 const {routes:[browser]}=fixture();
 for(const healthStatus of ['revoked','partial','unavailable']){
  const contacts=[];
  const api={...browser,protocol:'openapi',binding:{...browser.binding,id:'api-owner'},adapter:{
   ...browser.adapter,health:async()=>{
    contacts.push('api');
    if(healthStatus==='unavailable')throw Error('Provider unreachable');
    return {status:healthStatus,actorRef,grantedScopes:[]};
   },
  }};
  const fallback={...browser,adapter:{...browser.adapter,health:async()=>{
   contacts.push('browser');
   return browser.adapter.health();
  }}};
  const db={query:async()=>{contacts.push('db');throw Error('Unexpected database access');}};
  const worker=createDurableWebReadWorker({db,routes:[fallback,api],clock,authorizeRead:async()=>true});
  assert.equal((await worker.execute(request)).status,'held');
  assert.deepEqual(contacts,['api'],healthStatus);
 }
});

test('paid, scope-mismatched, and path-mismatched preferred bindings never contact providers',async()=>{
 const {routes:[browser]}=fixture();
 for(const restriction of [
  {binding:{maxCostCents:1}},
  {binding:{operations:[{name:'page.inspect',effect:'read',scope:'other.read'}]}},
  {allowedPaths:['/different.html']},
 ]){
  const contacts=[];
  const makeAdapter=label=>({...browser.adapter,health:async()=>{
   contacts.push(label);
   return browser.adapter.health();
  }});
  const api={...browser,...restriction,protocol:'openapi',adapter:makeAdapter('api'),
   binding:{...browser.binding,id:'api-owner',...restriction.binding}};
  const fallback={...browser,adapter:makeAdapter('browser')};
  const db={query:async()=>{contacts.push('db');throw Error('Unexpected database access');}};
  const worker=createDurableWebReadWorker({db,routes:[fallback,api],clock,authorizeRead:async()=>true});
  assert.equal((await worker.execute(request)).status,'held');
  assert.deepEqual(contacts,[]);
 }
});

test('only the selected provider is contacted when the API supports or lacks the operation',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try{
  await db.exec(readFileSync(new URL('../cloud/hatchable/migrations/0011_capability_attempts.sql',import.meta.url),'utf8'));
  const {routes:[browser]}=fixture();
  for(const [operation,expectedProvider] of [['page.inspect','api'],['other.read','browser']]){
   const contacts=[];
   const adapter=label=>({...browser.adapter,
    health:async()=>{contacts.push(`${label}:health`);return browser.adapter.health();},
    execute:async args=>{contacts.push(`${label}:execute`);return browser.adapter.execute(args);},
   });
   const api={...browser,protocol:'openapi',adapter:adapter('api'),binding:{...browser.binding,id:'api-owner',
    operations:[{name:operation,effect:'read',scope:'page.read'}]}};
   const fallback={...browser,adapter:adapter('browser')};
   const worker=createDurableWebReadWorker({db,routes:[fallback,api],clock,authorizeRead:async()=>true});
   assert.equal((await worker.execute({...request,idempotencyKey:`read:${operation}`})).status,'completed');
   assert.deepEqual(contacts,[`${expectedProvider}:health`,`${expectedProvider}:execute`]);
  }
 }finally{await db.close();}
});

test('cached revoked binding and malformed health responses fail closed without re-probing',async()=>{
 const {routes:[browser]}=fixture();
 const db={query:async()=>{throw Error('Unexpected database access');}};
 const nullContacts=[];
 const nullWorker=createDurableWebReadWorker({
  db,
  routes:[{...browser,adapter:{...browser.adapter,health:async()=>{nullContacts.push('health');return null;}}}],
  clock,authorizeRead:async()=>true,
 });
 assert.equal((await nullWorker.execute(request)).status,'held');
 assert.deepEqual(nullContacts,['health']);
 const revokedContacts=[];
 const revokedWorker=createDurableWebReadWorker({
  db,
  routes:[{...browser,adapter:{...browser.adapter,health:async()=>{
   revokedContacts.push('health');
   return {status:'revoked',actorRef,grantedScopes:[]};
  }}}],
  clock,authorizeRead:async()=>true,
 });
 const first=await revokedWorker.execute(request);
 const second=await revokedWorker.execute(request);
 assert.equal(first.status,'held');
 assert.equal(second.status,'held');
 assert.equal(second.reason,'binding-scope-or-readiness-denied');
 assert.deepEqual(revokedContacts,['health']);
});

test('browser-native WebMCP is subject to the same Ultron local-owner boundary',()=>{
 const f=fixture();
 const db={query:async()=>{throw Error('No database call expected')}};
 const authorizeRead=async()=>true;
 const route={...f.routes[0],protocol:'webmcp'};
 assert.doesNotThrow(()=>createDurableWebReadWorker({db,routes:[route],clock,authorizeRead}));
 for(const identity of [{runtime:'github-actions',authMethod:'workflow-identity'},{runtime:'hosted-worker',authMethod:'oauth2'},{runtime:'cloud-api',authMethod:'app-token'},{runtime:'local-node',authMethod:'oauth2'}]){
  const foreign={...route,binding:{...route.binding,...identity}};
  assert.throws(()=>createDurableWebReadWorker({db,routes:[foreign],clock,authorizeRead}),/ultron-local-browser-authority-required/);
 }
});

test('authorized fresh read delivers bounded data but replay and ledger expose only receipt',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try{
  await db.exec(readFileSync(new URL('../cloud/hatchable/migrations/0011_capability_attempts.sql',import.meta.url),'utf8'));
  const f=fixture(), opts={db,routes:f.routes,clock,authorizeRead:async()=>true,authorizeResult:async()=>true};
  const first=await createDurableWebReadWorker(opts).execute(request);
  assert.equal(first.status,'completed');
  assert.deepEqual(first.data,{headingCount:1});
  assert.equal(first.dataTrust,'untrusted-provider-data');
  const second=await createDurableWebReadWorker(opts).execute(request);
  assert.equal(second.resumed,true);
  assert.equal(Object.hasOwn(second,'data'),false);
  assert.equal(f.calls(),1);
  const rows=await db.query('SELECT receipt FROM capability_attempts');
  assert.equal(JSON.stringify(rows.rows).includes('headingCount'),false);
 }finally{await db.close();}
});

test('result disclosure requires separate live authorization and is absent by default',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try{
  await db.exec(readFileSync(new URL('../cloud/hatchable/migrations/0011_capability_attempts.sql',import.meta.url),'utf8'));
  const f=fixture(), opts={db,routes:f.routes,clock,authorizeRead:async()=>true};
  const absent=await createDurableWebReadWorker(opts).execute(request);
  assert.equal(absent.status,'completed');
  assert.equal(Object.hasOwn(absent,'data'),false);
  const denied=await createDurableWebReadWorker({...opts,authorizeResult:async()=>false}).execute({...request,idempotencyKey:'read:browser002'});
  assert.equal(denied.status,'completed');
  assert.equal(Object.hasOwn(denied,'data'),false);
  let active=true;
  const route=f.routes[0];
  const revoked=await createDurableWebReadWorker({...opts,routes:[{...route,adapter:{...route.adapter,observe:async()=>{active=false;return {verified:true,origin};}}}],authorizeRead:async()=>active,authorizeResult:async()=>true}).execute({...request,idempotencyKey:'read:browser003'});
  assert.equal(revoked.status,'completed');
  assert.equal(Object.hasOwn(revoked,'data'),false);
 }finally{await db.close();}
});

test('oversized or unverified browser payload cannot reach the consumer',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try{
  await db.exec(readFileSync(new URL('../cloud/hatchable/migrations/0011_capability_attempts.sql',import.meta.url),'utf8'));
  const f=fixture(),route=f.routes[0];
  const options={db,clock,authorizeRead:async()=>true,authorizeResult:async()=>true};
  const oversize={...route,adapter:{...route.adapter,execute:async()=>({text:'\u20ac'.repeat(7000)})}};
  const large=await createDurableWebReadWorker({...options,routes:[oversize]}).execute(request);
  assert.equal(large.status,'completed');
  assert.equal(Object.hasOwn(large,'data'),false);
  const uncertain={...route,adapter:{...route.adapter,observe:async()=>({verified:false,origin})}};
  const failed=await createDurableWebReadWorker({...options,routes:[uncertain]}).execute({...request,idempotencyKey:'read:browser004'});
  assert.equal(failed.status,'reconcile-required');
  assert.equal(Object.hasOwn(failed,'data'),false);
  const rows=await db.query('SELECT receipt FROM capability_attempts');
  assert.equal(JSON.stringify(rows.rows).includes('headingCount'),false);
 }finally{await db.close();}
});
