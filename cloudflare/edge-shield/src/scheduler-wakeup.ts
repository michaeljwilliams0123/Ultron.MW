import type { Env } from "./lib";

const PATH = "/api/brain/scheduler-edge-wakeup";
const REPO = "michaeljwilliams0123/Ultron.MW";
const ORIGIN = "https://ultron-mw-cloud.hatchable.site";
const PURPOSE = "ultron.edge.scheduler-wakeup.v1";
export async function dispatchSchedulerWake(scheduledTime: number, env: Env): Promise<void> {
  const issuedAt = Date.now();
  const secret = env.SCHEDULER_EDGE_SECRET;
  if (env.ENVIRONMENT !== "production" || env.HATCHABLE_CORE_ORIGIN !== ORIGIN ||
    typeof secret !== "string" || secret.length < 32 || !Number.isSafeInteger(scheduledTime) ||
    issuedAt < scheduledTime || issuedAt - scheduledTime > 900000) throw Error("scheduler-wakeup-ineligible");
  const scheduledAt = new Date(scheduledTime).toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:17:00\.000Z$/.test(scheduledAt)) throw Error("scheduler-wakeup-ineligible");
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), {name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const msg = enc.encode([PURPOSE,"POST",PATH,REPO,scheduledAt,String(issuedAt)].join("\n"));
  const mac = Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,msg)),b=>b.toString(16).padStart(2,"0")).join("");
  const response = await fetch(ORIGIN+PATH,{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),
    headers:{"Content-Type":"application/json","Cache-Control":"no-store"},
    body:JSON.stringify({scheduledAt,issuedAt,mac})
  });
  if (!response.ok) throw Error("scheduler-wakeup-uncertain-reconcile-before-retry");
  const result = await response.json() as {mode?:string,scheduled_count?:number,continuation_scheduled?:boolean,pending?:number,mahoraga_pending?:number};
  if(result.mode!=="dispatch-only" || !Number.isSafeInteger(result.scheduled_count) ||
    !Number.isSafeInteger(result.pending) || !Number.isSafeInteger(result.mahoraga_pending) ||
    ((Number(result.pending)>0||Number(result.mahoraga_pending)>0)&&result.continuation_scheduled!==true))
    throw Error("scheduler-wakeup-uncertain-reconcile-before-retry");
}
