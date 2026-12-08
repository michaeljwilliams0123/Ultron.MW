/**
 * Convert independently read GitHub PR, comparison and check-run responses to
 * advisory exact-head verification. This is not model acceptance, owner signing,
 * branch protection, or authority for a write or release.
 */
import {COUNCIL_ACTIONS_APP_ID,COUNCIL_REQUIRED_CHECKS,selectCouncilCheckAttempts} from './council-check-attempts.mjs';

const REPO='michaeljwilliams0123/Ultron.MW';
const REPO_ID=1424939667;
const SHA=/^[a-f0-9]{40}$/;

function denied(reason){
 return Object.freeze({schema:'ultron.council-exact-head-evidence.v1',
   verified:false,reason,sourceSha:null,baseSha:null,prNumber:null,
   repositoryId:REPO_ID,providerAppId:COUNCIL_ACTIONS_APP_ID,
   checks:Object.freeze([]),baseUpToDate:false,releaseAuthorized:false});
}
function canonical(repo){return repo?.id===REPO_ID&&repo?.full_name===REPO;}
export function buildCouncilExactHeadEvidence({pr,comparison,checkRuns}={}){
 if(!pr||pr.state!=='open'||!Number.isSafeInteger(pr.number)||pr.number<1||
   !SHA.test(pr.head?.sha||'')||!SHA.test(pr.base?.sha||'')||
   pr.base?.ref!=='main'||!canonical(pr.head.repo)||!canonical(pr.base.repo))
  return denied('pr-provenance-unverified');
 if(!comparison||
   !['ahead','identical'].includes(comparison.status)||
   comparison.behind_by!==0||
   comparison.merge_base_commit?.sha!==pr.base.sha)
  return denied('source-behind-or-base-drift');
 const selected=selectCouncilCheckAttempts(checkRuns,pr.head.sha);
 if(!selected)return denied('required-check-not-verified');
 // This advisory format also historically verifies the provider's slug.
 if(checkRuns.check_runs.some(check=>COUNCIL_REQUIRED_CHECKS.includes(check?.name)&&
  check.app?.slug!=='github-actions'))return denied('required-check-missing-or-ambiguous');
 return Object.freeze({
  schema:'ultron.council-exact-head-evidence.v1',
  verified:true,reason:null,sourceSha:pr.head.sha,baseSha:pr.base.sha,prNumber:pr.number,
  repositoryId:REPO_ID,providerAppId:COUNCIL_ACTIONS_APP_ID,
  checks:Object.freeze(selected.map(check=>check.name)),baseUpToDate:true,
  releaseAuthorized:false
 });
}
