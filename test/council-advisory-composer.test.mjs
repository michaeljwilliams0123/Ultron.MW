import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const js=readFileSync(new URL('../cloud/hatchable/public/council-room.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../cloud/hatchable/public/council-room.html',import.meta.url),'utf8');
const snippet=(start,end)=>js.slice(js.indexOf(start),js.indexOf(end,js.indexOf(start)));
function harness(){
 const fields=new Map();
 const $=id=>{if(!fields.has(id))fields.set(id,{checked:false,value:'',disabled:false});return fields.get(id)};
 const state={room:'owner-main',ready:true,roomInfo:{}};
 const drafts=new Map();
 const ctx={$,state,drafts,checkedMentions:()=>[],document:{querySelectorAll:()=>[],dispatchEvent(){}},CustomEvent:class{},roomPattern:{test:()=>true},renderMessages(){},renderJobs(){},load:async()=>{}};
 vm.createContext(ctx);
 vm.runInContext(snippet('function rememberDraft(){','async function selectRoom(')+snippet('async function selectRoom(','function renderThreads(')+snippet('function composerEnabled(on){','function timeLabel('),ctx);
 return {ctx,$,state,drafts};
}
test('advisory mode is an explicit composer control and forces fast payload',()=>{
 assert.match(html,/id="advisory-only" type="checkbox"/);
 const {ctx,$,state}=harness();
 $('advisory-only').checked=true;$('deep-reasoning').checked=true;
 Object.assign(ctx,{room:'owner-main',body:'Review only',mentions:[]});
 const expr=snippet('const payload=state.pendingPayload||','state.pendingPayload=payload;');
 const payload=vm.runInContext(expr+'payload',ctx);
 assert.equal(payload.advisoryOnly,true);assert.equal(payload.reasoningMode,'fast');
 state.pendingPayload=payload;$('advisory-only').checked=false;
 assert.equal(vm.runInContext('{'+expr+'payload}',ctx),payload);
});
test('advisory selection survives room switching and locks with pending payload',async()=>{
 const {ctx,$,state,drafts}=harness();
 $('advisory-only').checked=true;
 await ctx.selectRoom('chat-b',false);
 assert.equal(drafts.get('owner-main').advisoryOnly,true);
 assert.equal($('advisory-only').checked,false);
 await ctx.selectRoom('owner-main',false);
 assert.equal($('advisory-only').checked,true);
 ctx.composerEnabled(true);assert.equal($('deep-reasoning').disabled,true);
 state.pendingPayload={advisoryOnly:true};ctx.composerEnabled(true);
 assert.equal($('advisory-only').disabled,true);
});
