// Trusted-main shadow input only. This pilot changes presentation, never authority.
const SHA=/^[a-f0-9]{40}$/;
const DOC=/^(?:(?:README|CHANGELOG)\.md|docs\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.md)$/;
const ACTIVITY=new Set(['added','modified']);
const ROUTINE_REASONS=new Map([
 ['shadow-quorum-satisfied','eligible'],
 ['multiple-model-outages','held'],
]);
const compatibleTarget=(a,b)=>SHA.test(a?.sourceSha||'')&&SHA.test(a?.baseSha||'')&&
 Number.isSafeInteger(a.prNumber)&&a.prNumber>0&&a.sourceSha===b?.sourceSha&&
 a.baseSha===b?.baseSha&&a.prNumber===b?.prNumber;

export function routineCouncilAdvisory({result,shadow,files,filesComplete,enabled=false}={}){
 const note=(eligible,reason)=>Object.freeze({schema:'ultron.council-advisory-pilot.v1',
  sourceSha:result?.sourceSha,baseSha:result?.baseSha,prNumber:result?.prNumber,
  enabled:enabled===true,eligible,reason,authorizesMerge:false,authorizesRelease:false});
 if(!compatibleTarget(result,shadow)||shadow.schema!=='ultron.council-adaptive-shadow.v1'||
  shadow.policyVersion!==3||shadow.mode!=='shadow'||shadow.authorizesMerge!==false||
  shadow.paidSpendAuthorizedUsd!==0)return note(false,'trusted-shadow-missing');
 if(result.schema!=='ultron.council-trusted-gate.v2'||result.securitySensitive!==false||
  result.status!=='held'||result.reason!=='council-not-unanimous'||result.overrideUsed!==false)
  return note(false,'not-an-advisory-only-hold');
 if(filesComplete!==true||!Array.isArray(files)||files.length<1||files.length>20||
  shadow.riskTier!==0||!files.every(f=>typeof f?.filename==='string'&&DOC.test(f.filename)&&
   f.previous_filename===undefined&&ACTIVITY.has(f.status))||
  new Set(files.map(f=>f.filename)).size!==files.length)
  return note(false,'outside-documentation-pilot');
 if(ROUTINE_REASONS.get(shadow.reason)!==shadow.decision||!ROUTINE_REASONS.has(shadow.reason))
  return note(false,'blocking-or-unverified-shadow');
 return note(true,shadow.reason);
}

export function canPresentRoutineCouncilAdvisory(result,{sha,baseSha,prNumber}={}){
 const advisory=result?.routineAdvisory;
 return compatibleTarget(result,{sourceSha:sha,baseSha,prNumber})&&compatibleTarget(result,advisory)&&
  result.schema==='ultron.council-trusted-gate.v2'&&result.status==='held'&&
  result.reason==='council-not-unanimous'&&result.securitySensitive===false&&result.overrideUsed===false&&
  advisory.schema==='ultron.council-advisory-pilot.v1'&&advisory.enabled===true&&
  advisory.eligible===true&&advisory.authorizesMerge===false&&advisory.authorizesRelease===false&&
  ROUTINE_REASONS.has(advisory.reason);
}
