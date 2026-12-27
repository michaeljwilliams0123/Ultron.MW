/** Read-only advisory presentation; never a release grant. */
import {createHash} from 'node:crypto';
import {COUNCIL_REQUIRED_CHECKS} from './council-check-attempts.mjs';
const SHA=/^[a-f0-9]{40}$/;
const ROLES=['Builder','Skeptic','Steward','Predictor','Generator','Sentinel','Companion'];
const CHECKS=COUNCIL_REQUIRED_CHECKS;
const VERDICTS=['proceed','hold','revise'];
const line=value=>String(value??'').replace(/[\r\n\t]+/g,' ').replace(/[<>&|\x60\[\]()*_!#]/g,' ').slice(0,180);
export function buildCouncilAssessmentView({sourceSha='',prNumber=0,isPr=false,reviewEvidence,fileEvidence,prContext,taintEvidence,unknownDeltas,input='',reasoning,securitySensitive=false}={}){
 const target=isPr===true&&SHA.test(sourceSha)&&Number.isSafeInteger(prNumber)&&prNumber>0;
 const matches=e=>target&&e?.sourceSha===sourceSha&&e?.prNumber===prNumber;
 const inventory=matches(fileEvidence)&&(fileEvidence.inventoryComplete===true||(fileEvidence.inventoryComplete===undefined&&fileEvidence.complete===true))&&SHA.test(fileEvidence.baseSha||'')&&Array.isArray(fileEvidence.files);
 const ci=inventory&&matches(reviewEvidence)&&reviewEvidence.schema==='ultron.council-exact-head-evidence.v1'&&reviewEvidence.verified===true&&reviewEvidence.releaseAuthorized===false&&reviewEvidence.baseUpToDate===true&&reviewEvidence.repositoryId===1424939667&&reviewEvidence.providerAppId===15368&&reviewEvidence.baseSha===fileEvidence.baseSha&&Array.isArray(reviewEvidence.checks)&&reviewEvidence.checks.length===CHECKS.length&&CHECKS.every((n,i)=>reviewEvidence.checks[i]===n);
 const observed=matches(taintEvidence)&&taintEvidence.schema==='ultron.council-taint-evidence.v1'&&Array.isArray(taintEvidence.reports);
 const reports=observed?taintEvidence.reports:[];
 const expected=inventory?fileEvidence.files.filter(f=>f.status!=='removed'&&/\.(?:mjs|js|cjs|ts|tsx|jsx)$/.test(f.filename||'')).map(f=>f.filename).sort():[];
 const actual=reports.map(r=>r?.file).sort();
 const complete=Boolean(observed&&inventory&&taintEvidence.complete===true&&reports.length===taintEvidence.candidateFiles&&taintEvidence.scannedFiles===taintEvidence.candidateFiles&&expected.length===actual.length&&new Set(actual).size===actual.length&&expected.every((f,i)=>f===actual[i])&&reports.every(r=>['unknown','findings','no-known-flow'].includes(r?.status)));
 const unknownDiagnostics=reports.reduce((n,r)=>n+(Number.isSafeInteger(r?.unknownCount)&&r.unknownCount>=0?r.unknownCount:0),0);
 const detectedFlows=reports.reduce((n,r)=>n+(Array.isArray(r?.findings)?r.findings.filter(f=>['taint-flow','unconditional-sink'].includes(f?.kind)).length:0),0);
 const SHA256=/^[a-f0-9]{64}$/;
 const deltaMap=new Map();
 if(Array.isArray(unknownDeltas)){
  for(const d of unknownDeltas){
   if(typeof d?.filename==='string'&&!deltaMap.has(d.filename))deltaMap.set(d.filename,d);
  }
 }
 const baselineUnchangedUnknowns=target&&inventory&&Array.isArray(unknownDeltas)?reports.filter(r=>{
  if(r?.status!=='unknown'||!Number.isSafeInteger(r.unknownCount)||r.unknownCount<1||Array.isArray(r.findings)&&r.findings.length>0)return false;
  const d=deltaMap.get(r.file);
  return Boolean(d&&d.schema==='ultron.council-finding-delta.v1'&&d.baseSha===fileEvidence.baseSha&&d.sourceSha===sourceSha&&
   d.complete===true&&d.authorizesMerge===false&&d.headSinkCount===0&&
   SHA256.test(d.baseBlobDigest||'')&&SHA256.test(d.headBlobDigest||'')&&
   Array.isArray(d.added)&&d.added.length===0&&
   Array.isArray(d.unchanged)&&d.unchanged.length>=r.unknownCount&&d.unchanged.every(id=>SHA256.test(id||'')));
 }).length:0;
 const scan=!observed?'unavailable':detectedFlows?'findings':!complete?'partial':unknownDiagnostics||reports.some(r=>r?.status!=='no-known-flow')?'unknown':'no-known-flow';
 const inputDigest=createHash('sha256').update(String(input)).digest('hex');
 const roles=ROLES.map(role=>{
  const r=reasoning?.results?.[role];
  const bound=r?.inputDigest===inputDigest&&VERDICTS.includes(r?.verdict);
  const model=bound&&r.source==='model'&&r.modelInvoked===true;
  const fallback=bound&&r.source==='deterministic-fallback'&&r.modelInvoked===false;
  return Object.freeze({role,source:model?'model':fallback?'fallback':'unavailable',verdict:model?r.verdict:null,confidence:model&&Number.isFinite(r.confidence)&&r.confidence>=0&&r.confidence<=1?r.confidence:null,provider:model?line(r.provider):null,modelId:model?line(r.modelId):null,hypotheses:model&&Array.isArray(r.findings)?r.findings.length:null,proposedTests:model&&Array.isArray(r.tests)?r.tests.length:null});
 });
 return Object.freeze({schema:'ultron.council-assessment-view.v1',sourceSha:target?sourceSha:null,baseSha:inventory?fileEvidence.baseSha:null,prNumber:target?prNumber:null,ci:ci?'verified':'unverified',patchCoverage:(prContext===undefined?fileEvidence?.complete===true:
  matches(prContext)&&prContext.complete===true)?'complete':'partial',scan,scanComplete:complete,unknownDiagnostics,baselineUnchangedUnknowns,detectedFlows,securitySensitive:securitySensitive===true,modelCount:roles.filter(r=>r.source==='model').length,roles:Object.freeze(roles),authorizesMerge:false});
}
export function formatCouncilAssessmentView(v){
 const lines=['### Current evidence and specialist assessments','','**Trusted release decision:** not established by this report.'+(v.sourceSha?' [Read required Council check for this exact commit](https://github.com/michaeljwilliams0123/Ultron.MW/commit/'+v.sourceSha+'/checks).':''),'**Engineering CI:** '+v.ci+'; **Patch coverage:** '+v.patchCoverage+'; **Static analysis:** '+v.scan+' (coverage '+(v.scanComplete?'complete':'not established')+')','**Reported sinks:** '+v.detectedFlows+'; **Unresolved diagnostic messages:** '+v.unknownDiagnostics+'; **Baseline-unchanged unknown files:** '+(Number.isSafeInteger(v.baselineUnchangedUnknowns)?v.baselineUnchangedUnknowns:0)+'; neither count establishes clearance.','**Security classification:** '+(v.securitySensitive?'sensitive; protected release policy applies':'not flagged by screening')+'; **Model-backed advisory assessments:** '+v.modelCount+'/7','','| Specialist | Model verdict | Model confidence | Provider / model | Hypotheses / proposed tests |','|---|---|---|---|---|'];
 for(const r of v.roles)lines.push('| '+r.role+' | '+(r.verdict??r.source)+' | '+(r.confidence===null?'-':r.confidence)+' | '+(r.source==='model'?r.provider+' / '+r.modelId:'-')+' | '+(r.hypotheses===null?'-':r.hypotheses+' / '+(r.proposedTests??'-'))+' |');
 lines.push('','Hypotheses and proposed tests are not verified findings or executed tests. Shared-controller results are not independent approvals. Deterministic screening is diagnostic only.');
 return lines.join('\n');
}
