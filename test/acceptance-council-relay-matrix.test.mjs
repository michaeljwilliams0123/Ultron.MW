import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, sign as signDetached} from 'node:crypto';
import {validateOwnerOverride} from '../src/council-release-gate.mjs';
import {assertOwnerOverrideAdmission} from '../src/council-owner-signing-admission.mjs';
import {selectCouncilCheckAttempts, COUNCIL_ACTIONS_APP_ID, COUNCIL_REQUIRED_CHECKS} from '../src/council-check-attempts.mjs';
import {spec as RELAY_SPEC, normalizeRange, indexRows, planAcknowledgments} from '../src/relay-checkpoint.mjs';

// 16,384 deterministic offline vectors across Council override signing,
// owner signing admission, exact-head CI attempt evidence, and relay checkpoints.
const BASE_NOW='2026-12-09T19:00:00.000Z';
const BASE_MS=Date.parse(BASE_NOW);
const sha1=x=>createHash('sha1').update(String(x)).digest('hex');

function matrix4096(axes,visit){
 let n=0;
 const walk=(prefix,i)=>{
  if(i===axes.length){visit(prefix,n++);return;}
  for(const v of axes[i])walk([...prefix,v],i+1);
 };
 walk([],0);
 assert.equal(n,4096);
}

const {privateKey:PRIV_KEY, publicKey:PUB_KEY}=generateKeyPairSync('ec',{namedCurve:'P-256'});
const PUB_JWK=PUB_KEY.export({format:'jwk'});

test('4096 validateOwnerOverride P-256 ECDSA, SHA, nonce and clock-skew vectors',()=>{
 const userCases=[
  ['michaeljwilliams0123',308995719,true],
  ['other',308995719,false],
  ['michaeljwilliams0123',999,false],
  ['michaeljwilliams0123',308995719,true],
  ['michaeljwilliams0123',308995719,true],
  ['michaeljwilliams0123',308995719,true],
  ['michaeljwilliams0123',308995719,true],
  ['michaeljwilliams0123',308995719,true]
 ];
 const shaCases=[
  ['same','same',738,true],['wrong-head','same',738,false],
  ['same','wrong-base',738,false],['same','same',739,false],
  ['same','same',738,true],['wrong-head','wrong-base',738,false],
  ['same','same',738,true],['same','same',738,true]
 ];
 const timeCases=[
  [0,0,true],[-3600000,0,true],[-24*3600000,0,true],[-24*3600000-1,0,false],
  [60000,0,true],[60001,0,false],[0,1000,false],[-1000,0,true]
 ];
 const jwkModes=['valid','crlf','with-d','tampered-sig','valid','crlf','valid','valid'];

 const sigCache=new Map();
 const signPayload=(prNum,head,base,nonce,reason)=>{
  const key=`${prNum}:${head}:${base}:${nonce}`;
  if(!sigCache.has(key)){
   const payload=['ULTRON-COUNCIL-OVERRIDE-v1','michaeljwilliams0123/Ultron.MW',String(prNum),head,base,nonce,reason,''].join('\n');
   sigCache.set(key,signDetached('sha256',Buffer.from(payload),PRIV_KEY).toString('base64url'));
  }
  return sigCache.get(key);
 };

 matrix4096([userCases,shaCases,timeCases,jwkModes],([[login,uid,userOk],[hMode,bMode,cPr,shaOk],[offMs,updDelta,timeOk],jMode],i)=>{
  const srcSha=sha1('src:'+(i%8)), baseSha=sha1('base:'+(i%8));
  const cHead=hMode==='same'?srcSha:sha1('other-h');
  const cBase=bMode==='same'?baseSha:sha1('other-b');
  const nonce=sha1('nonce:'+(i%8)).slice(0,32);
  const reason='Owner-verified exact-head test override reason';
  let sig=signPayload(cPr,cHead,cBase,nonce,reason);
  if(jMode==='tampered-sig')sig=(sig[0]==='A'?'B':'A')+sig.slice(1);
  const nl=jMode==='crlf'?'\r\n':'\n';
  const body=`/council override ${cPr} ${cHead} ${cBase} ${nonce} -- ${reason}${nl}signature:p256:${sig}`;
  const created=new Date(BASE_MS+offMs).toISOString();
  const updated=new Date(BASE_MS+offMs+updDelta).toISOString();
  const jwk=jMode==='with-d'?{...PUB_JWK,d:'x'.repeat(43)}:PUB_JWK;
  const out=validateOwnerOverride(
   {id:100+i,user:{login,id:uid},body,created_at:created,updated_at:updated},
   {sourceSha:srcSha,baseSha,prNumber:738,now:BASE_NOW,ownerPublicJwk:jwk}
  );
  const ok=userOk&&shaOk&&timeOk&&jMode!=='with-d'&&jMode!=='tampered-sig';
  assert.equal(out!==null,ok);
 });
});

test('4096 assertOwnerOverrideAdmission principal, PR, review & check-readiness vectors',()=>{
 const principals=[
  {login:'michaeljwilliams0123',id:308995719,type:'User'},
  {login:'other',id:308995719,type:'User'},
  {login:'michaeljwilliams0123',id:999,type:'User'},
  {login:'michaeljwilliams0123',id:308995719,type:'Bot'},
  {login:'michaeljwilliams0123',id:308995719,type:'User'},
  {login:'michaeljwilliams0123',id:308995719,type:'User'},
  {login:'michaeljwilliams0123',id:308995719,type:'User'},
  {login:'michaeljwilliams0123',id:308995719,type:'User'}
 ];
 const prShapes=[
  ['open',false,'main',1424939667,true],['closed',false,'main',1424939667,false],
  ['open',true,'main',1424939667,false],['open',false,'dev',1424939667,false],
  ['open',false,'main',999,false],['open',false,'main',1424939667,true],
  ['open',false,'main',1424939667,true],['open',false,'main',1424939667,true]
 ];
 const reviewModes=[
  'owner-authored','delegated-approved-exact','delegated-changes-requested',
  'delegated-stale-sha','delegated-missing-reviews','delegated-dismissed',
  'delegated-approved-exact','owner-authored'
 ];
 const checkModes=[
  'all-success','missing-one','wrong-sha','failed-one',
  'wrong-app','all-success','all-success','all-success'
 ];
 const mkChecks=(head,mode)=>{
  const runs=COUNCIL_REQUIRED_CHECKS.map((name,idx)=>({
   id:1000+idx,name,
   head_sha:mode==='wrong-sha'&&idx===0?sha1('other'):head,
   app:{id:mode==='wrong-app'&&idx===0?999:COUNCIL_ACTIONS_APP_ID},
   status:'completed',
   conclusion:mode==='failed-one'&&idx===0?'failure':'success',
   started_at:'2026-12-09T18:50:00.000Z',
   completed_at:'2026-12-09T18:55:00.000Z'
  }));
  if(mode==='missing-one')runs.pop();
  return {total_count:runs.length,check_runs:runs};
 };
 matrix4096([principals,prShapes,reviewModes,checkModes],([principal,[st,dr,baseRef,repoId,prOk],revMode,chkMode],i)=>{
  const head=sha1('h:'+(i%16)), base=sha1('b:'+(i%16));
  const authored=revMode==='owner-authored';
  const pr={
   number:738,state:st,draft:dr,
   base:{ref:baseRef,sha:base,repo:{id:repoId,full_name:'michaeljwilliams0123/Ultron.MW'}},
   head:{ref:'feat/x',sha:head,repo:{id:repoId,full_name:'michaeljwilliams0123/Ultron.MW'}},
   user:authored?{login:'michaeljwilliams0123',id:308995719}:{login:'agent-x',id:777}
  };
  const reviews=revMode==='delegated-missing-reviews'?null
   :revMode==='delegated-approved-exact'?[{id:1,user:{login:'michaeljwilliams0123',id:308995719},state:'APPROVED',commit_id:head,submitted_at:'2026-12-09T18:56:00.000Z'}]
   :revMode==='delegated-changes-requested'?[{id:2,user:{login:'michaeljwilliams0123',id:308995719},state:'CHANGES_REQUESTED',commit_id:head,submitted_at:'2026-12-09T18:56:00.000Z'}]
   :revMode==='delegated-dismissed'?[{id:3,user:{login:'michaeljwilliams0123',id:308995719},state:'DISMISSED',commit_id:head,submitted_at:'2026-12-09T18:56:00.000Z'}]
   :revMode==='delegated-stale-sha'?[{id:4,user:{login:'michaeljwilliams0123',id:308995719},state:'APPROVED',commit_id:sha1('old'),submitted_at:'2026-12-09T18:56:00.000Z'}]
   :[];
  const pOk=principal.login==='michaeljwilliams0123'&&principal.id===308995719&&principal.type==='User';
  const rOk=authored||revMode==='delegated-approved-exact';
  const cOk=chkMode==='all-success';
  if(pOk&&prOk&&rOk&&cOk){
   const res=assertOwnerOverrideAdmission({principal,pr,expectedHead:head,expectedBase:base,reviews,checks:mkChecks(head,chkMode)});
   assert.equal(res.via,authored?'owner-authored':'owner-approved-exact-head');
  }else{
   assert.throws(()=>assertOwnerOverrideAdmission({principal,pr,expectedHead:head,expectedBase:base,reviews,checks:mkChecks(head,chkMode)}));
  }
 });
});

test('4096 selectCouncilCheckAttempts exact-head CI attempt chronology & app-id vectors',()=>{
 const appIds=[COUNCIL_ACTIONS_APP_ID,1,COUNCIL_ACTIONS_APP_ID,COUNCIL_ACTIONS_APP_ID,COUNCIL_ACTIONS_APP_ID,COUNCIL_ACTIONS_APP_ID,COUNCIL_ACTIONS_APP_ID,COUNCIL_ACTIONS_APP_ID];
 const statuses=['completed','in_progress','completed','completed','completed','completed','completed','completed'];
 const conclusions=['success','failure','skipped','neutral','cancelled','timed_out','success','success'];
 const attemptModes=['single','monotone-retry-pass','overlap-retry','equal-retry','reversed-clock','missing-req','single','monotone-retry-pass'];
 const headModes=['exact','wrong-sha','invalid-sha','exact'];
 matrix4096([appIds,statuses,conclusions,attemptModes.slice(0,8)],([appId,status,conc,attMode],i)=>{
  const hMode=headModes[i%headModes.length];
  const srcSha=sha1('ci:'+(i%8));
  const checkHead=hMode==='exact'?srcSha:hMode==='wrong-sha'?sha1('other'):'not-a-sha';
  const runs=COUNCIL_REQUIRED_CHECKS.map((name,idx)=>({
   id:10+idx,name,head_sha:checkHead,app:{id:idx===0?appId:COUNCIL_ACTIONS_APP_ID},
   status:idx===0?status:'completed',
   conclusion:idx===0?conc:'success',
   started_at:'2026-12-09T18:00:00.000Z',
   completed_at:attMode==='reversed-clock'&&idx===0?'2026-12-09T17:59:59.000Z':'2026-12-09T18:05:00.000Z'
  }));
  if(attMode==='monotone-retry-pass'){
   runs.push({id:99,name:COUNCIL_REQUIRED_CHECKS[0],head_sha:checkHead,app:{id:COUNCIL_ACTIONS_APP_ID},status:'completed',conclusion:'success',started_at:'2026-12-09T18:06:00.000Z',completed_at:'2026-12-09T18:07:00.000Z'});
  }else if(attMode==='overlap-retry'){
   runs.push({id:99,name:COUNCIL_REQUIRED_CHECKS[0],head_sha:checkHead,app:{id:COUNCIL_ACTIONS_APP_ID},status:'completed',conclusion:'success',started_at:'2026-12-09T18:04:00.000Z',completed_at:'2026-12-09T18:07:00.000Z'});
  }else if(attMode==='equal-retry'){
   runs.push({id:99,name:COUNCIL_REQUIRED_CHECKS[0],head_sha:checkHead,app:{id:COUNCIL_ACTIONS_APP_ID},status:'completed',conclusion:'success',started_at:'2026-12-09T18:05:00.000Z',completed_at:'2026-12-09T18:07:00.000Z'});
  }else if(attMode==='missing-req'){
   runs.pop();
  }
  const out=selectCouncilCheckAttempts({total_count:runs.length,check_runs:runs},srcSha);
  const ok=hMode==='exact'&&appId===COUNCIL_ACTIONS_APP_ID&&status==='completed'
   &&((attMode==='single'&&conc==='success')||(attMode==='monotone-retry-pass'));
  assert.equal(out!==null,ok);
 });
});

test('4096 relay-checkpoint normalizeRange, indexRows & planAcknowledgments vectors',()=>{
 const tabSpecs=RELAY_SPEC;
 const headerModes=['exact','bad-col0','extra-col','missing-hdr','exact','exact','exact','exact'];
 const rowShapes=['valid-2','empty-row','short-row','dup-id','blank-id','valid-1','valid-2','valid-1'];
 const ackCases=[
  ['m-1',true],['m-2',false],['m-99',true],['',false],
  ['m-1',false],['m-2',true],['m-1',true],['m-2',false]
 ];
 matrix4096([[0,1,2,0,1,2,0,1],headerModes,rowShapes,ackCases],([specIdx,hMode,rShape,[startId,ackFlag]],i)=>{
  const s=tabSpecs[specIdx];
  const hdr=hMode==='exact'?[...s.header]
   :hMode==='bad-col0'?['WRONG',...s.header.slice(1)]
   :hMode==='extra-col'?[...s.header,'Extra']
   :[];
  const mkRow=(id,idx)=>Array.from({length:s.header.length},(_,c)=>c===0?id:`v-${idx}-${c}`);
  const rows=rShape==='valid-2'?[hdr,mkRow('m-1',1),mkRow('m-2',2)]
   :rShape==='valid-1'?[hdr,mkRow('m-1',1)]
   :rShape==='empty-row'?[hdr,[]]
   :rShape==='short-row'?[hdr,['m-1']]
   :rShape==='dup-id'?[hdr,mkRow('m-1',1),mkRow('m-1',2)]
   :[hdr,mkRow('',1)];

  const rng=`${s.tab}!A1:${s.col}${rows.length}`;
  if(hMode==='missing-hdr'){
   assert.throws(()=>normalizeRange({result:{range:'WRONG!A1:A1',values:rows}},rng));
   return;
  }
  const norm=normalizeRange({result:{range:rng,values:rows}},rng);
  assert.equal(norm.length,rows.length);
  const dataRows=norm.slice(1);
  if(rShape==='valid-2'||rShape==='valid-1'||rShape==='short-row'){
   const idx=indexRows(dataRows,s.tab);
   assert.equal(idx.size,dataRows.length);
   if(s.tab==='Messages'&&rShape!=='short-row'){
    const msgRows=dataRows.map(r=>[r[0],r[1],r[2],r[3],r[4],r[5],r[6],ackFlag?'ack':'pending',r[8]]);
    if(startId==='m-1'||(startId==='m-2'&&rShape==='valid-2')){
     const plan=planAcknowledgments(msgRows,startId);
     assert.ok(Array.isArray(plan));
    }else{
     assert.throws(()=>planAcknowledgments(msgRows,startId),/RELAY_READ_INCOMPLETE/);
    }
   }
  }else{
   assert.throws(()=>indexRows(dataRows,s.tab));
  }
 });
});
