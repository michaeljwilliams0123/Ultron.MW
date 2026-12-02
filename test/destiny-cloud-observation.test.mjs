import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDestinyCloudObservation } from '../src/destiny-cloud-observation.mjs';

const probe='destiny-probe-20261201-01';
const reference='cd_0123456789abcdef0123456789abcdef';
const task={id:'task-one',title:probe,environment_id:'env-one',
  url:'https://chatgpt.com/s/'+reference};
const expected='c'.repeat(64);
const observe=(tasks,extra={})=>assessDestinyCloudObservation({
  tasks,probeId:probe,expectedEnvironmentFingerprint:expected,...extra
});
test('uniquely visible task remains observation, not account or execution proof',()=>{
  const r=observe([task]);
  assert.equal(r.status,'environment-mismatch');
  assert.equal(r.taskVisible,true);
  assert.equal(r.accountAuthenticated,false);
  assert.equal(r.productionAccepted,false);
  assert.equal(JSON.stringify(r).includes('env-one'),false);
  assert.equal(JSON.stringify(r).includes('task-one'),false);
});
test('missing, duplicate and substring matches fail closed',()=>{
  assert.equal(observe([]).status,'task-not-visible');
  assert.equal(observe([task,task]).status,'task-ambiguous');
  assert.equal(observe([{...task,title:probe+'-extra'}]).status,'task-not-visible');
});
test('no environment pin or malformed task cannot establish correlation',()=>{
  assert.equal(observe([task],{expectedEnvironmentFingerprint:null}).status,'environment-unpinned');
  assert.equal(observe([{...task,environment_id:null}]).status,'invalid-task');
  assert.equal(observe([{...task,url:'https://other.example/s/'+reference}]).status,'invalid-task');
});
test('matching environment pin still never proves independent identity',()=>{
  const first=observe([task]);
  const r=observe([task],{expectedEnvironmentFingerprint:first.environmentFingerprint});
  assert.equal(r.status,'environment-correlated');
  assert.equal(r.taskReferenceFingerprint.length,64);
  assert.equal(r.accountAuthenticated,false);
  assert.equal(r.executionVerified,false);
  assert.equal(r.productionAccepted,false);
});

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cli=fileURLToPath(new URL('../scripts/destiny-cloud-observation.mjs',import.meta.url));
test('CLI refuses paginated inventories without printing raw task content',()=>{
  const r=spawnSync(process.execPath,[cli,probe],{encoding:'utf8',
    input:JSON.stringify({tasks:[task],next_cursor:'next'})});
  assert.equal(r.status,2);
  assert.equal(r.stdout,'');
  assert.equal(r.stderr.includes('task-one'),false);
});
test('CLI accepts a matching complete inventory only as correlation evidence',()=>{
  const pin=observe([task]).environmentFingerprint;
  const r=spawnSync(process.execPath,[cli,probe,pin],{encoding:'utf8',
    input:JSON.stringify({tasks:[task]})});
  assert.equal(r.status,0);
  const output=JSON.parse(r.stdout);
  assert.equal(output.status,'environment-correlated');
  assert.equal(output.executionVerified,false);
  assert.equal(output.accountAuthenticated,false);
  assert.equal(r.stdout.includes('env-one'),false);
});

test('CLI rejects a truncated inventory even when cursor is absent',()=>{
  const r=spawnSync(process.execPath,[cli,probe,observe([task]).environmentFingerprint],{
    encoding:'utf8',input:JSON.stringify({tasks:[task],total_count:2})});
  assert.equal(r.status,2);
  assert.equal(r.stdout,'');
});
test('CLI rejects camel-case continuation flags',()=>{
  const r=spawnSync(process.execPath,[cli,probe,observe([task]).environmentFingerprint],{
    encoding:'utf8',input:JSON.stringify({tasks:[task],hasMore:true})});
  assert.equal(r.status,2);
  assert.equal(r.stdout,'');
});
