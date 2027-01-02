import test from 'node:test';
import assert from 'node:assert/strict';
import {collectLiveChecks} from '../scripts/live-acceptance-audit.mjs';
import {evaluateAcceptance} from '../src/live-acceptance-audit.mjs';

const SHA='a'.repeat(40);
const ORIGIN='https://michaeljwilliams0123.github.io';
const CLOUD='https://ultron-edge-shield.mahoraga-mjw0123.workers.dev';
const version='12345678-abcd-4321-abcd-123456789012';
const valid={ok:true,service:'ultron-edge-shield',environment:'production',
 versionId:version,ts:'2026-12-29T12:00:00Z'};
const validProof={status:'verified',reason:'exact-cloudflare-neon-release',
 target:'cf-edge-shield-'+version,commitSha:SHA,receiptSha:SHA,receiptId:'42',
 artifactDigest:'sha256:'+'a'.repeat(64),version,tag:'ultron-main-'+'b'.repeat(64)};

async function collect({status=200,body=valid,proof=validProof,allowOrigin=ORIGIN,
 foreignAllow=null,unavailable=false}={}){
 const previous=globalThis.fetch,calls=[];
 globalThis.fetch=async(url,options)=>{
  calls.push({url,options});
  const reply=(value,code=200,headers={})=>new Response(
   typeof value==='string'?value:JSON.stringify(value),{status:code,headers});
  if(url.endsWith('/commits/main'))return reply({sha:SHA});
  if(url.includes('/actions/workflows/verify.yml/runs'))return reply({workflow_runs:[
   {id:18,head_sha:SHA,head_branch:'main',workflow_id:388875616,event:'push',status:'completed',conclusion:'success'}]});
  if(url===ORIGIN+'/Ultron.MW/')return reply('<meta name="ultron-source-sha" content="'+SHA+'">');
  if(url===ORIGIN+'/Ultron.MW/app.js')return reply('/* module fixture */');
  if(url===CLOUD+'/')return reply('Ultron');
  if(url===CLOUD+'/__ultron/admin/status')return reply('denied',401);
  if(url===CLOUD+'/__ultron/admin/release-proof/run')return reply('denied',401);
  if(url===CLOUD+'/__ultron/health'){
   if(unavailable)throw Error('fixture-unavailable');
   const allowed=options.headers.origin===ORIGIN?allowOrigin:foreignAllow;
   return reply(body,status,allowed?{'access-control-allow-origin':allowed}:{});
  }
  if(url===CLOUD+'/api/brain/release-proof'){
   if(unavailable)throw Error('fixture-unavailable');
   return reply(proof,status);
  }
  throw Error('unexpected-fixture-url');
 };
 try{return {input:await collectLiveChecks(),calls};}
 finally{globalThis.fetch=previous;}
}
const find=(input,id)=>input.checks.find(check=>check.id===id);

test('public audit requires valid cloud status and both trusted/foreign origin checks',async()=>{
 const {input,calls}=await collect();
 for(const id of ['production-cloud-status','production-release-proof','production-cloud-cors','production-cloud-foreign-origin'])
  assert.equal(find(input,id)?.status,'pass',id);
 const report=evaluateAcceptance(input);
 assert.equal(report.counts.passed,12);
 assert.equal(report.publicReadiness,'observed-healthy');
 assert.equal(report.productionReadiness,'not-accepted');
 const verifyCalls=calls.filter(call=>call.url.includes('/actions/workflows/verify.yml/runs'));
 assert.equal(verifyCalls.length,1);
 assert.match(verifyCalls[0].url,new RegExp('head_sha='+SHA));
 assert.match(verifyCalls[0].url,/per_page=3/);
 const cloudCalls=calls.filter(call=>call.url.startsWith(CLOUD));
 assert.equal(cloudCalls.filter(call=>call.url.endsWith('/__ultron/health')).length,2);
 for(const {options} of cloudCalls){
  assert.equal(options.headers.authorization,undefined,'never send GitHub credentials to Cloudflare');
  assert.equal(options.method??'GET','GET');
 }
});

test('HTTP 200 with malformed cloud status cannot leave the public audit healthy',async()=>{
 for(const body of [{...valid,service:'wrong'},'<html>Sign in</html>',
  {...valid,versionId:'invalid'}, {...valid,ts:'invalid-date'}]){
  const {input}=await collect({body});
  assert.equal(find(input,'production-cloud-status')?.status,'fail');
  assert.equal(evaluateAcceptance(input).publicReadiness,'degraded');
 }
});

test('an unavailable cloud backend is reported as unknown instead of passing',async()=>{
 const {input}=await collect({unavailable:true});
 for(const id of ['production-cloud-status','production-release-proof','production-cloud-cors','production-cloud-foreign-origin'])
  assert.equal(find(input,id)?.status,'unknown');
 assert.equal(evaluateAcceptance(input).publicReadiness,'incomplete');
});

test('a real cloud status failure is degraded even while the landing page works',async()=>{
 const {input}=await collect({status:503,body:{ok:false}});
 assert.equal(find(input,'production-http')?.status,'pass');
 assert.equal(find(input,'production-cloud-status')?.status,'fail');
 assert.equal(evaluateAcceptance(input).publicReadiness,'degraded');
});

test('missing or wildcard trusted-origin access fails the UI cloud bridge check',async()=>{
 for(const allowOrigin of [null,'*','https://unrelated.invalid']){
  const {input}=await collect({allowOrigin});
  assert.equal(find(input,'production-cloud-cors')?.status,'fail');
  assert.equal(evaluateAcceptance(input).publicReadiness,'degraded');
 }
});

test('a foreign-origin allow header cannot pass the public isolation check',async()=>{
 for(const foreignAllow of ['*',ORIGIN,'https://ultron-audit.invalid']){
  const {input}=await collect({foreignAllow});
  assert.equal(find(input,'production-cloud-foreign-origin')?.status,'fail');
  assert.equal(evaluateAcceptance(input).publicReadiness,'degraded');
 }
});
