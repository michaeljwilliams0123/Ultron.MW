/** Per-member identity + brain for the seven Ultron Council members.
 * Identity: its own GitHub App (slug, bot login, credential env names, memory
 * namespace). Brain: its own mandate and rule set that turns the same case
 * into a distinct verdict, plain-language reasons and concrete actions.
 * Admission: GitHub App identity/profile AND a role-specific executable action surface.
 */
import {createSign} from 'node:crypto';
import {executionKey} from './council-execution-ledger.mjs';
import {COUNCIL_REQUIRED_CHECKS} from './council-check-attempts.mjs';
import {runLedgeredAction} from './council-ledger-client.mjs';
import {COUNCIL_APP_ROLES,OWNER_EQUIVALENT_OPS,authenticateCouncilAppActor,
  decideCouncilAction,issueCouncilExecutionReceipt} from './council-app-identities.mjs';
import {councilAppBindingBlueprints} from './council-app-bindings.mjs';

const REPO='michaeljwilliams0123/Ultron.MW';
const slugify=s=>String(s).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40)||'item';

export function councilMemberIdentity(role){
  if(!COUNCIL_APP_ROLES.includes(role))throw Error('council-role-invalid');
  const upper=role.toUpperCase();
  const primary=councilAppBindingBlueprints(role)[0];
  return Object.freeze({
    role,roleId:'ultron-'+role.toLowerCase(),
    appSlug:primary.appSlug,
    botLogin:primary.appSlug+'[bot]',
    executorBindings:Object.freeze(councilAppBindingBlueprints(role).map(binding=>Object.freeze({
      bindingKey:binding.bindingKey,kind:binding.kind,appId:binding.appId,
      appSlugs:binding.appSlugs,independentReview:binding.independentReview
    }))),
    credentialEnv:Object.freeze({
      appId:'COUNCIL_'+upper+'_APP_ID',
      privateKey:'COUNCIL_'+upper+'_APP_PRIVATE_KEY',
      installationId:'COUNCIL_'+upper+'_INSTALLATION_ID'
    }),
    memoryNamespace:'council/'+role.toLowerCase()
  });
}

/** Declared capability surface per member. `internal` runs inside Ultron
 * (GitHub App / Hatchable / receipts); `external` leaves GitHub and is
 * plan-only until the owner provisions the adapter, so it never counts as executed.
 */
// Freeze lists and containers: runtime consumers cannot widen authority.
const abilities=(internal,external=[])=>Object.freeze({
  internal:Object.freeze(internal),external:Object.freeze(external)
});
export const COUNCIL_ABILITIES=Object.freeze({
  Builder:abilities(['branch.create','branch.update','pr.create','pr.comment','computer.browser','computer.desktop'],['mahoraga.task.prepare']),
  Skeptic:abilities(['review.request-changes','review.comment','issue.comment'],['web.open']),
  Steward:abilities(['issue.label','review.comment','review.request-changes']),
  Predictor:abilities(['issue.comment','pr.comment'],['mahoraga.repo.inspect']),
  Generator:abilities(['issue.create','branch.create','branch.update','pr.create','issue.comment'],['web.open']),
  Sentinel:abilities(['actions.dispatch','issue.comment'],['mahoraga.repo.inspect']),
  Companion:abilities(['issue.comment'])
});
export function memberAbilityAdmission(role,operation,profile='scoped'){
  if(!Object.hasOwn(COUNCIL_ABILITIES,role)||typeof operation!=='string')
    return Object.freeze({allowed:false,reason:'role-operation-not-declared'});
  if(profile==='owner-equivalent'&&OWNER_EQUIVALENT_OPS.includes(operation))
    return Object.freeze({allowed:true,mode:'owner-admin'});
  const ability=COUNCIL_ABILITIES[role];
  if(ability.internal.includes(operation))
    return Object.freeze({allowed:true,mode:'internal'});
  if(ability.external.includes(operation))
    return Object.freeze({allowed:true,mode:'planned-external'});
  return Object.freeze({allowed:false,reason:'role-operation-not-declared'});
}

/** Credential fields do not prove live App identity or GitHub authorship.
 * Execution must independently authenticate the installation.
 */
export function memberIdentityState(role,env=process.env){
  councilMemberIdentity(role);
  const configured=Boolean(memberCredentials(role,env));
  return Object.freeze({role,
    mode:configured?'credentials-configured-unverified':'shared-workflow',
    configured,independent:false,postedAs:'github-actions[bot]'});
}

/** Classify what a change touches so rationales fit the case. */
export function changeProfile(text){
  const t=String(text).toLowerCase();
  const workflow=/\.github\/workflows|workflow_call|github actions/.test(t);
  const code=/\b(src|scripts|cloud|lib)\/|\.(mjs|js|ts|py)\b/.test(t);
  const docs=/\bdocs?\/|\.md\b|documentation|docs only|docs-only/.test(t);
  return Object.freeze({workflow,code,docs,docsOnly:docs&&!workflow&&!code});
}

const has=(text,words)=>words.some(w=>text.includes(w));
// Advisory classification ONLY, never a release permission, independent review,
// or a reason to lift a security hold (Skeptic H1 on #397).
// Caller must obtain this evidence by trusted GitHub provider readback; the
// 7/7 release gate separately requires real model consent and exact-head CI.
function hasVerifiedReviewEvidence(c){
 const e=c.reviewEvidence;
 return c.isPr===true&&(c.ownerMode===true||c.standingRoutine===true)&&
  /^[a-f0-9]{40}$/.test(c.sourceSha||'')&&
  e?.schema==='ultron.council-exact-head-evidence.v1'&&
  e.verified===true&&e.sourceSha===c.sourceSha&&
  e.prNumber===c.itemNumber&&e.repositoryId===1424939667&&
  e.providerAppId===15368&&e.baseUpToDate===true&&
  Array.isArray(e.checks)&&
  COUNCIL_REQUIRED_CHECKS.every(k=>e.checks.includes(k));
}
const act=(op,why,extra={})=>({op,why,...extra});

/** Each brain: mandate + assess(ctx) -> {verdict,confidence,headline,reasons,actions}.
 * ctx: {title,body,isPr,itemNumber,flags,governor:{conclusion,confidence,unknowns}}
 */
const BRAINS={
  Builder:{
    mandate:'Ship it: turn the request into a working change.',
    assess(c){
      const proseSpec=has(c.text,['acceptance','expected','should','must','add ','fix ','implement']);
      // A completed PR already has a concrete change and verified checks. Do
      // not let wording alone veto build readiness. This is a role vote only;
      // the trusted gate still requires its own authorization and evidence.
      const evidenceSpec=c.exactHeadEvidence===true&&c.flags.security===false&&
        c.flags.autonomy===false&&c.governor.conclusion==='proceed';
      const spec=proseSpec||evidenceSpec;
      const reasons=[proseSpec?'The request states concrete behaviour to build.':
        evidenceSpec?'Trusted exact-head CI verifies a concrete PR change; missing request prose is not a build defect.':
          'No concrete behaviour is stated; nothing to build against yet.'];
      const actions=[];
      if(spec&&!c.isPr)actions.push(act('branch.create','Start an implementation branch.',{branch:'ultron/council-builder-'+slugify(c.title)}));
      if(c.isPr)actions.push(act('pr.comment','Report build readiness on the exact head.'));
      return{verdict:spec&&!c.flags.security?'proceed':'hold',
        headline:spec?'Buildable as written.':'Needs a concrete spec.',reasons,actions};
    }
  },
  Skeptic:{
    mandate:'Break it: find the assumption that makes this wrong.',
    assess(c){
      const tests=c.profile.docsOnly||has(c.text,['test','verify','regression','acceptance']);
      const reasons=[tests?(c.profile.docsOnly?'Docs-only change: falsifiable by checking each claim against its linked source.':'Verification is mentioned, so claims can be falsified.'):'No test or verification criterion; success cannot be disproven.'];
      if(c.flags.multiFile)reasons.push('Multi-file scope multiplies unverified interactions.');
      if(c.flags.security)reasons.push('Security language raises the bar for counter-evidence.');
      const bad=!tests||c.flags.security;
      return{verdict:bad?'hold':'proceed',headline:bad?'Unproven; needs a falsifiable test.':'Claims are testable.',
        ...(!tests&&!c.flags.security&&c.exactHeadEvidence?{advisoryReason:'missing-test-prose-with-verified-ci'}:{}),
        reasons,actions:[c.isPr?
          act(bad?'review.request-changes':'review.comment',bad?'Request a failing-then-passing test.':'Record that no counterexample was found.'):
          act('issue.comment','Post the strongest counterexample to be answered.')]};
    }
  },
  Steward:{
    mandate:'Guard authority, provenance and release gates.',
    assess(c){
      const protectedArea=has(c.text,['.github','workflow','secret','credential','token','permission','release']);
      const reasons=[protectedArea?'Touches protected areas (workflows, credentials or permissions).':'No protected area touched.'];
      if(c.flags.security)reasons.push('Security signal: owner sign-off is required.');
      const hold=c.flags.security;
      return{verdict:hold?'hold':'proceed',headline:hold?'Owner sign-off required.':'Within authority.',reasons,
        actions:[act('issue.label',protectedArea?'Label as governance-sensitive.':'Label as council-screened (deterministic screen, not independent review).',{labels:[protectedArea?'governance':'council-screened']})]};
    }
  },
  Predictor:{
    mandate:'Forecast outcomes and name what would change the call.',
    assess(c){
      const size=c.body.length>2000||c.flags.multiFile;
      const reasons=[size?'Large or multi-file change: higher chance of regression.':'Small change: low regression risk.'];
      if(c.governor.unknowns.length)reasons.push('Open unknowns: '+c.governor.unknowns.join(', ')+'.');
      return{verdict:size&&c.flags.security?'hold':'proceed',
        headline:size?'Moderate risk; watch CI.':'Low risk.',reasons,
        actions:[act('issue.comment','Publish forecast and the signals that would flip it.')].concat(size&&!c.profile.docsOnly?[act('mahoraga.repo.inspect','Plan-only: compare against Mahoraga history for similar regressions.')]:[])};
    }
  },
  Generator:{
    mandate:'Offer a better or cheaper alternative.',
    assess(c){
      const reasons=[c.profile.docsOnly?'Docs-only: no behavioural alternative; check for a duplicate or stale doc instead.':'Alternative to evaluate: smallest change that satisfies the request, behind a flag.'];
      if(c.flags.multiFile)reasons.push('Alternative: split into one PR per file group.');
      return{verdict:c.governor.conclusion,headline:'Alternative proposed.',reasons,
        actions:c.flags.multiFile?[act('issue.create','Open a follow-up issue for the split plan.',{title:'Split plan: '+c.title.slice(0,100)})]:[act('issue.comment','Post the alternative.')]};
    }
  },
  Sentinel:{
    mandate:'Watch reliability, drift and live operations.',
    assess(c){
      const infra=(c.flags.infra||c.profile.workflow)&&!c.profile.docsOnly;
      const reasons=[infra?'Touches CI/deploy; run Verify before anything merges.':c.profile.docsOnly?'Docs-only: no runtime or CI impact; exact-head checks still gate merge.':'No infrastructure impact detected.'];
      const hold=c.flags.security||(infra&&c.isPr&&!c.sourceSha);
      // Green exact-head CI is reported, never used to lift a security hold.
      if(c.exactHeadEvidence)reasons.push('Exact-head CI verified by trusted readback (advisory only; does not lift security holds).');
      return{verdict:hold?'hold':'proceed',headline:hold?'Alert: verify first.':'Operationally quiet.',reasons,
        actions:infra||(c.isPr&&!c.profile.docsOnly)?[act('actions.dispatch','Run Verify on main.',{workflow:'verify.yml',ref:'main'}),act('mahoraga.repo.inspect','Plan-only: read the Mahoraga mirror for drift against this change.')]:[]};
    }
  },
  Companion:{
    mandate:'Keep the owner’s latest intent and priorities central.',
    assess(c){
      const standing=c.standingRoutine===true&&c.exactHeadEvidence===true&&c.flags.autonomy===false&&c.governor.conclusion==='proceed';
      const permitted=(c.ownerMode||standing)&&!c.flags.security;
      const reasons=[c.ownerMode?'Owner-initiated: execution outranks gatekeeping.':standing?'Verified routine change within the active standing Council policy.':'Intent or standing-policy evidence not established.'];
      return{verdict:permitted?'proceed':'hold',
        headline:permitted?'Within authorized scope.':'Awaiting verified authority.',reasons,
        actions:[act('issue.comment','Restate the owner intent and next step in one line.')]};
    }
  }
};

function profileFromContext(text,prContext){
  if(prContext?.upstreamInventoryComplete===true&&Array.isArray(prContext.observedFiles)&&
    prContext.observedFiles.length>0&&prContext.observedFiles.length===prContext.filesObserved){
    const tags=prContext.observedFiles.map(f=>f?.tag);
    const workflow=tags.includes('workflow');
    const code=tags.some(t=>t==='source'||t==='security-path'||t==='database'||t==='test');
    const docs=tags.includes('docs');
    return Object.freeze({workflow,code,docs,docsOnly:docs&&!workflow&&!code});
  }
  return changeProfile(text);
}

export function assessAsMember(role,{title='',body='',isPr=false,itemNumber=0,sourceSha='',flags={},ownerMode=false,standingRoutine=false,governorPosition,reviewEvidence,prContext}={}){
  if(!Object.hasOwn(BRAINS,role))throw Error('council-role-invalid');
  const brain=BRAINS[role];
  const ctx={title,body,isPr,itemNumber,sourceSha,flags,ownerMode,standingRoutine,
   exactHeadEvidence:hasVerifiedReviewEvidence({isPr,ownerMode,standingRoutine,sourceSha,itemNumber,reviewEvidence}),
    text:(title+'\n'+body).toLowerCase(),profile:profileFromContext(title+'\n'+body,prContext),
    governor:{conclusion:governorPosition?.conclusion==='proceed'?'proceed':'hold',
      confidence:governorPosition?.confidence??0,unknowns:governorPosition?.unknowns??[]}};
  const r=brain.assess(ctx);
  return Object.freeze({identity:councilMemberIdentity(role),identityState:memberIdentityState(role),abilities:COUNCIL_ABILITIES[role],mandate:brain.mandate,
    verdict:r.verdict,confidence:Number(ctx.governor.confidence.toFixed(2)),
    headline:r.headline,reasons:Object.freeze(r.reasons),
    ...(r.advisoryReason?{advisoryReason:r.advisoryReason}:{}),
    actions:Object.freeze(r.actions.map(a=>Object.freeze(a)))});
}

export function assessCouncil(ctx){
  const byRole=new Map((ctx.governorPositions||[]).map(p=>[p.individualId,p]));
  return COUNCIL_APP_ROLES.map(role=>assessAsMember(role,
    {...ctx,governorPosition:byRole.get('ultron-'+role.toLowerCase())}));
}

const b64u=b=>Buffer.from(b).toString('base64url');
export function appJwt({appId,privateKey,now=Math.floor(Date.now()/1000)}){
  const head=b64u(JSON.stringify({alg:'RS256',typ:'JWT'}));
  const pay=b64u(JSON.stringify({iat:now-30,exp:now+540,iss:String(appId)}));
  const sig=createSign('sha256').update(head+'.'+pay).sign(privateKey).toString('base64url');
  return head+'.'+pay+'.'+sig;
}

/** Member's own credentials from env; null when not provisioned. */
export function memberCredentials(role,env=process.env){
  const e=councilMemberIdentity(role).credentialEnv;
  const appId=env[e.appId],installationId=env[e.installationId];
  const privateKey=(env[e.privateKey]||'').replace(/\\n/g,'\n');
  return appId&&installationId&&privateKey?{appId,installationId,privateKey}:null;
}

const ALLOWED_MINT_SCOPES=new Set(['metadata','issues','pull_requests','contents','checks']);
function normalizeMintPermissions(permissions){
  if(!permissions||typeof permissions!=='object'||Array.isArray(permissions))
    throw Error('council-token-permissions-invalid');
  const entries=Object.entries(permissions);
  if(entries.length===0)throw Error('council-token-permissions-invalid');
  const out={};
  for(const [scope,level] of entries){
    if(!ALLOWED_MINT_SCOPES.has(scope))throw Error('council-token-permissions-invalid');
    if(scope==='metadata'?level!=='read':(level!=='read'&&level!=='write'))
      throw Error('council-token-permissions-invalid');
    out[scope]=level;
  }
  return out;
}

export async function mintInstallationToken(creds,fetchImpl=fetch,{permissions={metadata:'read'}}={}){
  const requested=normalizeMintPermissions(permissions);
  const jwt=appJwt(creds);
  let installationId=creds.installationId;
  if(!installationId){
    const installed=await fetchImpl('https://api.github.com/repos/'+REPO+'/installation',{
      headers:{authorization:'Bearer '+jwt,accept:'application/vnd.github+json','user-agent':'ultron-council'}});
    if(!installed.ok)throw Error('council-app-not-installed:'+installed.status);
    const data=await installed.json();
    if(String(data.app_id)!==String(creds.appId))throw Error('council-installation-app-mismatch');
    installationId=String(data.id);
  }
  const r=await fetchImpl('https://api.github.com/app/installations/'+installationId+'/access_tokens',{
    method:'POST',
    headers:{authorization:'Bearer '+jwt,accept:'application/vnd.github+json','content-type':'application/json','user-agent':'ultron-council'},
    body:JSON.stringify({repositories:['Ultron.MW'],permissions:requested})});
  if(!r.ok)throw Error('council-token-mint-failed:'+r.status);
  const data=await r.json(),repos=data.repositories||[];
  if(repos.length!==1||repos[0]?.full_name?.toLowerCase()!==REPO.toLowerCase())
    throw Error('council-installation-not-scoped-to-ultron-mw');
  if(data.permissions&&typeof data.permissions==='object'){
    for(const [scope,level] of Object.entries(data.permissions)){
      const allowed=requested[scope];
      if(!allowed||(allowed==='read'&&level!=='read')||(level!=='read'&&level!=='write'))
        throw Error('council-token-permissions-escalated');
    }
  }
  return data.token;
}

const api=(token,fetchImpl)=>async(method,path,body)=>{
  const r=await fetchImpl('https://api.github.com/repos/'+REPO+path,{method,
    headers:{authorization:'Bearer '+token,accept:'application/vnd.github+json','user-agent':'ultron-council','content-type':'application/json'},
    body:body===undefined?undefined:JSON.stringify(body)});
  if(!r.ok)throw Error('github-'+r.status+' '+method+' '+path);
  return r.status===204?null:r.json();
};

export async function verifyCouncilActionTarget(token,{number,isPr,sourceSha},fetchImpl=fetch){
  if(!Number.isSafeInteger(number)||number<1||typeof isPr!=='boolean')throw Error('council-target-invalid');
  const call=api(token,fetchImpl);
  const issue=await call('GET','/issues/'+number);
  if(issue.state!=='open'||Boolean(issue.pull_request)!==isPr)throw Error('council-target-changed');
  if(isPr){
    const pull=await call('GET','/pulls/'+number);
    if(!sourceSha||pull.head?.sha!==sourceSha)throw Error('council-pr-head-changed');
  }
}

/** Execute one action as the member's own App identity, gated by policy. */
export async function executeMemberAction(actor,token,action,target,{fetchImpl=fetch,deps={}}={}){
  // Broad installation scopes do not widen autonomous member actions.
  const admission=memberAbilityAdmission(actor?.role,action?.op,actor?.profile);
  if(!admission.allowed)
    return{op:action?.op,status:'denied',reason:admission.reason};
  const decision=decideCouncilAction(actor,{operation:action.op,baseSha:actor.sourceSha,
    maxPaidCents:0,attempt:1,branch:action.branch,path:action.path,
    workflow:action.workflow,ref:action.ref,prAuthor:target.prAuthor||'unknown',
    externalIntentFingerprint:undefined,caseSha:undefined});
  if(!decision.allowed)return{op:action.op,status:'denied',reason:decision.reason};
  const call=api(token,fetchImpl),n=target.number,text=action.text||action.why;
  let effect=null;
  const marker=/^[a-f0-9]{64}$/.test(target.executionKey||'')?'\n\n<!-- council-exec:'+target.executionKey+' -->':'';
  const signed='**'+actor.role+'** (executed by `'+actor.appSlug+'`): ';
  switch(action.op){
    case 'issue.comment':case 'pr.comment':
      effect={path:'/issues/'+n+'/comments',data:await call('POST','/issues/'+n+'/comments',{body:signed+text+marker})};break;
    case 'review.comment':
      // A code review must be published on the PR review timeline, not
      // silently downgraded to a generic Issue comment.
      effect={path:'/pulls/'+n+'/reviews',data:await call('POST','/pulls/'+n+'/reviews',{
        event:'COMMENT',body:signed+text+marker
      })};break;
    case 'review.request-changes':
      effect={path:'/pulls/'+n+'/reviews',data:await call('POST','/pulls/'+n+'/reviews',{event:'REQUEST_CHANGES',body:signed+text+marker})};break;
    case 'review.approve':{
      // The caller's claimed PR author is not authoritative. Fetch the exact
      // target with the same installation token before any approval write.
      if(!Number.isSafeInteger(n)||n<1)return{op:action.op,status:'denied',reason:'review-target-unverified'};
      let pull;
      try{pull=await call('GET','/pulls/'+n);}catch{return{op:action.op,status:'denied',reason:'review-target-unverified'};}
      const canonicalRepo=r=>r?.id===1424939667&&r?.full_name===REPO;
      if(pull?.number!==n||pull.state!=='open'||pull.draft!==false||
         pull.head?.sha!==actor.sourceSha||pull.base?.ref!=='main'||
         !canonicalRepo(pull.head?.repo)||!canonicalRepo(pull.base?.repo)||
         typeof pull.user?.login!=='string'||!pull.user.login.trim()||
         !Number.isSafeInteger(pull.user.id)||pull.user.id<1||
         !['User','Bot'].includes(pull.user.type))
        return{op:action.op,status:'denied',reason:'review-target-unverified'};
      const verified=decideCouncilAction(actor,{operation:action.op,baseSha:actor.sourceSha,
        maxPaidCents:0,attempt:1,prAuthor:pull.user.login});
      if(!verified.allowed)return{op:action.op,status:'denied',reason:verified.reason};
      if(target.prAuthor&&target.prAuthor!==pull.user.login)
        return{op:action.op,status:'denied',reason:'review-author-changed'};
      effect={path:'/pulls/'+n+'/reviews',data:await call('POST','/pulls/'+n+'/reviews',{
        event:'APPROVE',commit_id:actor.sourceSha,body:signed+text+marker})};break;}
    case 'issue.label':
      await call('POST','/issues/'+n+'/labels',{labels:action.labels||[]});break;
    case 'issue.assign':
      await call('POST','/issues/'+n+'/assignees',{assignees:action.assignees||[]});break;
    case 'issue.close':case 'pr.close':
      await call('PATCH','/issues/'+n,{state:'closed'});break;
    case 'issue.create':
      await call('POST','/issues',{title:action.title||'Council follow-up',body:signed+text});break;
    case 'pr.create':{
      const title=String(action.title||'Council proposal').trim().slice(0,120);
      if(!title)throw Error('council-pr-title-invalid');
      const created=await call('POST','/pulls',{title,head:action.branch,base:'main',
        body:signed+text+marker,draft:true});
      effect={path:'/issues',data:{...created,id:created.number}};break;}
    case 'pr.merge':
      // Merge requires the separate protected, exact-head owner release path.
      // This generic executor has no durable exact-effect receipt for merges.
      return{op:action.op,status:'denied',reason:'merge-exact-head-receipt-unavailable'};
    case 'branch.create':{
      const ref=await call('GET','/git/ref/heads/main');
      await call('POST','/git/refs',{ref:'refs/heads/'+action.branch,sha:ref.object.sha});break;}
    case 'branch.update':case 'protected-main.update':case 'workflow.update':{
      const content=String(action.content??''),branch=action.branch;
      if(!content||Buffer.byteLength(content)>65536)throw Error('council-file-content-invalid');
      const ref=await call('GET','/git/ref/heads/'+branch);
      const parent=await call('GET','/git/commits/'+ref.object.sha);
      const blob=await call('POST','/git/blobs',{content,encoding:'utf-8'});
      const tree=await call('POST','/git/trees',{base_tree:parent.tree.sha,
        tree:[{path:action.path,mode:'100644',type:'blob',sha:blob.sha}]});
      const commit=await call('POST','/git/commits',{
        message:String(action.message||actor.role+' Council update').slice(0,120)+marker,
        tree:tree.sha,parents:[ref.object.sha]});
      await call('PATCH','/git/refs/heads/'+branch,{sha:commit.sha,force:false});break;}
    case 'branch.delete':
      await call('DELETE','/git/refs/heads/'+action.branch);break;
    case 'secret.put':{
      const name=String(action.name||''),encrypted=String(action.encryptedValue||'');
      const keyId=String(action.keyId||'');
      if(!/^[A-Z][A-Z0-9_]{0,99}$/i.test(name)||
         !/^[A-Za-z0-9+/=]{32,10000}$/.test(encrypted)||!/^\d+$/.test(keyId))
        throw Error('council-secret-ciphertext-invalid');
      // Metadata cannot attest the actual stored ciphertext/value. Do not write
      // through an executor that cannot verify the exact secret effect.
      return{op:action.op,status:'denied',reason:'secret-effect-verification-unavailable'};}
    case 'secret.delete':{
      const name=String(action.name||'');
      if(!/^[A-Z][A-Z0-9_]{0,99}$/i.test(name))throw Error('council-secret-name-invalid');
      return{op:action.op,status:'denied',reason:'secret-effect-verification-unavailable'};}
    case 'deployment.create':{
      const environment=String(action.environment||'').slice(0,100);
      if(!/^[A-Za-z0-9_.-]+$/.test(environment))throw Error('council-environment-invalid');
      if(action.ref!==actor.sourceSha)return{op:action.op,status:'denied',reason:'deployment-source-unverified'};
      // An immutable SHA alone is not deployment authorization. Use the
      // existing release pathway; never clear required deployment contexts.
      return{op:action.op,status:'denied',reason:'deployment-release-proof-unavailable'};}
    case 'repo.settings.update':{
      const allowed=['allow_squash_merge','allow_merge_commit','allow_rebase_merge',
        'allow_auto_merge','delete_branch_on_merge','has_issues','has_projects','has_wiki'];
      const settings=Object.fromEntries(Object.entries(action.settings||{})
        .filter(([key,value])=>allowed.includes(key)&&typeof value==='boolean'));
      if(!Object.keys(settings).length)throw Error('council-repo-settings-invalid');
      await call('PATCH','',settings);break;}
    case 'actions.dispatch':
      await call('POST','/actions/workflows/'+action.workflow+'/dispatches',{ref:action.ref||'main'});break;
    case 'computer.browser':{
      if(!deps.browser)return{op:action.op,status:'unconfigured',reason:'ULTRON_CLOUD_BROWSER_WS'};
      const {page}=action.signIn?await deps.browser.signIn(action.url):{page:await deps.browser.goto(action.url)};
      const out=[];
      for(const s of action.steps||[])out.push(await deps.browser.act(page,s));
      return{op:action.op,status:'done',result:out};}
    case 'computer.desktop':{
      if(!deps.desktop)return{op:action.op,status:'unconfigured',reason:'ULTRON_CLOUD_DESKTOP_URL'};
      const out=[];
      for(const s of action.steps||[])out.push(await deps.desktop[s.verb](...(s.args||[])));
      return{op:action.op,status:'done',result:out};}
    case 'web.open':case 'mahoraga.repo.inspect':case 'mahoraga.task.prepare':
      return{op:action.op,status:'planned',reason:'external-adapter-not-executed'};
    default:return{op:action.op,status:'unsupported'};
  }
  const out={op:action.op,status:'done'};
  if(effect&&/^[a-f0-9]{64}$/.test(target.caseSha||'')){
    // Receipt is minted only from GitHub's own response; failure never hides the done action.
    try{
      out.receipt=issueCouncilExecutionReceipt(actor,{operation:action.op,caseSha:target.caseSha,
        githubResponse:{source:'github-api-response',url:'https://api.github.com/repos/'+REPO+effect.path+'/'+effect.data?.id,
          id:effect.data?.id,author_login:effect.data?.user?.login,author_type:effect.data?.user?.type,
          app_id:effect.data?.performed_via_github_app?.id,
          app_slug:effect.data?.performed_via_github_app?.slug},
        observedAt:new Date().toISOString()});
    }catch(e){out.receiptError=String(e.message).slice(0,80);}
  }
  return out;
}

/** Authenticate one member from its own token, then run its actions. */
export async function runMemberActions({role,sourceSha,token,assessment,target,credentials=memberCredentials(role),fetchImpl=fetch,profile='owner-equivalent',deps={},ledger=null}){
  if(!credentials)throw Error('council-app-credentials-missing');
  const expectedAppId=Number(credentials.appId);
  if(!Number.isSafeInteger(expectedAppId)||expectedAppId<1)throw Error('council-app-id-invalid');
  const actor=await authenticateCouncilAppActor({role,sourceSha,installationToken:token,profile,expectedAppId,
    githubProbe:async()=>{
      const r=await fetchImpl('https://api.github.com/installation/repositories',{headers:{authorization:'Bearer '+token,accept:'application/vnd.github+json','user-agent':'ultron-council'}});
      if(!r.ok)throw Error('council-probe-failed');
      const j=await r.json();
      const installationResponse=await fetchImpl('https://api.github.com/repos/'+REPO+'/installation',{headers:{authorization:'Bearer '+appJwt(credentials),accept:'application/vnd.github+json','user-agent':'ultron-council'}});
      if(!installationResponse.ok)throw Error('council-installation-probe-failed');
      const i=await installationResponse.json();
      return{source:'github-installations-api',app_id:i.app_id,id:i.id,app_slug:i.app_slug,
        suspended_at:i.suspended_at,permissions:i.permissions,
        repositories:j.repositories.map(x=>x.full_name)};
    }});
  const results=[];
  for(const [ordinal,action] of assessment.actions.entries()){
    if(ledger&&/^[a-f0-9]{64}$/.test(target.caseSha||'')&&/^[a-f0-9]{40}$/.test(sourceSha||'')){
      const key=executionKey({role,operation:action.op,caseSha:target.caseSha,sourceSha,ordinal});
      const scoped={...target,executionKey:key};
      results.push(await runLedgeredAction({ledger,
        intent:{role,operation:action.op,caseDigest:target.caseSha,sourceSha,ordinal,
         authContext:{profile,executor:'github-actions',actorRole:actor.role,installationId:actor.installationId,
          appId:actor.appId,appSlug:actor.appSlug,bindingKey:actor.bindingKey},
         expectedEffect:String(action.why||action.text||'').slice(0,300),
         targetUrl:'https://api.github.com/repos/'+REPO+'/issues/'+target.number},
        execute:async()=>{
         const out=await executeMemberAction(actor,token,action,scoped,{fetchImpl,deps});
         if(action.op==='review.comment'&&out.status==='done'){
          // A provider POST response alone is not independent readback.
          // If GET fails, keep an uncertain ledger state; NEVER replay.
          const found=await probeCouncilEffect(actor,token,{
           op:action.op,number:target.number,executionKey:key,
           caseSha:target.caseSha
          },fetchImpl);
          if(!found)throw Error('council-review-readback-unverified');
          return {...out,receipt:found.receipt||undefined,
           effect:{executor:found.executor||actor.botLogin,url:found.url}};
         }
         return out;
        },
        probe:()=>probeCouncilEffect(actor,token,{op:action.op,number:target.number,executionKey:key,caseSha:target.caseSha},fetchImpl)}));
      continue;
    }
    try{results.push(await executeMemberAction(actor,token,action,target,{fetchImpl,deps}));}
    catch(e){results.push({op:action.op,status:'error',reason:String(e.message).slice(0,200)});}
  }
  return results;
}

const MARKED_OPS={'issue.comment':'c','pr.comment':'c','review.comment':'r','review.request-changes':'r','review.approve':'r'};
/** Readback: find an already-landed write by its hidden execution marker. */
export async function probeCouncilEffect(actor,token,{op,number,executionKey:key,caseSha},fetchImpl=fetch){
 const kind=MARKED_OPS[op];
 if(!kind||!/^[a-f0-9]{64}$/.test(key||''))return null;
 const call=api(token,fetchImpl),marker='<!-- council-exec:'+key+' -->';
 const base=kind==='c'?'/issues/'+number+'/comments':'/pulls/'+number+'/reviews';
 // Complete bounded scan before trusting any match. Returning the first
 // match would misclassify duplicate effects, and ten full pages mean that
 // the outcome is still ambiguous. In either case no new POST is permitted.
 let hit=null,complete=false;
 for(let page=1;page<=10;page++){
  const items=await call('GET',base+'?per_page=100&page='+page);
  if(!Array.isArray(items)||items.length>100)return null;
  for(const item of items){
   if(typeof item?.body!=='string'||!item.body.includes(marker))continue;
   if(hit)return null;
   hit=item;
  }
  if(items.length<100){complete=true;break;}
 }
 if(!complete||!hit)return null;
 const url='https://api.github.com/repos/'+REPO+base+'/'+hit.id;
 // The exact operation marker must occur once and be the sole valid
 // council-exec marker. A duplicate or substituted marker is not evidence.
 const validMarkers=String(hit.body||'').match(/<!-- council-exec:[a-f0-9]{64} -->/g)||[];
 const markerUnique=validMarkers.length===1&&validMarkers[0]===marker;
 const app=hit.performed_via_github_app;
 const response=kind==='r'&&!app
  ?{source:'github-review-readback',url,id:hit.id,
    author_login:hit.user?.login,author_type:hit.user?.type,
    author_id:hit.user?.id,review_state:hit.state,
    review_commit_sha:hit.commit_id,review_pr_number:number,
    execution_key:key,markerProof:markerUnique}
  :{source:'github-api-response',url,id:hit.id,
    author_login:hit.user?.login,author_type:hit.user?.type,
    app_id:app?.id,app_slug:app?.slug};
 try{
  if(!markerUnique)throw Error('council-execution-marker-not-unique');
  return{url,receipt:issueCouncilExecutionReceipt(actor,{operation:op,caseSha,
    githubResponse:response,observedAt:new Date().toISOString()})};
 }catch{return{url,executor:String(hit.user?.login||'unattributed')};}
}
