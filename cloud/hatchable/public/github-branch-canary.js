(()=>{
'use strict';
const el=id=>document.getElementById(id);
const status=text=>{el('gh-status-text').textContent=text;};
const receiptStatus=text=>{const node=el('gh-receipt-status');if(node)node.textContent=text;};
const SHA=/^[a-f0-9]{40}$/,SIG=/^[A-Za-z0-9_-]{86}$/;
const MARGIN_MS=150000;
const BRANCH_ONCE_SCHEMA='ultron.security-branch-grant.v2';
const STORAGE_KEY='ultron.github-branch-canary.prepared.v1';
const GRANT_ID=/^[A-Za-z0-9_.:-]{8,128}$/;
const OWNER='michaeljwilliams0123';
let ready=false,reason='not-checked',sourceSha=null,prepared=null,grantRequest=null;
let signedEnvelope=null,grantId=null,submitted=false,completed=false,submitting=false;
let mobileChallenge=null,mobilePlan=null,preparing=false;
const mobile=id=>el(id);
const mobileDisable=(id,value)=>{const n=mobile(id);if(n)n.disabled=value;};
function invalidateMobile(){mobileChallenge=null;mobilePlan=null;mobileDisable('gh-mobile-submit',true);}
const disabled=(id,value)=>{el(id).disabled=value;};
// The unsigned plan and (only after submit) the grant identifier are safe
// to restore for manual submission/reconciliation. Never store an envelope,
// signature, private key, session token or other signing material.
function persistPrepared(){
 try{
  if(!prepared||!grantRequest)globalThis.localStorage?.removeItem(STORAGE_KEY);
  else globalThis.localStorage?.setItem(STORAGE_KEY,JSON.stringify({
   prepared,grantRequest,submitted,grantId:submitted?grantId:null,completed
  }));
 }catch{/* Storage is optional; the server ledger remains authoritative. */}
}
function restorePrepared(){
 try{
  const saved=JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY)||'null');
  const p=saved?.prepared,g=saved?.grantRequest;
  if(!p||!g||!/^hb-[a-f0-9]{24}$/.test(p.taskId||'')||
    p.branch!=='ultron/canary-'+p.taskId||!SHA.test(p.sourceSha||'')||
    !/^[a-f0-9]{64}$/.test(p.planSha256||'')||g.actor!=='worker:builder'||
    g.objectiveId!=='ultron-task-'+p.taskId||g.operation!=='repair.branch.create'||
    g.resource!=='github:branch:michaeljwilliams0123/Ultron.MW:'+p.branch+':sha256:'+p.planSha256||
    g.administrativeChange!==false||!/^[a-f0-9]{64}$/.test(g.policySha||'')||
    !Number.isSafeInteger(g.profileVersion)||g.profileVersion<1||
    !Number.isSafeInteger(g.stopVersion)||g.stopVersion<1||
    typeof saved.submitted!=='boolean'||typeof saved.completed!=='boolean'||
    (saved.submitted?!GRANT_ID.test(saved.grantId||''):saved.grantId!==null)||
    (saved.completed&&!saved.submitted))return;
  prepared=p;grantRequest=g;submitted=saved.submitted;
  completed=saved.completed;grantId=saved.grantId;
  el('gh-source').value=p.sourceSha;el('gh-branch').value=p.branch;
  el('gh-grant').value=JSON.stringify(g,null,2);
  disabled('gh-copy',submitted);disabled('gh-paste',submitted);
  disabled('gh-reconcile',!submitted||completed);
  status(submitted?'Previous submission restored; reconcile the existing attempt, never re-submit.':
   'Prepared signing request restored. Paste your signed envelope when ready; no deadline for branch-once grants.');
 }catch{/* Missing or damaged local state must never trigger a submission. */}
}
function resetPrepared(){
 invalidateMobile();mobileDisable('gh-mobile-prepare',true);
 prepared=null;grantRequest=null;signedEnvelope=null;grantId=null;submitted=false;completed=false;
 el('gh-branch').value='';el('gh-grant').value='';el('gh-envelope').value='';
 for(const id of ['gh-copy','gh-paste','gh-submit','gh-reconcile'])disabled(id,true);
 persistPrepared();
}
async function call(path,body){
 const r=await fetch(path,{
  method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',
  headers:body?{'Content-Type':'application/json'}:{},
  ...(body?{body:JSON.stringify(body)}:{})
 });
 let data;
 try{data=await r.json();}catch{throw Error('unreadable-cloud-response');}
 return {http:r.status,data,ok:r.ok&&data?.ok===true};
}
async function requireOk(path,body){
 const res=await call(path,body);
 if(!res.ok)throw Error(String(res.data?.reason||res.data?.error||'HTTP-'+res.http));
 return res.data;
}
function ciMatches(data,sha){
 return SHA.test(sha||'')&&data?.ci?.state==='observed'&&
  data.ci.conclusion==='success'&&data.ci.sourceSha===sha;
}
async function loadReceipt(){
 const res=await call('/api/brain/github-branch-canary');
 if(!res.ok){receiptStatus('Persisted GitHub branch receipt unavailable.');return null;}
 const r=res.data?.receipt;
 if(!r){receiptStatus('No persisted GitHub branch receipt recorded yet.');return null;}
 const parts=['Persisted receipt ('+r.state+'): '+r.branch,'key '+r.idempotencyKey];
 if(r.grantId)parts.push('grant '+r.grantId);
 if(r.commitSha)parts.push('commit '+r.commitSha);
 if(r.providerReadbackStatus==='matched')parts.push('stored provider audit matched');
 else parts.push('provider audit not verified');
 if(r.updatedAt)parts.push('at '+r.updatedAt);
 receiptStatus(parts.join(' · '));
 return r;
}
async function check(){
 const [auto,keys,connect]=await Promise.all([
  requireOk('/api/brain/autonomy'),
  requireOk('/api/brain/owner-passkeys'),
  requireOk('/api/brain/connectivity')
 ]);
 await loadReceipt().catch(()=>receiptStatus('Persisted GitHub branch receipt unavailable.'));
 const p=auto.profile;
 sourceSha=connect?.github?.mainSha??null;
 el('gh-source').value=prepared?.sourceSha||(SHA.test(sourceSha||'')?sourceSha:'');
 reason=!p||p.paused||p.maxPaidCents!==0?
  'Cloud runtime is paused or paid cap differs from $0':
  !Array.isArray(keys.credentials)||keys.credentials.length===0?
  'Owner passkey not enrolled; complete trusted-device enrollment first':
  !Array.isArray(p.allowedOperations)||!p.allowedOperations.includes('repair.branch.create')?
  'repair.branch.create is not enabled in the owner autonomy profile':
  !ciMatches(connect,sourceSha)?
  'Current-main CI is not observed as successful':'ready';
 ready=reason==='ready';
 const select=mobile('gh-mobile-credential');
 if(select){const previous=select.value;select.replaceChildren();for(const key of keys.credentials||[]){
  if(!key.revokedAt&&typeof key.credentialId==='string'){const option=document.createElement('option');option.value=key.credentialId;option.textContent=key.label||'Owner passkey';select.append(option);}}
  if([...select.options].some(o=>o.value===previous))select.value=previous;
 }
 mobileDisable('gh-mobile-prepare',!ready||!prepared||submitted||submitting||!select?.value||!navigator.credentials?.get);
 disabled('gh-prepare',!ready);
 status(ready?
  'Ready to prepare one owner-signed GitHub branch at verified main '+sourceSha.slice(0,12)+'.':
  'Not ready: '+reason+'. No GitHub write sent.');
 return ready;
}
function checkEnvelope(text){
 if(!prepared||!grantRequest)throw Error('prepare-GitHub-branch-first');
 let envelope,claims;
 try{envelope=JSON.parse(text);claims=JSON.parse(envelope?.payload);}
 catch{throw Error('signed-branch-grant-invalid-json');}
 if(!envelope||typeof envelope.payload!=='string'||
  typeof envelope.signature!=='string'||!SIG.test(envelope.signature)||
  Object.keys(envelope).sort().join(',')!=='payload,signature')
  throw Error('signed-branch-grant-invalid');
 const g=grantRequest;
 if(claims.actor!==g.actor||claims.objectiveId!==g.objectiveId||
  claims.operation!==g.operation||claims.resource!==g.resource||
  claims.administrativeChange!==g.administrativeChange||
  claims.policySha!==g.policySha||claims.profileVersion!==g.profileVersion||
  claims.stopVersion!==g.stopVersion||claims.authorizedBy!==OWNER)
  throw Error('signed-branch-grant-mismatch');
 const once=claims.schema===BRANCH_ONCE_SCHEMA;
 const notBefore=Date.parse(claims.notBefore);
 if(!Number.isFinite(notBefore))throw Error('signed-branch-grant-time-invalid');
 if(notBefore>Date.now()+5000)throw Error('signed-branch-grant-not-yet-valid');
 let remaining=null;
 if(once){
  if(claims.expiresAt!==null)throw Error('signed-branch-grant-time-invalid');
 }else{
  remaining=Date.parse(claims.expiresAt)-Date.now();
  if(!Number.isFinite(remaining))throw Error('signed-branch-grant-time-invalid');
  if(remaining<MARGIN_MS)throw Error('signed-branch-grant-expiry-insufficient');
 }
 if(typeof claims.grantId!=='string'||!GRANT_ID.test(claims.grantId))
  throw Error('signed-branch-grant-id-invalid');
 return {envelope,grantId:claims.grantId,seconds:once?null:Math.floor(remaining/1000)};
}
async function prepare(){
 if(preparing||submitting||(submitted&&!completed)){status('An existing attempt must be reconciled before preparing another grant.');return;}
 if(!ready){status('Not ready: '+reason+'. No GitHub write sent.');return;}
 preparing=true;
 try{
 resetPrepared();
 if(!await check())return;
 const data=await requireOk('/api/brain/github-branch-canary',
  {mode:'prepare',sourceSha});
 if(data.status!=='prepared'||!data.prepared||!data.ownerGrantRequest||
  data.prepared.sourceSha!==sourceSha||!/^ultron\/canary-hb-[a-f0-9]{24}$/.test(data.prepared.branch||''))
  throw Error('branch-preparation-response-invalid');
 prepared=data.prepared;grantRequest=data.ownerGrantRequest;
 persistPrepared();
 el('gh-branch').value=prepared.branch;
 el('gh-grant').value=JSON.stringify(grantRequest,null,2);
 disabled('gh-copy',false);disabled('gh-paste',false);
 mobileDisable('gh-mobile-prepare',!mobile('gh-mobile-credential')?.value||!navigator.credentials?.get);
 status('One exact GitHub branch prepared: '+prepared.branch+
  '. Prepare mobile passkey approval or use the existing local signing method.');
 }finally{preparing=false;}
}
async function copy(){
 if(!prepared)throw Error('prepare-GitHub-branch-first');
 if(!navigator.clipboard?.writeText)throw Error('clipboard-unavailable-copy-manually');
 await navigator.clipboard.writeText(el('gh-grant').value);
 status('Exact GitHub signing request copied. Sign locally, then paste the envelope here.');
}
async function paste(){
 if(!prepared||submitted)throw Error('prepare-new-GitHub-branch-first');
 if(preparing||submitting)throw Error('authorization-in-progress');
 invalidateMobile();signedEnvelope=null;grantId=null;disabled('gh-submit',true);
 let raw=el('gh-envelope').value;
 if(navigator.clipboard?.readText)raw=await navigator.clipboard.readText();
 const valid=checkEnvelope(raw);
 el('gh-envelope').value=raw;
 signedEnvelope=valid.envelope;grantId=valid.grantId;
 disabled('gh-submit',false);
 status(valid.seconds===null?'Branch grant matched (no time limit; one use only, subject to live owner policy). Submit when ready.':
  'Branch grant matched ('+valid.seconds+' seconds remain). One GitHub branch write can be authorized.');
}
async function submit(){
 if(preparing||submitted||submitting){
  status('Already submitted or in progress; use Reconcile, never re-submit this grant.');
  return;
 }
 if(!prepared||!signedEnvelope||!grantId){status('No validated owner-signed GitHub grant.');return;}
 // Claim the local one-shot latch BEFORE the first await (connectivity GET).
 // A second click must never enter this preflight or reach the write API.
 submitting=true;
 try{
  const valid=checkEnvelope(el('gh-envelope').value);
  const connectivity=await requireOk('/api/brain/connectivity');
  if(connectivity?.github?.mainSha!==prepared.sourceSha||
   !ciMatches(connectivity,prepared.sourceSha))
   throw Error('verified-main-changed-prepare-a-new-GitHub-branch');
  if(!confirm('Create exactly ONE GitHub branch '+prepared.branch+
   ' at '+prepared.sourceSha+' using this owner-signed authorization?'))return;
  submitted=true;disabled('gh-submit',true);disabled('gh-reconcile',false);
  persistPrepared();
  const res=await call('/api/brain/github-branch-canary',{
   mode:'submit',prepared,envelope:valid.envelope
  });
  if(res.ok&&res.data.status==='success'){
   completed=true;persistPrepared();
   await loadReceipt().catch(()=>receiptStatus('Persisted GitHub branch receipt unavailable.'));
   status('GitHub branch write reported: '+String(res.data.branch)+
    '. Independently verify provider readback and PostgreSQL receipt before production acceptance.');
  }else{
   status('GitHub outcome '+String(res.data?.status||res.data?.error||'unknown')+
    '. Do not re-submit. Reconcile the existing operation with its signed grant ID.');
  }
 }finally{
  // Release the preflight lock on cancellation/stale CI, but never clear the
  // one-shot "submitted" marker after a possible remote write.
  submitting=false;
 }
}
async function reconcile(){
 if(submitting||preparing){status('Authorization in progress; reconcile after the attempt returns.');return;}
 if(!submitted||!prepared||!grantId){status('No previously submitted branch attempt to reconcile.');return;}
 const res=await call('/api/brain/github-branch-canary',
  {mode:'reconcile',prepared,grantId});
 if(res.ok){
  const s=res.data.status||'unavailable';
  await loadReceipt().catch(()=>receiptStatus('Persisted GitHub branch receipt unavailable.'));
  status('Reconciled existing GitHub attempt: '+s+
   '. Verify the branch and durable PostgreSQL receipt before marking production accepted.');
  if(['reconciled_success','recovered_success','failed_before_write','abandoned'].includes(s)){
   completed=true;disabled('gh-reconcile',true);persistPrepared();
  }
 }else status('Reconciliation '+String(res.data?.status||res.data?.error||'unavailable')+
  '. No repeat GitHub write was sent.');
}
function decodeWebAuthn(value){const padded=value.replace(/-/g,'+').replace(/_/g,'/');return Uint8Array.from(atob(padded+'='.repeat((4-padded.length%4)%4)),c=>c.charCodeAt(0));}
function encodeWebAuthn(value){return btoa(String.fromCharCode(...new Uint8Array(value))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
async function prepareMobile(){
 if(preparing||submitting||submitted||!prepared||!grantRequest)throw Error('prepare-unsubmitted-branch-first');
 const credentialId=mobile('gh-mobile-credential')?.value;
 if(!credentialId||!navigator.credentials?.get)throw Error('enrolled-passkey-required');
 submitting=true;invalidateMobile();mobileDisable('gh-mobile-prepare',true);
 try{
  const plan=prepared,request=grantRequest;
  const c=await requireOk('/api/brain/github-branch-passkey',{mode:'prepare',prepared:plan,credentialId,
   expectedProfileVersion:request.profileVersion,expectedStopVersion:request.stopVersion});
  if(prepared!==plan||c.status!=='prepared'||c.credentialId!==credentialId||c.rpId!==location.hostname||
   !/^passkey-[A-Za-z0-9-]{16,96}$/.test(c.grantId||'')||!/^[-_A-Za-z0-9]{43}$/.test(c.challenge||'')||
   !Number.isFinite(Date.parse(c.expiresAt))||Date.parse(c.expiresAt)<=Date.now())throw Error('invalid-passkey-challenge');
  mobileChallenge=c;mobilePlan=plan;signedEnvelope=null;grantId=null;disabled('gh-submit',true);
  el('gh-envelope').value='';
  mobileDisable('gh-mobile-submit',false);
  status('Review exact branch '+plan.branch+' at '+plan.sourceSha+'; tap Authorize with passkey. One branch, $0.');
 }finally{submitting=false;mobileDisable('gh-mobile-prepare',submitted);}
}
async function submitMobile(){
 if(preparing||submitting||submitted||!mobileChallenge||mobilePlan!==prepared)throw Error('prepare-mobile-approval-first');
 const c=mobileChallenge,plan=prepared;
 if(Date.parse(c.expiresAt)<=Date.now()||sourceSha!==plan.sourceSha||mobile('gh-mobile-credential')?.value!==c.credentialId){
  invalidateMobile();throw Error('prepare-fresh-mobile-challenge');
 }
 submitting=true;mobileDisable('gh-mobile-submit',true);mobileDisable('gh-mobile-prepare',true);
 try{
  // Call WebAuthn immediately from the explicit tap, before any network await.
  const credential=await navigator.credentials.get({publicKey:{challenge:decodeWebAuthn(c.challenge),
   rpId:c.rpId,allowCredentials:[{type:'public-key',id:decodeWebAuthn(c.credentialId)}],
   userVerification:'required',timeout:Math.min(120000,Date.parse(c.expiresAt)-Date.now())}});
  if(!credential||credential.type!=='public-key'||encodeWebAuthn(credential.rawId)!==c.credentialId)
   throw Error('passkey-not-confirmed');
  const a=credential.response;
  const proof={grantId:c.grantId,credentialId:c.credentialId,authenticatorData:encodeWebAuthn(a.authenticatorData),
   clientDataJSON:encodeWebAuthn(a.clientDataJSON),signature:encodeWebAuthn(a.signature)};
  grantId=c.grantId;submitted=true;disabled('gh-submit',true);disabled('gh-reconcile',false);
  persistPrepared();invalidateMobile();
  const res=await call('/api/brain/github-branch-passkey',{mode:'submit',prepared:plan,proof});
  if(res.ok&&res.data.status==='success'&&res.data.branch===plan.branch&&res.data.providerReadbackStatus==='matched'){
   completed=true;persistPrepared();await loadReceipt().catch(()=>receiptStatus('Persisted GitHub branch receipt unavailable.'));
   status('Mobile authorization executed: '+plan.branch+'. Independently verify the receipt before full acceptance.');
  }else status('Mobile attempt: '+String(res.data?.status||res.data?.reason||'unknown')+'. Do not repeat; reconcile existing attempt.');
 }finally{submitting=false;invalidateMobile();mobileDisable('gh-mobile-prepare',submitted);}
}
function wire(id,fn){
 el(id).addEventListener('click',async()=>{
  try{await fn();}catch(e){status('Not confirmed: '+String(e?.message||e));}
 });
}
for(const id of ['gh-prepare','gh-copy','gh-paste','gh-submit','gh-reconcile'])disabled(id,true);
wire('gh-check',check);wire('gh-prepare',prepare);wire('gh-copy',copy);
wire('gh-paste',paste);wire('gh-submit',submit);wire('gh-reconcile',reconcile);
if(mobile('gh-mobile-prepare')){
 wire('gh-mobile-prepare',prepareMobile);wire('gh-mobile-submit',submitMobile);
 mobile('gh-mobile-credential').addEventListener('change',()=>{invalidateMobile();});
}
restorePrepared();
loadReceipt().catch(()=>receiptStatus('Persisted GitHub branch receipt unavailable.'));
})();
