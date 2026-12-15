/** Optional workstation-only proposer transport. No shell, credentials, remote
 * endpoints, model downloads or paid fallback. The repair coordinator still
 * owns authorization, exact-head patch validation and independent CI. */
const ENDPOINT='http://127.0.0.1:11434/api/chat';
const MODEL='qwen3:8b';
const MAX_RESPONSE_BYTES=65536;
const invalid=()=>Error('ollama-repair-response-invalid');

async function boundedJson(response){
 if(!response.ok||!response.body)throw invalid();
 const reader=response.body.getReader();
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let size=0,body='';
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>MAX_RESPONSE_BYTES)throw invalid();
   body+=decoder.decode(value,{stream:true});
  }
  body+=decoder.decode();
  return JSON.parse(body);
 }catch{
  try{await reader.cancel();}catch{}
  throw invalid();
 }finally{reader.releaseLock();}
}

export function createLocalOllamaRepairModel({fetcher=globalThis.fetch}={}){
 if(typeof fetcher!=='function')throw Error('ollama-repair-transport-invalid');
 return async function model(messages){
  if(!Array.isArray(messages)||messages.length!==2||
    messages[0]?.role!=='system'||messages[1]?.role!=='user'||
    messages.some(m=>typeof m?.content!=='string'||!m.content.trim()||
      m.content.length>12000))
   throw Error('ollama-repair-request-invalid');
  const response=await fetcher(ENDPOINT,{
   method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
   signal:AbortSignal.timeout(180000),
   body:JSON.stringify({model:MODEL,stream:false,think:false,format:'json',
    messages:messages.map(({role,content})=>({role,content})),
    options:{temperature:0,num_predict:400,num_ctx:8192}})
  });
  const result=await boundedJson(response);
  const content=result?.message?.content;
  if(result?.model!==MODEL||result?.done!==true||result?.done_reason!=='stop'||
    result?.message?.role!=='assistant'||typeof content!=='string'||
    !content.trim()||content.length>15000)throw invalid();
  return content;
 };
}
