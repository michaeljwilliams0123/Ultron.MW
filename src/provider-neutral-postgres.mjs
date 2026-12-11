// Internal trusted-code boundary, not an authorization grant or public SQL API.
// Labels and cache policy are deployment configuration assertions, not origin attestation.
// Existing atomic SQL operations remain the source of truth. Never retry ambiguous writes.
export function createPostgresAdapter({driver,ledgerId,expectedLedgerId,cacheDisabled}={}){
 if(typeof driver?.query!=='function'||typeof ledgerId!=='string'||
    !ledgerId.trim()||ledgerId!==expectedLedgerId||cacheDisabled!==true)
  throw Error('postgres-adapter-invalid');
 const query=driver.query.bind(driver);
 return Object.freeze({
  ledgerId,
  async query(sql,params=[]){
   if(typeof sql!=='string'||!sql.trim()||!Array.isArray(params))throw Error('postgres-adapter-query-invalid');
   const result=await query(sql,params);
   if(!Array.isArray(result?.rows)||result.rows.some(row=>!row||typeof row!=='object'||Array.isArray(row)))
    throw Error('postgres-adapter-result-invalid');
   // node-postgres Date values differ from Hatchable ISO strings. Never coerce bigint
   // strings to numbers: callers must validate their own domain-specific ranges.
   const rows=result.rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v instanceof Date?v.toISOString():v])));
   return {rows};
  },
 });
}

/** Trusted Worker entry seam. open must return a connected pg-compatible client.
 * No default origin, direct socket fallback, credential logging, or query replay.
 * cacheDisabled and ledger IDs must be established from trusted deployment evidence.
 */
export async function withHyperdrivePostgres({binding,open,run,ledgerId,expectedLedgerId,cacheDisabled,witness}={}){
 if(typeof binding?.connectionString!=='string'||!binding.connectionString.trim()||
    typeof open!=='function'||typeof run!=='function'||typeof ledgerId!=='string'||
    !ledgerId.trim()||ledgerId!==expectedLedgerId||cacheDisabled!==true)
  throw Error('postgres-adapter-invalid');
 let client;
 try{client=await open(binding.connectionString);}
 catch{throw Error('postgres-adapter-connect-failed');}
 let failed=false;
 try{
  if(typeof client?.end!=='function')throw Error('postgres-adapter-client-invalid');
  const db=createPostgresAdapter({driver:client,ledgerId,expectedLedgerId,cacheDisabled});
  await assertPostgresLedger(db,witness);
  return await run(db);
 }catch(error){failed=true;throw error;}
 finally{
  if(typeof client?.end==='function'){
   try{await client.end();}
   catch{if(!failed)throw Error('postgres-adapter-close-failed-reconcile-before-retry');}
  }
 }
}

/** Existing durable recovery receipt pinned from an independent authoritative
 * readback. Detects accidental wrong-origin connections; a cloned database can
 * contain the same receipt, so this is not a substitute for verified TLS/origin.
 */
export async function assertPostgresLedger(db,{eventId,taskKey}={}){
 if(typeof eventId!=='string'||!/^[1-9][0-9]{0,18}$/.test(eventId)||
    BigInt(eventId)>9223372036854775807n||typeof taskKey!=='string'||
    !/^recovery-canary-[a-z0-9-]+$/.test(taskKey)||taskKey.length>120)
  throw Error('postgres-ledger-witness-invalid');
 const {rows}=await db.query(
  "SELECT e.id::text AS id,t.task_key FROM brain_events e JOIN brain_tasks t ON t.id=e.task_id WHERE e.id=$1::bigint AND t.task_key=$2 AND e.event_type='missed-hour-recovery-canary'",
  [eventId,taskKey]);
 if(rows.length!==1||rows[0].id!==eventId||rows[0].task_key!==taskKey)
  throw Error('postgres-ledger-witness-mismatch');
}
