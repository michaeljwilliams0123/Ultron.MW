import {db,scheduler,events,config} from 'hatchable';
import {verifySchedulerWake} from 'lib/scheduler-edge-auth.js';
import {dispatchHourly} from 'lib/scheduler-dispatch.js';
export const access='public';
export const methods=['POST'];
export default async function(req,res){
 res.setHeader('Cache-Control','private, no-store');
 if(req.method!=='POST')return res.status(405).json({status:'denied'});
 const now=new Date();
 let verified;
 try{
  verified=await verifySchedulerWake({secret:await config.get('SCHEDULER_EDGE_SECRET'),body:req.body,now:now.getTime()});
 }catch{return res.status(403).json({status:'denied'});}
 if(!verified)return res.status(403).json({status:'denied'});
 try{
  const result=await dispatchHourly({db,scheduler,events,now,scheduledHour:verified.slotKey,invocationTrigger:'cloudflare-cron'});
  return res.json(result);
 }catch{return res.status(503).json({status:'dispatch-uncertain',reconcileBeforeRetry:true});}
}
