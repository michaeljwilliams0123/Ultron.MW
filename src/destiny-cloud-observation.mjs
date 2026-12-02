// Adapted from Mahoraga src/codex-connection-identity.mjs at
// 6a73f1ce4a98ae420eec172f5798011fb21218f1 (exact probe matching,
// opaque identifier fingerprinting and unique task discovery).
// Observation only: never enroll a route or substitute for signed C03 proof.
import { createHash } from 'node:crypto';
const DIGEST=/^[a-f0-9]{64}$/;
const PROBE=/^[a-z0-9][a-z0-9-]{15,95}$/;
const TASK_LINK=/^https:\/\/chatgpt\.com\/s\/(cd_[a-f0-9]{32})$/;
function hash(value) {
  return createHash('sha256').update(value,'utf8').digest('hex');
}
function opaque(value) {
  return typeof value==='string' && value.length>0 && value.length<=512 &&
    value===value.trim() && !/[\x00-\x1f\x7f]/.test(value);
}
function exactProbe(text,probeId) {
  if(typeof text!=='string'||text.length>65536)return false;
  return new RegExp('(^|[^A-Za-z0-9_-])'+probeId+'(?=$|[^A-Za-z0-9_-])').test(text);
}
function report(status,fields={}) {
  return Object.freeze({status,taskVisible:false,environmentFingerprint:null,
    taskReferenceFingerprint:null,...fields,accountAuthenticated:false,
    executionVerified:false,productionAccepted:false});
}
/** Supply only an independently obtained environment pin, never one derived
 * from the same candidate task. Missing/partial observations confer no authority. */
export function assessDestinyCloudObservation({tasks,probeId,
  expectedEnvironmentFingerprint=null}={}) {
  if(typeof probeId!=='string'||!PROBE.test(probeId)||
    !Array.isArray(tasks)||tasks.length>1000)
    return report('invalid-inventory');
  const matches=[];
  for(const candidate of tasks){
    if(candidate&&typeof candidate==='object'&&
      (exactProbe(candidate.title,probeId)||exactProbe(candidate.summary,probeId)))
      matches.push(candidate);
  }
  if(matches.length===0)return report('task-not-visible');
  if(matches.length!==1)return report('task-ambiguous');
  const task=matches[0];
  const environment=task.environment_id??task.environmentId;
  const reference=typeof task.url==='string'?TASK_LINK.exec(task.url)?.[1]:null;
  if(!opaque(task.id)||!opaque(environment)||!reference||
    (task.environment_id!=null&&task.environmentId!=null&&
    task.environment_id!==task.environmentId))return report('invalid-task');
  const fields={taskVisible:true,environmentFingerprint:hash(environment),
    taskReferenceFingerprint:hash(reference)};
  if(typeof expectedEnvironmentFingerprint!=='string'||
    !DIGEST.test(expectedEnvironmentFingerprint))return report('environment-unpinned',fields);
  return report(fields.environmentFingerprint===expectedEnvironmentFingerprint?
    'environment-correlated':'environment-mismatch',fields);
}
