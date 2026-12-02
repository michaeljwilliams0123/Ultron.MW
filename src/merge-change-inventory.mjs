import {createHash} from 'node:crypto';

const ZERO='0'.repeat(40);
const SHA=/^[a-f0-9]{40}$/;
const MAX_FILES=80;
const SCHEMA='ultron.merge-change-inventory.v1';

function validPath(path){
 return typeof path==='string' && path.length<=240 && /^[A-Za-z0-9_./-]+$/.test(path) &&
  validSegments(path);
}
function validSegments(path){
 for(const part of path.split('/'))if(part===''||part==='.'||part==='..')return false;
 return true;
}
function validRecord(value){
 if(value===null||typeof value!=='object'||Array.isArray(value))return false;
 const proto=Object.getPrototypeOf(value);
 if(proto!==Object.prototype&&proto!==null)return false;
 if(Reflect.ownKeys(value).length!==5)return false;
 for(const key of ['path','oldMode','newMode','oldSha','newSha']){
  const descriptor=Object.getOwnPropertyDescriptor(value,key);
  if(!descriptor||descriptor.enumerable!==true||!Object.hasOwn(descriptor,'value'))return false;
 }
 return true;
}
// The external boundary is JSON data. Reject sparse, accessor-bearing and
// custom-iterator arrays before reading their elements.
function denseDataArray(value,max){
 if(!Array.isArray(value)||Object.getPrototypeOf(value)!==Array.prototype)return false;
 const length=value.length;
 if(length<1||length>max||Reflect.ownKeys(value).length!==length+1)return false;
 for(let i=0;i<length;i++){
  const descriptor=Object.getOwnPropertyDescriptor(value,String(i));
  if(!descriptor||descriptor.enumerable!==true||!Object.hasOwn(descriptor,'value'))return false;
 }
 return true;
}

function validSide(mode,sha){
 return typeof sha==='string' && SHA.test(sha) &&
  (mode==='000000'?sha===ZERO:(mode==='100644'||mode==='100755')&&sha!==ZERO);
}

// Hash observed changes, not authority. The caller must independently establish
// complete exact-head/base Git inventory, lineage and provenance before use.
export function mergeChangeInventory(entries){
 if(!denseDataArray(entries,MAX_FILES))throw Error('merge-inventory-invalid');
 const seen=new Set(), rows=[];
 for(let i=0;i<entries.length;i++){
  const entry=Object.getOwnPropertyDescriptor(entries,String(i)).value;
  if(!validRecord(entry)||!validPath(entry.path)||seen.has(entry.path)||
   !validSide(entry.oldMode,entry.oldSha)||!validSide(entry.newMode,entry.newSha)||
   (entry.oldMode===entry.newMode&&entry.oldSha===entry.newSha))throw Error('merge-inventory-invalid');
  seen.add(entry.path);
  rows.push({path:entry.path,oldMode:entry.oldMode,newMode:entry.newMode,oldSha:entry.oldSha,newSha:entry.newSha});
 }
 rows.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 const digest=createHash('sha256').update(JSON.stringify({schema:SCHEMA,entries:rows})).digest('hex');
 return Object.freeze({schema:SCHEMA,count:rows.length,digest,authorizesMerge:false});
}
