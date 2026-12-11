import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../cloud/hatchable/public/council-room.js',import.meta.url),'utf8');
test('a completed send cannot overwrite another room status after an awaited reload',async()=>{
 const state={room:'owner-main',ready:true};const messages=[];const fields=new Map();
 const $=id=>{if(!fields.has(id))fields.set(id,{value:id==='composer-body'?'Hello':'',checked:false,textContent:''});return fields.get(id)};
 let release;const waiting=new Promise(r=>{release=r});let started;const loaded=new Promise(r=>{started=r});
 const context={loadRevision:0,state,$,status:t=>messages.push(t),checkedMentions:()=>[],crypto:{randomUUID:()=> 'fixture'},composerEnabled:()=>{},drafts:new Map(),api:'/fixture',fetch:async()=>({ok:true,json:async()=>({ok:true,scheduled:true,taskId:1})}),document:{querySelectorAll:()=>[],dispatchEvent:()=>{}},CustomEvent:class{},load:async()=>{context.loadRevision++;started();await waiting}};
 const send=runInNewContext(source.slice(source.indexOf('async function send(){'),source.indexOf('// Draft hand-off'))+'\nsend',context);
 const pending=send();await loaded;state.room='chat-other';messages.push('Other conversation status');release();await pending;
 assert.equal(messages.at(-1),'Other conversation status');
});
test('reasoning mode belongs to the room draft and locks with pending intent',()=>{
 assert.match(source,/reasoningMode:\$\('deep-reasoning'\)\?\.checked/);
 assert.match(source,/\$\('deep-reasoning'\)\.checked=drafts\.get\(id\)\?\.reasoningMode/);
 assert.match(source,/\['composer-body','include-mahoraga','attachment-url','deep-reasoning','advisory-only'\]/);
});

test('a delayed send reload cannot overwrite a newer observation after A-B-A navigation',async()=>{
 const state={room:'owner-main',ready:true};const messages=[],fields=new Map();
 const $=id=>{if(!fields.has(id))fields.set(id,{value:id==='composer-body'?'Hello':'',checked:false,textContent:''});return fields.get(id)};
 let release,started;const waiting=new Promise(r=>{release=r}),loaded=new Promise(r=>{started=r});
 const context={loadRevision:0,state,$,status:t=>messages.push(t),checkedMentions:()=>[],crypto:{randomUUID:()=> 'fixture'},composerEnabled:()=>{},drafts:new Map(),api:'/fixture',fetch:async()=>({ok:true,json:async()=>({ok:true,scheduled:true,taskId:1})}),document:{querySelectorAll:()=>[],dispatchEvent:()=>{}},CustomEvent:class{},load:async()=>{context.loadRevision++;started();await waiting}};
 const send=runInNewContext(source.slice(source.indexOf('async function send(){'),source.indexOf('// Draft hand-off'))+'\nsend',context);
 const pending=send();await loaded;state.room='chat-other';context.loadRevision++;state.room='owner-main';context.loadRevision++;messages.push('Newer observation after returning to room');release();await pending;
 assert.equal(messages.at(-1),'Newer observation after returning to room');
});

function sendFixture({responses,refresh}={}){
 const state={room:'owner-main',ready:true,roomInfo:{archived:false}};
 const statuses=[],posts=[],events=[],fields=new Map(),mentions=[{checked:true,value:'builder'}];
 const $=id=>{if(!fields.has(id))fields.set(id,{value:id==='composer-body'?'Review this':id==='attachment-url'?'https://example.invalid/source':'',checked:id==='deep-reasoning',textContent:'',disabled:false});return fields.get(id)};
 let loadCalls=0,uuidCalls=0,signinCalls=0;
 const ctx={state,$,loadRevision:0,status:(t,bad=false)=>statuses.push({t,bad}),checkedMentions:()=>mentions.filter(x=>x.checked).map(x=>x.value),crypto:{randomUUID:()=>String(++uuidCalls)},drafts:new Map(),api:'/fixture',document:{querySelectorAll:()=>mentions,dispatchEvent:e=>events.push(e.detail)},CustomEvent:class{constructor(type,{detail}){this.detail=detail}},showSignIn:()=>{signinCalls++;state.ready=false},fetch:async(_url,opts)=>{posts.push(JSON.parse(opts.body));const next=responses.shift();if(next instanceof Error)throw next;return typeof next==='function'?next():next},load:async()=>{loadCalls++;ctx.loadRevision++;if(refresh)await refresh(ctx)}};
 const compose=source.slice(source.indexOf('function composerEnabled('),source.indexOf('function timeLabel'));
 const sendCode=source.slice(source.indexOf('async function send(){'),source.indexOf('// Draft hand-off'));
 const send=runInNewContext(compose+'\n'+sendCode+'\nsend',ctx);
 return {state,$,statuses,posts,events,send,loads:()=>loadCalls,uuids:()=>uuidCalls,signins:()=>signinCalls};
}
const reply=(status,data)=>({status,ok:status>=200&&status<300,json:async()=>data});
test('uncertain failure preserves original payload, locks controls, and retries exactly the same message key',async()=>{
 const h=sendFixture({responses:[new Error('network timeout'),reply(200,{ok:true,scheduled:true,taskId:7})]});
 await h.send();
 assert.ok(h.state.pendingPayload);assert.equal(h.$('deep-reasoning').disabled,true);
 assert.equal(h.$('send').textContent,'Retry original message');
 h.$('deep-reasoning').checked=false;
 await h.send();
 assert.deepEqual(h.posts[0],h.posts[1]);assert.equal(h.posts[1].reasoningMode,'deep');
 assert.equal(h.uuids(),1);assert.equal(h.loads(),1);assert.equal(h.events.length,1);
 assert.equal(h.state.pendingPayload,null);assert.equal(h.$('composer-body').value,'');
});
test('definite validation rejection unlocks original draft and next submission gets a new key',async()=>{
 const h=sendFixture({responses:[reply(422,{ok:false,error:'invalid input'}),reply(200,{ok:true,scheduled:false,taskId:8})]});
 await h.send();
 assert.equal(h.state.pendingPayload,null);assert.equal(h.$('composer-body').value,'Review this');assert.equal(h.$('deep-reasoning').disabled,false);
 h.$('composer-body').value='Corrected';
 await h.send();
 assert.notEqual(h.posts[0].messageKey,h.posts[1].messageKey);assert.equal(h.posts[1].body,'Corrected');
 assert.equal(h.loads(),1);assert.match(h.statuses.at(-1).t,/durable queue/);
});
test('authentication rejection preserves draft without claiming an accepted submission',async()=>{
 const h=sendFixture({responses:[reply(401,{ok:false,error:'owner-required'})]});
 await h.send();assert.equal(h.signins(),1);assert.equal(h.loads(),0);assert.equal(h.events.length,0);
 assert.equal(h.state.pendingPayload,null);assert.equal(h.$('composer-body').value,'Review this');assert.equal(h.$('send').disabled,true);
});
test('double send produces one request and one post-send reload',async()=>{
 let finish;const blocked=new Promise(r=>{finish=r});
 const h=sendFixture({responses:[()=>blocked]});
 const pending=h.send();await h.send();assert.equal(h.posts.length,1);
 finish(reply(200,{ok:true,scheduled:true,taskId:9}));await pending;
 assert.equal(h.loads(),1);assert.equal(h.events.length,1);
});
test('confirmed submission followed by offline history refresh preserves the offline observation',async()=>{
 const h=sendFixture({responses:[reply(200,{ok:true,scheduled:true,taskId:10})],refresh:async ctx=>{ctx.state.ready=false;ctx.status('Council room unavailable: offline',true)}});
 await h.send();
 assert.equal(h.loads(),1);assert.equal(h.events.length,1);assert.equal(h.state.pendingPayload,null);
 assert.equal(h.statuses.at(-1).t,'Council room unavailable: offline');assert.equal(h.statuses.at(-1).bad,true);
 assert.equal(h.$('send').disabled,true);
});
