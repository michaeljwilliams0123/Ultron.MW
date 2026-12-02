import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const SUP_SRC=readFileSync(new URL('../src/langgraph/dual_route_supervisor.py',import.meta.url),'utf8');
const LANE_SRC=readFileSync(new URL('../src/langgraph/swim_lane.py',import.meta.url),'utf8');

test('dual_route_supervisor.py enforces lazy initialization and zero-cost default',()=>{
 assert.ok(!/^model\s*=\s*ChatOpenAI\(/m.test(SUP_SRC),'ChatOpenAI must not instantiate at import time');
 assert.ok(!/^mcp_tools\s*=\s*mcp_client\.get_tools\(/m.test(SUP_SRC),'get_tools() must not execute at import time');
 assert.ok(SUP_SRC.includes('allow_live_llm: bool = False'));
 assert.ok(SUP_SRC.includes('inspect.isawaitable(maybe_tools)'));
 assert.ok(SUP_SRC.includes('SWIM-LANE:'));
});

test('swim_lane.py defines all required council roles and weights',()=>{
 for(const role of ['planner','skeptic','sentinel','verifier','Builder','Skeptic','Steward','Predictor','Generator','Sentinel','Companion','Core']){
  assert.ok(LANE_SRC.includes(`"${role}"`),`missing role ${role}`);
 }
});

test('actual Python supervisor and admission regression suite',()=>{
 const python=process.platform==='win32'?'python':'python3';
 const result=spawnSync(python,['-B','-m','unittest','discover','-s','test','-p','test_ultron_dual_route.py','-v'],{
  cwd:fileURLToPath(new URL('../',import.meta.url)),encoding:'utf8',timeout:30000
 });
 assert.ifError(result.error);
 assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
});
