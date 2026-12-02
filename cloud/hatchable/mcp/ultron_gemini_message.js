import {api,config} from 'hatchable';

const MODEL='gemini-3.5-flash-lite';
const MAX_MESSAGE=4000;
const MAX_REPLY=6000;
const held=reason=>({ok:false,reason});

export const access='admin';
export default {
 name:'ultron_gemini_message',
 description:'Send one explicit user-requested text message to Google Gemini and return the reply. Use only when the user asks to send that text to Gemini. Send only the requested message. Google receives the text and the free tier may use it to improve products.',
 inputSchema:{
  type:'object',required:['message'],additionalProperties:false,
  properties:{message:{type:'string',minLength:1,maxLength:4000}}
 },
 async handler(args,ctx){
  const message=args?.message;
  if(typeof message!=='string'||message.length>MAX_MESSAGE||!message.trim()||
    Object.keys(args).length!==1) return held('invalid-message');

  // This is an operator attestation. Google enforces the free plan at the
  // provider project. The configured connection must use an unbilled project.
  const settings=ctx?.config??config;
  try{
   if(await settings?.get('ULTRON_GEMINI_FREE_PROJECT_VERIFIED')!=='true')
    return held('free-project-not-verified');
  }catch{return held('free-project-not-verified');}

  const broker=ctx?.api??api;
  if(typeof broker?.call!=='function') return held('gemini-connection-required');

  let response;
  try{
   response=await broker.call('gemini_message',{
    method:'POST',path:'/v1beta/models/'+MODEL+':generateContent',
    body:{contents:[{role:'user',parts:[{text:message}]}],generationConfig:{maxOutputTokens:512}}
   });
  }catch(error){
   // The isolate can serialize SetupRequired as an unstructured gateway error.
   const missingBinding=typeof error?.message==='string'&&
    error.message.startsWith('gateway internal/api/call 412: API "gemini_message" is not connected.');
   return held(error?.code==='SetupRequired'||missingBinding?'gemini-connection-required':'gemini-unavailable');
  }
  if(response?.status===429) return held('gemini-quota-exhausted');
  if(response?.status===401||response?.status===403) return held('gemini-connection-required');
  if(response?.status!==200) return held('gemini-unavailable');

  const candidate=response.body?.candidates?.[0];
  const parts=candidate?.content?.parts;
  if(!Array.isArray(parts)||!['STOP','MAX_TOKENS'].includes(candidate.finishReason))
   return held('gemini-no-text-reply');

  let reply='';
  for(const part of parts){
   if(part?.thought!==true&&typeof part?.text==='string') reply+=part.text;
  }
  if(!reply.trim()) return held('gemini-no-text-reply');
  return {
   ok:true,provider:'google-gemini',model:MODEL,reply:reply.slice(0,MAX_REPLY),
   truncated:reply.length>MAX_REPLY||candidate.finishReason==='MAX_TOKENS'
  };
 }
};
