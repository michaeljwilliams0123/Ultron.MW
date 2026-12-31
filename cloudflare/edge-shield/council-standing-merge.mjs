#!/usr/bin/env node
// Trusted Council host only, from reviewed main. No secrets in argv, no
// Hatchable, no workflow dispatch, no admin merge or force push. The caller
// chooses an activation id and PR; current evidence and DB decide admission.
import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {activateRoutineMergePolicy,executeNativeRoutineStandingMerge} from '../../cloud/hatchable/lib/standing-merge-runtime.js';

async function main(){
 const [mode,first,second,...extra]=process.argv.slice(2);
 if(extra.length||!['activate','execute'].includes(mode)||!first||!second)throw Error('invalid-target');
 if(mode==='execute'&&(!/^smp-[a-z0-9-]{8,64}$/.test(first)||!/^([1-9][0-9]{0,8})$/.test(second)))throw Error('invalid-target');
 const connectionString=process.env.ULTRON_STANDING_NEON_URL;
 const appPrivateKey=process.env.COORDINATOR_PRIVATE_KEY;
 const protectionReadToken=process.env.ULTRON_GITHUB_PROTECTION_READ_TOKEN;
 const publicJwk=JSON.parse(process.env.ULTRON_SECURITY_ADJUDICATOR_PUBLIC_JWK||'null');
 if(!connectionString||(mode==='execute'&&(!appPrivateKey||!protectionReadToken))||!publicJwk||publicJwk.d||
   publicJwk.kty!=='EC'||publicJwk.crv!=='P-256')throw Error('trusted-host-config-unavailable');
 const db=new pg.Client({connectionString,connectionTimeoutMillis:5000,statement_timeout:5000,
   application_name:'ultron-council-standing-merge'});
 try{
  await db.connect();
  const result=mode==='activate'?
   await activateRoutineMergePolicy({db,publicJwk,policy:JSON.parse(await readFile(first,'utf8')),
     envelope:JSON.parse(await readFile(second,'utf8'))}):
   await executeNativeRoutineStandingMerge({db,publicJwk,activationId:first,prNumber:Number(second),
    appPrivateKey,protectionReadToken});
  console.log(JSON.stringify(result)); // no token, signature, credential or candidate content
  if(!result.ok)process.exitCode=1;
 }finally{await db.end();}
}
main().catch(()=>{console.log(JSON.stringify({ok:false,reason:'trusted-host-or-input-unavailable'}));process.exitCode=1;});
