import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const root=new URL('../cloud/hatchable/',import.meta.url);
test('real SQL replays legacy false-scope admission without duplicates and rejects changed advisory scope',async()=>{
 const db=new PGlite();
 let wakes=0;
 try{
  for(const name of ['0001_tasks.sql','0024_council_room.sql','0051_council_conversations.sql'])
   await db.exec(await readFile(new URL('migrations/'+name,root),'utf8'));
  const legacy={repositories:['michaeljwilliams0123/Ultron.MW','michaeljwilliams0123/mahoraga'],
   includeMahoraga:false,reasoningMode:'fast',attachmentUrl:null};
  const key='room:legacy-scope-001',body='Review Ultron only.';
  const m=(await db.query("INSERT INTO council_room_messages(message_key,author_type,author_id,kind,body,context) VALUES($1,'owner','michaeljwilliams0123','message',$2,$3::jsonb) RETURNING id",[key,body,JSON.stringify(legacy)])).rows[0];
  const t=(await db.query("INSERT INTO brain_tasks(task_key,objective) VALUES($1,'council.room') RETURNING id",['room:'+m.id])).rows[0];
  await db.query('INSERT INTO council_room_jobs(message_id,task_id) VALUES($1,$2)',[m.id,t.id]);
  const source=(await readFile(new URL('api/brain/council-room.js',root),'utf8')).replace(/^import .*?;$/gm,'').replaceAll('export const ','const ').replace('export default async function','return async function');
  const handler=new Function('db','scheduler','events','COUNCIL_ROOM_ROLES',source)(db,{now:async()=>wakes++},{publish:async()=>{}},[]);
  async function post(payload){
   let status=200,result;
   await handler({method:'POST',member:{handle:'michaeljwilliams0123'},body:payload},{setHeader(){},status(n){status=n;return this},json(v){result=v}});
   return {status,result};
  }
  const payload={messageKey:key,body,includeMahoraga:false};
  const replay=await post(payload);
  assert.equal(replay.status,200);
  assert.equal(String(replay.result.taskId),String(t.id));
  assert.equal((await post({...payload,includeMahoraga:true})).status,409);
  assert.equal((await post({...payload,advisoryOnly:true})).status,409);
  const fresh={...payload,messageKey:'room:scoped-new-001',advisoryOnly:true,reasoningMode:'deep'};
  assert.equal((await post(fresh)).status,201);
  assert.equal((await post(fresh)).status,200);
  assert.equal(wakes,1);
  const rows=(await db.query("SELECT context FROM council_room_messages WHERE message_key=$1",[fresh.messageKey])).rows;
  assert.deepEqual(rows[0].context.repositories,['michaeljwilliams0123/Ultron.MW']);
  assert.equal(rows[0].context.advisoryOnly,true);
  assert.equal(rows[0].context.reasoningMode,'fast');
  for(const table of ['council_room_messages','council_room_jobs','brain_tasks'])
   assert.equal((await db.query('SELECT count(*)::int AS n FROM '+table)).rows[0].n,2);
 }finally{await db.close();}
});
