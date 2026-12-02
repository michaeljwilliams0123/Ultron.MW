import {prepareRelayNotify,executeRelayNotify} from 'lib/mcp-relay-v3.js';

export const access='admin';
export default {
 name:'ultron_relay_notify',
 description:'Prepare or authorize a bounded ULTRON-WEBHOOK-v3 cross-agent notification (ChatGPT/Gemini/Grok).',
 inputSchema:{type:'object',required:['mode','request'],additionalProperties:false,properties:{
  mode:{type:'string',enum:['prepare','submit']},
  request:{type:'object',required:['sender','recipient','messageId','eventType','expectedProfileVersion','expectedStopVersion'],
   additionalProperties:false,properties:{
    sender:{type:'string',enum:['ChatGPT','Gemini','Grok']},
    recipient:{type:'string',enum:['ChatGPT','Gemini','Grok']},
    messageId:{type:'string'},
    correlationId:{type:['string','null']},
    eventType:{type:'string',enum:['coordination','verification','canary','receipt']},
    expectedProfileVersion:{type:'integer',minimum:1},
    expectedStopVersion:{type:'integer',minimum:1}
   }},
  envelope:{type:'object',required:['payload','signature'],additionalProperties:false,
   properties:{payload:{type:'string'},signature:{type:'string'}}}
 }},
 async handler(args,ctx){
  if(args?.mode==='prepare')return prepareRelayNotify(args.request);
  if(args?.mode==='submit')return executeRelayNotify({
   db:ctx?.db,config:ctx?.config,request:args.request,envelope:args.envelope});
  return {ok:false,status:'held',reason:'invalid-mode'};
 }
};
