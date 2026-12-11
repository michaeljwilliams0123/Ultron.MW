/**
 * C02 bounded recovery of missing read/advisory hourly tasks. A late tick
 * may enqueue slots that the primary platform cron missed. These are NEW
 * recovery receipts; they never count as timely primary scheduler firings.
 * No provider write, credential, model invocation, or new cron is involved.
 */
const HOUR=3600000;
const CANARY_PREFIX=/^recovery-canary-[a-z0-9][a-z0-9-]{7,47}-$/;
function evidenceFor(keyPrefix){
 if(keyPrefix==='')return Object.freeze({eventType:'missed-hour-recovered',
  recovery:'bounded-next-tick',evidenceClass:'scheduler-recovery'});
 if(!CANARY_PREFIX.test(keyPrefix))throw Error('scheduler-recovery-input-invalid');
 return Object.freeze({eventType:'missed-hour-recovery-canary',
  recovery:'explicit-live-canary',evidenceClass:'explicit-live-canary-not-slo'});
}
export async function recoverMissedHours({db,now=new Date(),lookbackHours=6,keyPrefix=''}={}){
 if(typeof db?.query!=='function'||!(now instanceof Date)||
   !Number.isFinite(now.getTime())||!Number.isSafeInteger(lookbackHours)||
   lookbackHours<1||lookbackHours>6||typeof keyPrefix!=='string')
   throw Error('scheduler-recovery-input-invalid');
 const evidence=evidenceFor(keyPrefix);
 const result=await db.query(`WITH slots AS (
   SELECT generate_series(
    date_trunc('hour',$1::timestamptz AT TIME ZONE 'UTC')
      - $2::integer * interval '1 hour',
    date_trunc('hour',$1::timestamptz AT TIME ZONE 'UTC')
      - interval '1 hour',interval '1 hour') AS slot_utc
 ), targets AS (
   SELECT CASE WHEN obj.objective='repo.inspect'
     THEN $3::text || 'hourly-' ELSE $3::text || 'council-hourly-' END ||
      to_char(slot_utc,'YYYYMMDDHH24') AS task_key,obj.objective
   FROM (TABLE slots) AS slots CROSS JOIN (VALUES ('repo.inspect'),('council.review')) AS obj(objective)
 ), moved AS (
   INSERT INTO brain_tasks(task_key,objective)
   SELECT task_key,objective FROM (TABLE targets) AS targets
   ON CONFLICT(task_key) DO NOTHING
   RETURNING id,task_key,objective
 ), receipts AS (
   INSERT INTO brain_events(task_id,event_type,details)
   SELECT id,$4::text,
      jsonb_build_object('objective',objective,
       'scheduledHour',right(task_key,10),
       'recovery',$5::text,'evidenceClass',$6::text,'paidCents',0)
   FROM (TABLE moved) AS moved RETURNING task_id
 ) SELECT (SELECT count(*)::integer FROM (TABLE moved) AS moved) AS recovered_count,
   (SELECT count(*)::integer FROM (TABLE receipts) AS receipts) AS receipt_count`,
  [now.toISOString(),lookbackHours,keyPrefix,evidence.eventType,
   evidence.recovery,evidence.evidenceClass]);
 const row=result?.rows?.[0];
 if(!row||!Number.isSafeInteger(Number(row.recovered_count))||
    Number(row.recovered_count)!==Number(row.receipt_count))
   throw Error('scheduler-recovery-receipt-uncertain');
 const epoch=Math.floor(now.getTime()/HOUR)*HOUR;
 const key=millis=>new Date(millis).toISOString().slice(0,13).replace(/[^0-9]/g,'');
 return Object.freeze({recoveredCount:Number(row.recovered_count),
  windowHours:lookbackHours,oldestHour:key(epoch-lookbackHours*HOUR),
  newestHour:key(epoch-HOUR),receiptEventType:evidence.eventType,
  evidenceClass:evidence.evidenceClass});
}

/** v2 keys encode the requested completed UTC slot; retries cannot move it.
 * Legacy keys retain the historical hour-relative contract for existing callers.
 * Only the last six completed hours are admissible. Expiry fails closed.
 */
export function resolveRecoveryCanaryWindow({key,now=new Date()}={}){
 const invalid=()=>{throw Error('recovery-canary-window-invalid');};
 if(typeof key!=='string'||!/^[a-z0-9](?:[a-z0-9-]{6,46}[a-z0-9])$/.test(key)||
    !(now instanceof Date)||!Number.isFinite(now.getTime()))invalid();
 const keyPrefix='recovery-canary-'+key+'-';
 if(!key.startsWith('v2-'))return {now,keyPrefix,mode:'legacy-hour-relative',slot:null};
 const match=/^v2-(\d{4})(\d{2})(\d{2})(\d{2})-([a-z0-9][a-z0-9-]{6,32}[a-z0-9])$/.exec(key);
 if(!match)invalid();
 const [,y,m,d,h]=match;
 const iso=y+'-'+m+'-'+d+'T'+h+':00:00.000Z';
 const slot=new Date(iso);
 if(!Number.isFinite(slot.getTime())||slot.toISOString()!==iso)invalid();
 const current=Math.floor(now.getTime()/HOUR)*HOUR;
 const age=current-slot.getTime();
 if(age<HOUR||age>6*HOUR)invalid();
 return {now:new Date(slot.getTime()+HOUR),keyPrefix,mode:'immutable-slot-v2',slot:y+m+d+h};
}
