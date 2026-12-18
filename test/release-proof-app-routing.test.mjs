import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const routes=['release-proof','release-proof-edge','release-authorization-wakeup'];
const source=name=>readFile(new URL('../cloud/hatchable/api/brain/'+name+'.js',import.meta.url),'utf8');
const moduleUrl=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const adapter=new URL('../cloud/hatchable/lib/github-operator-release-fetch.js',import.meta.url).href;

for(const name of routes)test(name+' uses the scoped read broker for canonical evidence',async()=>{
 const js=await source(name);
 assert.doesNotMatch(js,/import\s*\{[^}]*\bapi\b[^}]*\}\s*from\s*['"]hatchable['"]/);
 assert.match(js,/from 'lib\/github-app-read-broker.js'/);
 assert.match(js,/readCanonicalReleaseProof\(\{db,config,api:\{call:createGithubAppReadCall\(\{config\}\)\}\}\)/);
});

test('owner proof uses the authenticated GET adapter and preserves missing evidence',async()=>{
 const sdk=moduleUrl("export const db={},config={get:async()=>null};export const api={call:async()=>{throw Error('legacy connection')}};");
 const broker=moduleUrl(`
  import {config as expected} from '${sdk}';
  export function createGithubAppReadCall({config}){
   if(config!==expected)throw Error('configuration mismatch');
   return async (service,req)=>{
    if(service!=='github_operator'||req.method!=='GET'||req.path!=='/repos/michaeljwilliams0123/Ultron.MW/git/ref/heads/main')throw Error('unexpected route');
    return {status:200,body:{object:{sha:'a'.repeat(40)}}};
   };
  }`);
 const proof=moduleUrl(`
  import {createAuthenticatedGithubReleaseFetch} from '${adapter}';
  export async function readCanonicalReleaseProof({api}){
   const get=createAuthenticatedGithubReleaseFetch({call:api.call});
   const res=await get('https://api.github.com/repos/michaeljwilliams0123/Ultron.MW/git/ref/heads/main');
   return {verified:false,commitSha:(await res.json()).object.sha};
  }`);
 const js=(await source('release-proof')).replace("'hatchable'",JSON.stringify(sdk))
  .replace("'lib/github-app-read-broker.js'",JSON.stringify(broker))
  .replace("'lib/release-proof-readback.js'",JSON.stringify(proof));
 const route=await import(moduleUrl(js));
 assert.equal(route.access,'admin');
 assert.deepEqual(route.methods,['GET']);
 const response=await route.default({method:'GET'},{
  setHeader:(k,v)=>{assert.equal(k,'Cache-Control');assert.equal(v,'private, no-store');},json:v=>v});
 assert.deepEqual(response,{verified:false,commitSha:'a'.repeat(40)});
});
