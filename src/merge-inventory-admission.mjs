import {classifyAdaptiveRisk} from './council-adaptive-governance.mjs';

const SHA=/^[a-f0-9]{40}$/;
const DIGEST=/^[a-f0-9]{64}$/;
const REPO_ID=1424939667;
// These new trust-root paths must never qualify themselves for routine delegation.
const MERGE_TRUST_ROOT=/^(?:\.gitlab-ci\.yml|src\/(?:merge-change-inventory|merge-inventory-provider|local-merge-inventory|merge-inventory-admission)\.mjs|cloud\/hatchable\/lib\/(?:standing-merge-[^/]+|chat-executor)\.js|cloud\/hatchable\/migrations\/.*)$/;
const held=reason=>Object.freeze({schema:'ultron.merge-inventory-diagnostic.v1',status:'held',reason,authorizesMerge:false,productionAccepted:false});

// Trusted-main diagnostic only. Not an admission grant or Gate App check.
export function classifyMergeInventoryEvidence({pr,observation,filesData}={}){
 if(!Number.isSafeInteger(pr?.number)||pr.number<1||typeof pr.head?.sha!=='string'||!SHA.test(pr.head.sha)||typeof pr.base?.sha!=='string'||!SHA.test(pr.base.sha)||
  observation?.ok!==true||observation.schema!=='ultron.merge-inventory-observation.v1'||observation.authorizesMerge!==false||
  observation.repositoryId!==REPO_ID||observation.prNumber!==pr.number||observation.headSha!==pr.head.sha||observation.baseSha!==pr.base.sha||
  typeof observation.digest!=='string'||!DIGEST.test(observation.digest)||!Number.isSafeInteger(observation.count)||
  observation.count<1||observation.count>80||!Array.isArray(observation.paths)||observation.paths.length!==observation.count||
  filesData?.complete!==true||!Array.isArray(filesData.files)||filesData.files.length!==observation.count)return held('inventory-evidence-unverified');
 const paths=new Set();
 for(const path of observation.paths){
  if(typeof path!=='string'||!path||paths.has(path))return held('inventory-paths-unverified');
  paths.add(path);
 }
 for(const file of filesData.files){
  if(!file||file.previous_filename!==undefined||!['added','modified','removed'].includes(file.status)||!paths.delete(file.filename))return held('inventory-paths-unverified');
 }
 if(paths.size!==0)return held('inventory-paths-unverified');
 const risk=classifyAdaptiveRisk({files:filesData.files,filesComplete:true});
 if(!risk.complete)return held('inventory-risk-unverified');
 for(const path of observation.paths)if(MERGE_TRUST_ROOT.test(path))return held('independent-review-required');
 if(risk.tier>2)return held('independent-review-required');
 return Object.freeze({schema:'ultron.merge-inventory-diagnostic.v1',status:'observed-routine-paths',reason:'inventory-and-paths-match',
  prNumber:pr.number,headSha:pr.head.sha,baseSha:pr.base.sha,inventoryDigest:observation.digest,changedFileCount:observation.count,
  authorizesMerge:false,productionAccepted:false});
}
