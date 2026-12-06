import {db,config} from 'hatchable';
import {collectConnectivity} from 'lib/connectivity-view.js';
import {validatePreparedBranchCanary} from 'lib/github-branch-canary.js';
import {beginBranchPasskeyChallenge} from 'lib/github-branch-passkey.js';
import {runBranchPasskeyCanary} from 'lib/github-branch-passkey-execute.js';
export const access='admin';
export const methods=['POST'];
const ORIGIN='https://ultron-mw-cloud.hatchable.site';
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&
 Object.keys(o).sort().join(',')===[...keys].sort().join(',');
const held=reason=>({ok:false,status:'held',reason});
const positive=n=>Number.isSafeInteger(n)&&n>0;
const isEnabled=async()=>{try{return await config.get('ULTRON_GITHUB_BRANCH_PASSKEY_ENABLED')==='true';}catch{return false;}};
export default async function(req,res){
 res.setHeader('Cache-Control','private, no-store');
 if(req.member?.handle!=='michaeljwilliams0123')return res.status(403).json(held('owner-identity-required'));
 if(req.method!=='POST')return res.status(405).json(held('method-not-allowed'));
 if(req.headers?.origin!==ORIGIN)return res.status(403).json(held('origin-denied'));
 // Default off; independent release review and explicit enablement required.
 if(!await isEnabled())return res.status(503).json(held('mobile-passkey-disabled'));
 const b=req.body;
 const prepare=b?.mode==='prepare'&&exact(b,['mode','prepared','credentialId','expectedProfileVersion','expectedStopVersion'])&&
  typeof b.credentialId==='string'&&/^[A-Za-z0-9_-]{16,1024}$/.test(b.credentialId)&&
  positive(b.expectedProfileVersion)&&positive(b.expectedStopVersion);
 const submit=b?.mode==='submit'&&exact(b,['mode','prepared','proof'])&&
  exact(b.proof,['grantId','credentialId','authenticatorData','clientDataJSON','signature'])&&
  /^passkey-[A-Za-z0-9-]{16,96}$/.test(b.proof.grantId||'')&&
  ['credentialId','authenticatorData','clientDataJSON','signature'].every(k=>typeof b.proof[k]==='string'&&/^[A-Za-z0-9_-]{16,8192}$/.test(b.proof[k]));
 if(!prepare&&!submit)return res.status(400).json(held('invalid-passkey-command'));
 let prepared;
 try{prepared=validatePreparedBranchCanary(b.prepared);}
 catch{return res.status(400).json(held('invalid-branch-plan'));}
 // Server-side independent CI verification, not browser-provided evidence.
 try{
  const c=await collectConnectivity({db});
  if(c.github?.state!=='observed'||c.github.mainSha!==prepared.sourceSha||
   c.ci?.state!=='observed'||c.ci.conclusion!=='success'||c.ci.sourceSha!==prepared.sourceSha)
   return res.status(409).json(held('current-main-ci-not-verified'));
 }catch{return res.status(503).json(held('current-main-ci-unavailable'));}
 if(prepare){
  try{const r=await beginBranchPasskeyChallenge({db,prepared,credentialId:b.credentialId,
   expectedProfileVersion:b.expectedProfileVersion,expectedStopVersion:b.expectedStopVersion});
   return res.status(r.ok?200:422).json(r);}
  catch{return res.status(503).json(held('passkey-challenge-unavailable'));}
 }
 let appCredentials;
 try{
  const [appId,installationId,privateKey]=await Promise.all([
   config.get('ULTRON_GITHUB_APP_ID'),config.get('ULTRON_GITHUB_INSTALLATION_ID'),
   config.get('ULTRON_GITHUB_APP_PRIVATE_KEY')]);
  if(String(appId)!=='5633654'||String(installationId)!=='179066535'||
   typeof privateKey!=='string'||!privateKey.includes('PRIVATE KEY'))throw Error();
  appCredentials={appId,installationId,privateKey};
 }catch{return res.status(503).json(held('github-app-unconfigured'));}
 try{
  const {http,...safe}=await runBranchPasskeyCanary({db,prepared,proof:b.proof,appCredentials,isEnabled});
  return res.status(http).json(safe);
 }catch{return res.status(202).json({ok:false,status:'reconcile-required',
  reason:'passkey-outcome-unavailable',idempotencyKey:'ultron-task-'+prepared.taskId});}
}
