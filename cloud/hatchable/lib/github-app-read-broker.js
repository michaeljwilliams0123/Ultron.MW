// Read-only replacement for the legacy github_operator OAuth binding. The
// existing pinned GitHub App is down-scoped to this repository and read grants.
import {signRs256,base64url} from 'lib/rsa-pkcs1-sign.js';

const API='https://api.github.com';
const REPO='michaeljwilliams0123/Ultron.MW';
const REPO_ID=1424939667;
const APP_ID='5633654';
const INSTALLATION_ID='179066535';
const PERMISSIONS=Object.freeze({metadata:'read',contents:'read',pull_requests:'read',actions:'read',checks:'read'});
const RELEASES=new Set(['actions/checkout','actions/setup-node','actions/upload-artifact',
 'microsoft/playwright','nodejs/node','actions/cache']);
const HEADERS=Object.freeze({Accept:'application/vnd.github+json',
 'X-GitHub-Api-Version':'2022-11-28','User-Agent':'UltronMW-AppRead'});
const json64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const denied=()=>{throw Error('github-app-read-denied');};

function allowed(path){
 if(typeof path!=='string'||path.includes('%')||path.includes('\\')||path.includes('?')||
  path.includes('#')||path.includes('/./')||path.includes('/../')||path.length>480)denied();
 if(path.startsWith('/repos/'+REPO+'/'))return true;
 const m=/^\/repos\/([A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+)\/releases\/latest$/.exec(path);
 return !!m&&RELEASES.has(m[1]);
}
function queryString(query){
 if(query===undefined)return '';
 if(!query||typeof query!=='object'||Array.isArray(query))denied();
 const pairs=Object.entries(query);
 if(pairs.length>8||pairs.some(([k,v])=>!/^[a-z_]{1,24}$/.test(k)||
  typeof v!=='string'||v.length>100))denied();
 return pairs.length?'?'+new URLSearchParams(pairs).toString():'';
}
async function responseJson(fetchImpl,url,options){
 const res=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(10000),...options});
 if(!res||typeof res.status!=='number'||typeof res.json!=='function')
  throw Error('github-app-read-provider-unavailable');
 const link=typeof res.headers?.get==='function'?res.headers.get('link'):null;
 return {status:res.status,body:await res.json(),headers:link?{link}:{}};
}

export function createGithubAppReadCall({config,fetchImpl=globalThis.fetch,now=Date.now}={}){
 if(typeof config?.get!=='function'||typeof fetchImpl!=='function'||typeof now!=='function')denied();
 let current=null;
 let pending=null;
 async function token(){
  if(current&&current.expiresAt>now()+60000)return current.value;
  if(pending)return pending;
  pending=(async()=>{
   const [appId,installationId,privateKey]=await Promise.all([
    config.get('ULTRON_GITHUB_APP_ID'),config.get('ULTRON_GITHUB_INSTALLATION_ID'),
    config.get('ULTRON_GITHUB_APP_PRIVATE_KEY')]);
   if(String(appId)!==APP_ID||String(installationId)!==INSTALLATION_ID||
    typeof privateKey!=='string'||!privateKey.includes('PRIVATE KEY'))denied();
   const seconds=Math.floor(now()/1000);
   const unsigned=json64({alg:'RS256',typ:'JWT'})+'.'+
    json64({iat:seconds-30,exp:seconds+420,iss:APP_ID});
   const jwt=unsigned+'.'+base64url(signRs256(privateKey,unsigned));
   const result=await responseJson(fetchImpl,API+'/app/installations/'+INSTALLATION_ID+'/access_tokens',{
    method:'POST',headers:{...HEADERS,Authorization:'Bearer '+jwt,'Content-Type':'application/json'},
    body:JSON.stringify({repository_ids:[REPO_ID],permissions:PERMISSIONS})});
   const body=result.body,expiresAt=Date.parse(body?.expires_at);
   if(result.status!==201||typeof body?.token!=='string'||body.token.length<8||
    !Number.isFinite(expiresAt)||expiresAt<=now()+60000||expiresAt>now()+3900000||
    !Array.isArray(body.repositories)||body.repositories.length!==1||
    body.repositories[0]?.id!==REPO_ID||body.repositories[0]?.full_name!==REPO||
    Object.entries(PERMISSIONS).some(([name,level])=>body.permissions?.[name]!==level)||
    Object.keys(body.permissions??{}).some(name=>!Object.hasOwn(PERMISSIONS,name)))denied();
   current={value:body.token,expiresAt};
   return current.value;
  })();
  try{return await pending;}finally{pending=null;}
 }
 return async function call(name,args){
  if(name!=='github_operator'||!args||args.method!=='GET'||
   Object.keys(args).some(k=>!['method','path','query'].includes(k))||!allowed(args.path))denied();
  const url=API+args.path+queryString(args.query);
  try{
   const value=await token();
   const result=await responseJson(fetchImpl,url,{method:'GET',headers:{...HEADERS,
    Authorization:'Bearer '+value}});
   return {status:result.status,body:result.body,headers:result.headers};
  }catch{throw Error('authenticated-github-readback-unavailable');}
 };
}
