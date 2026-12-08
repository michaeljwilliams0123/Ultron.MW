/**
 * Strict GitHub REST transport for the separately configured Admin App.
 * Only known admin-executor routes are reachable; injected getToken() must
 * return an already-authorized installation token from trusted server memory.
 * No token minting, token persistence, workflow secret access, or retries.
 */
const ROOT='/repos/michaeljwilliams0123/Ultron.MW';
const WORKFLOW='(?:verify\\.yml|council-debate\\.yml)';
const ROUTES=[
 ['GET',new RegExp('^'+ROOT+'$')],
 ['PATCH',new RegExp('^'+ROOT+'$')],
 ['GET',new RegExp('^'+ROOT+'/actions/runs/[1-9][0-9]*$')],
 ['POST',new RegExp('^'+ROOT+'/actions/runs/[1-9][0-9]*/(?:rerun-failed-jobs|cancel)$')],
 ['GET',new RegExp('^'+ROOT+'/actions/workflows/'+WORKFLOW+'$')],
 ['POST',new RegExp('^'+ROOT+'/actions/workflows/'+WORKFLOW+'/dispatches$')],
 ['PUT',new RegExp('^'+ROOT+'/actions/workflows/'+WORKFLOW+'/(?:enable|disable)$')],
 ['GET',new RegExp('^'+ROOT+'/hooks/[1-9][0-9]*$')],
 ['POST',new RegExp('^'+ROOT+'/hooks/[1-9][0-9]*/pings$')],
];
function routeAllowed(method,path){
 if(path!==ROOT&&!path.startsWith(ROOT+'/'))return false;
 return ROUTES.some(([m,re])=>m===method&&re.test(path));
}
export function createAdminGitHubTransport(options={}){
 return createTransport(options,routeAllowed,()=>true);
}
// Narrow dedicated path. No caller-controlled repository or generic admin route.
const SANDBOX_ROOT='/repos/michaeljwilliams0123/Ultron.MW-Admin-Sandbox';
export function createAdminSandboxGitHubTransport(options={}){
 return createTransport(options,(method,path)=>path===SANDBOX_ROOT&&(method==='GET'||method==='PATCH'),
  (method,body)=>{
   if(method==='GET')return body===undefined;
   if(body===undefined)return false;
   const data=JSON.parse(body);
   return data!==null&&typeof data==='object'&&!Array.isArray(data)&&
    Object.keys(data).length===1&&typeof data.delete_branch_on_merge==='boolean';
  });
}
function createTransport({getToken,fetchImpl=globalThis.fetch},allowed,bodyAllowed){
 if(typeof getToken!=='function'||typeof fetchImpl!=='function')
  throw Error('Admin transport credential provider required');
 return Object.freeze({
  request:async(method,path,data)=>{
   if(typeof method!=='string'||typeof path!=='string'||
     !allowed(method,path)||path.includes('?')||path.includes('#'))
    throw Error('Admin transport path or method denied');
   // Capture the exact request bytes before any asynchronous credential
   // operation. Mutable caller objects must not change a reviewed action
   // after token issuance or silently widen its submitted payload.
   let serializedBody;
   try {
     if(data!==undefined){
       serializedBody=JSON.stringify(data);
       if(typeof serializedBody!=='string')
         throw Error('invalid body');
     }
   }catch{
     throw Error('Admin transport request body invalid');
   }
   if(!bodyAllowed(method,serializedBody))throw Error('Admin transport request body denied');
   const grant=await getToken();
   if(!grant||typeof grant.token!=='string'||grant.token.length<1)
    throw Error('Admin transport credential unavailable');
   const headers={
    Accept:'application/vnd.github+json',
    Authorization:'Bearer '+grant.token,
    'X-GitHub-Api-Version':'2026-03-10',
   };
   if(serializedBody!==undefined)headers['Content-Type']='application/json';
   let response;
   try{
    response=await fetchImpl('https://api.github.com'+path,{
     method,headers,redirect:'error',
     ...(serializedBody===undefined?{}:{body:serializedBody}),
     signal:AbortSignal.timeout(15000),
    });
   }catch{
    // An outbound mutation may have committed; caller must reconcile.
    throw Error('Admin transport outcome unknown; reconcile external state');
   }
   if(!response?.ok){
    const status=response?.status;
    const error=Error('Admin transport GitHub HTTP '+(Number.isInteger(status)?status:'unknown'));
    if(Number.isInteger(status)&&status>=400&&status<=599)error.status=status;
    throw error;
   }
   if(method==='GET'){
    try{return await response.json()}catch{throw Error('Admin transport unreadable GitHub readback')}
   }
   return Object.freeze({status:response.status});
  }
 });
}
