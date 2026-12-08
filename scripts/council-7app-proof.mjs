#!/usr/bin/env node
/** Prove that a Council member's independent GitHub App installation token
 * authors a real GitHub effect under its own ultron-mw-<role>[bot] identity. */
import {writeFileSync} from 'node:fs';
import {memberCredentials,mintInstallationToken} from '../src/council-members.mjs';
import {proveIdentity} from './council-identity-proof.mjs';

export const REPO='michaeljwilliams0123/Ultron.MW';

export function normalizeCouncilRole(value){
  const raw=String(value||'').trim().toLowerCase();
  if(!raw)throw Error('council-role-required');
  return raw.charAt(0).toUpperCase()+raw.slice(1);
}

export function resolveScopedMemberCredentials(role,env=process.env){
  const direct=memberCredentials(role,env);
  if(direct)return direct;
  const appId=env.COUNCIL_MEMBER_APP_ID;
  const installationId=env.COUNCIL_MEMBER_INSTALLATION_ID;
  const privateKey=(env.COUNCIL_MEMBER_APP_PRIVATE_KEY||'').replace(/\\n/g,'\n');
  return appId&&installationId&&privateKey?{appId,installationId,privateKey}:null;
}

export async function proveMemberApp({role,issueNumber,runUrl,sha,env=process.env,fetchImpl=fetch}){
  const normalized=normalizeCouncilRole(role);
  const credentials=resolveScopedMemberCredentials(normalized,env);
  if(!credentials)throw Error('council-member-credentials-missing:'+normalized);
  const token=await mintInstallationToken(credentials,fetchImpl,{permissions:{metadata:'read',issues:'write'}});
  const result=await proveIdentity({role:normalized,token,issueNumber,runUrl,sha,expectedAppId:Number(credentials.appId),fetchImpl});
  if(!result.authenticated)throw Error('council-member-proof-unauthenticated:'+normalized);
  const expectedSlug='ultron-mw-'+normalized.toLowerCase();
  if(result.evidence?.appSlug!==expectedSlug||String(result.evidence?.appId)!==String(credentials.appId)){
    throw Error('council-member-identity-mismatch:'+normalized);
  }
  return result;
}

if(import.meta.url===new URL(process.argv[1],'file:').href||process.argv[1]?.endsWith('council-7app-proof.mjs')){
  const role=normalizeCouncilRole(process.env.COUNCIL_ROLE);
  const result=await proveMemberApp({
    role,
    issueNumber:Number(process.env.ISSUE_NUMBER),
    sha:process.env.GITHUB_SHA,
    runUrl:(process.env.GITHUB_SERVER_URL||'https://github.com')+'/'+REPO+'/actions/runs/'+(process.env.GITHUB_RUN_ID||'0')
  });
  const outFile='council-7app-proof-'+role.toLowerCase()+'.json';
  writeFileSync(outFile,JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
}
