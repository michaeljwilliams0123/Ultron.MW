import {scoreCapability} from './capability-priority.mjs';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
function byId(items){
 const m=new Map();
 for(const item of items){if(typeof item.id!=='string'||!item.id||m.has(item.id))throw new Error('missing or duplicate asset ID');m.set(item.id,item);}
 return m;
}
export function buildInventory(manifest,records){
 const catalog=byId(manifest),observed=byId(records);
 const unclassified=[...observed.keys()].filter(id=>!catalog.has(id)).sort();
 const missingEvidence=[...catalog.keys()].filter(id=>!observed.has(id)).sort();
 const assets=manifest.map(a=>{
  const r=observed.get(a.id);
  const usage=r&&r.count30!==null?{kind:'retained-record',count30:r.count30,last:r.last,asOf:r.asOf}:undefined;
  const score=scoreCapability({...a,usage});
  return {id:a.id,group:a.group,protected:a.protected,reason:a.reason,...score,evidence:usage?'retained-record':'unknown',rows:r?.rows??null,count30:r?.count30??null,last:r?.last??null};
 }).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
 const counts=Object.fromEntries(['S0','S1','S2','S3','S4','S5'].map(s=>[s,assets.filter(a=>a.severity===s).length]));
 return {complete:!unclassified.length&&!missingEvidence.length,unclassified,missingEvidence,counts,assets};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==4)throw new Error('usage: node scripts/capability-inventory.mjs manifest.json private-usage.json');
 const read=p=>JSON.parse(readFileSync(p,'utf8'));
 const result=buildInventory(read(process.argv[2]),read(process.argv[3]));
 console.log(JSON.stringify(result,null,2));
 if(!result.complete)process.exitCode=2;
}
