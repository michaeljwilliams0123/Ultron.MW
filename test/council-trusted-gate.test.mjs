import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync,sign} from 'node:crypto';
import {evaluateTrustedCouncilGate,classifyTrustedRisk,ownerIntent,isOwnerAccount,
 gatePasses,buildGateCheckRun,resolveGatePublisher,selectCouncilTargetNumber,
 exactHeadReadState,GATE_CHECK_NAME}
 from '../src/council-trusted-gate.mjs';

const HEAD='a'.repeat(40),BASE='b'.repeat(40),PR=456,REPO='michaeljwilliams0123/Ultron.MW';
const NOW='2026-11-10T21:00:00.000Z';
const keyPair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const JWK=keyPair.publicKey.export({format:'jwk'});
const names=['Builder','Skeptic','Steward','Predictor','Generator','Sentinel','Companion'];
const OWNER={login:'michaeljwilliams0123',id:308995719,type:'User'};
const BOT={login:'michaeljwilliams0123ultron',id:354634860,type:'User'};
const repo={id:1424939667,full_name:REPO};
const pr=(user=OWNER)=>({number:PR,state:'open',user,
 head:{sha:HEAD,ref:'feature/x',repo},base:{sha:BASE,ref:'main',repo}});
function evidence(){
 return {report:{itemNumber:PR,isPr:true,sourceSha:HEAD,hold:false,
   memberAssessments:names.map(name=>({identity:{role:name},verdict:'proceed'}))},
  receipt:{decision:'proceed',publication:{members:names.map(n=>({
   roleId:'ultron-'+n.toLowerCase(),conclusion:'proceed',unknowns:[],dissentTags:[],
   evidenceRefs:['case:exact-head']}))},
   modelReview:{results:Object.fromEntries(['Builder','Skeptic','Sentinel'].map(role=>[role,{
    role,source:'model',modelInvoked:true,verdict:'proceed',disagreements:[]}]))}}};
}
const docs=[{filename:'docs/notes.md'}];
const run=(extra={})=>evaluateTrustedCouncilGate({...evidence(),pr:pr(),files:docs,
 filesComplete:true,ownerPublicJwk:JWK,now:NOW,...extra});
function override(lineEnd='\n'){
 const reason='Owner reviewed this security-sensitive change at the exact head.';
 const nonce='c'.repeat(32);
 const msg=['ULTRON-COUNCIL-OVERRIDE-v1',REPO,String(PR),HEAD,BASE,nonce,reason,''].join('\n');
 const sig=sign('sha256',Buffer.from(msg),keyPair.privateKey).toString('base64url');
 return {id:77,user:OWNER,created_at:'2026-11-10T20:50:00Z',updated_at:'2026-11-10T20:50:00Z',
  body:'/council override '+PR+' '+HEAD+' '+BASE+' '+nonce+' -- '+reason+lineEnd+'signature:p256:'+sig};
}

test('7/7 on a non-sensitive change passes and is bound to the exact head',()=>{
 const r=run();
 assert.equal(r.status,'accepted');
 assert.equal(r.securitySensitive,false);
 assert.equal(gatePasses(r,HEAD,PR),true);
 assert.equal(gatePasses(r,'c'.repeat(40),PR),false);
 assert.equal(gatePasses(r,HEAD,PR+1),false);
});
test('owner-routine non-security PR with 7/7 passes without P-256 prompt on transient model outage',()=>{
 const data=evidence();
 data.receipt.modelReview.results.Skeptic={role:'Skeptic',source:'unavailable',modelInvoked:false,verdict:'hold',disagreements:[]};
 const ownerOk=run({...data,files:docs});
 assert.equal(ownerOk.status,'accepted-owner-routine');
 assert.equal(ownerOk.ownerRoutineVia,'owner-authored');
 assert.deepEqual(ownerOk.modelHoldRoles,['Skeptic']);
 assert.equal(gatePasses(ownerOk,HEAD,PR),true);
 assert.equal(buildGateCheckRun(ownerOk,{sha:HEAD,prNumber:PR}).conclusion,'success');
 // Non-owner / bot PR with model outage must still HOLD.
 const botHeld=run({...data,files:docs,pr:pr(BOT)});
 assert.equal(botHeld.status,'held');
 assert.equal(gatePasses(botHeld,HEAD,PR),false);
 // Security-sensitive PR with model outage still requires P-256 override.
 const secHeld=run({...data,files:[{filename:'src/council-reasoning.mjs'}]});
 assert.equal(secHeld.status,'held');
 assert.equal(gatePasses(secHeld,HEAD,PR),false);
 // Deterministic role hold (6/7) still holds even for owner.
 data.report.memberAssessments[0].verdict='hold';
 data.receipt.publication.members[0].conclusion='hold';
 const detHeld=run({...data,files:docs});
 assert.equal(detHeld.status,'held');
 assert.equal(gatePasses(detHeld,HEAD,PR),false);
});
test('security sensitivity comes from changed paths, not PR text (H2)',()=>{
 for(const filename of ['.github/workflows/verify.yml','src/council-release-gate.mjs',
   'src/council-trusted-gate.mjs','scripts/enforce-council-acceptance.mjs',
   'config/council-owner-signing-key.json','src/security/x.mjs','src/capability-auth.mjs',
   'cloud/hatchable/lib/token-store.js','package-lock.json'])
  assert.equal(classifyTrustedRisk({files:[{filename}],filesComplete:true}).security,true,filename);
 assert.equal(classifyTrustedRisk({files:[{filename:'docs/a.md'},{filename:'src/chat-ui.mjs'}],
  filesComplete:true}).security,false);
 // A rename away from a sensitive path still counts.
 assert.equal(classifyTrustedRisk({files:[{filename:'docs/x.yml',
  previous_filename:'.github/workflows/x.yml'}],filesComplete:true}).security,true);
 // Incomplete or missing lists fail closed as sensitive.
 for(const bad of [{files:docs,filesComplete:false},{files:[],filesComplete:true},
   {files:null,filesComplete:true},{files:[{}],filesComplete:true}])
  assert.equal(classifyTrustedRisk(bad).security,true);
});
test('7/7 and green CI alone never lift a security hold; a legacy signed owner exception still works',()=>{
 const files=[{filename:'.github/workflows/council-debate.yml'}];
 const r=run({files});
 assert.equal(r.status,'held');
 assert.equal(r.reason,'security-sensitive-change-requires-owner-authorization');
 assert.equal(r.approvedCount,7);
 assert.equal(gatePasses(r,HEAD,PR),false);
 const o=run({files,overrideComment:override()});
 assert.equal(o.status,'owner-overridden');
 assert.equal(o.overrideSignatureVerified,true);
 assert.equal(gatePasses(o,HEAD,PR),true);
 // CRLF from some clients still verifies (M4).
 assert.equal(run({files,overrideComment:override('\r\n')}).status,'owner-overridden');
});
test('authentic exact-head owner signature may override a held Council without forged 7/7 votes',()=>{
 const data=evidence();
 data.report.memberAssessments[0].verdict='hold';
 data.receipt.publication.members[0].conclusion='hold';
 data.receipt.modelReview.results.Skeptic.verdict='hold';
 const files=[{filename:'.github/workflows/council-debate.yml'}];
 const signed=run({...data,files,overrideComment:override()});
 assert.equal(signed.status,'owner-overridden');
 assert.equal(signed.approvedCount,6);
 assert.equal(signed.overrideSignatureVerified,true);
 assert.equal(gatePasses(signed,HEAD,PR),true);
 assert.equal(buildGateCheckRun(signed,{sha:HEAD,prNumber:PR}).conclusion,'success');
 assert.equal(gatePasses({...signed,overrideSignatureVerified:false},HEAD,PR),false);
 const wrongPr=pr();wrongPr.base.sha='c'.repeat(40);
 assert.equal(run({...data,files,pr:wrongPr,overrideComment:override()}).status,'held');
});

test('without a pinned owner key the exception is unavailable (H3, fail-closed)',()=>{
 const files=[{filename:'.github/workflows/council-debate.yml'}];
 assert.equal(run({files,overrideComment:override(),ownerPublicJwk:null}).status,'held');
 const pinned=JSON.parse(readFileSync(new URL('../config/council-owner-signing-key.json',import.meta.url),'utf8'));
 assert.equal(pinned.ownerId,308995719);
 assert.ok(pinned.publicJwk===null||(pinned.publicJwk.kty==='EC'&&pinned.publicJwk.d===undefined));
});
test('a bot-signed or bot-posted override is never the owner',()=>{
 const files=[{filename:'.github/workflows/council-debate.yml'}];
 const c=override();c.user=BOT;
 assert.equal(run({files,overrideComment:c}).status,'held');
});
test('owner intent is Michael only: authored PR or exact-head APPROVED review, never a bot',()=>{
 assert.deepEqual(ownerIntent(pr(OWNER)),{owner:true,via:'owner-authored'});
 assert.deepEqual(ownerIntent(pr(BOT)),{owner:false,via:null});
 assert.deepEqual(ownerIntent(pr(BOT),[{user:BOT,state:'APPROVED',commit_id:HEAD}]),{owner:false,via:null});
 assert.deepEqual(ownerIntent(pr(BOT),[{user:OWNER,state:'APPROVED',commit_id:'c'.repeat(40)}]),{owner:false,via:null});
 assert.deepEqual(ownerIntent(pr(BOT),[{user:OWNER,state:'COMMENTED',commit_id:HEAD}]),{owner:false,via:null});
 assert.deepEqual(ownerIntent(pr(BOT),[{user:OWNER,state:'APPROVED',commit_id:HEAD}]),
  {owner:true,via:'owner-approved-exact-head'});
 assert.equal(isOwnerAccount({login:'michaeljwilliams0123',id:1}),false);
 assert.equal(isOwnerAccount({login:'michaeljwilliams0123',id:308995719,type:'Bot'}),false);
});
test('fork, closed, non-main or stale evidence PRs hold',()=>{
 for(const mutate of [p=>{p.head.repo={id:9,full_name:'evil/Ultron.MW'};},
   p=>{p.state='closed';},p=>{p.base.ref='release';},p=>{p.head.sha='x';}]){
  const p=pr();mutate(p);
  assert.equal(run({pr:p}).status,'held');
 }
 const e=evidence();e.report.sourceSha='c'.repeat(40);
 assert.equal(run(e).status,'held');
 const m=evidence();m.receipt.modelReview.results.Skeptic.verdict='hold';
 assert.equal(run(m).status,'held');
});
test('exact-head API read races classify only an unchanged open PR as current',()=>{
 const expected=pr();
 const observed=pr();
 assert.equal(exactHeadReadState(expected,observed),'current');
 for(const mutate of [
  p=>{p.head.sha='c'.repeat(40);},
  p=>{p.base.sha='d'.repeat(40);},
  p=>{p.state='closed';},
  p=>{p.number=PR+1;},
 ]){
  const changed=pr();mutate(changed);
  assert.equal(exactHeadReadState(expected,changed),'superseded');
 }
});
test('check run is pass only for proven results and is named for the ruleset',()=>{
 const ok=buildGateCheckRun(run(),{sha:HEAD,prNumber:PR,detailsUrl:'https://x'});
 assert.equal(ok.name,GATE_CHECK_NAME);
 assert.equal(ok.conclusion,'success');
 assert.equal(ok.head_sha,HEAD);
 assert.equal(buildGateCheckRun(null,{sha:HEAD,prNumber:PR}).conclusion,'failure');
 assert.equal(buildGateCheckRun(run(),{sha:'c'.repeat(40),prNumber:PR}).conclusion,'failure');
 assert.throws(()=>buildGateCheckRun(run(),{sha:'bad'}));
});
test('publisher requires the configured dedicated App identity',()=>{
 assert.equal(resolveGatePublisher({}),null);
 assert.equal(resolveGatePublisher({appId:'123',expectedSlug:'ultron-council-gate',mintedSlug:'github-actions'}),null);
 assert.equal(resolveGatePublisher({appId:'abc',expectedSlug:'ultron-council-gate',mintedSlug:'ultron-council-gate'}),null);
 assert.deepEqual(resolveGatePublisher({appId:'123',expectedSlug:'ultron-council-gate',
  mintedSlug:'ultron-council-gate'}),{appId:123,slug:'ultron-council-gate'});
});
test('trusted workflow loads only main, never runs PR code, and cannot forge via Actions (C1, C2)',()=>{
 const y=readFileSync(new URL('../.github/workflows/council-required-status.yml',import.meta.url),'utf8')
  .replace(/\r\n/g,'\n');
 assert.match(y,/\n  pull_request_target:\n/);
 assert.doesNotMatch(y,/\n  pull_request:\n/);
 assert.match(y,/\n  workflow_run:\n/);
 assert.match(y,/workflow_run\.workflow_id == 388875616/);
 assert.match(y,/workflow_run\.event == 'pull_request'/);
 assert.match(y,/workflow_run\.conclusion == 'success'/);
 assert.match(y,/workflow_run\.head_repository\.id == 1424939667/);
 // Every checkout is main; the PR head is never fetched.
 const checkouts=[...y.matchAll(/actions\/checkout@[a-f0-9]{40}[^\n]*\n\s+with:\n\s+ref: ([^\n]+)/g)].map(m=>m[1]);
 assert.deepEqual(checkouts,['main']);
 assert.doesNotMatch(y,/pull_request\.head\.(?:sha|ref)\s*\}\}|refs\/pull\/|downloadArtifact|download-artifact/);
 // GITHUB_TOKEN can't write statuses or checks; only the App token publishes.
 assert.doesNotMatch(y,/^\s+(?:statuses|checks): write$|createCommitStatus/m);
 assert.match(y,/permission-checks: write/);
 assert.match(y,/github-token: \$\{\{ steps\.app\.outputs\.token \}\}/);
 assert.match(y,/core\.exportVariable\('ORIGINAL_SECURITY_SIGNAL',risk\.security/);
 assert.match(y,/core\.exportVariable\('OWNER_MODE',intent\.owner/);
 assert.match(y,/gate\.exactHeadReadState\(pr,live\)==='superseded'/);
 assert.match(y,/gate\.exactHeadReadState\(pr,liveAgain\)==='superseded'/);
 const publishStep=y.slice(y.indexOf('name: Publish check run as the Council Gate App'));
 assert.match(publishStep,/await publishBoundCouncilDecision\(\{observed,\s*snapshot:\{pr:finalPr,checkRuns:freshChecks,ciReadStartedAt\},decision:result,/);
 assert.doesNotMatch(y,/throw Error\('Council PR (?:head\/base changed during readback|changed before publish)/);
 assert.doesNotMatch(y,/354634860|michaeljwilliams0123ultron/);
 assert.doesNotMatch(y,/\$\{\{\s*github\.event\.(?:pull_request|issue)\.(?:title|body)/);
 assert.match(y,/Fail closed when the Council Gate App is not configured[\s\S]*exit 1/);
});


test('trusted gate supplies live exact-head CI evidence to its own debate',()=>{
 const y=readFileSync(new URL('../.github/workflows/council-required-status.yml',import.meta.url),'utf8');
 assert.match(y,/checks\.listForRef\(\{owner,repo,ref:pr\.head\.sha,per_page:100,filter:'all'\}\)/);
 assert.match(y,/compareCommits\(\{owner,repo,base:pr\.base\.sha,head:pr\.head\.sha\}\)/);
 assert.match(y,/verifiedCouncilCheckInventory\(checks\.data,pr\.head\.sha/);
 assert.match(readFileSync(new URL('../src/council-check-attempts.mjs',import.meta.url),'utf8'),
  /inventory\.total_count>100/);
 assert.match(y,/COUNCIL_REVIEW_EVIDENCE_FILE.*write\('exact-head-ci.json',observed\)/);
 assert.ok(y.indexOf("COUNCIL_REVIEW_EVIDENCE_FILE")<y.indexOf('name: Run Council debate'));
});

test('Council manual recheck selects only a positive, safe, explicit PR number',()=>{
  assert.equal(selectCouncilTargetNumber('pull_request_target',{pull_request:{number:454}}),454);
  assert.equal(selectCouncilTargetNumber('issue_comment',{issue:{number:447}}),447);
  assert.equal(selectCouncilTargetNumber('workflow_dispatch',{inputs:{pr_number:'454'}}),454);
  assert.equal(selectCouncilTargetNumber('workflow_dispatch',{inputs:{pr_number:447}}),447);
  for(const invalid of [null,undefined,'',0,-1,'0','-1','2x','1.5',true,{},'9007199254740992']){
    assert.equal(selectCouncilTargetNumber('workflow_dispatch',{inputs:{pr_number:invalid}}),null,String(invalid));
  }
  assert.equal(selectCouncilTargetNumber('workflow_dispatch',{inputs:{}}),null);
  assert.equal(selectCouncilTargetNumber('unknown',{pull_request:{number:454},issue:{number:447}}),null);
});
test('manual recheck stays owner-only, main-only and uses the trusted gate, not PR code',()=>{
  const y=readFileSync(new URL('../.github/workflows/council-required-status.yml',import.meta.url),'utf8');
  assert.match(y,/\n  workflow_dispatch:\n    inputs:\n      pr_number:\n/);
  assert.match(y,/github\.actor == 'michaeljwilliams0123'/);
  assert.match(y,/github\.actor_id == '308995719'/);
  assert.match(y,/github\.ref == 'refs\/heads\/main'/);
  assert.match(y,/inputs\.pr_number/);
  assert.match(y,/gate\.selectCouncilTargetNumber\(context\.eventName,context\.payload\)/);
  assert.match(y,/ref: main/);
  assert.match(y,/Fail closed when the Council Gate App is not configured/);
});

test('signed exact-head owner override also passes gatePasses for non-security PRs',()=>{
  const sha='a'.repeat(40),base='b'.repeat(40);
  assert.equal(gatePasses({
    schema:'ultron.council-trusted-gate.v2',
    status:'owner-overridden',
    sourceSha:sha,
    baseSha:base,
    prNumber:565,
    securitySensitive:false,
    overrideUsed:true,
    overrideSignatureVerified:true,
    approvedCount:2,
    holdRoles:['Skeptic'],
    modelHoldRoles:['Skeptic']
  },sha,565),true);
  assert.equal(gatePasses({
    schema:'ultron.council-trusted-gate.v2',
    status:'owner-overridden',
    sourceSha:sha,
    baseSha:base,
    prNumber:565,
    securitySensitive:false,
    overrideUsed:true,
    overrideSignatureVerified:false
  },sha,565),false);
});


test('merge authority and inventory implementation paths are security sensitive in the existing trusted gate',()=>{
 for(const filename of ['.gitlab-ci.yml','src/merge-change-inventory.mjs','src/merge-inventory-provider.mjs','src/local-merge-inventory.mjs','src/merge-inventory-admission.mjs','cloud/hatchable/lib/standing-merge-policy.js','cloud/hatchable/lib/standing-merge-enrollment.js','cloud/hatchable/lib/chat-executor.js','cloud/hatchable/lib/gitlab-branch-write.js','cloud/hatchable/migrations/0058_disabled_merge_enrollment.sql']){
  assert.equal(classifyTrustedRisk({files:[{filename}],filesComplete:true}).security,true,filename);
 }
});
