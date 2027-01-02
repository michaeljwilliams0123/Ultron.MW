import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';
import {createTestHarness} from 'wrangler';

import { edgeStatus, versionId } from '../src/edge-status.ts';

function config(name){
  return fileURLToPath(new URL('../'+name, import.meta.url));
}

async function closeOrigin(origin){
  origin.close();
  await once(origin,'close');
}

async function checkVersionRendering(){
  const request=new Request('https://example.org/__ultron/status');
  const id='7102e367-f3cf-4058-a1be-1de712ff0e59';
  const valid={EDGE_VERSION:{id}};
  assert.equal(versionId(valid),id);
  assert.ok((await edgeStatus(request,valid).text()).includes(id));
  for(const env of [{},{EDGE_VERSION:{id:'<script>unsafe</script>'}}]){
    assert.equal(versionId(env),null);
    const html=await edgeStatus(request,env).text();
    assert.match(html,/Unavailable/);
    assert.doesNotMatch(html,/unsafe/);
  }
}

async function testNativeWorkerDiscoveryAndStatus(){
  let calls=0;
  function handleOrigin(req,res){
    calls++;
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify({path:req.url}));
  }
  const origin=createServer(handleOrigin);
  origin.listen(0,'127.0.0.1');
  await once(origin,'listening');
  const server=createTestHarness();
  try {
    await server.update({workers:[{
      configPath:config('wrangler.runtime-test.json'),
      vars:{HATCHABLE_CORE_ORIGIN:'http://127.0.0.1:'+origin.address().port},
      secrets:{ORIGIN_LOCK_SECRET:'runtime-test-fixture-only'},
    }]});
    await server.listen();
    for(const path of ['ucp','oauth-authorization-server','api-catalog','http-message-signatures-directory','%75cp///']){
      for(const method of ['GET','HEAD','POST','OPTIONS']){
        const res=await server.fetch('/.well-known/'+path,{method});
        assert.equal(res.status,404,path+' '+method);
        assert.equal(res.headers.get('cache-control'),'no-store');
        assert.match(res.headers.get('x-robots-tag'),/noindex/);
        assert.equal(await res.text(),method==='HEAD'?'':'{"error":"not_found"}');
      }
    }
    assert.equal(calls,0);
    const page=await server.fetch('/__ultron/status?token=do-not-reflect');
    assert.equal(page.status,200);
    assert.match(page.headers.get('content-type'),/text\/html/);
    assert.match(page.headers.get('content-security-policy'),/default-src 'self'/);
    assert.match(page.headers.get('cache-control'),/no-store/);
    const markup=await page.text();
    assert.match(markup,/Edge responding/);
    assert.doesNotMatch(markup,/do-not-reflect|runtime-test-fixture-only|<script/i);
    const health=await server.fetch('/__ultron/health',{headers:{Origin:'https://michaeljwilliams0123.github.io'}});
    assert.equal(health.headers.get('access-control-allow-origin'),'https://michaeljwilliams0123.github.io');
    assert.equal((await health.json()).service,'ultron-edge-shield');
    const other=await server.fetch('/__ultron/health',{headers:{Origin:'https://other.invalid'}});
    assert.equal(other.headers.get('access-control-allow-origin'),null);
    assert.equal(await (await server.fetch('/__ultron/status',{method:'HEAD'})).text(),'');
    assert.equal((await server.fetch('/__ultron/status',{method:'POST'})).status,405);
    const proof=await server.fetch('/api/brain/release-proof');
    assert.equal(proof.status,503);
    assert.deepEqual(await proof.json(),{status:'held',reason:'release-readback-unconfigured'});
    assert.equal(calls,0);
    const positive=await server.fetch('/.well-known/oauth-protected-resource/mcp');
    assert.equal(positive.status,200);
    assert.deepEqual(await positive.json(),{path:'/.well-known/oauth-protected-resource/mcp'});
    assert.equal(calls,1,'positive control proves origin counter is functional');
    for (const path of ['/', '/index.html?controls=1', '/__hatchable/events.js', '/api']) {
      const response = await server.fetch(path);
      assert.equal(response.status, 200, path);
      assert.deepEqual(await response.json(), {path}, path);
    }
    const unknown = await server.fetch('/missing-page.html');
    assert.equal(unknown.status, 404);
    assert.deepEqual(await unknown.json(), {error:'not_found'});
    assert.equal(calls,5,'unknown page must not request the origin');
  }finally{
    try{await server.close();}finally{
      await closeOrigin(origin);
    }
  }
}

async function testNativePreviewDeniesNonPublic(){
  const server=createTestHarness({workers:[{configPath:config('wrangler.preview.json')}]});
  try{
    await server.listen();
    const health=await server.fetch('/__ultron/health');
    assert.equal(health.status,200);
    assert.deepEqual(await health.json(),{ok:true,environment:'isolated-preview'});
    for(const path of ['/','/api/brain/control','/__ultron/admin','/__ultron/webhooks/github','/.well-known/oauth-protected-resource/mcp']){
      for(const method of ['GET','POST']){
        const res=await server.fetch(path,{method});
        assert.equal(res.status,404,path);
        assert.equal(res.headers.get('cache-control'),'no-store');
      }
    }
    const discovery=await server.fetch('/.well-known/ucp');
    assert.equal(discovery.status,404);
    assert.equal(await discovery.text(),'{"error":"not_found"}');
  }finally{await server.close();}
}

async function testDedicatedMeterCredential(){
  const token=randomBytes(32).toString('hex');
  const admin=randomBytes(32).toString('hex');
  const digest=createHash('sha256').update(token).digest('hex');
  const server=createTestHarness({workers:[{
    configPath:fileURLToPath(new URL('../wrangler.meter-test.json',import.meta.url)),
    secrets:{METER_READ_TOKEN_SHA256:digest,ADMIN_TOKEN:admin},
  }]});
  try{
    await server.listen();
    const meter='/__ultron/admin/bandwidth/read';
    const auth={Authorization:'Bearer '+token};
    const owner={Authorization:'Bearer '+admin,'X-Ultron-Owner':'fixture-owner'};
    const result=await server.fetch(meter,{headers:auth});
    assert.equal(result.status,200);
    assert.equal(result.headers.get('cache-control'),'no-store');
    const initial=await result.json();
    assert.equal(initial.providerBytes,null);
    assert.equal(initial.measurement,'estimate-only');
    assert.equal(initial.targetBytes,400_000_000);
    assert.equal(initial.reserveBytes,100_000_000);
    for(const method of ['POST','PUT','PATCH','DELETE','HEAD','OPTIONS']){
      assert.equal((await server.fetch(meter,{method,headers:auth})).status,405,method);
    }
    for(const headers of [{},{Authorization:'Bearer invalid'},{Authorization:'Bearer '+digest},owner]){
      assert.equal((await server.fetch(meter,{headers})).status,401);
    }
    for(const path of ['/__ultron/admin/bandwidth','/__ultron/admin/config','/__ultron/admin/status','/__ultron/admin/purge','/__ultron/admin/release-proof/run','/__ultron/admin/stream/token']){
      for(const method of ['GET','POST'])assert.equal((await server.fetch(path,{method,headers:{...auth,'X-Ultron-Owner':'fixture-owner'}})).status,401,path+' '+method);
    }
    const incorrect=[];
    for(let i=0;i<64;i++){
      const flipped=token[i]==='0'?'1':'0';
      incorrect.push(token.slice(0,i)+flipped+token.slice(i+1));
    }
    for(let i=0;i<incorrect.length;i+=8){
      const batch=[];
      for(let j=i;j<i+8;j++){
        batch.push(server.fetch(meter,{headers:{Authorization:'Bearer '+incorrect[j]}}));
      }
      const denied=await Promise.all(batch);
      for(const response of denied){assert.equal(response.status,401);assert.equal(response.headers.get('cache-control'),'no-store');}
    }
    for(const value of ['Basic '+token,'Bearer '+token.toUpperCase(),'Bearer '+token.slice(1),'Bearer '+token+'0','Bearer '+token+', Bearer '+token]){
      assert.equal((await server.fetch(meter,{headers:{Authorization:value}})).status,401);
    }
    for(const suffix of ['/','/extra','%2f','-other']){
      assert.equal((await server.fetch(meter+suffix,{headers:auth})).status,401);
    }
    const readPromises=[];
    for(let i=0;i<32;i++){
      readPromises.push(server.fetch(meter,{headers:auth}));
    }
    const reads=await Promise.all(readPromises);
    const bodies=await Promise.all(reads.map(response=>{
      assert.equal(response.status,200);
      return response.clone().json();
    }));
    for(const body of bodies)assert.deepEqual(body,initial);
    const day=initial.day;
    const observed=await server.fetch('/__ultron/admin/bandwidth',{method:'POST',headers:{...owner,'Content-Type':'application/json'},body:JSON.stringify({day,bytes:380_000_000})});
    assert.equal(observed.status,200);
    const later=await server.fetch(meter,{headers:auth});
    assert.equal(later.status,200);
    const state=await later.json();
    assert.equal(state.providerBytes,380_000_000);
    assert.equal(state.estimatedBytes,380_000_000);
    assert.equal(state.warning,true);
    assert.equal(state.measurement,'provider-sample-plus-reservations');
    assert.equal(state.discretionaryRemainingBytes,20_000_000);
    assert.equal(state.recoveryRemainingBytes,120_000_000);
    assert.deepEqual(await (await server.fetch(meter,{headers:auth})).json(),state);
  }finally{await server.close();}
}

async function assertMeterReadFailsClosed(configPath,secrets,value,digest){
  const server=createTestHarness({workers:[{configPath,secrets}]});
  try{
    await server.listen();
    const res=await server.fetch('/__ultron/admin/bandwidth/read',{headers:{Authorization:'Bearer '+value}});
    assert.equal(res.status,503);
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.equal((await res.json()).error,secrets.METER_READ_TOKEN_SHA256===digest?'bandwidth_governor_unavailable':'meter_read_not_configured');
  }finally{await server.close();}
}

async function testMeterReadFailsClosed(){
  const value=randomBytes(32).toString('hex');
  const digest=createHash('sha256').update(value).digest('hex');
  const configPath=config('wrangler.runtime-test.json');
  for(const secrets of [{},{METER_READ_TOKEN_SHA256:'malformed'},{METER_READ_TOKEN_SHA256:digest}]){
    await assertMeterReadFailsClosed(configPath,secrets,value,digest);
  }
}

function handleMarkdownOrigin(req,res){
  const scenario=new URL(req.url,'http://fixture.invalid').searchParams.get('response');
  const status=scenario==='denied'?403:scenario==='missing'?404:200;
  const type=scenario==='fallback'?'text/html':'application/octet-stream';
  res.writeHead(status,{
    'Content-Type':type,
    'Cache-Control':'no-store',
    'ETag':'"fixture-markdown"',
  });
  res.end('# Fixture bytes\n');
}

async function testMarkdownResponses(){
  const approved=['/AGENTS.md','/agent-guide.md','/glossary.md','/sitemap.md'];
  const origin=createServer(handleMarkdownOrigin);
  origin.listen(0,'127.0.0.1');
  await once(origin,'listening');
  const server=createTestHarness();
  try {
    await server.update({ workers: [{
      configPath: config('wrangler.runtime-test.json'),
      vars: { HATCHABLE_CORE_ORIGIN: 'http://127.0.0.1:' + origin.address().port },
      secrets: { ORIGIN_LOCK_SECRET: 'runtime-test-fixture-only' },
    }] });
    await server.listen();
    for (const path of approved) {
      for (const method of ['GET', 'HEAD']) {
        const response = await server.fetch(path, { method });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8', path);
        assert.equal(response.headers.get('etag'), '"fixture-markdown"');
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal(await response.text(), method === 'HEAD' ? '' : '# Fixture bytes\n');
      }
    }
    for (const [path, method, status, type] of [
      ['/other.md', 'GET', 404, 'application/json; charset=utf-8'],
      ['/agent-guide.md', 'POST', 200, 'application/octet-stream'],
      ['/agent-guide.md?response=denied', 'GET', 403, 'application/octet-stream'],
      ['/agent-guide.md?response=missing', 'GET', 404, 'application/octet-stream'],
      ['/agent-guide.md?response=fallback', 'GET', 200, 'text/html'],
    ]) {
      const response = await server.fetch(path, { method, redirect: 'manual' });
      assert.equal(response.status, status, path);
      assert.equal(response.headers.get('content-type'), type, path);
    }
  } finally {
    try { await server.close(); } finally {
      await closeOrigin(origin);
    }
  }
}

async function testArchiveProbe(){
  const token=randomBytes(32).toString('hex');
  const server=createTestHarness({workers:[{configPath:config('wrangler.runtime-test.json'),vars:{OWNER_LOGIN:'fixture-owner'},secrets:{ADMIN_TOKEN:token}}]});
  try{
    await server.listen();
    const path='/__ultron/admin/neon-archive';
    const owner={Authorization:'Bearer '+token,'X-Ultron-Owner':'fixture-owner'};
    for(const [method,headers,status] of [['GET',{},401],['GET',{Authorization:'Bearer '+token,'X-Ultron-Owner':'other'},403],['POST',owner,405],['GET',owner,503]]){
      const response=await server.fetch(path,{method,headers});
      assert.equal(response.status,status);
      assert.equal(response.headers.get('cache-control'),'no-store');
      if(status===503)assert.deepEqual(await response.json(),{ok:false,scope:'migration-archive',authoritative:false});
    }
  }finally{await server.close();}
}

async function testWriteWitness(){
  const token=randomBytes(32).toString('hex');
  const server=createTestHarness({workers:[{configPath:config('wrangler.runtime-test.json'),vars:{OWNER_LOGIN:'fixture-owner'},secrets:{ADMIN_TOKEN:token}}]});
  try{
    await server.listen();
    const path='/__ultron/admin/neon-write-witness';
    const owner={Authorization:'Bearer '+token,'X-Ultron-Owner':'fixture-owner'};
    for(const [method,headers,status] of [['POST',{},401],['POST',{Authorization:'Bearer '+token,'X-Ultron-Owner':'other'},403],['GET',owner,405],['POST',owner,503]]){
      const response=await server.fetch(path,{method,headers});
      assert.equal(response.status,status);
      assert.equal(response.headers.get('cache-control'),'no-store');
      if(status===503)assert.deepEqual(await response.json(),{ok:false,scope:'cutover-canary',authoritative:false});
    }
  }finally{await server.close();}
}

async function testWitnessOnlyCredential(){
  const admin=randomBytes(32).toString('hex');
  const witness=randomBytes(32).toString('hex');
  const server=createTestHarness({workers:[{configPath:config('wrangler.runtime-test.json'),vars:{OWNER_LOGIN:'fixture-owner'},secrets:{ADMIN_TOKEN:admin,NEON_WITNESS_TOKEN:witness}}]});
  const path='/__ultron/admin/neon-write-witness';
  const owner={Authorization:'Bearer '+admin,'X-Ultron-Owner':'fixture-owner'};
  const scoped={Authorization:'Bearer '+witness,'X-Ultron-Owner':'fixture-owner'};
  try{
    await server.listen();
    for(const [url,method,headers,status] of [
      [path,'POST',scoped,503],
      [path,'POST',{Authorization:'Bearer '+witness,'X-Ultron-Owner':'other'},403],
      [path,'POST',{Authorization:'Bearer '+witness},403],
      [path,'POST',{},401],
      [path,'GET',scoped,401],
      ['/__ultron/admin/neon-archive','GET',scoped,401],
      ['/__ultron/admin/status','GET',scoped,401],
      ['/__ultron/admin/config','GET',scoped,401],
      ['/__ultron/admin/purge','POST',scoped,401],
      ['/__ultron/admin/release-proof/run','POST',scoped,401],
      [path+'/','POST',scoped,401],
      [path,'POST',owner,503],
      ['/__ultron/admin/status','GET',owner,200],
    ]){
      const response=await server.fetch(url,{method,headers});
      assert.equal(response.status,status,method+' '+url);
      if(status===503)assert.deepEqual(await response.json(),{ok:false,scope:'cutover-canary',authoritative:false});
    }
  }finally{await server.close();}
}

test('status renders only valid Worker version identifiers',checkVersionRendering);
test('native API target refuses Hatchable proxy traffic',async()=>{
 let calls=0;
 const origin=createServer((req,res)=>{calls++;res.writeHead(200);res.end('{}');});
 origin.listen(0,'127.0.0.1');await once(origin,'listening');
 const server=createTestHarness({workers:[{
   configPath:config('wrangler.runtime-test.json'),
   vars:{ULTRON_API_TARGET:'neon',HATCHABLE_CORE_ORIGIN:'http://127.0.0.1:'+origin.address().port},
   secrets:{ORIGIN_LOCK_SECRET:'runtime-test-fixture-only'},
 }]});
 try{
   await server.listen();
   const response=await server.fetch('/api/brain/tasks',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
   assert.equal(response.status,410);
   assert.equal(response.headers.get('cache-control'),'no-store');
   assert.deepEqual(await response.json(),{error:'hatchable_runtime_retired'});
   assert.equal(calls,0);
 }finally{
   try{await server.close();}finally{await closeOrigin(origin);}
 }
});
test('native Worker rejects discovery before origin but forwards supported metadata',testNativeWorkerDiscoveryAndStatus);
test('native preview entrypoint denies non-public operations',testNativePreviewDeniesNonPublic);
test('dedicated meter credential reads existing ledger without admin authority',testDedicatedMeterCredential);
test('meter read fails closed when credential or governor is missing',testMeterReadFailsClosed);
test('native Worker corrects only allowlisted Markdown responses from its origin',testMarkdownResponses);
test('native Worker archive probe requires owner authentication, rejects writes and fails closed without binding',testArchiveProbe);
test('native Worker write witness preserves owner authorization and fails closed without writer binding',testWriteWitness);
test('witness-only credential is admitted solely for the exact POST witness route',testWitnessOnlyCredential);

test('scheduler GitHub read requires an owner and refuses missing provider credentials',async()=>{
  const admin=randomBytes(32).toString('hex'), witness=randomBytes(32).toString('hex');
  const owner={Authorization:'Bearer '+admin,'X-Ultron-Owner':'fixture-owner'};
  const server=createTestHarness({workers:[{
    configPath:config('wrangler.runtime-test.json'),
    vars:{OWNER_LOGIN:'fixture-owner',GITHUB_REPO:'michaeljwilliams0123/Ultron.MW'},
    secrets:{ADMIN_TOKEN:admin,NEON_WITNESS_TOKEN:witness},
  }]});
  try{
    await server.listen();
    const path='/__ultron/admin/scheduler-github';
    for(const [method,headers,status] of [
      ['GET',{},401],['GET',{...owner,Authorization:'Bearer '+witness},401],
      ['GET',{...owner,'X-Ultron-Owner':'other'},403],['POST',owner,405],['GET',owner,503]
    ]){
      const res=await server.fetch(path,{method,headers});
      assert.equal(res.status,status,method+' expected '+status);
      assert.equal(res.headers.get('cache-control'),'no-store');
      if(status===503)assert.deepEqual(await res.json(),{ok:false,error:'authenticated-github-readback-unavailable'});
    }
  }finally{await server.close();}
});

test('scheduler proof credential is restricted to exact readback and preserves existing credentials',async()=>{
  const admin=randomBytes(32).toString('hex'), witness=randomBytes(32).toString('hex'), proof=randomBytes(32).toString('hex');
  const headers=token=>({Authorization:'Bearer '+token,'X-Ultron-Owner':'fixture-owner'});
  const server=createTestHarness({workers:[{
    configPath:config('wrangler.runtime-test.json'),
    vars:{OWNER_LOGIN:'fixture-owner',GITHUB_REPO:'michaeljwilliams0123/Ultron.MW'},
    secrets:{ADMIN_TOKEN:admin,NEON_WITNESS_TOKEN:witness,SCHEDULER_PROOF_TOKEN:proof},
  }]});
  try{
    await server.listen();
    const path='/__ultron/admin/scheduler-github';
    for(const [route,method,auth,status] of [
      [path,'GET',headers(proof),503],
      [path,'GET',headers(admin),503],
      [path,'GET',headers(witness),401],
      [path,'GET',{},401],
      [path,'GET',{Authorization:'Bearer '+proof},403],
      [path,'GET',{...headers(proof),'X-Ultron-Owner':'other'},403],
      [path,'GET',headers(proof+'x'),401],
      [path,'POST',headers(proof),401],
      [path,'HEAD',headers(proof),401],
      [path+'?scope=other','GET',headers(proof),401],
      ['/__ultron/admin/status','GET',headers(proof),401],
      ['/__ultron/admin/config','GET',headers(proof),401],
      ['/__ultron/admin/neon-archive','GET',headers(proof),401],
      ['/__ultron/admin/neon-write-witness','POST',headers(proof),401],
      ['/__ultron/admin/purge','POST',headers(proof),401],
      ['/__ultron/admin/release-proof/run','POST',headers(proof),401],
      ['/__ultron/admin/stream/token','POST',headers(proof),401],
      ['/__ultron/admin/status','GET',headers(admin),200],
      ['/__ultron/admin/release-proof/submit','POST',headers(admin),410],
      ['/__ultron/admin/neon-write-witness','POST',headers(witness),503],
    ]){
      const res=await server.fetch(route,{method,headers:auth});
      assert.equal(res.status,status,method+' '+route+' expected '+status);
      assert.equal(res.headers.get('cache-control'),'no-store');
      if(route===path && status===503)assert.deepEqual(await res.json(),{ok:false,error:'authenticated-github-readback-unavailable'});
    }
  }finally{await server.close();}
});
