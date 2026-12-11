import { db,scheduler,events } from 'hatchable';
import {dispatchHourly} from 'lib/scheduler-dispatch.js';
export const access='scheduler';
export const methods=['POST'];
export default async function(req,res){
 const now=new Date();
 // Only the dedicated authenticated edge route can assert Cloudflare provenance.
 const raw=req.headers?.['x-hatchable-trigger'];
 const invocationTrigger=raw==='cron'?'cron':'unknown';
 return res.json(await dispatchHourly({db,scheduler,events,now,scheduledHour:now.toISOString().slice(0,13)+':00Z',invocationTrigger}));
}
