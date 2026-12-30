import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMergePolicyProposal} from '../cloud/hatchable/lib/standing-merge-policy.js';
import {mergeChangeInventory} from '../src/merge-change-inventory.mjs';
import {selectNextQueuedPr,planSequenceRefresh} from '../src/council-merge-sequence.mjs';
import {councilExactHeadCiReady,exactHeadReadState,gatePasses} from '../src/council-trusted-gate.mjs';
import {describeMergeHold} from '../src/council-hold-diagnostics.mjs';

const a='a'.repeat(40),b='b'.repeat(40),c='c'.repeat(40),zero='0'.repeat(40);
const digest='d'.repeat(64),digest2='e'.repeat(64),now=Date.parse('2026-12-02T00:00:00Z');
const batch=[{prNumber:661,approvedBaseSha:a,inventoryDigest:digest},{prNumber:654,approvedBaseSha:a,inventoryDigest:digest2}];
const proposal={schema:'ultron.merge-standing-policy.v1',policyId:'smp-regression-001',policyVersion:1,ownerCredentialId:'fixture-credential-123',repository:'michaeljwilliams0123/Ultron.MW',repositoryId:1424939667,branchRef:'refs/heads/main',operation:'github.pull_request.squash',delegateAppId:1234567,gateAppId:5765239,notBefore:'2026-12-02T00:00:00Z',expiresAt:'2026-12-09T00:00:00Z',stopVersion:1,maxCostUsd:0,batch};
const propose=p=>prepareMergePolicyProposal(p,{now});
const reject=p=>{const r=propose(p);assert.equal(r.ok,false);assert.equal(r.authorizesMerge,false);};
for(const key of Object.keys(proposal)){
 test('B missing policy field '+key,()=>{const p={...proposal};delete p[key];reject(p);});
 test('B nonenumerable policy field '+key,()=>{const p={...proposal};Object.defineProperty(p,key,{enumerable:false});reject(p);});
}
const badFields={
 schema:[null,'ultron.release-standing-policy.v1','',3],
 policyId:[null,'smp-short','SMP-REGRESSION-001',123,'smp-../../bad'],
 policyVersion:[0,-1,1.5,'1',Infinity,Number.MAX_SAFE_INTEGER+1],
 ownerCredentialId:[null,'short','bad credential with spaces','a'.repeat(1025),42],
 repository:['other/Ultron.MW','michaeljwilliams0123/ultron.mw','',null],
 repositoryId:[1,'1424939667',null,0],
 branchRef:['main','refs/heads/dev','refs/tags/main',null],
 operation:['cloud.deploy','github.pull_request.merge','github.pull_request.rebase',null],
 delegateAppId:[0,-1,1.5,'1234567',5765239,Infinity],
 gateAppId:[0,1234567,'5765239',null],
 notBefore:[null,'2026-12-02','2026-12-03T00:00:00Z','invalid'],
 expiresAt:[null,'2026-12-02T00:00:00Z','2027-03-01T00:00:00Z','invalid'],
 stopVersion:[0,-1,1.1,'1',Infinity],
 maxCostUsd:[1,-1,'0',null,NaN],
 batch:[null,[],{},[batch[0],batch[0]],[batch[0],,],Array.from({length:101},(_,i)=>({...batch[0],prNumber:i+1}))]
};
for(const [field,values] of Object.entries(badFields))for(const [i,value] of values.entries())test('B invalid '+field+' '+i,()=>reject({...proposal,[field]:value}));
for(const [field,values] of Object.entries({prNumber:[0,-1,1.2,'661',null],approvedBaseSha:[zero,'x'.repeat(40),a.toUpperCase(),a.slice(1),null],inventoryDigest:['0'.repeat(64),digest.toUpperCase(),digest.slice(1),'x'.repeat(64),null]}))for(const [i,value] of values.entries())test('B invalid batch '+field+' '+i,()=>reject({...proposal,batch:[{...batch[0],[field]:value}]}));
for(const [name,delta] of Object.entries({actor:{delegateAppId:1234568},version:{policyVersion:2},stop:{stopVersion:2},expiry:{expiresAt:'2026-12-10T00:00:00Z'},credential:{ownerCredentialId:'fixture-credential-456'},order:{batch:[batch[1],batch[0]]},base:{batch:[{...batch[0],approvedBaseSha:b},batch[1]]},inventory:{batch:[{...batch[0],inventoryDigest:digest2},batch[1]]}}))test('B digest binds '+name,()=>{const r=propose({...proposal,...delta});assert.equal(r.ok,true);assert.equal(r.authorizesMerge,false);assert.notEqual(r.digest,propose(proposal).digest);});

const row={path:'src/example.mjs',oldMode:'100644',newMode:'100644',oldSha:a,newSha:b};
const inv=rows=>mergeChangeInventory(rows);
const badInv=rows=>assert.throws(()=>inv(rows),/merge-inventory-invalid/);
const paths=['','/absolute','src//x','src/./x','src/../x','../x','src/x/','src\\x','src/a b','src/a+b','src/a@b','src/é','src/\nfile','src/\0file','src/:file','src/%2e%2e','src/'+ 'x'.repeat(237),null,12];
for(const [i,path] of paths.entries())test('C invalid path '+i,()=>badInv([{...row,path}]));
for(const field of ['path','oldMode','newMode','oldSha','newSha']){
 test('C missing field '+field,()=>{const r={...row};delete r[field];badInv([r]);});
 test('C hidden field '+field,()=>{const r={...row};Object.defineProperty(r,field,{enumerable:false});badInv([r]);});
}
for(const field of ['oldMode','newMode'])for(const mode of ['120000','160000','040000','100600','100644 ',null,0,'000000'])test('C invalid '+field+' '+String(mode),()=>badInv([{...row,[field]:mode}]));
for(const field of ['oldSha','newSha'])for(const [i,sha] of [zero,'g'.repeat(40),a.toUpperCase(),a.slice(1),a+'a',null,1,undefined].entries())test('C invalid '+field+' '+i,()=>badInv([{...row,[field]:sha}]));
for(const size of [1,2,3,4,5,10,20,40,79,80]){
 const rows=Array.from({length:size},(_,i)=>({...row,path:'src/file-'+i+'.mjs'}));
 test('C canonical order size '+size,()=>{const r=inv(rows);assert.equal(r.count,size);assert.equal(r.authorizesMerge,false);assert.equal(r.digest,inv([...rows].reverse()).digest);});
 test('C changed prior blob size '+size,()=>assert.notEqual(inv(rows).digest,inv([{...rows[0],oldSha:c},...rows.slice(1)]).digest));
 test('C changed new blob size '+size,()=>assert.notEqual(inv(rows).digest,inv([{...rows[0],newSha:c},...rows.slice(1)]).digest));
 test('C changed mode size '+size,()=>assert.notEqual(inv(rows).digest,inv([{...rows[0],newMode:'100755'},...rows.slice(1)]).digest));
}
for(const size of [0,81,82,100,101])test('C rejects inventory size '+size,()=>badInv(Array.from({length:size},(_,i)=>({...row,path:'src/file'+i}))));
for(const [name,change] of [['duplicate',[row,row]],['empty',[{...row,oldMode:'000000',newMode:'000000',oldSha:zero,newSha:zero}]],['noop',[{...row,newSha:a}]],['sparse',[row,,]],['extra',[{...row,extra:true}]]])test('C rejects '+name,()=>badInv(change));

const fixture=(number=661)=>({number,state:'open',draft:false,user:{id:308995719},head:{ref:'fix-'+number,sha:a,repo:{id:1424939667}},base:{ref:'main',sha:b,repo:{id:1424939667}},auto_merge:{merge_method:'squash',enabled_by:{id:308995719}},mergeable:true,mergeable_state:'behind'});
const queueMutations=[['closed',p=>{p.state='closed'}],['draft',p=>{p.draft=true}],['missing draft',p=>{delete p.draft}],['wrong owner',p=>{p.user.id=1}],['foreign head',p=>{p.head.repo.id=1}],['foreign base',p=>{p.base.repo.id=1}],['wrong branch',p=>{p.base.ref='dev'}],['main head',p=>{p.head.ref='main'}],['bad head',p=>{p.head.sha='invalid'}],['missing opt-in',p=>{p.auto_merge=null}],['wrong opt-in actor',p=>{p.auto_merge.enabled_by.id=1}],['merge method',p=>{p.auto_merge.merge_method='merge'}],['rebase method',p=>{p.auto_merge.merge_method='rebase'}],['zero PR',p=>{p.number=0}]];
for(const number of [661,654,655])for(const [name,mutate] of queueMutations)test('D existing queue rejects '+name+' PR '+number,()=>{const p=fixture(number);mutate(p);assert.equal(selectNextQueuedPr([p]),null);assert.equal(planSequenceRefresh(p,b).state,'not-eligible');});
for(const state of ['blocked','unknown','clean','unstable','has_hooks','behind','dirty'])test('D existing refresh state '+state,()=>{const p={...fixture(),mergeable_state:state};assert.equal(planSequenceRefresh(p,b).state,state==='behind'?'refresh':state==='dirty'?'conflict':'wait');});
for(const [name,mutate] of [['head',p=>{p.head.sha=c}],['base',p=>{p.base.sha=c}],['PR',p=>{p.number++}],['closed',p=>{p.state='closed'}]])test('E stale '+name+' supersedes dispatch read',()=>{const old=fixture();const next=structuredClone(old);mutate(next);assert.equal(exactHeadReadState(old,next),'superseded');});
const checks=['test','fixed-comparison','reef-runtime-probe','attested-receipt'];
const ci=()=>({total_count:4,check_runs:checks.map((name,i)=>({id:101+i,name,head_sha:a,app:{id:15368},status:'completed',conclusion:'success',started_at:'2026-12-02T00:00:00Z',completed_at:'2026-12-02T00:00:30Z'}))});
const badChecks=[['failed',{conclusion:'failure'}],['cancelled',{conclusion:'cancelled'}],['skipped',{conclusion:'skipped'}],['neutral',{conclusion:'neutral'}],['pending',{status:'in_progress',conclusion:null}],['stale-head',{head_sha:c}],['foreign-app',{app:{id:1}}],['missing-app',{app:null}],['bad-time',{started_at:'invalid'}],['wrong-name',{name:'fake'}]];
for(const [i,name] of checks.entries())for(const [label,delta] of badChecks)test('E required CI '+name+' rejects '+label,()=>{const x=ci();Object.assign(x.check_runs[i],delta);assert.equal(councilExactHeadCiReady(x,a),false);});
for(const [i,name] of checks.entries())for(const conclusion of ['failure','cancelled'])test('E latest '+name+' '+conclusion+' supersedes older green',()=>{const x=ci();x.check_runs.push({...x.check_runs[i],id:201+i,started_at:'2026-12-02T00:01:00Z',completed_at:'2026-12-02T00:02:00Z',conclusion});x.total_count++;assert.equal(councilExactHeadCiReady(x,a),false);});
// #896 (dbfd355): a conclusion-skipped run is a non-execution (e.g. a PR body edit event), never an attempt, so even a later
// run with a well-formed window cannot supersede the older green. Before #896 this asserted false. A check whose ONLY run
// is skipped still fails closed ('E required CI <name> rejects skipped' above); later failure/cancelled runs still supersede.
for(const [i,name] of checks.entries())test('E latest '+name+' skipped does not supersede older green (#896)',()=>{const x=ci();x.check_runs.push({...x.check_runs[i],id:201+i,started_at:'2026-12-02T00:01:00Z',completed_at:'2026-12-02T00:02:00Z',conclusion:'skipped'});x.total_count++;assert.equal(councilExactHeadCiReady(x,a),true);});
test('E valid exact-head CI baseline',()=>assert.equal(councilExactHeadCiReady(ci(),a),true));

const gate={schema:'ultron.council-trusted-gate.v2',sourceSha:a,baseSha:b,prNumber:661,status:'accepted',approvedCount:7,securitySensitive:false};
for(const [name,values] of Object.entries({schema:['shadow','ultron.council-adaptive-shadow.v1',null],sourceSha:[b,c,'invalid',null],baseSha:['invalid',null,''],prNumber:[654,0,'661',null],status:['held','eligible','accepted-adaptive','owner-overridden','owner-authorized-native'],approvedCount:[0,1,2,3,4,5,6,8,'7'],securitySensitive:[true,null,undefined]}))for(const [i,value] of values.entries())test('F existing gate refuses '+name+' '+i,()=>assert.equal(gatePasses({...gate,[name]:value},a,661),false));
test('F accepted legacy gate baseline (not delegated acceptance)',()=>assert.equal(gatePasses(gate,a,661),true));
const observed={sourceSha:a,baseSha:b,prNumber:661};
const reasons=['changed-file-inventory-incomplete','target-provenance-invalid','exact-head-ci-incomplete','role-attestations-unverified','role-evidence-incomplete','source-screening-incomplete','source-screening-coverage-incomplete','material-or-unclassified-source-finding','duplicate-or-unknown-role','duplicate-or-unknown-publication','legacy-role-count-mismatch','material-or-unclassified-role-dissent','material-or-unclassified-model-dissent','unexplained-governor-hold','inconsistent-governor-evidence'];
for(const tier of [0,1,2,3,4])for(const reason of reasons)test('F shadow evidence cannot authorize tier '+tier+' '+reason,()=>{const r=describeMergeHold(observed,{...observed,schema:'ultron.council-adaptive-shadow.v1',policyVersion:3,mode:'shadow',authorizesMerge:false,paidSpendAuthorizedUsd:0,riskTier:tier,approvedCount:0,requiredCount:[4,5,6,7,7][tier],decision:'held',reason});assert.equal(r.category,'evidence-required');assert.equal(r.authorizesMerge,false);assert.equal(r.productionAccepted,false);});
