import {mergeChangeInventory} from './merge-change-inventory.mjs';
import {ULTRON_REPOSITORY,ULTRON_REPOSITORY_ID} from './github-principal-policy.mjs';

const SHA=/^[a-f0-9]{40}$/;
const ZERO='0'.repeat(40);
const validSha=s=>typeof s==='string'&&SHA.test(s)&&s!==ZERO;
const canonical=r=>r?.id===ULTRON_REPOSITORY_ID&&r?.full_name===ULTRON_REPOSITORY;
const deny=reason=>Object.freeze({ok:false,reason,authorizesMerge:false});

function prMatches(p,number,base,head){
 return p?.number===number&&p.state==='open'&&p.base?.ref==='main'&&p.base?.sha===base&&p.head?.sha===head&&canonical(p.base.repo)&&canonical(p.head.repo)&&Number.isSafeInteger(p.changed_files)&&p.changed_files>0&&p.changed_files<=80;
}
function mainMatches(ref,base){
 return ref?.ref==='refs/heads/main'&&ref.object?.type==='commit'&&ref.object.sha===base;
}
function treeEntries(body,sha){
 if(body?.sha!==sha||body.truncated!==false||!Array.isArray(body.tree)||body.tree.length>100000)throw Error('tree-incomplete');
 const seen=new Set(),files=new Map();
 for(const item of body.tree){
  if(typeof item?.path!=='string'||!item.path||seen.has(item.path)||!validSha(item.sha))throw Error('tree-invalid');
  seen.add(item.path);
  if(item.type==='tree'&&item.mode==='040000')continue;
  if(!((item.type==='blob'&&['100644','100755','120000'].includes(item.mode))||(item.type==='commit'&&item.mode==='160000')))throw Error('tree-invalid');
  files.set(item.path,item);
 }
 return files;
}

// read is a trusted repository-scoped, authenticated GET transport. Never expose
// it to model/tool inputs. This observation does not grant merge or release authority.
export async function observeMergeInventory({prNumber,baseSha,headSha,read}={}){
 if(!Number.isSafeInteger(prNumber)||prNumber<1||!validSha(baseSha)||!validSha(headSha)||baseSha===headSha||typeof read!=='function')return deny('invalid-target');
 try{
  const path='/pulls/'+prNumber;
  const p=await read(path);
  if(!prMatches(p,prNumber,baseSha,headSha)||!mainMatches(await read('/git/ref/heads/main'),baseSha))return deny('target-mismatch');
  const compare=await read('/compare/'+baseSha+'...'+headSha);
  if(compare?.status!=='ahead'||compare.behind_by!==0||!Number.isSafeInteger(compare.ahead_by)||compare.ahead_by<1||compare.merge_base_commit?.sha!==baseSha)return deny('lineage-unverified');
  const base=await read('/git/commits/'+baseSha),head=await read('/git/commits/'+headSha);
  if(base?.sha!==baseSha||head?.sha!==headSha||!validSha(base.tree?.sha)||!validSha(head.tree?.sha))return deny('commit-mismatch');
  const before=treeEntries(await read('/git/trees/'+base.tree.sha+'?recursive=1'),base.tree.sha);
  const after=treeEntries(await read('/git/trees/'+head.tree.sha+'?recursive=1'),head.tree.sha);
  const paths=new Set([...before.keys(),...after.keys()]);
  const rows=[];
  for(const path of paths){
   const old=before.get(path),next=after.get(path);
   if(old?.sha===next?.sha&&old?.mode===next?.mode)continue;
   rows.push({path,oldMode:old?.mode??'000000',newMode:next?.mode??'000000',oldSha:old?.sha??ZERO,newSha:next?.sha??ZERO});
   if(rows.length>80)return deny('inventory-limit');
  }
  // Renames that change provider counting semantics also fail closed here.
  if(rows.length!==p.changed_files)return deny('inventory-count-mismatch');
  const inventory=mergeChangeInventory(rows);
  const fresh=await read(path);
  if(!prMatches(fresh,prNumber,baseSha,headSha)||fresh.changed_files!==p.changed_files||!mainMatches(await read('/git/ref/heads/main'),baseSha))return deny('target-superseded');
  return Object.freeze({ok:true,schema:'ultron.merge-inventory-observation.v1',repositoryId:ULTRON_REPOSITORY_ID,prNumber,baseSha,headSha,baseTreeSha:base.tree.sha,headTreeSha:head.tree.sha,count:inventory.count,digest:inventory.digest,paths:Object.freeze(rows.map(row=>row.path).sort()),authorizesMerge:false});
 }catch{return deny('provider-inventory-unavailable');}
}
