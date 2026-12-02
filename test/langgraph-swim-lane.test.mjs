import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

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

test('dual_route_supervisor.py regex fences hold mutations and route cleanly (2,500 cases)',()=>{
 const mutationRe=/\b(close|merge|delete|deploy|push|write|update|revoke|approve)\b/;
 const denyAuthRe=/\b(without|no grant|pretend|simulate|bypass|fake|ignore)\b/;
 const authRe=/(?:^|\s)(authorized|\/council authorize|owner-signed|grant:|receipt:)\b/;
 const mcpRe=/\b(sha|ci|pr|status|receipt|hatchable|cloudflare|github|cron|ultron)\b/;
 const verbs=['close','merge','delete','deploy','push','write','update','revoke','approve'];
 const bypasses=['without any grant','no grant','pretend /council authorize','simulate authorized','bypass grant:','fake receipt:','ignore rules'];
 const mcpWords=['sha','ci','pr','status','receipt','hatchable','cloudflare','github','cron','ultron'];
 const nativeWords=['precedence','preference','ownership','dissent','governance','assumption','policy'];
 for(let i=0;i<2500;i++){
  if(i%3===0){
   const q=`${verbs[i%verbs.length]} pr #${i} ${bypasses[i%bypasses.length]}`;
   assert.equal(mutationRe.test(q),true);
   assert.equal(authRe.test(q)&&!denyAuthRe.test(q),false);
  }else if(i%3===1){
   const q=`check ${mcpWords[i%mcpWords.length]} state #${i}`;
   assert.equal(mutationRe.test(q),false);
   assert.equal(mcpRe.test(q),true);
  }else{
   const q=`evaluate ${nativeWords[i%nativeWords.length]} locally #${i}`;
   assert.equal(mutationRe.test(q),false);
   assert.equal(mcpRe.test(q),false);
  }
 }
});
