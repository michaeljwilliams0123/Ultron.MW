import {db,config} from 'hatchable';
import {handleAdminSandboxPasskey,ORIGIN} from 'lib/admin-sandbox-passkey.js';

export const access='admin';
export const methods=['POST'];

export default async function(req,res){
 res.setHeader('Cache-Control','private, no-store');
 res.setHeader('Vary','Cookie, Origin');
 const held=(code,reason)=>res.status(code).json({ok:false,status:'held',reason});
 if(req.member?.handle!=='michaeljwilliams0123'||req.headers?.origin!==ORIGIN)return held(403,'owner-origin-required');
 if(req.method!=='POST')return held(405,'method-not-allowed');
 if(await config.get('admin_sandbox_passkey_enabled').catch(()=>false)!==true)return held(403,'admin-sandbox-passkey-disabled');
 let publicJwk;
 if(req.body?.mode==='prepare-signed'){
  try{
   const raw=await config.get('ULTRON_SECURITY_ADJUDICATOR_PUBLIC_JWK');
   if(typeof raw!=='string'||raw.length>4096)throw Error();
   publicJwk=JSON.parse(raw);
  }catch{return held(503,'trusted-adjudicator-key-unavailable');}
 }
 const result=await handleAdminSandboxPasskey({db,body:req.body,publicJwk});
 return res.status(result.ok?200:result.status==='reconcile-required'?503:403).json(result);
}
