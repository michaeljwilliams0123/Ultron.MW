// Attempt metadata and read identifiers must come from the authenticated
// verifier/lease service, not from the worker or an HTTP response body.
const ID=/^[a-f0-9]{64}$/;
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const exactId=value=>typeof value==='string'&&ID.test(value);
function time(value){
 if(typeof value!=='string'||!ISO.test(value))return null;
 const ms=Date.parse(value);
 return Number.isFinite(ms)&&new Date(ms).toISOString()===value?ms:null;
}
export function bindCouncilReadSequence(attempt,reads){
 if(!exactId(attempt?.id))return null;
 const start=time(attempt.startedAt),end=time(attempt.expiresAt);
 if(start===null||end===null||start>=end)return null;
 let prior=null;
 const ids=new Set(),sequence=[];
 for(const read of reads){
  const observed=time(read?.observedAt);
  if(read?.attemptId!==attempt.id||!exactId(read.readId)||ids.has(read.readId)||
   observed===null||observed<start||observed>=end||(prior!==null&&observed<=prior))return null;
  prior=observed;
  ids.add(read.readId);
  sequence.push({readId:read.readId,observedAt:read.observedAt});
 }
 return {attemptId:attempt.id,startedAt:attempt.startedAt,expiresAt:attempt.expiresAt,sequence};
}
