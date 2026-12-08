import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const path=new URL('../cloud/hatchable/api/brain/github-branch-passkey.js',import.meta.url);
const origin='https://ultron-mw-cloud.hatchable.site',sourceSha='1'.repeat(40);
const prepared={taskId:'hb-'+'a'.repeat(24),sourceSha,branch:'ultron/canary-hb-'+'a'.repeat(24),planSha256:'b'.repeat(64)};
const proof={grantId:'passkey-'+'a'.repeat(20),credentialId:'a'.repeat(24),authenticatorData:'b'.repeat(60),clientDataJSON:'c'.repeat(60),signature:'d'.repeat(86)};
const submit={mode:'submit',prepared,proof};
const prepare={mode:'prepare',prepared,credentialId:proof.credentialId,expectedProfileVersion:1,expectedStopVersion:1};
async function harness({enabled='true',ci='success',head=sourceSha}={}){
 const calls=[];
 globalThis.__mobileBranchRoute={calls,enabled,ci,head};
 const code=(await readFile(path,'utf8'))
 .replace("import {db,config} from 'hatchable';",`const db={};const config={get:async k=>{const s=globalThis.__mobileBranchRoute;return ({ULTRON_GITHUB_BRANCH_PASSKEY_ENABLED:s.enabled,ULTRON_GITHUB_APP_ID:'5633654',ULTRON_GITHUB_INSTALLATION_ID:'179066535',ULTRON_GITHUB_APP_PRIVATE_KEY:'fixture PRIVATE KEY'})[k]}};`)
 .replace(/import \{collectConnectivity\}[^;]+;/,`const collectConnectivity=async()=>{const s=globalThis.__mobileBranchRoute;s.calls.push('ci');return {github:{state:'observed',mainSha:s.head},ci:{state:'observed',conclusion:s.ci,sourceSha:s.head}}};`)
 .replace(/import \{validatePreparedBranchCanary\}[^;]+;/,`const validatePreparedBranchCanary=p=>{if(p?.taskId!==${JSON.stringify(prepared.taskId)})throw Error();return p;};`)
 .replace(/import \{beginBranchPasskeyChallenge\}[^;]+;/,`const beginBranchPasskeyChallenge=async()=>{globalThis.__mobileBranchRoute.calls.push('prepare');return {ok:true,status:'prepared'};};`)
 .replace(/import \{runBranchPasskeyCanary\}[^;]+;/,`const runBranchPasskeyCanary=async()=>{globalThis.__mobileBranchRoute.calls.push('submit');return {ok:true,http:201,status:'success',productionAccepted:false};};`);
 const mod=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64')+'#'+Math.random());
 return {mod,calls,call:({body=submit,handle='michaeljwilliams0123',from=origin,method='POST'}={})=>mod.default({body,method,member:{handle},headers:from?{origin:from}:{}},{code:200,setHeader(){},status(c){this.code=c;return this;},json(b){return {code:this.code,body:b};}})};
}
test('mobile route is admin-only and rejects missing or foreign origins before accessing provider or ledger',async()=>{
 const h=await harness();
 assert.equal(h.mod.access,'admin');
 assert.deepEqual(h.mod.methods,['POST']);
 for(const opts of [{handle:'member'},{from:'https://evil.example'},{from:null}])
  assert.equal((await h.call(opts)).code,403);
 assert.deepEqual(h.calls,[]);
});
test('mobile route is disabled by default and requires exact source CI success before prepare or submit',async()=>{
 for(const opts of [{enabled:undefined},{enabled:'false'},{ci:'failure'},{head:'2'.repeat(40)}]){
  // Missing configuration is represented by an empty value in this harness.
  const h=await harness({...opts,...(Object.hasOwn(opts,'enabled')&&opts.enabled===undefined?{enabled:''}:{})});
  for(const body of [prepare,submit])assert.ok([409,503].includes((await h.call({body})).code));
  assert.ok(!h.calls.includes('prepare')&&!h.calls.includes('submit'));
 }
});
test('mobile route rejects extra fields and only forwards an exact command after independent CI check',async()=>{
 const h=await harness();
 assert.equal((await h.call({body:{...submit,extra:true}})).code,400);
 assert.deepEqual(h.calls,[]);
 assert.equal((await h.call({body:prepare})).code,200);
 const r=await h.call();
 assert.equal(r.code,201);assert.equal(r.body.productionAccepted,false);
 assert.deepEqual(h.calls,['ci','prepare','ci','submit']);
 assert.equal(JSON.stringify(r.body).includes(proof.signature),false);
});
