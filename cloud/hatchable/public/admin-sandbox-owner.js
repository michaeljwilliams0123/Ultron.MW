(()=>{
'use strict';
const $=id=>document.getElementById(id);
const owner='michaeljwilliams0123',repo=owner+'/Ultron.MW-Admin-Sandbox';
const rp='ultron-mw-cloud.hatchable.site',endpoint='/api/brain/admin-sandbox-passkey';
let busy=false,prepared=null,locked=false,statusRequest=null;
const fields=['plan','envelope','credential'];
const status=value=>{$('status').textContent=value};
function update(){
 for(const id of fields)$(id).disabled=busy||locked||!!prepared;
 $('load').disabled=busy||locked||!!prepared;
 $('prepare').disabled=busy||locked||!!prepared;
 $('authorize').disabled=busy||locked||!prepared;
 $('reconcile').disabled=busy||!statusRequest;
}
const act=fn=>async()=>{if(busy||locked)return;busy=true;update();
 try{await fn()}catch{status('Request unavailable or denied. No provider write was requested.')}
 finally{busy=false;update()}};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const encode=v=>btoa(String.fromCharCode(...new Uint8Array(v))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const decode=v=>Uint8Array.from(atob(v.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-v.length%4)%4)),x=>x.charCodeAt(0));
const b64=(s,min,max)=>typeof s==='string'&&s.length>=min&&s.length<=max&&/^[A-Za-z0-9_-]+$/.test(s);
async function json(path,body){
 const r=await fetch(path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',
 headers:{Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},
 ...(body===undefined?{}:{body:JSON.stringify(body)})});
 const value=await r.json();if(!r.ok)throw Error('request-denied');return value;
}
async function input(){
 if(location.hostname!==rp||!navigator.credentials?.get)throw Error('passkey-unavailable');
 const plan=JSON.parse($('plan').value),envelope=JSON.parse($('envelope').value),credentialId=$('credential').value;
 if(!exact(plan,['schema','owner','repository','operation','params','expected','idempotencyKey','expiresAt','maxCostCents'])||
 plan.schema!=='ultron.admin.plan.v1'||plan.owner!==owner||plan.repository!==repo||plan.operation!=='repository.settings.update'||
 !exact(plan.params,['setting','value'])||plan.params.setting!=='delete_branch_on_merge'||typeof plan.params.value!=='boolean'||
 !exact(plan.expected,['value'])||plan.expected.value!==!plan.params.value||plan.maxCostCents!==0||
 !/^admin:[a-z0-9][a-z0-9-]{7,90}$/.test(plan.idempotencyKey||'')||
 !(Date.parse(plan.expiresAt)>Date.now()+30000&&Date.parse(plan.expiresAt)<=Date.now()+600000)||
 !exact(envelope,['payload','signature'])||typeof envelope.payload!=='string'||envelope.payload.length>4096||!b64(envelope.signature,86,86)||!b64(credentialId,16,1024))throw Error('invalid-plan');
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(plan)))),v=>v.toString(16).padStart(2,'0')).join('');
 const claims=JSON.parse(envelope.payload);
 if(!/^[A-Za-z0-9_-]{6,256}$/.test(claims.grantId||'')||claims.resource!=='ultron:github:'+repo+':sha256:'+digest)throw Error('grant-mismatch');
 return {plan,envelope,credentialId,digest,grantId:claims.grantId};
}
$('load').addEventListener('click',act(async()=>{
 const r=await json('/api/brain/owner-passkeys');if(r.ok!==true||!Array.isArray(r.credentials))throw Error();
 $('credential').replaceChildren();
 for(const c of r.credentials){if(!b64(c.credentialId,16,1024))continue;const o=document.createElement('option');o.value=c.credentialId;o.textContent=typeof c.label==='string'?c.label:'Owner passkey';$('credential').append(o)}
 status('Select an enrolled Admin-enabled owner passkey.');
}));
$('prepare').addEventListener('click',act(async()=>{
 if(prepared)return;
 const q=await input(),{plan,envelope,credentialId,digest,grantId}=q;
 $('details').textContent=JSON.stringify({repository:repo,operation:plan.operation,setting:plan.params.setting,before:plan.expected.value,after:plan.params.value,idempotencyKey:plan.idempotencyKey,planDigest:digest,grantId,expiresAt:plan.expiresAt,paidSpendCents:0},null,2);
 if(!confirm('Prepare ONE owner proof for '+repo+' / delete_branch_on_merge: '+plan.expected.value+' → '+plan.params.value+'? No provider write.'))return;
 // An ambiguous preparation may have consumed the signed envelope. Never retry it.
 locked=true;update();$('envelope').value='';
 const c=await json(endpoint,{mode:'prepare-signed',plan,credentialId,envelope});
 if(c.ok!==true||c.status!=='prepared'||c.grantId!==grantId||c.credentialId!==credentialId||c.rpId!==rp||
 c.planDigest!==digest||c.userVerification!=='required'||c.providerWrites!==0||
 !/^admin-stepup-[0-9a-f-]{36}$/.test(c.challengeId||'')||!b64(c.challenge,43,43)||
 !(Date.parse(c.expiresAt)>Date.now()+30000&&Date.parse(c.expiresAt)<=Date.parse(plan.expiresAt)))throw Error('challenge-mismatch');
 prepared={plan,credentialId,digest,grantId,challenge:c};locked=false;
 status('Exact plan prepared. Review the details, then confirm with your passkey.');
}));
$('authorize').addEventListener('click',act(async()=>{
 if(!prepared)return;
 const {plan,credentialId,digest,grantId,challenge:c}=prepared;
 if(Date.parse(c.expiresAt)<=Date.now()+5000){locked=true;prepared=null;throw Error('challenge-expired')}
 if(!confirm('Verify this exact owner proof for '+repo+'? No provider write.'))return;
 const assertion=await navigator.credentials.get({publicKey:{challenge:decode(c.challenge),rpId:rp,allowCredentials:[{type:'public-key',id:decode(credentialId)}],userVerification:'required',timeout:Math.min(120000,Date.parse(c.expiresAt)-Date.now())}});
 if(!assertion||assertion.type!=='public-key'||encode(assertion.rawId)!==credentialId||Date.parse(c.expiresAt)<=Date.now())throw Error('assertion-mismatch');
 const proof={challengeId:c.challengeId,authenticatorData:encode(assertion.response.authenticatorData),clientDataJSON:encode(assertion.response.clientDataJSON),signature:encode(assertion.response.signature)};
 // The response can be lost after committing proof. Lock before the only submission.
 statusRequest={mode:'status',plan,grantId,credentialId,challengeId:c.challengeId};
 locked=true;prepared=null;update();
 try{
 const result=await json(endpoint,{mode:'submit',plan,grantId,credentialId,proof});
 if(result.ok!==true||result.status!=='verified'||result.challengeId!==c.challengeId||result.planDigest!==digest||result.providerWrites!==0)throw Error();
 status('Owner proof verified. No provider write performed. Execution remains a separate step.');
 }catch{status('Proof outcome uncertain or unavailable. Do not resubmit; inspect the durable challenge before proceeding. No provider write requested.')}
}));
$('reconcile').addEventListener('click',async()=>{
 if(busy||!statusRequest)return;busy=true;update();
 try{
 const q=statusRequest,r=await json(endpoint,q);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(q.plan)))),v=>v.toString(16).padStart(2,'0')).join('');
 if(r.ok!==true||r.grantId!==q.grantId||r.challengeId!==q.challengeId||r.planDigest!==digest||
 r.authorizesExecution!==false||r.providerWrites!==0||
 typeof r.proofVerified!=='boolean'||typeof r.proofConsumed!=='boolean'||typeof r.expired!=='boolean'||
 r.status!==(r.proofVerified?'observed':'prepared')||
 !['not-recorded','reserved','verified','reconcile-required','reconciled-verified','aborted-before-dispatch'].includes(r.executionState)||
 (r.proofConsumed&&!r.proofVerified)||(r.executionState!=='not-recorded'&&!r.proofConsumed))throw Error();
 if(!r.proofVerified)status('No committed proof observed. Submission remains locked; do not retry this challenge.');
 else if(r.executionState==='not-recorded')status('Owner proof verified by ledger readback. No provider write recorded. Execution remains separate.');
 else status('Owner proof observed; ledger execution state: '+r.executionState+'. Independent provider acceptance remains separate.');
 }catch{status('Status unavailable or mismatched. Submission remains locked; do not retry.')}
 finally{busy=false;update()}
});
update();
})();