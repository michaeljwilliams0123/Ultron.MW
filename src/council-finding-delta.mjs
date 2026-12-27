/** Diagnostic baseline comparison only; never grants clearance or suppresses sinks. */
import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';
import {analyzePayloadAST} from './security/ast_taint_analyzer.mjs';
const SHA=/^[a-f0-9]{40}$/;
const SHA256=/^[a-f0-9]{64}$/;
const hash=x=>createHash('sha256').update(x).digest('hex');
const ignored=new Set(['loc','start','end','extra','comments','leadingComments','trailingComments','innerComments','tokens','errors']);
function canonical(x){
 if(Array.isArray(x))return x.map(canonical);
 if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).filter(k=>!ignored.has(k)).sort().map(k=>[k,canonical(x[k])]));
 return x;
}
function snapshot(source,path){
 if(typeof source!=='string'||Buffer.byteLength(source)>64000)return null;
 try{
  const ast=parse(source,{sourceType:'unambiguous',plugins:['typescript','jsx']});
  const analysis=analyzePayloadAST(source);
  if(analysis.status==='parse-error')return null;
  const scopes=[];
  function walk(node,scope){
   if(Array.isArray(node)){for(const n of node)walk(n,scope);return}
   if(!node||typeof node!=='object'||!node.type)return;
   if(/Function|Method/.test(node.type)||node.type==='Program')scope=node;
   if(node.loc&&scope&&node.type!=='Program')scopes.push({node,scope});
   for(const [k,v] of Object.entries(node))if(!ignored.has(k))walk(v,scope);
  }
  walk(ast.program,ast.program);
  const ids=[];let complete=true;const cache=new WeakMap();const digest=node=>{if(!cache.has(node))cache.set(node,hash(JSON.stringify(canonical(node))));return cache.get(node);};
  for(const message of analysis.unknowns||[]){
   const m=String(message).match(/ at lines? ([0-9,]+)$/);
   if(!m){complete=false;continue}
   const rule=message.slice(0,m.index);
   for(const line of m[1].split(',').map(Number)){
    const onLine=scopes.filter(x=>x.node.loc.start.line===line);
    // Multiple sites on one line cannot safely be distinguished by line-only diagnostics.
    // Hash all matching contexts, including enclosing scope, rather than guessing a node.
    if(!onLine.length){complete=false;continue}
    const context=onLine.map(x=>[digest(x.node),digest(x.scope)]);
    ids.push(hash(JSON.stringify([path,rule,context])));
   }
  }
  return {ids,complete,sinks:(analysis.flows||[]).length,blobDigest:hash(source)};
 }catch{return null}
}
export function compareCouncilUnknowns({baseSha,sourceSha,filename,baseSource,headSource}={}){
 if(!SHA.test(baseSha||'')||!SHA.test(sourceSha||'')||typeof filename!=='string'||!/^(?:src|scripts|lib|api|cloud\/hatchable|cloudflare\/edge-shield\/(?:src|test)|cloudflare\/agent-relay|test)\/[a-zA-Z0-9_.\/-]+\.(?:mjs|js|cjs|ts|tsx|jsx)$/.test(filename)||filename.split('/').some(x=>x==='.'||x==='..'||!x))throw Error('finding-delta-target-invalid');
 const a=snapshot(baseSource,filename),b=snapshot(headSource,filename);
 const old=[...(a?.ids||[])],unchanged=[],added=[];
 for(const id of b?.ids||[]){const i=old.indexOf(id);if(i>=0){unchanged.push(id);old.splice(i,1)}else added.push(id)}
 return Object.freeze({schema:'ultron.council-finding-delta.v1',baseSha,sourceSha,filename,baseBlobDigest:a?.blobDigest??null,headBlobDigest:b?.blobDigest??null,complete:Boolean(a?.complete&&b?.complete),unchanged,added,resolved:old,headSinkCount:b?.sinks??null,authorizesMerge:false});
}
export function buildUnknownDeltaMap(unknownDeltas){
 if(!Array.isArray(unknownDeltas))return null;
 const map=new Map();
 for(const d of unknownDeltas){
  if(typeof d?.filename!=='string'||map.has(d.filename))return null;
  map.set(d.filename,d);
 }
 return map;
}
export function isBaselineUnchangedUnknown(report,deltaMap,baseSha,sourceSha){
 if(!(deltaMap instanceof Map)||report?.status!=='unknown'||
  !Array.isArray(report.findings)||report.findings.length!==0||
  !Number.isSafeInteger(report.unknownCount)||report.unknownCount<1)return false;
 const d=deltaMap.get(report.file);
 if(!d||d.schema!=='ultron.council-finding-delta.v1'||d.baseSha!==baseSha||d.sourceSha!==sourceSha||
  d.complete!==true||d.authorizesMerge!==false||d.headSinkCount!==0||
  !SHA256.test(d.baseBlobDigest||'')||!SHA256.test(d.headBlobDigest||'')||
  (report.headBlobDigest!==undefined&&d.headBlobDigest!==report.headBlobDigest)||
  !Array.isArray(d.added)||d.added.length!==0||
  !Array.isArray(d.unchanged)||d.unchanged.length!==report.unknownCount||
  !d.unchanged.every(id=>SHA256.test(id||'')))return false;
 return true;
}
