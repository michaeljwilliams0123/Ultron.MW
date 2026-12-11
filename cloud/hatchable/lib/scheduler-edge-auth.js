/* Fixed-operation scheduler transport contract. Authentication only: the
 * canonical PostgreSQL admission transaction must deduplicate the slot.
 * Never infer successful execution from a valid signature. */
const PURPOSE='ultron.edge.scheduler-wakeup.v1';
const REPO='michaeljwilliams0123/Ultron.MW';
const PATH='/api/brain/scheduler-edge-wakeup';
const WINDOW_MS=900000;
const FRESH_MS=60000;
const enc=new TextEncoder();
const validSecret=s=>typeof s==='string'&&s.length>=32;
const canonical=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:17:00\.000Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString()===s;
const eligible=(s,now)=>canonical(s)&&Number.isSafeInteger(now)&&now>=Date.parse(s)&&now-Date.parse(s)<=WINDOW_MS;
const msg=(s,i)=>enc.encode([PURPOSE,'POST',PATH,REPO,s,String(i)].join('\n'));
const key=async(secret,usage)=>crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,[usage]);
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
export async function signSchedulerWake({secret,scheduledAt,now=Date.now()}={}){
 if(!validSecret(secret)||!eligible(scheduledAt,now))throw Error('scheduler-wakeup-ineligible');
 const issuedAt=now;
 const mac=hex(await crypto.subtle.sign('HMAC',await key(secret,'sign'),msg(scheduledAt,issuedAt)));
 return Object.freeze({scheduledAt,issuedAt,mac});
}
export async function verifySchedulerWake({secret,body,now=Date.now()}={}){
 try{
  if(!validSecret(secret)||!body||typeof body!=='object'||Array.isArray(body)||
   Object.keys(body).sort().join(',')!=='issuedAt,mac,scheduledAt')return null;
  const {scheduledAt,issuedAt,mac}=body;
  if(!eligible(scheduledAt,now)||!eligible(scheduledAt,issuedAt)||
   issuedAt>now+5000||now-issuedAt>FRESH_MS||typeof mac!=='string'||!/^[a-f0-9]{64}$/.test(mac))return null;
  const ok=await crypto.subtle.verify('HMAC',await key(secret,'verify'),Uint8Array.from(mac.match(/../g),x=>parseInt(x,16)),msg(scheduledAt,issuedAt));
  return ok?Object.freeze({slotKey:scheduledAt.slice(0,13)+':00Z',scheduledAt,issuedAt}):null;
 }catch{return null;}
}
