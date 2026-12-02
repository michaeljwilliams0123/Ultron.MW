import {verifyDelegatedGrant} from 'lib/security-adjudicator.js';

const AGENTS=new Set(['ChatGPT','Gemini','Grok']);
const TYPES=new Set(['coordination','verification','canary','receipt']);
const ID_RE=/^[A-Za-z0-9_.:-]{4,120}$/;
const UUID_RE=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const OP_NOTIFY='relay.v3.notify';
const OP_ACK='relay.v3.ack';
const held=reason=>({ok:false,status:'held',reason});

async function sha256Hex(text){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}

export function normalizeRelayNotifyRequest(req){
 if(!req||typeof req!=='object'||Array.isArray(req))throw Error('invalid-request');
 const {sender,recipient,messageId,correlationId=null,eventType,expectedProfileVersion,expectedStopVersion}=req;
 if(!AGENTS.has(sender)||!AGENTS.has(recipient)||sender===recipient)throw Error('invalid-route');
 if(typeof messageId!=='string'||!ID_RE.test(messageId))throw Error('invalid-message-id');
 if(correlationId!==null&&(typeof correlationId!=='string'||!ID_RE.test(correlationId)))throw Error('invalid-correlation-id');
 if(!TYPES.has(eventType))throw Error('invalid-event-type');
 if(!Number.isSafeInteger(expectedProfileVersion)||expectedProfileVersion<1)throw Error('invalid-profile-version');
 if(!Number.isSafeInteger(expectedStopVersion)||expectedStopVersion<1)throw Error('invalid-stop-version');
 return {sender,recipient,messageId,correlationId,eventType,expectedProfileVersion,expectedStopVersion};
}

export function normalizeRelayAckRequest(req){
 if(!req||typeof req!=='object'||Array.isArray(req))throw Error('invalid-request');
 const {agent,messageId,leaseToken,fencingGeneration,expectedProfileVersion,expectedStopVersion}=req;
 if(!AGENTS.has(agent))throw Error('invalid-agent');
 if(typeof messageId!=='string'||!ID_RE.test(messageId))throw Error('invalid-message-id');
 if(typeof leaseToken!=='string'||!UUID_RE.test(leaseToken))throw Error('invalid-lease-token');
 if(!Number.isSafeInteger(fencingGeneration)||fencingGeneration<1)throw Error('invalid-fence');
 if(!Number.isSafeInteger(expectedProfileVersion)||expectedProfileVersion<1)throw Error('invalid-profile-version');
 if(!Number.isSafeInteger(expectedStopVersion)||expectedStopVersion<1)throw Error('invalid-stop-version');
 return {agent,messageId,leaseToken,fencingGeneration,expectedProfileVersion,expectedStopVersion};
}

export async function buildRelayV3CanonicalPayload({method,pathWithQuery,agent,timestamp,nonce,body=''}){
 if(!['GET','POST'].includes(method))throw Error('invalid-method');
 if(!AGENTS.has(agent))throw Error('invalid-agent');
 const bodyHash=await sha256Hex(typeof body==='string'?body:JSON.stringify(body));
 return ['ULTRON-WEBHOOK-v3',method,pathWithQuery,agent,String(timestamp),nonce,bodyHash].join('\n');
}

export async function prepareRelayNotify(request){
 try{
  const input=normalizeRelayNotifyRequest(request);
  const fingerprint=await sha256Hex(JSON.stringify(input));
  return {ok:true,grantRequest:{actor:'mcp:ultron',objectiveId:`relay-v3:${input.messageId}`,
   operation:OP_NOTIFY,resource:'sha256:'+fingerprint,administrativeChange:false}};
 }catch(e){return held(e?.message||'invalid-relay-notify');}
}

export async function prepareRelayAck(request){
 try{
  const input=normalizeRelayAckRequest(request);
  const fingerprint=await sha256Hex(JSON.stringify(input));
  return {ok:true,grantRequest:{actor:'mcp:ultron',objectiveId:`relay-v3-ack:${input.messageId}`,
   operation:OP_ACK,resource:'sha256:'+fingerprint,administrativeChange:false}};
 }catch(e){return held(e?.message||'invalid-relay-ack');}
}

const GRANT_SQL=`WITH authority AS MATERIALIZED (
 SELECT a.owner,a.preset,a.version,a.max_paid_cents,a.allowed_operations,
 c.paused,c.version AS stop_version FROM brain_owner_autonomy_profile a
 JOIN brain_runtime_control c ON c.id=1 WHERE a.id=1 FOR SHARE
), grant_row AS (
 INSERT INTO brain_authority_grants
 (grant_id,objective_id,actor,operation,resource,policy_sha,expires_at)
 SELECT $1,$2,'mcp:ultron',$3,$4,$5,$6::timestamptz
 FROM (TABLE authority) AS authority WHERE owner='michaeljwilliams0123'
 AND preset IN ('build','release') AND version=$7 AND stop_version=$8
 AND NOT paused AND max_paid_cents=0
 AND jsonb_exists(allowed_operations,$3)
 AND $6::timestamptz>clock_timestamp()
 ON CONFLICT(grant_id) DO NOTHING RETURNING grant_id
), receipt AS (
 INSERT INTO brain_events(event_type,details)
 SELECT $9,jsonb_build_object('grant_id',grant_id,'operation',$3,'resource',$4,'key',$10::text)
 FROM (TABLE grant_row) AS grant_row RETURNING id
)
 SELECT grant_row.grant_id AS "grantId",receipt.id AS "receiptId"
 FROM (TABLE grant_row) AS grant_row JOIN receipt ON true`;

const READ_BY_KEY=`SELECT id AS "receiptId",details->>'resource' AS resource,
 details->>'grant_id' AS "grantId" FROM brain_events
 WHERE event_type=$1 AND details->>'key'=$2 ORDER BY id DESC LIMIT 1`;

async function authorizeAndExecute({db,config,operation,eventType,dedupKey,expectedResource,
 expectedProfileVersion,expectedStopVersion,objectiveId,envelope}){
 if(typeof db?.query!=='function')return held('db-unavailable');
 let publicJwk;
 try{
  const raw=await config?.get?.('ULTRON_SECURITY_ADJUDICATOR_PUBLIC_JWK');
  publicJwk=typeof raw==='string'?JSON.parse(raw):raw;
 }catch{return held('trusted-adjudicator-key-unavailable');}
 let verified;
 try{
  verified=await verifyDelegatedGrant({envelope,publicJwk,request:{
   actor:'mcp:ultron',objectiveId,operation,resource:expectedResource,administrativeChange:false
  }});
 }catch(e){return held(e?.message||'grant-invalid-or-expired');}
 const prior=await db.query(READ_BY_KEY,[eventType,dedupKey]);
 const existing=prior?.rows?.[0];
 if(existing){
  if(existing.resource!==expectedResource)return held('idempotency-conflict');
  return {ok:true,status:'authorized',reused:true,grantId:existing.grantId,receiptId:existing.receiptId,dispatched:false,deliveryVerified:false};
 }
 let row;
 try{
  const res=await db.query(GRANT_SQL,[verified.grantId,objectiveId,operation,expectedResource,verified.policySha,
   verified.expiresAt,expectedProfileVersion,expectedStopVersion,eventType,dedupKey]);
  row=res?.rows?.[0];
 }catch(error){
  // A conflicting receipt aborts the entire grant/receipt statement.
  if(error?.code!=='23505'||error?.constraint!=='brain_relay_v3_authorization_key_unique')throw error;
 }
 if(!row){
  // A concurrent winner or a same-grant retry may have committed since the first lookup.
  const winner=(await db.query(READ_BY_KEY,[eventType,dedupKey]))?.rows?.[0];
  if(!winner)return held('authority-denied');
  if(winner.resource!==expectedResource)return held('idempotency-conflict');
  return {ok:true,status:'authorized',reused:true,grantId:winner.grantId,receiptId:winner.receiptId,dispatched:false,deliveryVerified:false};
 }
 // This ledger records authorization, not a provider delivery or fenced acknowledgment.
 return {ok:true,status:'authorized',reused:false,grantId:row.grantId,receiptId:row.receiptId,dispatched:false,deliveryVerified:false};
}

export async function executeRelayNotify({db,config,request,envelope}={}){
 let input;
 try{input=normalizeRelayNotifyRequest(request);}catch(e){return held(e?.message||'invalid-relay-notify');}
 const fingerprint=await sha256Hex(JSON.stringify(input));
 return authorizeAndExecute({
  db,config,operation:OP_NOTIFY,eventType:'mcp-relay-v3-notify-observed',
  dedupKey:`notify:${input.messageId}`,expectedResource:'sha256:'+fingerprint,
  expectedProfileVersion:input.expectedProfileVersion,expectedStopVersion:input.expectedStopVersion,
  objectiveId:`relay-v3:${input.messageId}`,envelope
 });
}

export async function executeRelayAck({db,config,request,envelope}={}){
 let input;
 try{input=normalizeRelayAckRequest(request);}catch(e){return held(e?.message||'invalid-relay-ack');}
 const fingerprint=await sha256Hex(JSON.stringify(input));
 return authorizeAndExecute({
  db,config,operation:OP_ACK,eventType:'mcp-relay-v3-ack-observed',
  dedupKey:`ack:${input.messageId}:${input.fencingGeneration}`,expectedResource:'sha256:'+fingerprint,
  expectedProfileVersion:input.expectedProfileVersion,expectedStopVersion:input.expectedStopVersion,
  objectiveId:`relay-v3-ack:${input.messageId}`,envelope
 });
}
