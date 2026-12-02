#!/usr/bin/env node
// Read-only JSON evidence from the account's own Codex Cloud task listing.
// No subprocess, token access, network call, dispatch or raw task output.
import { assessDestinyCloudObservation } from '../src/destiny-cloud-observation.mjs';
async function main(){
  const [probeId,expectedEnvironmentFingerprint=null,...extra]=process.argv.slice(2);
  if(!probeId||extra.length)throw Error('invalid arguments');
  let input='';
  process.stdin.setEncoding('utf8');
  for await(const chunk of process.stdin){
    input+=chunk;
    if(input.length>2_000_000)throw Error('inventory too large');
  }
  const payload=JSON.parse(input);
  const tasks=Array.isArray(payload)?payload:payload?.tasks;
  // A paginated inventory cannot prove uniqueness. Reconcile all pages first.
  if(payload?.next_cursor||payload?.nextCursor||payload?.cursor||
    payload?.has_more===true||payload?.hasMore===true||
    (payload?.total_count!=null&&payload.total_count!==tasks?.length)||
    (payload?.totalCount!=null&&payload.totalCount!==tasks?.length))
    throw Error('incomplete inventory');
  const result=assessDestinyCloudObservation({tasks,probeId,expectedEnvironmentFingerprint});
  console.log(JSON.stringify(result));
  if(result.status!=='environment-correlated')process.exitCode=2;
}
try {
  await main();
} catch {
  console.error('Codex Cloud observation unavailable; no acceptance inferred');
  process.exitCode=2;
}
