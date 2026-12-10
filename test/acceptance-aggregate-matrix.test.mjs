import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {invokeChatgptPlan} from '../src/providers/openai-chatgpt-plan.mjs';
import {
 COMPOSIO_READ_TOOLS,
 buildComposioV3Policy,
 requireComposioReadAdmission,
 requireComposioProxyRead,
 maskComposioDisplay,
 denyUntrustedComposioMutation
} from '../src/composio-v3-policy.mjs';
import {selectNextQueuedPr, planSequenceRefresh} from '../src/council-merge-sequence.mjs';
import {classifyMergeInventoryEvidence} from '../src/merge-inventory-admission.mjs';

// 16,384 deterministic offline aggregate vectors across PR #736 (merged on main),
// Composio v3 policy, Council merge sequence, and merge-inventory admission.
const HOUR=3600000;
const BASE_NOW=Date.parse('2026-12-09T19:00:00.000Z');
const sha1=x=>createHash('sha1').update(String(x)).digest('hex');
const sha256=x=>createHash('sha256').update(String(x)).digest('hex');

function matrix4096(axes,visit){
 let n=0;
 const walk=(prefix,i)=>{
  if(i===axes.length){visit(prefix,n++);return;}
  for(const v of axes[i])walk([...prefix,v],i+1);
 };
 walk([],0);
 assert.equal(n,4096);
}

function sseResponse(chunks){
 const encoder=new TextEncoder();
 const stream=new ReadableStream({
  start(controller){
   for(const c of chunks)controller.enqueue(encoder.encode(c));
   controller.close();
  }
 });
 return new Response(stream,{status:200,headers:{'content-type':'text/event-stream'}});
}

test('4096 #736-merged ordinary + high invokeChatgptPlan & SSE stream vectors',async()=>{
 const tiers=[
  [null,false],[null,false],[null,false],[null,false],
  ['high',true],['high',true],['high',false],['medium',true]
 ];
 const credModes=['valid','sk-token','expired','valid','valid','valid','valid','valid'];
 const confModes=['valid','missing','credits-on','limit-100','mid-lookup-expire','valid','valid','valid'];
 const streamModes=[
  'ok-crlf-split','ok-basic','limit-exceeded','usage-unavailable',
  'incomplete','truncated','bad-usage','ok-basic'
 ];
 const combos=[];
 matrix4096([tiers,credModes,confModes,streamModes],(tuple)=>combos.push(tuple));

 for(let i=0;i<combos.length;i++){
  const [[effort,includeReceipt],credMode,confMode,streamMode]=combos[i];
  const cred={
   kind:'chatgpt-plan-oauth',
   issuer:'https://auth.openai.com',
   subject:'usr_owner',
   ext_agent_host_id:'host_alpha',
   client_id:'oaiapp_ultron',
   scope:'chatgpt.tokens.use.direct resource.invoke',
   access_token:credMode==='sk-token'?'sk-proj-'+'a'.repeat(32):'tok_'+'a'.repeat(32),
   expires_in:credMode==='expired'?10:3600,
   saved_at:new Date(BASE_NOW).toISOString()
  };
  const conf=confMode==='missing'?null:{
   kind:'owner-confirmed-plan-only-settings',
   subject:'usr_owner',
   hostId:'host_alpha',
   clientId:'oaiapp_ultron',
   appCreditsEnabled:confMode==='credits-on',
   appLimitPercent:confMode==='limit-100'?100:99,
   confirmedAt:new Date(confMode==='mid-lookup-expire'?BASE_NOW-24*HOUR+1:BASE_NOW).toISOString()
  };
  let tick=0;
  const clock=()=>{tick++;return BASE_NOW+(tick===1?0:2);};
  const calls=[];
  const fetchImpl=async(url)=>{
   calls.push(url);
   if(url.endsWith('/models')){
    return new Response(JSON.stringify({models:[{slug:'gpt-5.4',visibility:'list',display_name:'GPT-5.4'}]}),{status:200});
   }
   if(streamMode==='ok-crlf-split'){
    const term=JSON.stringify({
     type:'response.completed',
     response:{id:'resp_'+i,model:'gpt-5.4',status:'completed',reasoning:{effort:effort||'none'},usage:{input_tokens:10,output_tokens:5,output_tokens_details:{reasoning_tokens:2}}}
    });
    return sseResponse([
     'data: {"type":"response.output_text.delta","delta":"ok"}\r',
     '\n\r\ndata: '+term+'\r\n\r\n'
    ]);
   }
   if(streamMode==='ok-basic'||streamMode==='bad-usage'){
    const usage=streamMode==='bad-usage'
     ?{input_tokens:10,output_tokens:2,output_tokens_details:{reasoning_tokens:5}}
     :{input_tokens:10,output_tokens:5,output_tokens_details:{reasoning_tokens:2}};
    const term=JSON.stringify({
     type:'response.completed',
     response:{id:'resp_'+i,model:'gpt-5.4',status:'completed',reasoning:{effort:effort||'none'},usage}
    });
    return sseResponse([
     'data: {"type":"response.output_text.delta","delta":"ok"}\n\n',
     'data: '+term+'\n\n'
    ]);
   }
   if(streamMode==='limit-exceeded'){
    return sseResponse(['data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}\n\n']);
   }
   if(streamMode==='usage-unavailable'){
    return sseResponse(['data: {"type":"error","code":"subscription_sharing_usage_unavailable"}\n\n']);
   }
   if(streamMode==='incomplete'){
    return sseResponse(['data: {"type":"response.incomplete"}\n\n']);
   }
   return sseResponse(['data: {"type":"response.output_text.delta","delta":"partial"}\n\n']);
  };

  const credOk=credMode==='valid';
  const effortOk=effort===null||(effort==='high'&&includeReceipt===true);
  const preConfOk=confMode==='valid'||confMode==='mid-lookup-expire';
  const postConfOk=confMode==='valid';
  const streamOk=streamMode==='ok-crlf-split'||streamMode==='ok-basic'||streamMode==='bad-usage';

  if(!credOk||!effortOk||!preConfOk||!postConfOk){
   await assert.rejects(()=>invokeChatgptPlan({
    credential:cred,model:'gpt-5.4',input:'ping',instructions:'pong',
    reasoningEffort:effort,includeReceipt,planOnlyConfirmation:conf,clock,fetchImpl
   }));
   assert.ok(!calls.some(u=>u.endsWith('/responses')));
  }else if(!streamOk){
   await assert.rejects(()=>invokeChatgptPlan({
    credential:cred,model:'gpt-5.4',input:'ping',instructions:'pong',
    reasoningEffort:effort,includeReceipt,planOnlyConfirmation:conf,clock,fetchImpl
   }));
  }else{
   const out=await invokeChatgptPlan({
    credential:cred,model:'gpt-5.4',input:'ping',instructions:'pong',
    reasoningEffort:effort,includeReceipt,planOnlyConfirmation:conf,clock,fetchImpl
   });
   if(includeReceipt){
    assert.equal(out.text,'ok');
    assert.equal(out.receipt.usageConsistent,streamMode!=='bad-usage');
    assert.equal(out.receipt.highVerified,effort==='high'&&streamMode!=='bad-usage');
   }else{
    assert.equal(out,'ok');
   }
  }
 }
});

test('4096 composio-v3-policy admission, multi-account and proxy-read vectors',()=>{
 const profiles=['primary-direct','multi-account','primary-proxy','invalid','primary-direct','multi-account','primary-proxy','primary-direct'];
 const accounts=[
  ['ca_primary_1','ca_exec_2','ac_cfg_1'],
  ['ca_primary_1','ca_primary_1','ac_cfg_1'],
  ['ca_primary_1','bad','ac_cfg_1'],
  ['bad','ca_exec_2','ac_cfg_1'],
  ['ca_primary_1','ca_exec_2','bad_cfg'],
  ['ca_primary_1','ca_exec_2',undefined],
  ['ca_primary_1','ca_exec_2','ac_cfg_1'],
  ['ca_primary_1','ca_exec_2','ac_cfg_1']
 ];
 const actors=['mw-primary','ultron-admin','other-actor','mw-primary','ultron-admin','mw-primary','ultron-admin','mw-primary'];
 const proxyCases=[
  ['GET','/user',true],['GET','/repos/michaeljwilliams0123/Ultron.MW',true],
  ['GET','/repos/michaeljwilliams0123/Ultron.MW/git/ref/heads/main',true],
  ['POST','/user',false],['GET','/repos/other/repo',false],['GET','/user?x=1',false],
  ['DELETE','/repos/michaeljwilliams0123/Ultron.MW',false],['GET','',false]
 ];
 matrix4096([profiles,accounts,actors,proxyCases],([profile,[pId,eId,cfgId],actor,[method,endpoint,epOk]],i)=>{
  const validCA=x=>typeof x==='string'&&/^ca_[A-Za-z0-9_-]{3,120}$/.test(x);
  const validAC=x=>typeof x==='string'&&/^ac_[A-Za-z0-9_-]{3,120}$/.test(x);
  const baseOk=validCA(pId)
   &&['primary-direct','multi-account','primary-proxy'].includes(profile)
   &&(profile!=='multi-account'||(validCA(eId)&&eId!==pId&&validAC(cfgId)))
   &&(cfgId===undefined||validAC(cfgId));
  if(baseOk){
   const pol=buildComposioV3Policy({
    profile,primaryAccountId:pId,executorAccountId:eId,customAuthConfigId:cfgId,
    sessionPresetDirectTools:'DIRECT_TOOLS'
   });
   assert.equal(pol.instant,false);
   assert.equal(pol.proxyExecute,profile==='primary-proxy');
   assert.ok(Object.isFrozen(pol));
  }else{
   assert.throws(()=>buildComposioV3Policy({
    profile,primaryAccountId:pId,executorAccountId:eId,customAuthConfigId:cfgId,
    sessionPresetDirectTools:'DIRECT_TOOLS'
   }),/Composio v3 admission denied/);
  }
  const slug=COMPOSIO_READ_TOOLS[i%2];
  const grantVerified=i%3===0;
  const acct=actor==='mw-primary'?pId:eId;
  const readOk=(actor==='mw-primary'||actor==='ultron-admin')&&validCA(acct)&&(actor!=='ultron-admin'||grantVerified);
  if(readOk){
   const adm=requireComposioReadAdmission({actor,toolSlug:slug,accountIds:{primaryAccountId:pId,executorAccountId:eId},grantVerified});
   assert.equal(adm.effect,'read');
  }else{
   assert.throws(()=>requireComposioReadAdmission({actor,toolSlug:slug,accountIds:{primaryAccountId:pId,executorAccountId:eId},grantVerified}),/Composio v3 admission denied/);
  }
  if(profile==='primary-proxy'&&actor==='mw-primary'&&epOk){
   assert.equal(requireComposioProxyRead({profile,actor,method,endpoint}).method,'GET');
  }else{
   assert.throws(()=>requireComposioProxyRead({profile,actor,method,endpoint}),/Composio v3 admission denied/);
  }
 });
 assert.equal(maskComposioDisplay('ca_123456'),'ca_1••••');
 assert.throws(()=>denyUntrustedComposioMutation(),/Composio v3 admission denied/);
});

test('4096 council-merge-sequence queue selection & refresh planning vectors',()=>{
 const nums=[618,614,615,731,738,0,-1,735];
 const states=[
  ['open',false,'main',1424939667],['closed',false,'main',1424939667],
  ['open',true,'main',1424939667],['open',false,'dev',1424939667],
  ['open',false,'main',999],['open',false,'main',1424939667],
  ['open',false,'main',1424939667],['open',false,'main',1424939667]
 ];
 const actors=[
  [308995719,'squash',308995719],[354634860,'squash',308995719],
  [999,'squash',308995719],[308995719,'merge',308995719],
  [308995719,'squash',999],[308995719,null,null],
  [354634860,'squash',354634860],[308995719,'squash',308995719]
 ];
 const mergeStates=[
  [true,'behind'],[false,'dirty'],[true,'clean'],[null,'unknown'],
  [true,'blocked'],[true,'behind'],[false,'behind'],[true,'dirty']
 ];
 const mainSha=sha1('main');
 matrix4096([nums,states,actors,mergeStates],([num,[st,dr,baseRef,repoId],[uid,method,enBy],[mergeable,mState]],i)=>{
  const pr={
   number:num,state:st,draft:dr,
   base:{ref:baseRef,repo:{id:repoId}},
   head:{ref:'feat/pr-'+num,sha:sha1('head:'+i),repo:{id:repoId}},
   user:{id:uid},
   auto_merge:method?{merge_method:method,enabled_by:{id:enBy}}:null,
   mergeable,mergeable_state:mState
  };
  const owners=new Set([308995719,354634860]);
  const eligible=num>0&&st==='open'&&dr===false&&baseRef==='main'&&repoId===1424939667
   &&owners.has(uid)&&method==='squash'&&owners.has(enBy);
  const selected=selectNextQueuedPr([pr]);
  assert.equal(selected!==null,eligible);
  const plan=planSequenceRefresh(pr,mainSha);
  if(!eligible)assert.equal(plan.state,'not-eligible');
  else if(mState==='dirty'||mergeable===false)assert.equal(plan.state,'conflict');
  else if(mState!=='behind'||mergeable!==true)assert.equal(plan.state,'wait');
  else assert.equal(plan.state,'refresh');
 });
});

test('4096 merge-inventory-admission diagnostic classification vectors',()=>{
 const repoMatch=[true,false,true,true,true,true,true,true];
 const countCases=[
  [1,1,true],[2,2,true],[0,0,true],[2,1,true],
  [1,1,false],[81,81,true],[3,3,true],[1,1,true]
 ];
 const pathSets=[
  ['test/a.test.mjs'],['docs/readme.md'],['.gitlab-ci.yml'],
  ['src/merge-inventory-admission.mjs'],['cloud/hatchable/migrations/0051_deployment_release_receipts.sql'],
  ['test/b.test.mjs'],['src/verification/canonical_json.mjs'],['scripts/verify-fast.mjs']
 ];
 const statusSets=['modified','added','removed','renamed','modified','added','removed','modified'];
 const trustRe=/^(?:\.gitlab-ci\.yml|src\/(?:merge-change-inventory|merge-inventory-provider|local-merge-inventory|merge-inventory-admission)\.mjs|cloud\/hatchable\/lib\/(?:standing-merge-[^/]+|chat-executor)\.js|cloud\/hatchable\/migrations\/.*)$/;
 matrix4096([repoMatch,countCases,pathSets,statusSets],([rOk,[obsCnt,fileCnt,complete],paths,status],i)=>{
  const headSha=sha1('h:'+i), baseSha=sha1('b:'+i);
  const obsPaths=Array.from({length:Math.max(0,obsCnt)},(_,k)=>k===0?paths[0]:'test/extra-'+k+'.test.mjs');
  const files=Array.from({length:Math.max(0,fileCnt)},(_,k)=>({
   filename:k===0?paths[0]:'test/extra-'+k+'.test.mjs',
   status:status==='renamed'?'modified':status,
   ...(status==='renamed'?{previous_filename:'test/old.mjs'}:{})
  }));
  const res=classifyMergeInventoryEvidence({
   pr:{number:738,head:{sha:headSha},base:{sha:baseSha}},
   observation:{
    ok:true,schema:'ultron.merge-inventory-observation.v1',authorizesMerge:false,
    repositoryId:rOk?1424939667:999,prNumber:738,headSha,baseSha,
    digest:sha256('inv:'+i),count:obsCnt,paths:obsPaths
   },
   filesData:{complete,files}
  });
  assert.equal(res.authorizesMerge,false);
  assert.equal(res.productionAccepted,false);
  const validObs=rOk&&obsCnt>=1&&obsCnt<=80&&complete&&fileCnt===obsCnt&&status!=='renamed';
  const highRisk=obsPaths.some(p=>trustRe.test(p)||p.startsWith('scripts/'));
  if(!validObs){
   assert.equal(res.status,'held');
  }else if(highRisk){
   assert.equal(res.status,'held');
   assert.equal(res.reason,'independent-review-required');
  }else{
   assert.equal(res.status,'observed-routine-paths');
   assert.equal(res.reason,'inventory-and-paths-match');
  }
 });
});
