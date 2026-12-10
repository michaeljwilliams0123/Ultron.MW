// Advisory scoring only: no authorization, routing, deletion or deployment side effects.
export const WEIGHTS=Object.freeze({ability:20,usefulness:20,frequency:15,recency:10,security:15,dependency:10,uniqueness:5,reliability:5});
const dimension=(v,k)=>{if(!Number.isInteger(v)||v<0||v>5)throw new RangeError(k);return v;};
const bucket=(v,thresholds)=>thresholds.reduce((n,t)=>n+Number(v>=t),0);
const severity=n=>n>=90?'S0':n>=75?'S1':n>=55?'S2':n>=35?'S3':n>=15?'S4':'S5';
function activity(u){
 if(!u)return null;
 if(!['invocation','retained-record'].includes(u.kind)||!Number.isSafeInteger(u.count30)||u.count30<0)throw new RangeError('usage');
 const now=Date.parse(u.asOf),last=u.last===null?null:Date.parse(u.last);
 if(!Number.isFinite(now)||(last!==null&&(!Number.isFinite(last)||last>now))||(u.count30>0&&(last===null||now-last>30*864e5))||(u.count30===0&&last!==null&&now-last<30*864e5))throw new RangeError('usage timestamp');
 return {frequency:bucket(u.count30,[1,3,10,30,100]),recency:last===null?0:5-bucket((now-last)/864e5,[1,7,30,90,180])};
}
export function retirementEligible(p={}){
 return p.protected===false&&p.usageKind==='invocation'&&Number.isFinite(p.coverageDays)&&p.coverageDays>=90&&p.invocations90===0&&p.dependencyCount===0&&p.replacementVerified===true&&p.retentionApproved===true&&p.rollbackVerified===true&&p.ownerApproved===true;
}
export function scoreCapability(input){
 if(typeof input.protected!=='boolean')throw new TypeError('protected classification required');
 const use=activity(input.usage);
 let known=0;
 for(const [k,w] of Object.entries(WEIGHTS))if(!['frequency','recency'].includes(k))known+=dimension(input[k],k)*w/5;
 // Record counts are a proxy, not complete invocation evidence. Unknown usage gets a range.
 const observed=use?(use.frequency*15+use.recency*10)/5:12.5;
 const exact=Math.round(known+observed);
 const uncertain=!use||input.usage.kind==='retained-record';
 const lower=uncertain?known:exact;
 const upper=uncertain?known+25:exact;
 const floor=input.protected?90:0;
 return {score:Math.max(floor,exact),scoreRange:[Math.max(floor,Math.round(lower)),Math.max(floor,Math.round(upper))],severity:severity(Math.max(floor,exact)),usageKnown:!!use,retainedActivityOnly:input.usage?.kind==='retained-record',retirementEligible:input.protected===false&&input.usage?.kind==='invocation'&&input.usage.count30===0&&retirementEligible(input.retirementProof)};
}
export function prioritize(p){
 const score=Math.round((dimension(p.impact,'impact')*35+dimension(p.urgency,'urgency')*35+dimension(p.readiness,'readiness')*20+dimension(p.savings,'savings')*10)/5);
 return {score,priority:p.releaseBlocker===true?'P0':score>=80?'P1':score>=60?'P2':score>=35?'P3':'P4',ready:p.blocked!==true};
}
