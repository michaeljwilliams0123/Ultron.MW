/** Shared GitHub Actions check evidence. This selector grants no authority. */
export const COUNCIL_ACTIONS_APP_ID=15368;
export const COUNCIL_REQUIRED_CHECKS=Object.freeze([
 'test','fixed-comparison','reef-runtime-probe','attested-receipt'
]);
const SHA=/^[a-f0-9]{40}$/;
const UTC=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?Z$/;
const CONCLUSIONS=new Set(['action_required','cancelled','failure','neutral','skipped','stale','success','timed_out','startup_failure']);
function timestamp(value){
 const match=typeof value==='string'&&UTC.exec(value);
 if(!match)return null;
 const canonical=match[1]+'.'+(match[2]||'').padEnd(3,'0')+'Z';
 const milliseconds=Date.parse(canonical);
 return Number.isFinite(milliseconds)&&new Date(milliseconds).toISOString()===canonical?canonical:null;
}
export function selectCouncilCheckAttempts(inventory,sourceSha){
 if(typeof sourceSha!=='string'||!SHA.test(sourceSha)||!Array.isArray(inventory?.check_runs)||
  !Number.isSafeInteger(inventory.total_count)||inventory.total_count<COUNCIL_REQUIRED_CHECKS.length||
  inventory.total_count>100||inventory.check_runs.length!==inventory.total_count)return null;
 const byName=new Map(COUNCIL_REQUIRED_CHECKS.map(name=>[name,[]])),ids=new Set();
 for(const check of inventory.check_runs){
  const attempts=byName.get(check?.name);
  if(!attempts)continue;
  const {id,name}=check;
  if(!Number.isSafeInteger(id)||id<1||ids.has(id)||check.head_sha!==sourceSha||
   check.app?.id!==COUNCIL_ACTIONS_APP_ID||check.status!=='completed'||
   !CONCLUSIONS.has(check.conclusion))return null;
  const startedAt=timestamp(check.started_at),completedAt=timestamp(check.completed_at);
  if(!startedAt||!completedAt||completedAt<startedAt)return null;
  ids.add(id);
  attempts.push(Object.freeze({id,name,sourceSha,appId:COUNCIL_ACTIONS_APP_ID,startedAt,
   completedAt,status:check.status,conclusion:check.conclusion}));
 }
 const selected=[];
 for(const attempts of byName.values()){
  if(attempts.length===0)return null;
  attempts.sort((a,b)=>a.startedAt<b.startedAt?-1:a.startedAt>b.startedAt?1:0);
  // An ID is an identity, not attempt chronology. Equal or overlapping
  // intervals have no defensible supersession without separate run lineage.
  if(attempts.some((attempt,i)=>i>0&&attempts[i-1].completedAt>=attempt.startedAt))return null;
  const latest=attempts.at(-1);
  if(latest.conclusion!=='success')return null;
  selected.push(latest);
 }
 return Object.freeze(selected);
}
