import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync} from 'node:crypto';
import {
  COUNCIL_APP_ROLES,
  authenticateCouncilAppActor,
  councilCaseSha,
  summarizeCouncilIdentityEvidence
} from '../src/council-app-identities.mjs';
import {resolveCouncilAppIdentity,resolveReceiptAppIdentity} from '../src/council-app-bindings.mjs';
import {
  assessCouncil,
  councilMemberIdentity,
  memberCredentials,
  mintInstallationToken,
  runMemberActions
} from '../src/council-members.mjs';
import {proveMemberApp} from '../scripts/council-7app-proof.mjs';

const SHA='a'.repeat(40);
const WIRED_APPS={
  Builder:{appId:'5617789',installationId:'178695537',slug:'ultron-mw-builder'},
  Skeptic:{appId:'5617811',installationId:'178695603',slug:'ultron-mw-skeptic'},
  Steward:{appId:'5617817',installationId:'178695662',slug:'ultron-mw-steward'},
  Predictor:{appId:'5617820',installationId:'178695700',slug:'ultron-mw-predictor'},
  Generator:{appId:'5617824',installationId:'178695732',slug:'ultron-mw-generator'},
  Sentinel:{appId:'5617836',installationId:'178696019',slug:'ultron-mw-sentinel'},
  Companion:{appId:'5617839',installationId:'178696060',slug:'ultron-mw-companion'}
};

function makePem(){
  return generateKeyPairSync('rsa',{
    modulusLength:2048,
    privateKeyEncoding:{type:'pkcs8',format:'pem'},
    publicKeyEncoding:{type:'spki',format:'pem'}
  }).privateKey;
}

function buildFullEnv(){
  const env={};
  const pem=makePem();
  for(const role of COUNCIL_APP_ROLES){
    const upper=role.toUpperCase();
    env['COUNCIL_'+upper+'_APP_ID']=WIRED_APPS[role].appId;
    env['COUNCIL_'+upper+'_INSTALLATION_ID']=WIRED_APPS[role].installationId;
    env['COUNCIL_'+upper+'_APP_PRIVATE_KEY']=pem;
  }
  return env;
}

// 1. UNIQUE IDENTITY & CREDENTIAL ISOLATION TESTS
test('unique: all 7 Council Apps + Coordinator + Gate + Admin Operator have distinct IDs and logins',()=>{
  const appIds=new Set(Object.values(WIRED_APPS).map(a=>a.appId));
  const instIds=new Set(Object.values(WIRED_APPS).map(a=>a.installationId));
  const slugs=new Set(Object.values(WIRED_APPS).map(a=>a.slug));
  assert.equal(appIds.size,7);
  assert.equal(instIds.size,7);
  assert.equal(slugs.size,7);
  // Distinct from Coordinator (5633654), Council Gate (5765239), Admin Operator (5722472)
  for(const infraId of ['5633654','5765239','5722472']){
    assert.equal(appIds.has(infraId),false);
  }
  const ids=COUNCIL_APP_ROLES.map(councilMemberIdentity);
  assert.equal(new Set(ids.map(i=>i.credentialEnv.appId)).size,7);
  assert.equal(new Set(ids.map(i=>i.credentialEnv.installationId)).size,7);
  assert.equal(new Set(ids.map(i=>i.credentialEnv.privateKey)).size,7);
  assert.equal(new Set(ids.map(i=>i.botLogin)).size,7);
});

// 2. INTERNAL UNIT & WORKFLOW CONTRACT TESTS
test('internal: memberCredentials resolves all 7 roles and fails closed when incomplete',()=>{
  const env=buildFullEnv();
  for(const role of COUNCIL_APP_ROLES){
    const creds=memberCredentials(role,env);
    assert.equal(creds.appId,WIRED_APPS[role].appId);
    assert.equal(creds.installationId,WIRED_APPS[role].installationId);
    assert.match(creds.privateKey,/BEGIN PRIVATE KEY/);
    const missing={...env};
    delete missing['COUNCIL_'+role.toUpperCase()+'_APP_PRIVATE_KEY'];
    assert.equal(memberCredentials(role,missing),null);
  }
});

test('internal: resolveCouncilAppIdentity and resolveReceiptAppIdentity bind each wired App ID strictly to its role',()=>{
  for(const role of COUNCIL_APP_ROLES){
    const {appId,slug}=WIRED_APPS[role];
    const resolved=resolveCouncilAppIdentity({role,appId:Number(appId),appSlug:slug,expectedAppId:Number(appId)});
    assert.equal(resolved.botLogin,slug+'[bot]');
    assert.equal(resolved.kind,'council-member');
    const receipt=resolveReceiptAppIdentity({role,appId:Number(appId),appSlug:slug});
    assert.equal(receipt.appId,Number(appId));
    const otherRole=COUNCIL_APP_ROLES.find(r=>r!==role);
    assert.throws(()=>resolveCouncilAppIdentity({
      role:otherRole,appId:Number(appId),appSlug:slug,expectedAppId:Number(appId)
    }),/council-identity-mismatch/);
  }
});

test('internal: council-debate.yml wires all 21 COUNCIL_<ROLE>_* bindings in council-act and isolates per-role credentials in prove-members',()=>{
  const yml=readFileSync('.github/workflows/council-debate.yml','utf8');
  assert.match(yml,/member-identity-proof/);
  assert.match(yml,/prove-members:/);
  assert.match(yml,/node scripts\/council-7app-proof\.mjs/);
  assert.match(yml,/vars\[format\('COUNCIL_\{0\}_APP_ID', matrix\.role\)\]/);
  assert.match(yml,/vars\[format\('COUNCIL_\{0\}_INSTALLATION_ID', matrix\.role\)\]/);
  assert.match(yml,/secrets\[format\('COUNCIL_\{0\}_APP_PRIVATE_KEY', matrix\.role\)\]/);
  const proveMembersSection=yml.slice(yml.indexOf('  prove-members:'));
  assert.doesNotMatch(proveMembersSection,/secrets\.COUNCIL_BUILDER_APP_PRIVATE_KEY/);
  for(const role of COUNCIL_APP_ROLES){
    const upper=role.toUpperCase();
    assert.match(yml,new RegExp('vars\\.COUNCIL_'+upper+'_APP_ID'));
    assert.match(yml,new RegExp('vars\\.COUNCIL_'+upper+'_INSTALLATION_ID'));
    assert.match(yml,new RegExp('secrets\\.COUNCIL_'+upper+'_APP_PRIVATE_KEY'));
  }
  for(const m of yml.matchAll(/uses: (\S+)@(\S+)/g)){
    assert.match(m[2],/^[0-9a-f]{40}$/);
  }
});

// 3. EXTERNAL / TRANSPORT BOUNDARY TESTS (MOCKED GITHUB API)
test('external: proveMemberApp mints scoped token and verifies independent [bot] readback for all 7 Apps',async()=>{
  const env=buildFullEnv();
  for(const role of COUNCIL_APP_ROLES){
    const {appId,installationId,slug}=WIRED_APPS[role];
    const calls=[];
    const fetchImpl=async(url,init={})=>{
      calls.push({method:init.method||'GET',url});
      if(url===`https://api.github.com/app/installations/${installationId}/access_tokens`){
        return{ok:true,status:201,json:async()=>({
          token:`tok_${role}`,
          repositories:[{full_name:'michaeljwilliams0123/Ultron.MW'}]
        })};
      }
      if(url==='https://api.github.com/repos/michaeljwilliams0123/Ultron.MW/issues/599/comments'){
        return{ok:true,status:201,json:async()=>({id:900+Number(appId)})};
      }
      if(url===`https://api.github.com/repos/michaeljwilliams0123/Ultron.MW/issues/comments/${900+Number(appId)}`){
        const body=JSON.parse('{}');
        return{ok:true,status:200,json:async()=>({
          id:900+Number(appId),
          body:`**${role}** identity proof (council-identity-proof:${role.toLowerCase()}:0000000000000000)`,
          user:{login:`${slug}[bot]`,type:'Bot',id:Number(appId)},
          performed_via_github_app:{id:Number(appId),slug},
          html_url:`https://github.com/michaeljwilliams0123/Ultron.MW/issues/599#issuecomment-${900+Number(appId)}`,
          created_at:'2026-11-28T18:50:00Z'
        })};
      }
      throw Error('unexpected url: '+url);
    };
    // Note: marker in proveIdentity uses sha256(runUrl+sha).slice(0,16), so capture POST body
    let postedBody='';
    const wrappedFetch=async(url,init={})=>{
      if(init.method==='POST'&&url.endsWith('/comments')){
        postedBody=JSON.parse(init.body).body;
      }
      const res=await fetchImpl(url,init);
      if(url.includes('/issues/comments/')){
        const orig=await res.json();
        return{ok:true,status:200,json:async()=>({...orig,body:postedBody})};
      }
      return res;
    };
    const result=await proveMemberApp({
      role,issueNumber:599,runUrl:'https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/1',
      sha:SHA,env,fetchImpl:wrappedFetch
    });
    assert.equal(result.authenticated,true);
    assert.equal(result.evidence.appSlug,slug);
    assert.equal(result.evidence.appId,Number(appId));
    assert.equal(calls.length,3);
  }
});

test('external: proveMemberApp rejects impersonation by github-actions[bot] or wrong App ID',async()=>{
  const env=buildFullEnv();
  const fetchImpl=async(url,init={})=>{
    if(url.endsWith('/access_tokens')){
      return{ok:true,status:201,json:async()=>({token:'tok',repositories:[{full_name:'michaeljwilliams0123/Ultron.MW'}]})};
    }
    if(init.method==='POST'&&url.endsWith('/comments'))return{ok:true,status:201,json:async()=>({id:42})};
    return{ok:true,status:200,json:async()=>({
      id:42,body:'<!-- forged -->',
      user:{login:'github-actions[bot]',type:'Bot',id:1},
      performed_via_github_app:null,
      html_url:'https://github.com/michaeljwilliams0123/Ultron.MW/issues/599#issuecomment-42'
    })};
  };
  await assert.rejects(
    proveMemberApp({role:'Builder',issueNumber:599,runUrl:'u',sha:SHA,env,fetchImpl}),
    /council-member-proof-unauthenticated:Builder/
  );
});

// 4. COLLABORATIVE MULTI-AGENT EXECUTION TESTS
test('collaborative: all 7 independent [bot] identities collaborate on one shared caseSha without collision',async()=>{
  const env=buildFullEnv();
  const caseSha=councilCaseSha({itemNumber:599,isPr:false,sourceSha:SHA});
  const assessments=assessCouncil({
    title:'Verify 7-App Council collaboration',
    body:'Must add tests. Expected: 7 independent bot identities collaborate.',
    isPr:false,itemNumber:599,sourceSha:SHA,flags:{},ownerMode:true,governorPositions:[]
  });
  assert.equal(assessments.length,7);
  const actors=[];
  const memberReports=[];
  const receipts=[];
  for(const assessment of assessments){
    const role=assessment.identity.role;
    const {appId,installationId,slug}=WIRED_APPS[role];
    const credentials=memberCredentials(role,env);
    const probe=async()=>({
      source:'github-installations-api',
      app_id:Number(appId),
      id:Number(installationId),
      app_slug:slug,
      suspended_at:null,
      repositories:['michaeljwilliams0123/Ultron.MW'],
      permissions:{metadata:'read',issues:'write',pull_requests:'write',checks:'write',contents:'write',actions:'write',workflows:'write',statuses:'write',administration:'write',deployments:'write',environments:'write',secrets:'write'}
    });
    const actor=await authenticateCouncilAppActor({
      role,sourceSha:SHA,installationToken:'x'.repeat(20),
      expectedAppId:Number(appId),githubProbe:probe
    });
    assert.equal(actor.botLogin,`${slug}[bot]`);
    actors.push(actor);
    const actions=await runMemberActions({
      role,sourceSha:SHA,token:'x'.repeat(20),assessment,
      target:{number:599,isPr:false,caseSha},credentials,
      fetchImpl:async(url,init={})=>{
        if(url.endsWith('/installation/repositories')){
          return{ok:true,status:200,json:async()=>({repositories:[{full_name:'michaeljwilliams0123/Ultron.MW'}]})};
        }
        if(url.endsWith('/repos/michaeljwilliams0123/Ultron.MW/installation')){
          return{ok:true,status:200,json:async()=>({
            app_id:Number(appId),id:Number(installationId),app_slug:slug,suspended_at:null,
            permissions:{metadata:'read',issues:'write',pull_requests:'write',checks:'write',contents:'write',actions:'write',workflows:'write',statuses:'write',administration:'write',deployments:'write',environments:'write',secrets:'write'}
          })};
        }
        if(url.endsWith('/issues/599'))return{ok:true,status:200,json:async()=>({state:'open'})};
        if(init.method==='POST'&&url.endsWith('/comments')){
          const body=JSON.parse(init.body).body;
          return{ok:true,status:201,json:async()=>({
            id:7000+Number(appId),body,
            user:{login:`${slug}[bot]`,type:'Bot',id:Number(appId)},
            performed_via_github_app:{id:Number(appId),slug},
            html_url:`https://github.com/michaeljwilliams0123/Ultron.MW/issues/599#issuecomment-${7000+Number(appId)}`,
            created_at:'2026-11-28T18:50:00Z'
          })};
        }
        return{ok:true,status:200,json:async()=>({state:'open',labels:[]})};
      }
    });
    memberReports.push({role,actions});
    for(const a of actions){
      if(a.receipt)receipts.push(a.receipt);
    }
  }
  assert.equal(new Set(actors.map(a=>a.appId)).size,7);
  assert.equal(new Set(actors.map(a=>a.botLogin)).size,7);
  assert.equal(memberReports.length,7);
  assert.ok(receipts.length>=1);
  const summary=summarizeCouncilIdentityEvidence(receipts,{caseSha,sourceSha:SHA});
  assert.ok(summary&&typeof summary==='object');
  assert.ok(receipts.every(r=>r.appId!==5633654));
});

test('internal: council-act.mjs falls back to env memberCredentials only when Hatchable exchange fails and all roles are provisioned',()=>{
  const src=readFileSync('scripts/council-act.mjs','utf8');
  assert.match(src,/hatchableOk/);
  assert.match(src,/allEnvReady/);
  assert.match(src,/github-actions-env-fallback/);
  assert.match(src,/if\(!hatchableOk&&!allEnvReady\)/);
});
