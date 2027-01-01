import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {verifyCouncilExecutionReceipt} from '../src/council-app-identities.mjs';
import {COUNCIL_APP_ROLES,authenticateCouncilAppActor,decideCouncilAction}
  from '../src/council-app-identities.mjs';
import {councilMemberIdentity,assessCouncil,memberCredentials,appJwt,
  executeMemberAction,probeCouncilEffect,mintInstallationToken,verifyCouncilActionTarget,memberIdentityState,COUNCIL_ABILITIES,memberAbilityAdmission, assessAsMember} from '../src/council-members.mjs';

const SHA='a'.repeat(40);
const ctx=over=>({title:'Fix login',body:'Must add a test. Expected: login works. acceptance below.',
  isPr:false,itemNumber:7,sourceSha:SHA,flags:{},ownerMode:true,governorPositions:[],...over});

test('each member has a distinct identity, credentials and memory namespace',()=>{
  const ids=COUNCIL_APP_ROLES.map(councilMemberIdentity);
  for(const key of ['appSlug','botLogin','memoryNamespace','roleId'])
    assert.equal(new Set(ids.map(i=>i[key])).size,7);
  assert.equal(new Set(ids.map(i=>i.credentialEnv.privateKey)).size,7);
});
test('brains reason differently and each proposes actions',()=>{
  const out=assessCouncil(ctx({flags:{infra:true,multiFile:true}}));
  assert.equal(out.length,7);
  assert.equal(new Set(out.map(m=>m.headline)).size>=6,true);
  assert.ok(out.every(m=>m.reasons.length&&m.mandate));
  assert.ok(out.find(m=>m.identity.role==='Sentinel').actions.some(a=>a.op==='actions.dispatch'));
  assert.ok(out.find(m=>m.identity.role==='Generator').actions.some(a=>a.op==='issue.create'));
});
test('security language makes the guarding brains hold',()=>{
  const out=assessCouncil(ctx({flags:{security:true}}));
  for(const r of ['Skeptic','Steward','Companion'])
    assert.equal(out.find(m=>m.identity.role===r).verdict,'hold');
});
test('missing credentials are null; JWT is RS256 shaped',()=>{
  assert.equal(memberCredentials('Builder',{}),null);
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,
    privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
  assert.equal(appJwt({appId:1,privateKey}).split('.').length,3);
});
test('installation tokens are discovered from the App and scoped to Ultron.MW',async()=>{
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,
    privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
  const calls=[];
  const fetchImpl=async(url,init={})=>{
    calls.push({url,init});
    if(url.endsWith('/repos/'+ 'michaeljwilliams0123/Ultron.MW/installation'))
      return{ok:true,status:200,json:async()=>({id:123,app_id:7})};
    return{ok:true,status:201,json:async()=>({token:'installation-token',
      repositories:[{full_name:'michaeljwilliams0123/Ultron.MW'}]})};
  };
  assert.equal(await mintInstallationToken({appId:7,privateKey},fetchImpl),'installation-token');
  assert.equal(calls.length,2);
  assert.equal(JSON.parse(calls[1].init.body).repositories[0],'Ultron.MW');
  assert.equal(calls[1].url,'https://api.github.com/app/installations/123/access_tokens');
  await assert.rejects(mintInstallationToken({appId:7,privateKey},async url=>
    url.includes('/repos/')?{ok:true,json:async()=>({id:123,app_id:7})}:
      {ok:true,json:async()=>({token:'bad',repositories:[{full_name:'other/repo'}]})}),
  /not-scoped-to-ultron-mw/);
});
test('action target stays open, matches its issue/PR kind and exact PR head',async()=>{
  const fetchImpl=async url=>{
    if(url.endsWith('/issues/7'))return{ok:true,status:200,json:async()=>({state:'open'})};
    return{ok:true,status:200,json:async()=>({head:{sha:SHA}})};
  };
  await verifyCouncilActionTarget('token',{number:7,isPr:false,sourceSha:SHA},fetchImpl);
  await assert.rejects(verifyCouncilActionTarget('token',{number:7,isPr:false,sourceSha:SHA},
    async()=>({ok:true,status:200,json:async()=>({state:'closed'})})),/council-target-changed/);
  await assert.rejects(verifyCouncilActionTarget('token',{number:7,isPr:true,sourceSha:SHA},
    async url=>url.endsWith('/issues/7')
      ?{ok:true,status:200,json:async()=>({state:'open',pull_request:{}})}
      :{ok:true,status:200,json:async()=>({head:{sha:'b'.repeat(40)}})}),/council-pr-head-changed/);
});
test('owner-equivalent members get every owner action; others stay bounded',async()=>{
  const probe=role=>async()=>({source:'github-installations-api',app_id:1,id:2,
    app_slug:'ultron-mw-'+role.toLowerCase(),suspended_at:null,
    repositories:['michaeljwilliams0123/Ultron.MW'],
    permissions:{metadata:'read',administration:'write',actions:'write',contents:'write',
      workflows:'write',issues:'write',pull_requests:'write',checks:'write',statuses:'write',deployments:'write',environments:'write',secrets:'write'}});
  for(const role of COUNCIL_APP_ROLES){
    const actor=await authenticateCouncilAppActor({role,sourceSha:SHA,
      installationToken:'x'.repeat(20),expectedAppId:1,
      githubProbe:probe(role),profile:'owner-equivalent'});
    const base={baseSha:SHA,maxPaidCents:0,attempt:1,prAuthor:'someone',path:'src/admin.mjs'};
    for(const operation of ['pr.merge','issue.close','review.approve','file.write'])
      assert.equal(decideCouncilAction(actor,{...base,operation,branch:'feature/x'}).allowed,true,role+operation);
    assert.equal(decideCouncilAction(actor,{...base,operation:'review.approve',
      prAuthor:'ultron-mw-'+role.toLowerCase()+'[bot]'}).reason,'self-review-denied');
  }
});
test('owner-admin adds privileged operations but keeps self-review and paid work denied',async()=>{
  const actor=await authenticateCouncilAppActor({role:'Companion',sourceSha:SHA,
    installationToken:'x'.repeat(20),profile:'owner-equivalent',expectedAppId:1,
    githubProbe:async()=>({source:'github-installations-api',app_id:1,id:2,
      app_slug:'ultron-mw-companion',repositories:['michaeljwilliams0123/Ultron.MW'],
      permissions:{metadata:'read',administration:'write',actions:'write',contents:'write',
        workflows:'write',issues:'write',pull_requests:'write',checks:'write',statuses:'write',
        deployments:'write',environments:'write',secrets:'write'}})});
  const base={baseSha:SHA,maxPaidCents:0,attempt:1,prAuthor:'someone'};
  assert.equal(memberAbilityAdmission('Companion','pr.merge').allowed,false);
  assert.equal(memberAbilityAdmission('Companion','pr.merge','owner-equivalent').mode,'owner-admin');
  assert.equal(decideCouncilAction(actor,{...base,operation:'protected-main.update',
    branch:'main',path:'src/admin.mjs'}).allowed,true);
  assert.equal(decideCouncilAction(actor,{...base,operation:'workflow.update',
    branch:'main',path:'.github/workflows/verify.yml'}).allowed,true);
  assert.equal(decideCouncilAction(actor,{...base,operation:'secret.put'}).allowed,true);
  assert.equal(decideCouncilAction(actor,{...base,operation:'deployment.create'}).allowed,true);
  assert.equal(decideCouncilAction(actor,{...base,operation:'review.approve',
    prAuthor:'ultron-mw-companion[bot]'}).reason,'self-review-denied');
  assert.equal(decideCouncilAction(actor,{...base,maxPaidCents:1,
    operation:'deployment.create'}).reason,'scoped-plan-not-verified');
});
test('owner-admin secret, deployment and repository writes stay structured',async()=>{
  const actor=await authenticateCouncilAppActor({role:'Companion',sourceSha:SHA,
    installationToken:'x'.repeat(20),profile:'owner-equivalent',expectedAppId:1,
    githubProbe:async()=>({source:'github-installations-api',app_id:1,id:2,
      app_slug:'ultron-mw-companion',repositories:['michaeljwilliams0123/Ultron.MW'],
      permissions:{metadata:'read',administration:'write',actions:'write',contents:'write',
        workflows:'write',issues:'write',pull_requests:'write',checks:'write',statuses:'write',
        deployments:'write',environments:'write',secrets:'write'}})});
  const calls=[];
  const fetchImpl=async(url,init={})=>{
    calls.push({url,method:init.method,body:init.body?JSON.parse(init.body):undefined});
    return{ok:true,status:204,json:async()=>({})};
  };
  assert.equal((await executeMemberAction(actor,'tok',{op:'secret.put',name:'DEPLOY_TOKEN',
    encryptedValue:'A'.repeat(32),keyId:'123'},{number:1},{fetchImpl})).reason,'secret-effect-verification-unavailable');
  assert.equal((await executeMemberAction(actor,'tok',{op:'deployment.create',ref:'main',
    environment:'production'},{number:1},{fetchImpl})).reason,'deployment-source-unverified');
  assert.equal((await executeMemberAction(actor,'tok',{op:'deployment.create',ref:SHA,
    environment:'production'},{number:1},{fetchImpl})).reason,'deployment-release-proof-unavailable');
  assert.equal(calls.length,0,'unverified privileged actions must not reach GitHub');
  assert.equal((await executeMemberAction(actor,'tok',{op:'repo.settings.update',
    settings:{allow_auto_merge:true,visibility:'public'}},{number:1},{fetchImpl})).status,'done');
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].body,{allow_auto_merge:true});
  await assert.rejects(()=>executeMemberAction(actor,'tok',{op:'secret.put',name:'DEPLOY_TOKEN',
    encryptedValue:'plaintext',keyId:'123'},{number:1},{fetchImpl}),
    /council-secret-ciphertext-invalid/);
});
test('computer.* actions drive the injected cloud browser/desktop and report when unconfigured',async()=>{
  const actor=await authenticateCouncilAppActor({role:'Builder',sourceSha:SHA,
    installationToken:'x'.repeat(20),profile:'owner-equivalent',expectedAppId:1,
    githubProbe:async()=>({source:'github-installations-api',app_id:1,id:2,app_slug:'ultron-mw-builder',
      repositories:['michaeljwilliams0123/Ultron.MW'],
      permissions:{metadata:'read',administration:'write',actions:'write',contents:'write',
        workflows:'write',issues:'write',pull_requests:'write',checks:'write',statuses:'write',deployments:'write',environments:'write',secrets:'write'}})});
  const log=[];
  const deps={browser:{signIn:async u=>(log.push('signIn '+u),{page:'P'}),goto:async u=>'P',
      act:async(p,s)=>(log.push(s.action),{ok:1})},
    desktop:{click:async(x,y)=>(log.push('click '+x+','+y),{ok:1})}};
  const b=await executeMemberAction(actor,'t',{op:'computer.browser',url:'https://any.site',signIn:true,
    steps:[{action:'click',selector:'#go'}]},{number:1},{deps});
  assert.equal(b.status,'done');
  const d=await executeMemberAction(actor,'t',{op:'computer.desktop',steps:[{verb:'click',args:[5,6]}]},{number:1},{deps});
  assert.equal(d.status,'done');
  assert.deepEqual(log,['signIn https://any.site','click','click 5,6']);
  assert.equal((await executeMemberAction(actor,'t',{op:'computer.browser',url:'https://x'},{number:1})).status,'unconfigured');
});
test('executeMemberAction calls GitHub as the member and denies without policy',async()=>{
  const calls=[];
  const fetchImpl=async(url,init)=>{calls.push([init.method,url,init.headers.authorization]);
    return{ok:true,status:200,json:async()=>({})};};
  const actor=await authenticateCouncilAppActor({role:'Skeptic',sourceSha:SHA,
    installationToken:'x'.repeat(20),profile:'engineering-autonomy',expectedAppId:1,
    githubProbe:async()=>({source:'github-installations-api',app_id:1,id:2,app_slug:'ultron-mw-skeptic',
      repositories:['michaeljwilliams0123/Ultron.MW'],
      permissions:{metadata:'read',administration:'write',actions:'write',contents:'write',
        workflows:'write',issues:'write',pull_requests:'write',checks:'write',statuses:'write',deployments:'write',environments:'write',secrets:'write'}})});
  const r=await executeMemberAction(actor,'tok',{op:'issue.comment',why:'hi'},{number:3},{fetchImpl});
  assert.equal(r.status,'done');
  assert.match(calls[0][1],/issues\/3\/comments$/);
  assert.equal(calls[0][2],'Bearer tok');
  const bad=await executeMemberAction(actor,'tok',{op:'pr.nuke'},{number:3},{fetchImpl});
  assert.equal(bad.status,'denied');
  const before=calls.length;
  for(const op of ['pr.merge','actions.dispatch','issue.label']){
    const denied=await executeMemberAction(actor,'tok',{op,why:'overreach'},
      {number:3,prAuthor:'someone'},{fetchImpl});
    assert.equal(denied.status,'denied');
    assert.equal(denied.reason,'role-operation-not-declared');
  }
  assert.equal(calls.length,before,'denied actions must not reach GitHub');
});

test('docs-only change gets fitting rationales and no CI/deploy alarm',()=>{
  const out=assessCouncil(ctx({title:'docs: review',body:'Adds docs/REVIEW.md. Expected: doc merges. Mentions CI results.',isPr:true,flags:{infra:false}}));
  const sentinel=out.find(m=>m.identity.role==='Sentinel');
  assert.ok(!sentinel.reasons.join(' ').includes('Touches CI/deploy'));
  assert.ok(!sentinel.actions.some(a=>a.op==='actions.dispatch'));
  assert.ok(out.find(m=>m.identity.role==='Steward').actions[0].labels.includes('council-screened'));
});
test('identity state is honest: independent only with own credentials',()=>{
  assert.equal(memberIdentityState('Builder',{}).independent,false);
  assert.equal(memberIdentityState('Builder',{}).postedAs,'github-actions[bot]');
  const env={COUNCIL_BUILDER_APP_ID:'1',COUNCIL_BUILDER_INSTALLATION_ID:'2',COUNCIL_BUILDER_APP_PRIVATE_KEY:'k'};
  const state=memberIdentityState('Builder',env);
  assert.equal(state.configured,true);
  assert.equal(state.independent,false);
  assert.equal(state.mode,'credentials-configured-unverified');
  assert.equal(state.postedAs,'github-actions[bot]');
});
test('abilities declared per member and external ops are plan-only',async()=>{
  for(const r of COUNCIL_APP_ROLES)assert.ok(COUNCIL_ABILITIES[r].internal.length);
  const actor={role:'Sentinel',sourceSha:SHA};
  const out=await executeMemberAction(actor,'t',{op:'mahoraga.repo.inspect',why:'x'},{number:1},{fetchImpl:async()=>{throw Error('no network')}});
  assert.ok(['planned','denied'].includes(out.status));
});

test('every proposed Council action is role-admitted and abilities stay immutable',()=>{
  for(const member of assessCouncil(ctx({isPr:true,flags:{infra:true,multiFile:true}}))){
    for(const action of member.actions)
      assert.equal(memberAbilityAdmission(member.identity.role,action.op).allowed,true,
        member.identity.role+':'+action.op);
  }
  for(const role of COUNCIL_APP_ROLES){
    const ability=COUNCIL_ABILITIES[role];
    assert.ok(Object.isFrozen(ability.internal));
    assert.ok(Object.isFrozen(ability.external));
    assert.equal(memberAbilityAdmission(role,'pr.merge').allowed,false);
  }
  assert.equal(memberAbilityAdmission('Unknown','issue.comment').allowed,false);
  assert.equal(memberAbilityAdmission('Sentinel','mahoraga.repo.inspect').mode,'planned-external');
  assert.equal(memberAbilityAdmission('Builder','branch.update').allowed,true);
  assert.equal(memberAbilityAdmission('Builder','pr.create').allowed,true);
  assert.equal(memberAbilityAdmission('Generator','branch.update').allowed,true);
  assert.equal(memberAbilityAdmission('Generator','pr.create').allowed,true);
  assert.equal(memberAbilityAdmission('Steward','review.request-changes').allowed,true);
  assert.equal(memberAbilityAdmission('Builder','file.write').allowed,false,
    'unbounded file writes remain excluded');
});

test('Builder specialties update only its bounded branch and open a draft PR',async()=>{
  const actor=await authenticateCouncilAppActor({role:'Builder',sourceSha:SHA,
    installationToken:'x'.repeat(20),profile:'engineering-autonomy',expectedAppId:1,
    githubProbe:async()=>({source:'github-installations-api',app_id:1,id:2,app_slug:'ultron-mw-builder',
      repositories:['michaeljwilliams0123/Ultron.MW'],
      permissions:{metadata:'read',contents:'write',issues:'write',pull_requests:'write',
        checks:'read',actions:'read'}})});
  const calls=[];
  const fetchImpl=async(url,init={})=>{
    const body=init.body?JSON.parse(init.body):undefined;
    calls.push({url,method:init.method,body});
    if(url.includes('/git/ref/heads/'))return{ok:true,status:200,json:async()=>({object:{sha:'1'.repeat(40)}})};
    if(url.includes('/git/commits/')&&init.method==='GET')return{ok:true,status:200,json:async()=>({tree:{sha:'2'.repeat(40)}})};
    if(url.endsWith('/git/blobs'))return{ok:true,status:201,json:async()=>({sha:'3'.repeat(40)})};
    if(url.endsWith('/git/trees'))return{ok:true,status:201,json:async()=>({sha:'4'.repeat(40)})};
    if(url.endsWith('/git/commits'))return{ok:true,status:201,json:async()=>({sha:'5'.repeat(40)})};
    if(url.includes('/git/refs/heads/'))return{ok:true,status:200,json:async()=>({})};
    if(url.endsWith('/pulls'))return{ok:true,status:201,json:async()=>({number:31,id:99,
      user:{login:'ultron-mw-builder[bot]',type:'Bot'},
      performed_via_github_app:{id:1,slug:'ultron-mw-builder'}})};
    throw Error('unexpected '+init.method+' '+url);
  };
  const branch='ultron/council-builder-safe-fix';
  const updated=await executeMemberAction(actor,'tok',{op:'branch.update',branch,
    path:'src/safe-fix.mjs',content:'export const safe=true;\n',message:'Add safe fix'},
    {number:1},{fetchImpl});
  assert.equal(updated.status,'done');
  const commitCall=calls.find(x=>x.url.endsWith('/git/commits')&&x.method==='POST');
  assert.deepEqual(commitCall.body.parents,['1'.repeat(40)]);
  assert.equal(calls.find(x=>x.url.endsWith('/git/trees')).body.tree[0].path,'src/safe-fix.mjs');
  const pr=await executeMemberAction(actor,'tok',{op:'pr.create',branch,title:'Safe fix',why:'Bounded proposal'},
    {number:1},{fetchImpl});
  assert.equal(pr.status,'done');
  const prCall=calls.find(x=>x.url.endsWith('/pulls'));
  assert.equal(prCall.body.draft,true);
  assert.equal(prCall.body.base,'main');
  assert.equal(prCall.body.head,branch);
  const denied=await executeMemberAction(actor,'tok',{op:'branch.update',branch:'main',
    path:'.github/workflows/verify.yml',content:'bad'}, {number:1},{fetchImpl});
  assert.equal(denied.status,'denied');
});

test('executeMemberAction mints a receipt only from a bot-authored GitHub response',async()=>{
  const actor=await authenticateCouncilAppActor({role:'Skeptic',sourceSha:SHA,
    installationToken:'x'.repeat(20),profile:'owner-equivalent',expectedAppId:1,
    githubProbe:async()=>({source:'github-installations-api',app_id:1,id:2,app_slug:'ultron-mw-skeptic',
      repositories:['michaeljwilliams0123/Ultron.MW'],
      permissions:{metadata:'read',administration:'write',actions:'write',contents:'write',
        workflows:'write',issues:'write',pull_requests:'write',checks:'write',statuses:'write',deployments:'write',environments:'write',secrets:'write'}})});
  const caseSha='d'.repeat(64);
  const mk=login=>async()=>({ok:true,status:200,json:async()=>({id:9,user:{login,type:'Bot'},
    performed_via_github_app:{id:1,slug:'ultron-mw-skeptic'}})});
  const good=await executeMemberAction(actor,'tok',{op:'issue.comment',why:'hi'},{number:3,caseSha},{fetchImpl:mk('ultron-mw-skeptic[bot]')});
  assert.equal(good.status,'done');
  assert.equal(verifyCouncilExecutionReceipt(good.receipt),true);
  const forged=await executeMemberAction(actor,'tok',{op:'issue.comment',why:'hi'},{number:3,caseSha},{fetchImpl:mk('github-actions[bot]')});
  assert.equal(forged.status,'done');
  assert.equal(forged.receipt,undefined);
  assert.match(forged.receiptError,/authorship-unproven/);
});

test('comment writes carry an execution marker that readback finds, minting a receipt',async()=>{
  const actor=await authenticateCouncilAppActor({role:'Builder',sourceSha:SHA,
    installationToken:'x'.repeat(20),profile:'owner-equivalent',expectedAppId:1,
    githubProbe:async()=>({source:'github-installations-api',app_id:1,id:2,app_slug:'ultron-mw-builder',
      repositories:['michaeljwilliams0123/Ultron.MW'],
      permissions:{metadata:'read',administration:'write',actions:'write',contents:'write',
        workflows:'write',issues:'write',pull_requests:'write',checks:'write',statuses:'write',deployments:'write',environments:'write',secrets:'write'}})});
  const caseSha='d'.repeat(64),executionKey='e'.repeat(64);
  const store=[];
  const fetchImpl=async(url,init={})=>{
    if(init.method==='POST'){
      const c={id:40+store.length,body:JSON.parse(init.body).body,user:{login:'ultron-mw-builder[bot]',type:'Bot'},
        performed_via_github_app:{id:1,slug:'ultron-mw-builder'}};
      store.push(c);return{ok:true,status:201,json:async()=>c};
    }
    return{ok:true,status:200,json:async()=>store};
  };
  const target={number:3,caseSha,executionKey};
  assert.equal(await probeCouncilEffect(actor,'tok',{op:'pr.comment',number:3,executionKey,caseSha},fetchImpl),null);
  await executeMemberAction(actor,'tok',{op:'pr.comment',why:'hi'},target,{fetchImpl});
  assert.match(store[0].body,/<!-- council-exec:e{64} -->/);
  const found=await probeCouncilEffect(actor,'tok',{op:'pr.comment',number:3,executionKey,caseSha},fetchImpl);
  assert.equal(verifyCouncilExecutionReceipt(found.receipt),true);
  assert.equal(found.receipt.effect.author,'ultron-mw-builder[bot]');
  store[0].user.login='github-actions[bot]';
  const unattributed=await probeCouncilEffect(actor,'tok',{op:'pr.comment',number:3,executionKey,caseSha},fetchImpl);
  assert.equal(unattributed.receipt,undefined);
  assert.equal(unattributed.executor,'github-actions[bot]');
  assert.equal(await probeCouncilEffect(actor,'tok',{op:'issue.label',number:3,executionKey,caseSha},fetchImpl),null);
});


test('verified exact-head CI never lifts a security hold for any role (Skeptic H1)',()=>{
 const evidence={
  schema:'ultron.council-exact-head-evidence.v1',verified:true,
  sourceSha:SHA,prNumber:397,repositoryId:1424939667,providerAppId:15368,
  checks:['test','fixed-comparison','reef-runtime-probe','attested-receipt'],
  baseUpToDate:true
 };
 const out=assessCouncil(ctx({
  title:'Security workflow acceptance tests',body:'Test credential denial and safe owner override',
  itemNumber:397,isPr:true,ownerMode:true,flags:{security:true,multiFile:true,infra:true},
  reviewEvidence:evidence
 }));
 for(const role of ['Builder','Predictor','Sentinel','Companion','Skeptic','Steward'])
  assert.equal(out.find(m=>m.identity.role===role).verdict,'hold',
   role+' must keep the security HOLD despite green CI');
 assert.ok(out.find(m=>m.identity.role==='Sentinel').reasons.some(r=>/advisory only/.test(r)));
});
test('stale or unverified CI evidence cannot soften any security-language hold',()=>{
 for(const evidence of [
  undefined,
  {schema:'ultron.council-exact-head-evidence.v1',verified:false,sourceSha:SHA},
  {schema:'ultron.council-exact-head-evidence.v1',verified:true,
   sourceSha:'b'.repeat(40),prNumber:397,repositoryId:1424939667,providerAppId:15368,
   checks:['test','fixed-comparison','reef-runtime-probe','attested-receipt'],baseUpToDate:true},
  {schema:'ultron.council-exact-head-evidence.v1',verified:true,
   sourceSha:SHA,prNumber:397,repositoryId:1424939667,providerAppId:15368,
   checks:['test'],baseUpToDate:true}
 ]){
  const out=assessCouncil(ctx({title:'Security workflow tests',
   body:'Fix token validation and verify negative cases',itemNumber:397,isPr:true,
   ownerMode:true,flags:{security:true,multiFile:true,infra:true},reviewEvidence:evidence}));
  for(const role of ['Builder','Predictor','Sentinel','Companion','Skeptic','Steward'])
   assert.equal(out.find(m=>m.identity.role===role).verdict,'hold',
    role+' must reject unverified evidence');
 }
});

test('Skeptic COMMENT action writes a real PR review and readback resolves the exact marker',async()=>{
 const actor=await authenticateCouncilAppActor({role:'Skeptic',sourceSha:SHA,
  installationToken:'x'.repeat(20),profile:'owner-equivalent',expectedAppId:1,
  githubProbe:async()=>({source:'github-installations-api',app_id:1,id:2,
   app_slug:'ultron-mw-skeptic',repositories:['michaeljwilliams0123/Ultron.MW'],
   permissions:{metadata:'read',administration:'write',actions:'write',contents:'write',
    workflows:'write',issues:'write',pull_requests:'write',checks:'write',statuses:'write',deployments:'write',environments:'write',secrets:'write'}})});
 const caseSha='d'.repeat(64),executionKey='e'.repeat(64),reviews=[],calls=[];
 const fetchImpl=async(url,init={})=>{
  calls.push({url,method:init.method,body:init.body});
  if(init.method==='POST'){
   const review={id:456,body:JSON.parse(init.body).body,
    user:{login:'ultron-mw-skeptic[bot]',type:'Bot'},
    performed_via_github_app:{id:1,slug:'ultron-mw-skeptic'}};
   reviews.push(review);return{ok:true,status:201,json:async()=>review};
  }
  return{ok:true,status:200,json:async()=>reviews};
 };
 const target={number:9,caseSha,executionKey};
 const result=await executeMemberAction(actor,'tok',{op:'review.comment',why:'Verify replay denial'},
   target,{fetchImpl});
 assert.equal(result.status,'done');
 assert.equal(calls[0].url.endsWith('/pulls/9/reviews'),true);
 assert.equal(JSON.parse(calls[0].body).event,'COMMENT');
 const found=await probeCouncilEffect(actor,'tok',
  {op:'review.comment',number:9,executionKey,caseSha},fetchImpl);
 assert.equal(calls[1].url.includes('/pulls/9/reviews?'),true);
 assert.equal(found?.receipt?.effect?.author,'ultron-mw-skeptic[bot]');
});

test('mintInstallationToken always requests explicit least-privilege permissions and rejects unscoped or escalated grants',async()=>{
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const bodies=[];
  const fetchImpl=async(url,init={})=>{
    if(url.includes('/repos/'))return{ok:true,status:200,json:async()=>({id:123,app_id:7})};
    bodies.push(JSON.parse(init.body));
    return{ok:true,status:201,json:async()=>({token:'scoped-tok',repositories:[{full_name:'michaeljwilliams0123/Ultron.MW'}],permissions:bodies.at(-1).permissions})};
  };
  await mintInstallationToken({appId:7,privateKey},fetchImpl);
  assert.deepEqual(bodies[0].permissions,{metadata:'read'});
  await mintInstallationToken({appId:7,privateKey},fetchImpl,{permissions:{metadata:'read',issues:'write'}});
  assert.deepEqual(bodies[1].permissions,{metadata:'read',issues:'write'});
  await assert.rejects(mintInstallationToken({appId:7,privateKey},fetchImpl,{permissions:{}}),/council-token-permissions-invalid/);
  await assert.rejects(mintInstallationToken({appId:7,privateKey},fetchImpl,{permissions:{administration:'write'}}),/council-token-permissions-invalid/);
  await assert.rejects(mintInstallationToken({appId:7,privateKey},async url=>
    url.includes('/repos/')?{ok:true,json:async()=>({id:123,app_id:7})}:
      {ok:true,json:async()=>({token:'escalated',repositories:[{full_name:'michaeljwilliams0123/Ultron.MW'}],permissions:{metadata:'read',administration:'write'}})}),
  /council-token-permissions-escalated/);
});

test('Skeptic treats complete docs-only changed-file inventory as docsOnly even without literal doc keywords (#944)', () => {
  const prContext = {
    upstreamInventoryComplete: true,
    filesObserved: 1,
    observedFiles: [{ path: 'README.md', status: 'modified', tag: 'docs' }]
  };
  const skeptic = assessAsMember('Skeptic', {
    title: 'Rewrite the README as a guide to using and developing Ultron',
    body: 'Clearer onboarding guide.',
    isPr: true,
    itemNumber: 943,
    flags: { security: false, multiFile: false },
    governorPosition: { conclusion: 'proceed', confidence: 0.85, unknowns: [] },
    prContext
  });
  assert.equal(skeptic.verdict, 'proceed');
  assert.ok(skeptic.reasons.some(r => r.includes('Docs-only')));

  // Fail closed when any non-doc file is present in inventory
  const mixed = assessAsMember('Skeptic', {
    title: 'Rewrite the README',
    body: 'Docs update plus helper tweak.',
    isPr: true,
    itemNumber: 943,
    flags: { security: false, multiFile: true },
    governorPosition: { conclusion: 'proceed', confidence: 0.85, unknowns: [] },
    prContext: {
      upstreamInventoryComplete: true,
      filesObserved: 2,
      observedFiles: [
        { path: 'README.md', status: 'modified', tag: 'docs' },
        { path: 'src/helper.mjs', status: 'modified', tag: 'source' }
      ]
    }
  });
  assert.equal(mixed.verdict, 'hold');
});
