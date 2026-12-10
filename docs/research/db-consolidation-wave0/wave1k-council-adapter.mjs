// Research adapter. Only the two original ON CONFLICT writes need a direct target.
// Preserve domain-local sequence state and original read projections.
export function councilLedgerAdapter(db){
 return {query(sql,params){
  if(sql.includes('INSERT INTO brain_council_memory_entries(entry_key,')&&sql.includes('ON CONFLICT(entry_key)')){
   sql=sql.replace('INSERT INTO brain_council_memory_entries(entry_key,','INSERT INTO brain_council_ledger(id,entry_key,').replace('SELECT r.entry_key,',"SELECT nextval('brain_council_memory_entries_id_seq'),r.entry_key,");
  }else if(sql.includes('INSERT INTO brain_council_scorecard_rows(member_id,')&&sql.includes('ON CONFLICT(snapshot_sha256,member_id,lane)')){
   sql=sql.replace('INSERT INTO brain_council_scorecard_rows(member_id,','INSERT INTO brain_council_ledger(id,member_id,').replace('SELECT r.member_id,',"SELECT nextval('brain_council_scorecard_rows_id_seq'),r.member_id,");
  }
  return db.query(sql,params);
 }};
}
