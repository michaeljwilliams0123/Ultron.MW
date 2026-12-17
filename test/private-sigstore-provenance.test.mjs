import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { signingContext, signAndVerify } from '../scripts/provenance/sign-and-verify.mjs';
const sha='a'.repeat(40), merge='b'.repeat(40), repo='michaeljwilliams0123/Ultron.MW';
const workflow=repo+'/.github/workflows/verify.yml', path='artifacts/github-verification-receipt.json';
const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:repo,GITHUB_JOB:'attested-receipt',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'push',GITHUB_WORKFLOW_REF:workflow+'@refs/heads/main',SOURCE_SHA:sha,GITHUB_SHA:sha,GH_TOKEN:'fixture',GITHUB_OUTPUT:'output.txt'};
test('main exact-source scope and PR merge event binding',()=>{
 assert.deepEqual(signingContext(path,env,sha),{repo,workflow,ref:'refs/heads/main',eventSha:sha});
 const pr={...env,GITHUB_EVENT_NAME:'pull_request',GITHUB_REF:'refs/pull/123/merge',GITHUB_WORKFLOW_REF:workflow+'@refs/pull/123/merge',GITHUB_SHA:merge};
 assert.equal(signingContext(path,pr,sha).eventSha,merge);
 assert.throws(()=>signingContext('artifacts/hatchable-source-inventory.json',pr,sha),/main-only artifact requires main push/);
 assert.deepEqual(signingContext('artifacts/cloudflare-worker/index.js',env,sha),{repo,workflow,ref:'refs/heads/main',eventSha:sha});
 assert.throws(()=>signingContext('artifacts/cloudflare-worker/index.js',pr,sha),/main-only artifact requires main push/);
 for(const bad of [{GITHUB_REPOSITORY:'other/repo'},{GITHUB_WORKFLOW_REF:workflow+'@refs/heads/other'},{GITHUB_SHA:merge},{GITHUB_JOB:'other'}])assert.throws(()=>signingContext(path,{...env,...bad},sha));
 assert.throws(()=>signingContext(path,env,merge));
 assert.throws(()=>signingContext('../secret.json',env,sha));
});
test('bundle output appears only after verified digest; verification failure is fail closed',async()=>{
 const previous=process.cwd(), folder=await mkdtemp(join(tmpdir(),'ultron-provenance-test-'));
 try{
  process.chdir(folder);await mkdir('artifacts');await writeFile(path,'receipt');
  const hash=createHash('sha256').update('receipt').digest('hex');
  const sign=async options=>{assert.equal(options.skipWrite,true);assert.equal(options.sigstore,'github');assert.deepEqual(options.subjects,[{name:'github-verification-receipt.json',digest:{sha256:hash}}]);return {bundle:{fixture:true}}};
  await assert.rejects(signAndVerify({path,env,checkout:sha,sign,verify:async()=>{throw Error('signature invalid')}}),/signature invalid/);
  await assert.rejects(readFile(env.GITHUB_OUTPUT),{code:'ENOENT'});
  await rm(path+'.sigstore.json');
  const result=await signAndVerify({path,env,checkout:sha,sign,verify:async(subject,bundle,ctx)=>{assert.equal(subject,path);assert.equal(ctx.eventSha,sha);assert.deepEqual(JSON.parse(await readFile(bundle,'utf8')),{fixture:true});await assert.rejects(readFile(env.GITHUB_OUTPUT),{code:'ENOENT'})}});
  assert.equal(result.sha256,hash);assert.equal(await readFile(env.GITHUB_OUTPUT,'utf8'),'bundle-path='+path+'.sigstore.json\n');
  await assert.rejects(signAndVerify({path,env,checkout:sha,sign,verify:async()=>{throw Error('must not run')}}),{code:'EEXIST'});
 }finally{process.chdir(previous);await rm(folder,{recursive:true,force:true})}
});
