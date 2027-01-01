'use strict';
const input=document.getElementById('work-input'),result=document.getElementById('result');
document.getElementById('run-task').addEventListener('click',async()=>{
 const query=new URLSearchParams(location.search);
 const objectiveId=query.get('objectiveId'),sourceSha=query.get('sourceSha'),
 issueNumber=Number(query.get('issueNumber')),marker=input.value.trim();
 if(!/^[A-Za-z0-9._:-]{10,80}$/.test(objectiveId||'')||
    !/^[a-f0-9]{40}$/.test(sourceSha||'')||
    !Number.isSafeInteger(issueNumber)||issueNumber<1||
    !/^[A-Za-z][A-Za-z0-9_-]{3,79}$/.test(marker)){
  result.textContent='Invalid approved objective';return;
 }
 result.textContent='Submitting authenticated write';
 const payload=JSON.stringify({schema:'ultron.browser-write.v1',phase:'submit',
   objectiveId,sourceSha,marker,issueNumber});
 try{
  const response=await fetch('/api/brain/browser-write-acceptance',{
   method:'POST',credentials:'omit',cache:'no-store',
   headers:{'content-type':'application/json'},body:payload});
  const receipt=await response.json();
  result.textContent=response.ok&&receipt.ok&&
    Number.isSafeInteger(receipt.receiptId)&&receipt.receiptId>0?
    'Persisted: '+marker:'Write denied or reconciliation needed';
 }catch{result.textContent='Write uncertain; independent readback required';}
});

const {origin,pathname}=location;
const canaryOrigins=['https://ultron-mw-cloud.hatchable.site','https://ultron-edge-shield.mahoraga-mjw0123.workers.dev'];
const canaryPaths=['/browser-write-acceptance','/browser-write-acceptance.html'];
if(window.top===window&&canaryOrigins.includes(origin)&&canaryPaths.includes(pathname)&&
   typeof document.modelContext?.registerTool==='function'){
 // The WebMCP tool advertises a public read only. The authenticated write remains a separate control.
 Promise.resolve().then(()=>document.modelContext.registerTool({
  name:'read_ultron_browser_canary',
  description:'Read the public origin and path of the Ultron browser acceptance page.',
  inputSchema:{type:'object',additionalProperties:false},
  annotations:{readOnlyHint:true},
  async execute(input={}){
   if(!input||typeof input!=='object'||Array.isArray(input)||Reflect.ownKeys(input).length)
    throw TypeError('The canary takes no arguments');
   return {schema:'ultron.browser-webmcp-canary.v1',origin,path:pathname};
  },
 })).catch(()=>{});
}
