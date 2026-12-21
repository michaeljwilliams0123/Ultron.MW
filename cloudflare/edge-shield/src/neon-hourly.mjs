import {buildCouncilAssessmentReceipts, evaluateCouncilEvidence} from '../../../cloud/hatchable/lib/council-evidence.js';

const repo = 'michaeljwilliams0123/Ultron.MW';
function epoch(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw Error('scheduler-epoch-invalid');
  }
  return Number(value);
}
function main(result) {
  if (result?.ok !== true || result.repository !== repo || result.source !== 'github-api' ||
      typeof result.mainSha !== 'string' || !/^[0-9a-f]{40}$/.test(result.mainSha)) {
    throw Error('authenticated-github-readback-unavailable');
  }
  return result.mainSha;
}
function assessment(row, iso, sha) {
  const slot = iso.slice(0,13) + ':00Z';
  const objectiveId = 'council-hourly-' + slot.slice(0,13).replace(/[-T]/g,'');
  if (row?.slot !== slot || row.sha !== sha || row.councilKey !== objectiveId ||
      ![row.task,row.observed].every(n=>Number.isSafeInteger(n) && n>0) ||
      !Number.isFinite(Date.parse(row.at))) throw Error('scheduler-claim-mismatch');
  // Assess only the authenticated observation created by this transaction.
  const at = new Date(row.at).toISOString();
  const receipts = buildCouncilAssessmentReceipts({
    objectiveId, sourceSha:sha, assessedAt:at,
    observations:[{taskId:row.task,receiptId:row.observed,objective:'repo.inspect',
      observedAt:at,result:{source:'github-api',repository:repo,sha}}],
  });
  const gate = evaluateCouncilEvidence({objectiveId,sourceSha:sha,receipts,now:at});
  if (receipts.length !== 1 || receipts[0].role !== 'verifier' || gate.eligibleForExecution !== false ||
      gate.eligibleForProtectedPromotion !== false) throw Error('scheduler-advisory-hold');
  return {objective:'council.review',at,source:'local-evidence-only',source_sha:sha,
    evidence_count:1,assessment_receipts:receipts,promotion_gate:gate,
    disposition:'proposals-only-no-write-or-model-inference'};
}

// Only the scheduled handler may convert provider jitter to a UTC minute.
// Preserve the actual pickup clock and measure expiry from :17:00, never from delivery.
export function schedulerFire(stamp, now=Date.now()) {
  if (!Number.isSafeInteger(stamp) || !Number.isSafeInteger(now) || stamp < 0 ||
      stamp > now || !Number.isFinite(new Date(stamp).getTime())) throw Error('scheduler-ineligible');
  const fire=stamp-stamp%60000;
  if (fire%3600000 !== 17*60000 || now-fire > 900000) throw Error('scheduler-ineligible');
  return fire;
}

// Scheduled handler only. The writer callback always opens a new, uncached connection.
// Neither the canary binding nor an HTTP caller can supply a slot or a provider result.
export async function runNeonHour(fire, env, read, open, now=Date.now) {
  const version=epoch(env.NEON_SCHEDULER_EPOCH), profile=epoch(env.NEON_SCHEDULER_PROFILE);
  const binding=env.NEON_SCHEDULER_WRITER;
  const due=()=>Number.isSafeInteger(fire) && fire % 3600000 === 17*60000 &&
    now() >= fire && now() - fire <= 900000;
  if (version <= 10 || env.ENVIRONMENT !== 'production' || env.ULTRON_SCHEDULER_TARGET !== 'neon' ||
      !binding?.connectionString || !due()) throw Error('scheduler-ineligible');
  const sha=main(await read());
  if (main(await read()) !== sha || !due()) throw Error('scheduler-source-drift');
  const iso=new Date(fire).toISOString();
  const args=[iso,version,profile,sha];
  let db, committing=false;
  try {
    db=await open(binding.connectionString);
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout = '1500ms'");
    await db.query("SET LOCAL statement_timeout = '5000ms'");
    await db.query("SET LOCAL idle_in_transaction_session_timeout = '8000ms'");
    const {rows}=await db.query('SELECT ultron_scheduler.claim_hour($1,$2,$3,$4) AS claim',args);
    if(rows.length!==1)throw Error('claim-unconfirmed');
    const result=assessment(rows[0].claim,iso,sha);
    const finish=await db.query('SELECT ultron_scheduler.finish_hour($1,$2,$3,$4,$5) AS done',
      [...args,JSON.stringify(result)]);
    if(finish.rows.length!==1 || finish.rows[0].done!==true)throw Error('finish-unconfirmed');
    committing=true;
    await db.query('COMMIT');
  } catch {
    if(!committing) {
      try { await db?.query('ROLLBACK'); } catch { /* close below */ }
      throw Error('scheduler-not-committed');
    }
    // A lost COMMIT response is ambiguous. Read once and never issue the write again.
  } finally {
    try { await db?.end(); } catch { /* confirmation uses a separate connection */ }
  }
  let reader;
  try {
    reader=await open(binding.connectionString);
    const result=await reader.query('SELECT ultron_scheduler.verify_hour($1,$2,$3,$4) AS verified',args);
    if(result.rows.length===1 && result.rows[0].verified===true)return;
  } catch { /* redact provider errors */ }
  finally { try { await reader?.end(); } catch { /* no mutation */ } }
  throw Error('scheduler-reconcile-before-retry');
}
