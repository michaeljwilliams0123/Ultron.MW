import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {inventory, assessRetirement} from '../scripts/hatchable-consolidation-inventory.mjs';
test('inventory identifies incoming/outgoing FK, constraints, triggers and views from real PostgreSQL catalog',async()=>{
 const db=new PGlite();
 try{
 await db.exec("CREATE TABLE parent(id int PRIMARY KEY); CREATE TABLE child(id int PRIMARY KEY,p int REFERENCES parent(id), CHECK(id>0)); CREATE VIEW child_view AS SELECT * FROM child; CREATE FUNCTION guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$; CREATE TRIGGER child_guard BEFORE UPDATE ON child FOR EACH ROW EXECUTE FUNCTION guard(); INSERT INTO parent VALUES(1); INSERT INTO child VALUES(1,1);");
 const rows=await inventory(db);
 const p=rows.find(r=>r.name==='parent'), c=rows.find(r=>r.name==='child');
 assert.equal(p.incoming.length,1);assert.equal(c.outgoing.length,1);assert.ok(c.constraints.some(x=>x.type==='c'));assert.deepEqual(c.triggers,['child_guard']);assert.deepEqual(c.views,['child_view']);
 assert.equal(assessRetirement(c,{references:[],rows:0}).eligible,false);
 assert.equal(assessRetirement(p,{references:[],rows:0}).eligible,false);
 await assert.rejects(db.exec('DROP TABLE parent'),e=>e.code==='2BP01');
 assert.equal((await db.query('SELECT count(*)::int AS n FROM child')).rows[0].n,1);
 }finally{await db.close()}
});
test('empty unreferenced table remains a candidate, never authorized',()=>{const t={name:'unused',incoming:[],outgoing:[],constraints:[],indexes:[],triggers:[],views:[]};assert.equal(assessRetirement(t,{references:[],rows:0}).eligible,true);assert.equal(assessRetirement(t,{references:[],rows:0}).authorized,false);assert.equal(assessRetirement(t,{references:[],rows:1}).eligible,false);assert.equal(assessRetirement(t,{references:['api/a.js'],rows:0}).eligible,false);assert.equal(assessRetirement(t,{references:[]}).eligible,false);});
test('unknown evidence fails closed',()=>{assert.equal(assessRetirement({name:'x'},{rows:0,references:[]}).eligible,false);assert.equal(assessRetirement({name:'x',incoming:[],outgoing:[],constraints:[],indexes:[],triggers:[],views:[]},{rows:0}).eligible,false)});
