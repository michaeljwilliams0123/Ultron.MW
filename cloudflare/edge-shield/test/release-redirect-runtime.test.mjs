import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import workerd from 'workerd';

test('native workerd release requests and lock probes fail closed without following redirects',{timeout:20000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ultron-native-redirect-'));
 let origin,child,logs='';
 const hits=[];
 let scenario={read:200,post:200,bare:403,locked:200};
 const proof={schema:'ultron.edge.release-proof.v1',repo:'michaeljwilliams0123/Ultron.MW',verified:true,status:'verified',observedAt:null,commitSha:'a'.repeat(40),target:'hatchable-v999',artifactDigest:'sha256:'+'b'.repeat(64),receiptId:'deployment:42',evidenceSha256:'c'.repeat(64),missingGates:[]};
 try{
  origin=createServer((req,res)=>{
   const path=new URL(req.url,'http://localhost').pathname;
   const locked=!!req.headers['x-ultron-origin-lock'];
   hits.push({path,method:req.method,signed:!!req.headers['x-ultron-release-proof-mac'],locked});
   const status=path==='/api/brain/release-proof-edge'?scenario.read:path==='/api/brain/release-authorization-wakeup'?scenario.post:path==='/api/brain/origin-lock-probe'?(locked?scenario.locked:scenario.bare):200;
   if(status>=300&&status<400){res.writeHead(status,{location:'https://redirect.invalid/destination'});res.end();return;}
   res.writeHead(status,{'content-type':'application/json'});
   res.end(JSON.stringify(path==='/api/brain/release-proof-edge'?{...proof,observedAt:new Date().toISOString()}:{status:'dispatched'}));
  });
  origin.listen(0,'127.0.0.1');await once(origin,'listening');
  const portServer=createServer();portServer.listen(0,'127.0.0.1');await once(portServer,'listening');const port=portServer.address().port;await new Promise(r=>portServer.close(r));
  await build({entryPoints:[fileURLToPath(new URL('./release-redirect-fixture.ts',import.meta.url))],outfile:join(dir,'fixture.mjs'),bundle:true,format:'esm',platform:'neutral',external:['cloudflare:workers'],
    plugins:[{name:'reject-database-access-in-legacy-fixture',setup(builder){
      builder.onResolve({filter:/^pg$/},()=>({path:'pg',namespace:'legacy-fixture'}));
      builder.onLoad({filter:/.*/,namespace:'legacy-fixture'},()=>({
        contents:"export class Client { constructor() { throw Error('unexpected database access in legacy redirect test'); } }"
      }));
    }}]});
  const cfg='using Workerd = import "/workerd/workerd.capnp";\nconst config :Workerd.Config = (services = [(name = "test", worker = (modules = [(name = "fixture.mjs", esModule = embed "fixture.mjs")], compatibilityDate = "2026-11-01", globalOutbound = "fixture-origin")), (name = "fixture-origin", external = (address = "127.0.0.1:'+origin.address().port+'", http = ()))], sockets = [(name = "http", address = "127.0.0.1:'+port+'", http = (), service = "test")]);';
  await writeFile(join(dir,'config.capnp'),cfg);
  child=spawn(workerd.default??workerd,['serve',join(dir,'config.capnp')],{stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',x=>logs+=x);child.stderr.on('data',x=>logs+=x);
  const base='http://127.0.0.1:'+port;
  let ready=false;
  for(let i=0;i<60;i++){if(child.exitCode!==null)throw Error(logs);try{await fetch(base+'/?mode=get',{signal:AbortSignal.timeout(1000)});ready=true;break}catch{await delay(100)}}
  assert.equal(ready,true,logs);hits.length=0;
  const call=async mode=>{const r=await fetch(base+'/?mode='+mode,{signal:AbortSignal.timeout(2000)});return {status:r.status,body:await r.json()}};
  for(const code of [301,302,303,307,308]){
   for(const mode of ['get','post']){
    scenario={read:mode==='get'?code:200,post:mode==='post'?code:200,bare:403,locked:200};hits.length=0;
    const got=await call(mode);assert.equal(got.status,400,JSON.stringify(got));
    assert.equal(got.body.error,mode==='get'?'canonical-proof-unavailable':'authorization-wakeup-http-'+code);
    assert.equal(hits.length,1);assert.equal(hits[0].signed,true);assert.equal(hits[0].method,mode.toUpperCase());
   }
   for(const stage of ['bare','locked']){
    scenario={read:200,post:200,bare:stage==='bare'?code:403,locked:stage==='locked'?code:200};hits.length=0;
    const got=await call('sync');assert.equal(got.status,400,JSON.stringify(got));assert.equal(got.body.error,'origin-lock-probe-redirect');
    assert.equal(hits.filter(x=>x.path==='/api/brain/origin-lock-probe').length,stage==='bare'?1:2);
    assert.equal(hits.some(x=>x.path==='/destination'),false);assert.equal(got.body.actions.filter(x=>x.kind==='reconcile'&&x.failed===true).length,1);
   }
  }
  for(const code of [401,403,429]){scenario={read:code,post:200,bare:403,locked:200};hits.length=0;const got=await call('get');assert.equal(got.status,200);assert.deepEqual(got.body.result,{status:'held',reason:code===429?'origin-rate-limited':'origin-authorization-denied',httpStatus:code});assert.equal(hits.length,1)}
  scenario={read:200,post:200,bare:200,locked:200};hits.length=0;const rejected=await call('sync');assert.equal(rejected.status,200,JSON.stringify(rejected));assert.equal(rejected.body.result.status,'origin_lock_failed');
  const post=await call('post');assert.deepEqual(post.body.result,{status:'dispatched'});
  const watch=await call('watch');assert.equal(watch.body.result.status,'verified');
 }finally{
  if(child&&child.exitCode===null){child.kill();await once(child,'exit').catch(()=>{})}
  if(origin)await new Promise(resolve=>origin.close(resolve));
  await rm(dir,{recursive:true,force:true});
 }
});
