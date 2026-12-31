import test from 'node:test';
import assert from 'node:assert/strict';
import {assessAsMember} from '../src/council-members.mjs';
import {reasonAsRole} from '../src/council-reasoning.mjs';
import {COUNCIL_REQUIRED_CHECKS} from '../src/council-check-attempts.mjs';

const HEAD='a'.repeat(40), BASE='b'.repeat(40), PR=938;
function candidate(){
 return {title:'fix(edge-shield): dependency patch',body:'Bumps ws override and lockfile.',
  isPr:true,itemNumber:PR,sourceSha:HEAD,ownerMode:true,flags:{security:false,autonomy:false},
  governorPosition:{conclusion:'proceed',confidence:.9,unknowns:[]},
  reviewEvidence:{schema:'ultron.council-exact-head-evidence.v1',verified:true,sourceSha:HEAD,
   baseSha:BASE,prNumber:PR,repositoryId:1424939667,providerAppId:15368,baseUpToDate:true,
   checks:[...COUNCIL_REQUIRED_CHECKS]}};
}
const builder=x=>assessAsMember('Builder',x);
test('Builder treats trusted exact-head PR evidence as build readiness, not a prose keyword test',()=>{
 const x=candidate();
 assert.equal(builder(x).verdict,'proceed');
});
test('Builder still holds a terse candidate if evidence, policy, or provenance is missing',()=>{
 for(const mutate of [
  x=>{x.flags.security=true;}, x=>{x.flags.autonomy=true;},
  x=>{x.reviewEvidence.verified=false;}, x=>{x.reviewEvidence.sourceSha=BASE;},
  x=>{x.reviewEvidence.prNumber=937;}, x=>{x.reviewEvidence.repositoryId=1;},
  x=>{x.reviewEvidence.providerAppId=1;}, x=>{x.reviewEvidence.baseUpToDate=false;},
  x=>{x.reviewEvidence.checks.pop();}, x=>{x.ownerMode=false;},
  x=>{x.governorPosition.conclusion='hold';}, x=>{x.isPr=false;}
 ]){
  const x=candidate();mutate(x);assert.equal(builder(x).verdict,'hold');
 }
});
for(const provider of ['google','groq']){
 test(provider+' review separates unresolved material findings from observations and uses exact-head CI',async()=>{
  let prompt;
  const response={verdict:'revise',confidence:.9,rationale:'Missing registry proof.',
   findings:['package-lock.json: integrity provenance unverified'],tests:['npm view ws dist.integrity'],
   disagreements:[]};
  const out=await reasonAsRole({role:'Sentinel',input:'public exact-head review fixture',
   env:{GEMINI_API_KEY:'fixture',GROQ_API_KEY:'fixture'},order:[provider],
   fetchImpl:async(_url,init)=>{
    const req=JSON.parse(init.body);
    prompt=provider==='google'?req.systemInstruction.parts[0].text:req.messages[0].content;
    return {ok:true,json:async()=>provider==='google'?{candidates:[{content:{parts:[{text:JSON.stringify(response)}]}}]}:
      {choices:[{message:{content:JSON.stringify(response)}}]}};
   }});
  assert.match(prompt,/findings.*unresolved material/i);
  assert.match(prompt,/observations.*rationale/i);
  assert.match(prompt,/verified exact-head CI/i);
  assert.equal(out.verdict,'revise');
  assert.deepEqual(out.findings,response.findings);
 });
}
