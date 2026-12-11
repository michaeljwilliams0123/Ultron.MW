// Advisory-only capability retention engine. Never grants execution or deletion authority.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const rating=(v,k)=>{if(!Number.isInteger(v)||v<0||v>5)throw new TypeError('Invalid rating: '+k);return v;};
const count=(v,k)=>{if(!Number.isSafeInteger(v)||v<0)throw new TypeError('Invalid count: '+k);return v;};
const time=(v,k)=>{if(typeof v!=='string'||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(v)||!Number.isFinite(Date.parse(v)))throw new TypeError('Invalid timestamp: '+k);return Date.parse(v);};
function recency(o){if(o.lastRecorded===undefined)return null;const now=time(o.observedAt,'observedAt');if(o.lastRecorded===null)return 0;const age=(now-time(o.lastRecorded,'lastRecorded'))/86400000;if(age<0)throw new RangeError('Future activity timestamp');return age<=1?5:age<=7?4:age<=14?3:age<=30?2:age<=90?1:0;}
function bucket(value,key,thresholds){if(value===undefined||value===null)return null;const n=count(value,key);return thresholds.find(([min])=>n>=min)?.[1]??0;}
function priority(severity,score){return severity===5?'P0':severity===4||score>=65?'P1':score>=45?'P2':score>=25?'P3':'P4';}
export function scoreAsset(a,o={}){
 if(!a||typeof a.name!=='string'||!a.name||!o||typeof o!=='object'||Array.isArray(o))throw new TypeError('Invalid asset or evidence');
 const base=['severity','ability','usefulness'].map(k=>rating(a[k],k));
 const keys=['recency','frequency','dependency'];
 const rated=keys.some(k=>Object.hasOwn(o,k));
 if(rated&&['lastRecorded','rows30d','sourceRefs','observedAt'].some(k=>Object.hasOwn(o,k)))throw new TypeError('Mixed evidence types');
 const observed=rated?keys.map(k=>o[k]==null?null:rating(o[k],k)):[recency(o),bucket(o.rows30d,'rows30d',[[500,5],[100,4],[20,3],[5,2],[1,1]]),bucket(o.sourceRefs,'sourceRefs',[[15,5],[7,4],[3,3],[1,2]])];
 if(!rated&&o.lastRecorded===null&&o.rows30d>0)throw new TypeError('Contradictory activity evidence');
 const ratings=[...base,...observed],weights=[6,4,4,2,2,2];
 const score=ratings.reduce((n,v,i)=>n+(v??0)*weights[i],0);
 const scoreUpper=ratings.reduce((n,v,i)=>n+(v??5)*weights[i],0);
 const evidenceComplete=observed.every(v=>v!==null);
 return {name:a.name,ratings,score,scoreUpper,priority:priority(base[0],scoreUpper),evidenceComplete,retirementAuthorized:false,treatment:a.treatment??null};
}
export function validateRegistry(r){
 if(r?.schema!=='ultron.asset-registry.v1'||!Array.isArray(r.assets)||!r.assets.length)throw new TypeError('Invalid registry');
 const names=new Set();
 for(const a of r.assets){if(!/^[a-z][a-z0-9_]*$/.test(a?.name??'')||names.has(a.name))throw new TypeError('Duplicate or invalid asset name');names.add(a.name);scoreAsset(a,{});}
 return names;
}
export function rankAssets(r,observations={}){
 const names=validateRegistry(r);
 if(!observations||typeof observations!=='object'||Array.isArray(observations))throw new TypeError('Invalid observations');
 for(const n of Object.keys(observations))if(!names.has(n))throw new TypeError('Unclassified asset: '+n);
 return r.assets.map(a=>scoreAsset(a,Object.hasOwn(observations,a.name)?observations[a.name]:{})).sort((a,b)=>a.priority.localeCompare(b.priority)||b.scoreUpper-a.scoreUpper||b.score-a.score||a.name.localeCompare(b.name));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const r=JSON.parse(readFileSync(new URL('../docs/verification/asset-registry.json',import.meta.url)));
 const mode=process.argv[2];if(!mode)throw new Error('Supply --checkpoint or an observation JSON file');
 const obs=mode==='--checkpoint'?Object.fromEntries(r.assets.map(a=>[a.name,a.checkpoint])):JSON.parse(readFileSync(mode,'utf8'));
 const assets=rankAssets(r,obs);
 console.log(JSON.stringify({schema:'ultron.asset-priority-report.v1',mode:mode==='--checkpoint'?'historical-checkpoint':'supplied-observations',sourceSha:r.sourceSha,retirementAuthorized:false,assets},null,2));
}
