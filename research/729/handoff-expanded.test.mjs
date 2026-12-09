import test from 'node:test';
import assert from 'node:assert/strict';
import {encode,decode} from './handoff-evaluation.mjs';
const base={version:1,correlation:'expanded-0',source:'a'.repeat(40),intent:'Review synthetic fixture',evidence:['fixture:ci-0'],uncertainty:'No verified effect',authority:'none',original:'Review synthetic fixture; no verified effect.'};
test('reject sparse evidence before serialization',()=>assert.throws(()=>encode({...base,evidence:Array(1)}),/invalid-evidence/));
test('reject sparse trailing reference before serialization',()=>assert.throws(()=>encode({...base,evidence:['fixture:ci-0',,]}),/invalid-evidence/));
test('100 deterministic expanded fixtures; compare equal information',()=>{
 const intents=['Review branch','Inspect CI failure','Reconcile uncertain provider result','Check deployment manifest','Record a proposed next step'];
 const uncertainty=['No independent proof','Provider result unavailable','Only synthetic evidence','Source revision stale','Unknown outcome; do not retry'];
 let jsonBytes=0,plainBytes=0,headerBytes=0;
 for(let i=0;i<100;i++){
  const intent=intents[i%5]+' '+i;
  const note=uncertainty[Math.floor(i/5)%5];
  const item={...base,correlation:'expanded-'+i,source:(i%16).toString(16).repeat(40),intent,evidence:Array.from({length:1+i%8},(_,j)=>'fixture:e-'+i+'-'+j),uncertainty:note,original:`${intent}. ${note}. ${i%2?'Résumé — café / 東京.':'No permission granted.'}`};
  const raw=encode(item); assert.deepEqual(decode(raw),item);
  jsonBytes+=Buffer.byteLength(raw);
  plainBytes+=Buffer.byteLength(Object.entries(item).map(([k,v])=>k+': '+(Array.isArray(v)?v.join(', '):v)).join('\n'));
  // Existing wake-up header grammar is a different scope: it has fewer fields and is NOT a fidelity-equivalent baseline.
  headerBytes+=Buffer.byteLength(['HANDOFF -> ChatGPT','STATE: READY_FOR_REVIEW','TASK: #729','HEAD: '+item.source,'BASE: '+base.source].join('\n'));
 }
 console.log(JSON.stringify({fixtures:100,roundTrips:100,jsonBytes,plainBytes,headerBytes,headerComparison:'non-equivalent scope'}));
});
