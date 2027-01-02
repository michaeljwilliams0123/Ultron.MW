(()=>{
'use strict';
const uri='/api/brain/autonomy';
const modes={
observe:{operations:['research.public','repo.inspect','plan.create','test.local','evidence.read'],
limits:{maxFiles:4,maxFileBytes:6500,maxTotalBytes:18000,maxConcurrent:1,maxSteps:8}},
build:{operations:['research.public','repo.inspect','plan.create','test.local','evidence.read','branch.create','branch.update','pr.open','pr.comment','verify.dispatch','capability.sandbox.propose','capability.sandbox.test','cloud.note.create'],
limits:{maxFiles:12,maxFileBytes:24000,maxTotalBytes:96000,maxConcurrent:4,maxSteps:32}},
release:{operations:['research.public','repo.inspect','plan.create','test.local','evidence.read','branch.create','branch.update','pr.open','pr.comment','verify.dispatch','capability.sandbox.propose','capability.sandbox.test','cloud.note.create','pr.squash.merge','deploy.reversible'],
limits:{maxFiles:24,maxFileBytes:36000,maxTotalBytes:192000,maxConcurrent:4,maxSteps:48}}
};
const all=[...modes.release.operations,'owner.passkey.enroll'];
const ids=['preset','maxFiles','maxConcurrent','maxSteps','reason'];
const el=id=>document.getElementById(id);
let profile=null;
let pendingCloud=null;
const nextCloudKey=()=> 'cloud:note:'+crypto.randomUUID();
el('cloudKey').value=nextCloudKey();
function message(txt,bad=false){el('status').textContent=txt;el('status').classList.toggle('error',bad)}
function enable(on){for(const id of ids)el(id).disabled=!on;el('save').disabled=!on;
 for(const x of document.querySelectorAll('#operations input'))x.disabled=!on;
 el('cloudSubmit').disabled=!on||!profile?.allowedOperations.includes('cloud.note.create')||profile.paused}
function drawOps(active){el('operations').replaceChildren();
 for(const op of all){const label=document.createElement('label'),box=document.createElement('input'),span=document.createElement('span');
 box.type='checkbox';box.value=op;box.checked=active.includes(op);box.disabled=!profile;
 span.textContent=op.replaceAll('.',' · ');label.append(box,span);el('operations').appendChild(label)}
}
function refresh(p){profile=p;el('preset').value=p.preset;el('maxFiles').value=p.limits.maxFiles;
 el('maxConcurrent').value=p.limits.maxConcurrent;el('maxSteps').value=p.limits.maxSteps;
 el('revision').textContent='Version '+p.version;el('pause').textContent=p.paused?'PAUSED — no new work permitted':'Not paused (separate execution grants still required)';
 drawOps(p.allowedOperations);enable(true);
 message('Authenticated preferences loaded. No execution authority has been granted.')}
el('cloudForm').addEventListener('submit',async event=>{
 event.preventDefault();if(!profile||el('cloudSubmit').disabled)return;
 const key=el('cloudKey').value,kind=el('cloudKind').value,body=el('cloudBody').value.trim();
 if(!body)return;
 if(!pendingCloud||pendingCloud.key!==key||pendingCloud.kind!==kind||pendingCloud.body!==body){
  pendingCloud={key,kind,body,expectedProfileVersion:profile.version,
   expectedStopVersion:profile.stopVersion};
 }
 enable(false);el('cloudResult').textContent='Writing and reading back the cloud receipt…';
 try{
  const response=await fetch('/api/brain/cloud-action',{method:'POST',credentials:'same-origin',
   cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(pendingCloud)});
  const result=await response.json();
  if(!response.ok||!result.ok)throw Error(result.reason||'cloud-action-unverified');
  el('cloudResult').textContent='Cloud note '+result.noteId+' confirmed with receipt '+result.receiptId+'.';
  pendingCloud=null;el('cloudBody').value='';el('cloudKey').value=nextCloudKey();
 }catch(error){el('cloudResult').textContent='Action unconfirmed: '+String(error.message||error)+
  '. Retry with the same key and unchanged note.';}
 enable(true);
});
el('preset').addEventListener('change',()=>{const p=modes[el('preset').value];drawOps(p.operations);
 for(const key of ['maxFiles','maxConcurrent','maxSteps'])el(key).value=p.limits[key]});
el('form').addEventListener('submit',async event=>{
 event.preventDefault();if(!profile)return;
 const selected=[...el('operations').querySelectorAll('input:checked')].map(x=>x.value);
 const limits={...modes[el('preset').value].limits,
 maxFiles:Number(el('maxFiles').value),maxConcurrent:Number(el('maxConcurrent').value),
 maxSteps:Number(el('maxSteps').value)};
 const data={expectedVersion:profile.version,preset:el('preset').value,
 allowedOperations:selected,limits,reason:el('reason').value.trim()};
 enable(false);message('Validating and saving owner preference…');
 try{const r=await fetch(uri,{method:'POST',credentials:'same-origin',cache:'no-store',
 headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const payload=await r.json();
 if(!r.ok||!payload.ok||!payload.profile)throw Error(payload.error||'change-not-accepted');
 refresh(payload.profile);
 message(payload.reconciled?'Saved; readback reconciled an uncertain write.':'Saved and independently read back preference version '+payload.profile.version+'.');
 }catch(e){message('Preference not confirmed: '+String(e.message||'unknown-error')+'. Refresh before retrying.',true);
 enable(true)}
});
async function load(){
 enable(false);
 try{const r=await fetch(uri,{credentials:'same-origin',cache:'no-store'});
 if(!r.ok)throw Error(r.status===401||r.status===403?'owner-authentication-required':'owner-profile-unavailable-'+r.status);
 const payload=await r.json();if(!payload.ok||!payload.profile)throw Error('owner-profile-unavailable');
 refresh(payload.profile);
 }catch(e){message('Owner controls unavailable: '+String(e.message||'authentication-or-deployment-pending')+'. Sign in through the Hatchable owner session.',true);el('pause').textContent='Not independently read';}
}
load();
})();
