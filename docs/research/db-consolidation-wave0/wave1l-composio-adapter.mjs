// Research adapter: PostgreSQL ON CONFLICT must target a physical table.
export const composioLedgerAdapter=db=>({query(sql,args){
 if(sql.startsWith('INSERT INTO brain_composio_sessions(')&&sql.includes('ON CONFLICT DO NOTHING')){
  sql=sql.replace('INSERT INTO brain_composio_sessions(','INSERT INTO brain_composio_ledger(version,created_at,updated_at,').replace('VALUES($1,','VALUES(0,now(),now(),$1,');
 }
 return db.query(sql,args);
}});
