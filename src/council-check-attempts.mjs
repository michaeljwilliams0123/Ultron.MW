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
  const windows=byName.get(check?.name);
  if(!windows)continue;
  const {id,name}=check;
  if(!Number.isSafeInteger(id)||id<1||ids.has(id)||check.head_sha!==sourceSha||
   check.app?.id!==COUNCIL_ACTIONS_APP_ID||check.status!=='completed'||
   !CONCLUSIONS.has(check.conclusion))return null;
  ids.add(id);
  const startedAt=timestamp(check.started_at),completedAt=timestamp(check.completed_at);
  // Non-executed GitHub Actions skipped checks (e.g., PR body edit events)
  // can record an unparsable or inverted completed_at < started_at window.
  // That alone must not fail-closed a run that is otherwise a valid,
  // non-overlapping attempt chronology, so only a skipped check with a
  // broken window is dropped outright instead of returning null. A skipped
  // check with a well-formed window is still a real attempt in time: it
  // stays in chronology below, both for overlap detection and so that a
  // skip landing after an earlier green run correctly counts as the latest,
  // inconclusive outcome rather than letting that earlier green win by
  // default.
  if(check.conclusion==='skipped'&&(!startedAt||!completedAt||completedAt<startedAt))continue;
  if(!startedAt||!completedAt||completedAt<startedAt)return null;
  windows.push(Object.freeze({id,name,sourceSha,appId:COUNCIL_ACTIONS_APP_ID,startedAt,
   completedAt,status:check.status,conclusion:check.conclusion}));
 }
 const selected=[];
 for(const windows of byName.values()){
  if(windows.length===0)return null;
  windows.sort((a,b)=>a.startedAt<b.startedAt?-1:a.startedAt>b.startedAt?1:0);
  // An ID is an identity, not attempt chronology. Equal or overlapping
  // intervals have no defensible supersession without separate run lineage,
  // even when one of the overlapping windows belongs to a skipped run.
  if(windows.some((w,i)=>i>0&&windows[i-1].completedAt>=w.startedAt))return null;
  const latest=windows.at(-1);
  if(latest.conclusion!=='success')return null;
  selected.push(latest);
 }
 return Object.freeze(selected);
}

const COUNCIL_REPO='michaeljwilliams0123/Ultron.MW';
const COUNCIL_REPO_ID=1424939667;
const VERIFY_WORKFLOW=388875616;
const REEF_WORKFLOW=414195978;
const RUN_URL=/^https:\/\/github\.com\/michaeljwilliams0123\/Ultron\.MW\/actions\/runs\/([1-9]\d*)\/job\/([1-9]\d*)$/;

// Run/job lineage is read from GitHub Actions, not inferred from check names.
export async function verifiedCouncilCheckInventory(inventory,sourceSha,read){
 const selected=selectCouncilCheckAttempts(inventory,sourceSha);
 if(!selected||typeof read!=='function')return null;
 const groups=new Map();
 for(const check of selected){
  const row=inventory.check_runs.find(c=>c?.id===check.id);
  const match=RUN_URL.exec(row?.details_url||'');
  const runId=Number(match?.[1]),jobId=Number(match?.[2]);
  if(!Number.isSafeInteger(runId)||runId<1||jobId!==check.id)return null;
  const workflow=check.name==='reef-runtime-probe'?REEF_WORKFLOW:VERIFY_WORKFLOW;
  const group=groups.get(workflow)||{runId,checks:[]};
  if(group.runId!==runId)return null;
  group.checks.push(check);
  groups.set(workflow,group);
 }
 const expectedRoot='/repos/'+COUNCIL_REPO;
 const proof=await Promise.all([...groups].map(async ([workflow,{runId,checks}])=>{
  const root=expectedRoot+'/actions/runs/'+runId;
  const run=await read(root);
  if(run?.id!==runId||run.workflow_id!==workflow||run.repository?.id!==COUNCIL_REPO_ID||
     run.head_repository?.id!==COUNCIL_REPO_ID||run.head_sha!==sourceSha||
     run.event!=='pull_request'||run.status!=='completed'||run.conclusion!=='success'||
     !Number.isSafeInteger(run.run_attempt)||run.run_attempt<1)return false;
  const detail=await read(root+'/attempts/'+run.run_attempt+'/jobs?per_page=100');
  if(!Array.isArray(detail?.jobs)||detail.total_count!==detail.jobs.length||detail.jobs.length>100)return false;
  return checks.every(check=>{
   const matches=detail.jobs.filter(job=>job?.name===check.name);
   if(matches.length!==1)return false;
   const [job]=matches;
   return job.id===check.id&&job.run_id===runId&&job.run_attempt===run.run_attempt&&
    job.head_sha===sourceSha&&job.check_run_url==='https://api.github.com'+expectedRoot+'/check-runs/'+check.id&&
    job.status==='completed'&&job.conclusion==='success';
  });
 }));
 return proof.length===2&&proof.every(Boolean)?inventory:null;
}
