import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../cloud/hatchable/public/workspace-shell.js',import.meta.url),'utf8');
function harness(source,small=true){
 let active=null;
 const nodes=[];
 class Node {
  constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.attrs={};this.events={};this.inert=false;this.hidden=false;this.id='';this.className='';this.textContent='';this.namespaceURI='http://www.w3.org/2000/svg';
   const cls=new Set();this.classList={add:x=>cls.add(x),remove:x=>cls.delete(x),contains:x=>cls.has(x),toggle:x=>cls.has(x)?(cls.delete(x),false):(cls.add(x),true)};nodes.push(this);}
  append(...xs){this.children.push(...xs);}
  prepend(...xs){this.children.unshift(...xs);}
  setAttribute(k,v){this.attrs[k]=String(v);}
  getAttribute(k){return this.attrs[k]??null;}
  hasAttribute(k){return k in this.attrs;}
  removeAttribute(k){delete this.attrs[k];}
  addEventListener(k,fn){this.events[k]=fn;}
  fire(k,e={}){this.events[k]?.({preventDefault(){},...e});}
  focus(){active=this;}
  contains(x){return x===this||this.children.some(c=>c.contains(x));}
  querySelector(sel){if(sel==='a')return this.children.find(x=>x.tagName==='A')??null;return null;}
  querySelectorAll(){return [];}
  getClientRects(){return [{}];}
  remove(){}
 }
 const body=new Node('body'),main=new Node('main'),existing=new Node('section');existing.inert=true;body.append(main,existing);
 const doc={body,createElement:t=>new Node(t),createElementNS:(_,t)=>new Node(t),querySelector:s=>s==='main'?main:null,querySelectorAll:()=>[],getElementById:()=>null,events:{},addEventListener(k,fn){this.events[k]=fn;},dispatchEvent(){},get activeElement(){return active;}};
 const media={matches:small,addEventListener(k,fn){this.handler=fn;},resize(value){this.matches=value;this.handler?.();}};
 runInNewContext(source,{document:doc,location:{pathname:'/workspace.html'},matchMedia:()=>media,CustomEvent:class {}});
 const nav=nodes.find(n=>n.className==='u-sidebar'),toggle=nodes.find(n=>n.className==='u-menu'),shade=nodes.find(n=>n.className==='u-shade'),header=nodes.find(n=>n.className==='u-header');
 return {doc,media,main,existing,nav,toggle,shade,header};
}
const cases=[
 ['closed mobile drawer is inert',s=>{const h=harness(s);assert.equal(h.nav.inert,true);assert.equal(h.toggle.getAttribute('aria-expanded'),'false');}],
 ['opening isolates background and focuses navigation',s=>{const h=harness(s);h.toggle.fire('click');assert.equal(h.nav.inert,false);assert.equal(h.nav.getAttribute('aria-modal'),'true');assert.equal(h.main.inert,true);assert.equal(h.header.inert,true);assert.equal(h.doc.activeElement,h.nav.querySelector('a'));}],
 ['Escape restores focus and preserves pre-existing inert',s=>{const h=harness(s);h.toggle.fire('click');h.doc.events.keydown({key:'Escape',preventDefault(){}});assert.equal(h.main.inert,false);assert.equal(h.existing.inert,true);assert.equal(h.doc.activeElement,h.toggle);assert.equal(h.nav.inert,true);}],
 ['desktop resize releases modal state',s=>{const h=harness(s);h.toggle.fire('click');h.media.resize(false);assert.equal(h.main.inert,false);assert.equal(h.nav.inert,false);assert.equal(h.nav.getAttribute('aria-modal'),null);assert.equal(h.toggle.getAttribute('aria-expanded'),'false');}],
 ['desktop to mobile closes and restores visible focus',s=>{const h=harness(s,false);h.nav.querySelector('a').focus();h.media.resize(true);assert.equal(h.nav.inert,true);assert.equal(h.doc.activeElement,h.toggle);}],
 ['shade is not a tab stop and skip target is focusable',s=>{const h=harness(s);assert.equal(h.shade.tabIndex,-1);assert.equal(h.main.tabIndex,-1);}],
 ['programmatic close restores focus from drawer',s=>{const h=harness(s);h.toggle.fire('click');h.doc.events['ultron:close-navigation']();assert.equal(h.doc.activeElement,h.toggle);assert.equal(h.main.inert,false);}]
];
for(const [name,check] of cases)test(name,()=>check(source));
