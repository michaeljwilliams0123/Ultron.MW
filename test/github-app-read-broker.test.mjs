import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,verify} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const root=new URL('../cloud/hatchable/',import.meta.url);
const source=await readFile(new URL('lib/github-app-read-broker.js',root),'utf8');
const rsa=new URL('lib/rsa-pkcs1-sign.js',root);
const {createGithubAppReadCall}=await import('data:text/javascript;base64,'+
 Buffer.from(source.replace("'lib/rsa-pkcs1-sign.js'",JSON.stringify(rsa.href))).toString('base64'));
const pair=generateKeyPairSync('rsa',{modulusLength:2048});
const privateKey=pair.privateKey.export({format:'pem',type:'pkcs8'}).toString();
const config={get:async name=>({ULTRON_GITHUB_APP_ID:'5633654',
 ULTRON_GITHUB_INSTALLATION_ID:'179066535',ULTRON_GITHUB_APP_PRIVATE_KEY:privateKey})[name]};
const now=Date.parse('2026-12-16T05:00:00Z');
const reply=(status,body,link=null)=>({status,json:async()=>body,headers:{get:()=>link}});

test('mints a repository-scoped read token, verifies its grant and reuses it',async()=>{
 const calls=[];
 const fetchImpl=async(url,options)=>{
  calls.push({url,options});
  if(calls.length===1)return reply(201,{token:'scoped-token',
   expires_at:new Date(now+3600000).toISOString(),
   repositories:[{id:1424939667,full_name:'michaeljwilliams0123/Ultron.MW'}],
   permissions:{metadata:'read',contents:'read',pull_requests:'read',actions:'read',checks:'read'}});
  return reply(200,{sha:'a'.repeat(40)},'<https://api.github.com/repos/michaeljwilliams0123/Ultron.MW/pulls?page=2>; rel="next"');
 };
 const call=createGithubAppReadCall({config,fetchImpl,now:()=>now});
 const first=await call('github_operator',{method:'GET',path:'/repos/michaeljwilliams0123/Ultron.MW/git/ref/heads/main'});
 const second=await call('github_operator',{method:'GET',path:'/repos/michaeljwilliams0123/Ultron.MW/pulls',query:{state:'open'}});
 assert.equal(first.status,200);assert.equal(second.status,200);
 assert.match(second.headers.link,/rel="next"/);
 assert.equal(calls.length,3);
 const minted=JSON.parse(calls[0].options.body);
 assert.deepEqual(minted.repository_ids,[1424939667]);
 assert.deepEqual(minted.permissions,{metadata:'read',contents:'read',pull_requests:'read',actions:'read',checks:'read'});
 const jwt=calls[0].options.headers.Authorization.slice(7).split('.');
 assert.equal(jwt.length,3);
 assert.equal(verify('RSA-SHA256',Buffer.from(jwt[0]+'.'+jwt[1]),pair.publicKey,Buffer.from(jwt[2],'base64url')),true);
 assert.equal(calls[1].options.headers.Authorization,'Bearer scoped-token');
 assert.match(calls[2].url,/\/pulls\?state=open$/);
});

test('rejects mutation and foreign scope before minting',async()=>{
 let calls=0;
 const call=createGithubAppReadCall({config,fetchImpl:async()=>{calls++;throw Error('unexpected');},now:()=>now});
 for(const request of [
  {method:'POST',path:'/repos/michaeljwilliams0123/Ultron.MW/pulls'},
  {method:'GET',path:'/repos/other/private/pulls'},
  {method:'GET',path:'/repos/michaeljwilliams0123/Ultron.MW/%2e%2e'},
  {method:'GET',path:'/repos/michaeljwilliams0123/Ultron.MW/pulls',body:{}},
 ])await assert.rejects(call('github_operator',request));
 assert.equal(calls,0);
});

test('fails closed when issued token carries excess permission',async()=>{
 let calls=0;
 const call=createGithubAppReadCall({config,now:()=>now,fetchImpl:async()=>{calls++;
  return reply(201,{token:'overprivileged',expires_at:new Date(now+3600000).toISOString(),
   repositories:[{id:1424939667,full_name:'michaeljwilliams0123/Ultron.MW'}],
   permissions:{metadata:'read',contents:'write',pull_requests:'read',actions:'read',checks:'read'}});
 }});
 await assert.rejects(call('github_operator',{method:'GET',path:'/repos/michaeljwilliams0123/Ultron.MW/pulls'}),
  /authenticated-github-readback-unavailable/);
 assert.equal(calls,1);
});
