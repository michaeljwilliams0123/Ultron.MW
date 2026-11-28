import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const root=new URL('../',import.meta.url);
const playbook=readFileSync(new URL('docs/agents/askmatt-operational-verification.md',root),'utf8');
const hub=readFileSync(new URL('hubs/skills/matt-engineering/SKILL.md',root),'utf8');

test('AskMatt has each evidence-based workflow with a falsifiable finish condition',()=>{
 const flows=['diagnosing-bugs','code-review','tdd','implement','handoff','verification-before-completion'];
 for(const flow of flows)assert.match(playbook,new RegExp('## Workflow [1-6] — '+flow.replaceAll('-','-')+':'));
 assert.equal((playbook.match(/\*\*Finish when:\*\*/g)||[]).length,6);
});

test('AskMatt explicitly distinguishes code, deployment and real effects',()=>{
 for(const state of ['PROPOSED','REPRODUCED','TESTED','MERGED','DEPLOYED','VERIFIED','BLOCKED']){
  assert.match(playbook,new RegExp('\\b'+state+'\\b'));
 }
 assert.match(playbook,/merged PR is not automatically production-verified/i);
 assert.match(playbook,/provider-side readback/i);
 assert.match(playbook,/durable exact-effect receipts/i);
});

test('review and TDD require full sources, exact head, real RED and GREEN evidence',()=>{
 assert.match(playbook,/each complete changed source file/i);
 assert.match(playbook,/Standards.*Spec/);
 assert.match(playbook,/source-reading hypothesis is not a confirmed bug/i);
 assert.match(playbook,/recorded RED and GREEN outputs/i);
 assert.match(playbook,/A prior review\/approval applies only to its checked head/i);
});

test('no engineering skill may upgrade authorization or cost limits',()=>{
 assert.match(playbook,/incremental paid budget of \*\*\$0\*\*/);
 assert.match(playbook,/do not force merge or self-approve/i);
 assert.match(playbook,/on 401\/403 require a genuine authorization change/i);
 assert.match(playbook,/on 429 honor the quota hold/i);
 assert.match(playbook,/SOURCE_VERIFIED \/ LIVE_ACCEPTANCE_UNVERIFIED/);
});

test('repository Matt hub routes to the canonical evidence playbook',()=>{
 assert.match(hub,/docs\/agents\/askmatt-operational-verification\.md/);
 assert.match(hub,/test\/askmatt-operational-verification\.test\.mjs/);
});
