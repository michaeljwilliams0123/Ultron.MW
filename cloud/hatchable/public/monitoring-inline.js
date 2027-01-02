(function () {
 'use strict';
 const byId = id => document.getElementById('monitor-' + id);
 const refresh = byId('refresh');
 const stamp = byId('observed');
 let running = false;
 const sources = [
  {id:'runtime',path:'/api/brain/status-public',read:d=>{
   if(d && d.ok===true && d.status==='active')return ['Responding','Last event: '+(d.lastEventAt||'not observed')+'; scheduled: '+(d.scheduler||'unverified')+'.','healthy'];
   if(d && d.status==='paused')return ['Paused','Runtime reports a pause; no task execution should be inferred.','hold'];
   return ['Unavailable','Runtime did not confirm an active state.','unavailable'];
  }},
  {id:'scheduler',path:'/api/brain/scheduler-audit',read:d=>{
   const valid=(w,h)=>{
    const fields=['expectedSlots','recordedSlots','missingSlots','completedSlots','pendingSlots','historicalReconciled','pickupSloBreaches','onTimeFirstAttemptCandidates','onTime60sFirstAttemptCandidates'];
    return w?.windowHours===h&&typeof w.windowEndSlot==='string'&&fields.every(k=>Number.isSafeInteger(w[k])&&w[k]>=0)&&
     w.expectedSlots===h&&w.recordedSlots+w.missingSlots===h&&w.completedSlots+w.pendingSlots<=w.recordedSlots&&
     w.historicalReconciled<=w.recordedSlots&&w.pickupSloBreaches<=w.recordedSlots&&
     w.onTime60sFirstAttemptCandidates<=w.onTimeFirstAttemptCandidates&&w.onTimeFirstAttemptCandidates<=w.completedSlots;
   };
   if(d?.schema!=='ultron.scheduler-audit.v1'||!valid(d.last24h,24)||!valid(d.last7d,168))
    return ['Unverified','Scheduler audit returned missing or inconsistent evidence.','unknown'];
   const summary=w=>w.completedSlots+'/'+w.expectedSlots+' completed; '+w.pickupSloBreaches+' pickup breaches; '+w.missingSlots+' missing; '+w.onTime60sFirstAttemptCandidates+'/'+w.expectedSlots+' within 60s on first attempt; '+w.historicalReconciled+' historical reconciliations.';
   const degraded=[d.last24h,d.last7d].some(w=>w.pickupSloBreaches>0||w.missingSlots>0||w.completedSlots<w.expectedSlots||w.onTime60sFirstAttemptCandidates<w.expectedSlots||w.historicalReconciled>0);
   return [degraded?'Timing gaps observed':'Timing candidates observed',
    '24h: '+summary(d.last24h)+' 7d: '+summary(d.last7d)+' Closed window: '+d.last24h.windowEndSlot+'. Recovery and first-attempt candidates do not establish acceptance.',
    degraded?'hold':'unknown'];
  }},
  {id:'edge',path:'/api/brain/cloudflare-edge-health',read:d=>{
   if(d && d.state==='observed' && d.executionAuthorized===false && d.ingressAccepting===true)
    return ['Ingress accepting','Staging admission observed. This does not grant execution or GitHub access.','healthy'];
   if(d && d.state==='observed' && d.executionAuthorized===false && d.ingressAccepting===false)
    return ['Staging ingress closed','Staging is reachable but not accepting ingress; execution remains unauthorized.','hold'];
   return ['Unverified','No accepted edge health readback was returned.','unknown'];
  }},
  {id:'autonomy',path:'/api/brain/autonomy',read:d=>{
   const p=d&&d.profile;
   if(d&&d.ok===true&&p&&p.maxPaidCents===0&&p.paused===false&&Number.isInteger(p.version))
    return ['Profile valid · v'+p.version,'Preset: '+String(p.preset||'unknown')+'; $0 paid ceiling; execution authority is separate.','healthy'];
   if(p&&p.paused===true)return ['Paused','Owner profile is currently paused.','hold'];
   return ['Unverified','Owner profile could not be validated.','unavailable'];
  }},
  {id:'release',path:'/api/brain/release-proof',read:d=>{
   if(d&&d.verified===true&&d.council?.verified===true&&d.deployment?.verified===true&&d.ci?.verified===true)
    return ['Accepted','All independent release evidence returned verified=true.','healthy'];
   if(d&&d.verified===false){
    const missing=Array.isArray(d.driftDetails?.missingGates)?d.driftDetails.missingGates.filter(x=>typeof x==='string').slice(0,5).join(', '):'not supplied';
    return ['Not accepted','CI: '+(d.ci?.verified===true?'verified':'unverified')+'; missing: '+missing+'.','hold'];
   }
   return ['Unverified','Release evidence has not been independently confirmed.','unknown'];
  }}
 ];
 function set(id,state,detail,level){
  byId(id).dataset.state=level;
  byId(id+'-state').textContent=state;
  byId(id+'-detail').textContent=detail;
 }
 async function check(s){
  try{
   const response=await fetch(s.path,{method:'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
   if(!response.ok){
    const auth=response.status===401||response.status===403;
    set(s.id,response.status===403?'Owner access required':auth?'Owner sign-in required':'Readback unavailable',auth?'Protected route returned HTTP '+response.status+'.':'Endpoint returned HTTP '+response.status+'.','unknown');
    return;
   }
   const data=await response.json();
   const [state,detail,level]=s.read(data);
   set(s.id,state,detail,level);
  }catch{
   set(s.id,'Readback unavailable','Network or response error. No healthy state inferred.','unknown');
  }
 }
 async function run(){
  if(running)return;
  running=true;refresh.disabled=true;stamp.textContent='Checking live read-only sources...';
  try{await Promise.all(sources.map(check));stamp.textContent='Readback completed: '+new Date().toLocaleString()+'. Host logs and Cloudflare telemetry remain separate.';}
  finally{running=false;refresh.disabled=false;}
 }
 refresh.addEventListener('click',run);
 void run();
})();
