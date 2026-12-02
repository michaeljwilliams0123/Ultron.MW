import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

test('dual_route_supervisor.py enforces lazy initialization and zero-cost default',()=>{
 const src=readFileSync(new URL('../src/langgraph/dual_route_supervisor.py',import.meta.url),'utf8');
 assert.ok(!/^model\s*=\s*ChatOpenAI\(/m.test(src),'ChatOpenAI must not instantiate at import time');
 assert.ok(!/^mcp_tools\s*=\s*mcp_client\.get_tools\(/m.test(src),'get_tools() must not execute at import time');
 assert.ok(src.includes('allow_live_llm: bool = False'));
 assert.ok(src.includes('SWIM-LANE:'));
});

test('swim_lane.py defines all required council roles',()=>{
 const src=readFileSync(new URL('../src/langgraph/swim_lane.py',import.meta.url),'utf8');
 for(const role of ['planner','skeptic','sentinel','verifier','Builder','Skeptic','Steward','Predictor','Generator','Sentinel','Companion','Core']){
  assert.ok(src.includes(`"${role}"`),`missing role ${role}`);
 }
});

test('Python unittest suite (2,700+ cases) passes when python is installed',()=>{
 const py=process.platform==='win32'?'python':'python3';
 const res=spawnSync(py,['test/test_ultron_dual_route.py'],{encoding:'utf8',env:{...process.env,PYTHONPATH:process.cwd()}});
 if(res.error&&res.error.code==='ENOENT'){
  return;
 }
 assert.equal(res.status,0,`unittest failed:\n${res.stdout}\n${res.stderr}`);
});
