// Identity verification only. A verified workflow is not an owner grant or dispatch claim.
import {createHash} from 'node:crypto';
import {verifyGithubReleaseOidc} from './github-oidc-release-identity.js';
const REPO='michaeljwilliams0123/Ultron.MW';
const ENV='production-admin-sandbox';
const WORKFLOW=REPO+'/.github/workflows/admin-sandbox-execute.yml@refs/heads/main';
const AUD='ultron.admin-sandbox-executor.v1';
const deny=()=>{throw Error('admin-sandbox-executor-identity-untrusted')};
export async function verifyAdminSandboxExecutorIdentity({token,fetchJwks,now,clock=Date.now,readMain}={}){
 if(typeof clock!=='function')deny();
 const started=now??clock();
 if(!Number.isFinite(started))deny();
 const identity=await verifyGithubReleaseOidc({token,fetchJwks,now:started,expectedWorkflowRef:WORKFLOW,expectedAudience:AUD,expectedEnvironment:ENV});
 // Decode only AFTER signature and canonical repository/owner verification.
 const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
 const epoch=Math.floor(started/1000);
 if(claims.event_name!=='workflow_dispatch'||claims.ref_type!=='branch'||
 claims.actor!=='michaeljwilliams0123'||String(claims.actor_id)!=='308995719'||
 claims.runner_environment!=='github-hosted'||claims.workflow_sha!==identity.sha||
 !/^[1-9][0-9]*$/.test(String(claims.run_id))||!['string','number'].includes(typeof claims.run_id)||
 String(claims.run_attempt)!=='1'||identity.workflowAttempt!==1||
 claims.sub!=='repo:'+REPO+':environment:'+ENV||
 (claims.job_workflow_ref!==undefined&&claims.job_workflow_ref!==WORKFLOW)||
 (claims.job_workflow_sha!==undefined&&claims.job_workflow_sha!==identity.sha)||
 !Number.isSafeInteger(claims.nbf)||claims.nbf>epoch||claims.nbf<claims.iat-45||
 claims.exp<=epoch||typeof readMain!=='function')deny();
 // Trusted server-owned callback, never a SHA supplied by the caller.
 let main;try{main=await readMain()}catch{deny()}
 const completed=clock();
 if(main!==identity.sha||!Number.isFinite(completed)||completed<started||claims.exp<=Math.floor(completed/1000))deny();
 const {jti,...verified}=identity;
 const tokenIdDigest=createHash('sha256').update(jti).digest('hex');
 return Object.freeze({...verified,tokenIdDigest,schema:'ultron.admin-sandbox-executor-identity.v1',
  authorizesExecution:false,providerWrites:0});
}
