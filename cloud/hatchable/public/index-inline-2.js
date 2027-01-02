(()=>{
'use strict';
const button=document.getElementById('task-refresh');
const status=document.getElementById('task-status');
const list=document.getElementById('task-list');
async function refresh(){
 button.disabled=true;
 status.textContent='Reading live cloud task ledger…';
 try{
  const response=await fetch('/api/brain/tasks',{method:'GET',credentials:'same-origin',cache:'no-store'});
  if(!response.ok)throw Error(response.status===401||response.status===403?'owner-authentication-required':'ledger-http-'+response.status);
  const body=await response.json();
  if(!Array.isArray(body.tasks))throw Error('invalid-ledger-response');
  list.replaceChildren();
  for(const task of body.tasks.slice(0,12)){
   const item=document.createElement('li');
   const title=document.createElement('strong');
   title.textContent=String(task.objective||'unknown')+' — '+String(task.status||'unknown');
   const details=document.createElement('span');
   const sha=task.last_result?.sha;
   details.textContent='Task '+String(task.id)+' · attempts '+String(task.attempts??'?')+
    (sha?' · source '+String(sha).slice(0,12):' · no source SHA observed');
   item.append(title,details);list.append(item);
  }
  status.textContent=body.tasks.length+' persisted task records returned; displaying latest '+Math.min(body.tasks.length,12)+'.';
 }catch(err){
  list.replaceChildren();
  status.textContent='Cloud task readback unavailable: '+String(err.message||'unknown-error')+'. No success assumed.';
 }finally{button.disabled=false}
}
const inspection=document.getElementById('inspection-form');
const select=document.getElementById('inspect-objective');
const submit=document.getElementById('inspect-submit');
const inspectionStatus=document.getElementById('inspect-status');
let pending=null;
inspection.addEventListener('submit',async event=>{
 event.preventDefault();
 const objective=select.value;
 if(!['repo.inspect','repo.prs','repo.ci','site.render','council.review'].includes(objective))return;
 if(!pending||pending.objective!==objective)
  pending={action:'queue',objective,key:'owner-ui-inspect-'+crypto.randomUUID()};
 submit.disabled=true;
 inspectionStatus.textContent='Submitting '+objective+' with a persistent idempotency key…';
 try{
  const response=await fetch('/api/brain/tasks',{method:'POST',credentials:'same-origin',
   cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(pending)});
  const body=await response.json();
  if(!response.ok||!body.ok)throw Error(body.error||'queue-unconfirmed-'+response.status);
  inspectionStatus.textContent='Request '+objective+' accepted; check the live ledger for the terminal observation.';
  pending=null;
  refresh();
  window.dispatchEvent(new Event('ultron:task-queued'));
 }catch(err){
  inspectionStatus.textContent='Submission unconfirmed ('+String(err.message||'unknown')+
   '). Retry the unchanged objective to reuse the same key; do not assume an effect.';
 }finally{submit.disabled=false}
});
button.addEventListener('click',refresh);
window.addEventListener('ultron:realtime-change',refresh);
refresh();
})();
