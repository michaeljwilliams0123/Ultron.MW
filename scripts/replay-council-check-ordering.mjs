import {readFileSync} from 'node:fs';
import {councilExactHeadCiReady as candidate} from '../src/council-trusted-gate.mjs';
const names=['test','fixed-comparison','reef-runtime-probe','attested-receipt'];
const snapshot=JSON.parse(readFileSync(new URL('../test/fixtures/council-check-ordering-public.json',import.meta.url),'utf8'));
const rows=names.map(name=>snapshot.check_runs.find(c=>c.name===name&&c.app?.id===15368&&c.conclusion==='success'));
const sha=rows[0]?.head_sha;
if(!rows.every(c=>c?.head_sha===sha&&c.id>0))throw Error('Missing exact-head snapshot');
const rounds=process.argv.length===2?100000:Number(process.argv[2]);
if(process.argv.length>3||!Number.isSafeInteger(rounds)||rounds<1||rounds>100000)
 throw Error('Usage: node scripts/replay-council-check-ordering.mjs [roundsPerCase: 1..100000]');
const cases=[
 ['known-green',true,()=>{}],
 ['nonmonotonic-ids-older-failure',true,(a,c,start,end,i)=>a.unshift({...c,id:c.id+500000+i,conclusion:'failure',started_at:iso(start-4000-i),completed_at:iso(start-2000-i)})],
 ['nonmonotonic-ids-newer-failure',false,(a,c,start,end,i)=>a.push({...c,id:c.id-500000-i,conclusion:'failure',started_at:iso(end+4000+i),completed_at:iso(end+6000+i)})],
 ['overlapping-older-failure',false,(a,c,start,end,i)=>a.unshift({...c,id:c.id-500000-i,conclusion:'failure',started_at:iso(start-4000-i),completed_at:iso(start+2000)})],
 ['equal-start-discordant',false,(a,c,start,end,i)=>a.push({...c,id:c.id-500000-i,conclusion:'failure',completed_at:iso(start+2000+i)})],
 ['touching-at-provider-resolution',false,(a,c,start,end,i)=>a.push({...c,id:c.id-500000-i,conclusion:'failure',started_at:iso(start-4000-i),completed_at:iso(start)})],
 ['pending-unordered',false,(a,c,start,end,i)=>a.push({...c,id:c.id-500000-i,status:'queued',conclusion:null,started_at:null,completed_at:null})],
 ['duplicate-id-same-or-cross-context',false,(a,c,start,end,i)=>{if(i%2===0)a.push({...c});else a[(i%a.length+1)%a.length].id=c.id;}],
 ['foreign-app',false,(a,c)=>{c.app={id:1};}],
 ['wrong-head',false,(a,c)=>{c.head_sha='9'.repeat(40);}],
];
function iso(value){return new Date(value).toISOString();}
const counts={scenarios:0,comparisons:0,candidateWrongAccept:0,candidateWrongReject:0};
for(let i=0;i<rounds;i++){
 for(const [,expected,alter] of cases){
  const data=rows.map(c=>({...c}));
  const c=data[i%data.length];
  alter(data,c,Date.parse(c.started_at),Date.parse(c.completed_at),i);
  const input={check_runs:data,total_count:data.length};
  const actual=candidate(input,sha);
  counts.comparisons++;
  if(actual!==expected)counts[actual?'candidateWrongAccept':'candidateWrongReject']++;
  counts.scenarios++;
 }
}
console.log(JSON.stringify({sourceSha:sha,names,controlCases:cases.map(c=>c[0]),...counts},null,2));
if(counts.candidateWrongAccept||counts.candidateWrongReject)process.exitCode=1;
