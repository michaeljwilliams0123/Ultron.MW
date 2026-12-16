import { createHash } from 'node:crypto';
import { readFile, writeFile, appendFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
const REPO='michaeljwilliams0123/Ultron.MW';
const WORKFLOW=REPO+'/.github/workflows/verify.yml';
const SHA=/^[a-f0-9]{40}$/;
const TARGETS=new Set(['artifacts/github-verification-receipt.json','artifacts/hatchable-source-inventory.json','artifacts/cloudflare-worker/index.js']);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export function signingContext(path,env,checkout){
 if(!TARGETS.has(path)||env.GITHUB_ACTIONS!=='true'||env.GITHUB_REPOSITORY!==REPO||env.GITHUB_JOB!=='attested-receipt')throw Error('unexpected signing context');
 const ref=env.GITHUB_REF;
 const push=env.GITHUB_EVENT_NAME==='push'&&ref==='refs/heads/main';
 const pr=env.GITHUB_EVENT_NAME==='pull_request'&&/^refs\/pull\/[1-9][0-9]*\/merge$/.test(ref??'');
 if(!(push||pr)||env.GITHUB_WORKFLOW_REF!==WORKFLOW+'@'+ref||!SHA.test(env.SOURCE_SHA??'')||!SHA.test(env.GITHUB_SHA??'')||checkout!==env.SOURCE_SHA||(push&&env.SOURCE_SHA!==env.GITHUB_SHA))throw Error('source or workflow mismatch');
 if((path.includes('hatchable-source-inventory')||path==='artifacts/cloudflare-worker/index.js')&&!push)throw Error('main-only artifact requires main push');
 return {repo:REPO,workflow:WORKFLOW,ref,eventSha:env.GITHUB_SHA};
}
export async function signAndVerify({path,env=process.env,checkout,sign,verify}){
 const context=signingContext(path,env,checkout);
 if(!env.GH_TOKEN||!env.GITHUB_OUTPUT)throw Error('runner credential or output missing');
 const original=await readFile(path);
 const hash=digest(original);
 const {bundle}=await sign({subjects:[{name:basename(path),digest:{sha256:hash}}],token:env.GH_TOKEN,skipWrite:true,sigstore:'github'});
 if(!bundle||typeof bundle!=='object')throw Error('missing signed bundle');
 const bundlePath=path+'.sigstore.json';
 await writeFile(bundlePath,JSON.stringify(bundle)+'\n',{flag:'wx'});
 if(digest(await readFile(path))!==hash)throw Error('subject changed after signing');
 await verify(path,bundlePath,context);
 if(digest(await readFile(path))!==hash)throw Error('subject changed after verification');
 await appendFile(env.GITHUB_OUTPUT,'bundle-path='+bundlePath+'\n');
 return {sha256:hash,bundlePath};
}
async function main(){
 const {attestProvenance}=await import('@actions/attest');
 const path=process.argv[2];
 const checkout=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 await signAndVerify({path,checkout,sign:attestProvenance,verify:(subject,bundle,ctx)=>{
  execFileSync('gh',['attestation','verify',subject,'--bundle',bundle,'--repo',ctx.repo,'--signer-workflow',ctx.workflow,'--source-ref',ctx.ref,'--source-digest',ctx.eventSha,'--deny-self-hosted-runners'],{stdio:'inherit'});
 }});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
