import {db,scheduler,config,events} from 'hatchable';
import {notifyOwner} from 'lib/owner-live-events.js';
import {verifyComposioWake,admitSignedEvent} from 'lib/signed-event-inbox.js';
export const access='public';
export const methods=['POST'];
const schema='ultron.composio-event-admission.v1';
function bad(res,status,error){return res.status(status).json({schema,ok:false,error});}
export default async function(req,res){
 let secret,bindingsJson;
 try{
  secret=await config.get('COMPOSIO_WEBHOOK_SECRET');
  bindingsJson=await config.get('ULTRON_COMPOSIO_TRIGGER_BINDINGS');
  if(typeof secret!=='string'||new TextEncoder().encode(secret).length<32||
   typeof bindingsJson!=='string'||!bindingsJson)throw Error('unconfigured');
 }catch{return bad(res,503,'composio-ingress-unconfigured');}
 const h=req.headers||{};
 let event;
 try{event=await verifyComposioWake({raw:req.rawBody,delivery:h['webhook-id'],
  timestamp:h['webhook-timestamp'],signature:h['webhook-signature'],secret,bindingsJson});}
 catch(e){return bad(res,e?.message==='composio-bindings-invalid'?503:403,'composio-event-not-admitted');}
 try{
  const result=await admitSignedEvent({db,scheduler,event});
  if(!result.ok)return bad(res,result.error==='queue-full'?429:409,result.error);
  if(result.created)await notifyOwner(events,'task');
  return res.status(result.created?202:200).json({schema,ok:true,
   status:result.created?'admitted-not-executed':'duplicate-delivery',
   immediateScheduled:result.immediateScheduled===true});
 }catch(e){return bad(res,e?.message==='delivery-id-conflict'?409:503,'composio-admission-unavailable');}
}
