import {prepareRelayAck,executeRelayAck} from 'lib/mcp-relay-v3.js';

export const access='admin';
export default {
 name:'ultron_relay_ack',
 description:'Prepare or authorize a fenced ULTRON-WEBHOOK-v3 acknowledgment (ChatGPT/Gemini/Grok).',
 inputSchema:{type:'object',required:['mode','request'],additionalProperties:false,properties:{
  mode:{type:'string',enum:['prepare','submit']},
  request:{type:'object',required:['agent','messageId','leaseToken','fencingGeneration','expectedProfileVersion','expectedStopVersion'],
   additionalProperties:false,properties:{
    agent:{type:'string',enum:['ChatGPT','Gemini','Grok']},
    messageId:{type:'string'},
    leaseToken:{type:'string'},
    fencingGeneration:{type:'integer',minimum:1},
    expectedProfileVersion:{type:'integer',minimum:1},
    expectedStopVersion:{type:'integer',minimum:1}
   }},
  envelope:{type:'object',required:['payload','signature'],additionalProperties:false,
   properties:{payload:{type:'string'},signature:{type:'string'}}}
 }},
 async handler(args,ctx){
  if(args?.mode==='prepare')return prepareRelayAck(args.request);
  if(args?.mode==='submit')return executeRelayAck({
   db:ctx?.db,config:ctx?.config,request:args.request,envelope:args.envelope});
  return {ok:false,status:'held',reason:'invalid-mode'};
 }
};
