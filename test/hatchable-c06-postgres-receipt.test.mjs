import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const read=p=>readFile(new URL('../cloud/hatchable/'+p,import.meta.url),'utf8');
test('C06 receipt insert uses compatible PostgreSQL parameter types and retains stop fence',async()=>{
 const db=new PGlite();
 try{
  for(const migration of ['0010_runtime_stop.sql','0016_owner_autonomy_profile.sql','0022_c06_live_receipts.sql'])await db.exec(await read('migrations/'+migration));
  const source=await read('api/brain/c06-live-canary.js');
  const sql=source.match(/const INSERT=`([\s\S]*?)`;/)[1];
  const params=['c06-native-fixture',1,'michaeljwilliams0123',41775191071,'e2dda037f6d0512abf66d5a9666f98c1d62f2f92',13295973797,'sha256:'+'a'.repeat(64),'verified',0,'independent-github-run-and-artifact-metadata'];
  assert.equal((await db.query(sql,params)).rows.length,1);
  assert.equal((await db.query(sql,params)).rows.length,0);
  await db.exec('UPDATE brain_runtime_control SET version=2,paused=true');
  assert.equal((await db.query(sql,['c06-native-paused',2,...params.slice(2)])).rows.length,0);
  await db.exec('UPDATE brain_runtime_control SET paused=false');
  assert.equal((await db.query(sql,['c06-native-stale',1,...params.slice(2)])).rows.length,0);
  assert.equal((await db.query(sql,['c06-native-current',2,...params.slice(2)])).rows.length,1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM c06_live_receipts')).rows[0].n,2);
 }finally{await db.close();}
});
