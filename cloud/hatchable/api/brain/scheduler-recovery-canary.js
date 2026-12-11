import {db,scheduler} from 'hatchable';
import {recoverMissedHours,resolveRecoveryCanaryWindow} from 'lib/scheduler-recovery.js';
export const access='admin';
export const methods=['POST'];
const KEY=/^[a-z0-9](?:[a-z0-9-]{6,46}[a-z0-9])$/;
export default async function(req,res){
 const key=typeof req.body?.key==='string'?req.body.key:'';
 if(!KEY.test(key))return res.status(422).json({error:'recovery-canary-key-invalid'});
 let window;
 try{window=resolveRecoveryCanaryWindow({key,now:new Date()});}
 catch{return res.status(422).json({error:'recovery-canary-window-invalid'});}
 // Only the recovery-canary- namespace is used; v2 key fixes the UTC slot.
 const recovery=await recoverMissedHours({db,...window,lookbackHours:1});
 let continuation_scheduled=false;
 if(recovery.recoveredCount>0){
  try{
   await scheduler.now('/api/brain/run',{via:'scheduler-recovery-live-canary'});
   continuation_scheduled=true;
  }catch{continuation_scheduled=false;}
 }
 return res.json({canary:true,scheduled_count:recovery.recoveredCount,
  recovery_window_hours:recovery.windowHours,
  recovery_slot:recovery.newestHour,request_window_mode:window.mode,
  receipt_event_type:recovery.receiptEventType,
  evidence_class:recovery.evidenceClass,continuation_scheduled,
  mode:'explicit-live-canary-not-slo'});
}
