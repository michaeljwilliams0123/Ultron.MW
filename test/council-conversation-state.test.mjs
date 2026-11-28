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
 assert.match(source,/\['composer-body','include-mahoraga','attachment-url','deep-reasoning'\]/);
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
