import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {handleRun} from '../scripts/council-self-repair.mjs';

const run={id:11,run_attempt:1,path:'.github/workflows/verify.yml',name:'Ultron core verification',event:'push',
  head_branch:'main',head_sha:'a'.repeat(40),status:'completed',conclusion:'failure',
  head_repository:{full_name:'michaeljwilliams0123/Ultron.MW'}};
const jobs={total_count:1,jobs:[{id:1,name:'test',run_attempt:1,status:'completed',conclusion:'failure',steps:[]}]};

test('malformed inventory entries prevent every incident write',async()=>{
  for(const entry of [null,[],{number:'772',body:'other'},
    {number:772,body:{}},{number:772},{number:772,body:null},
    {number:772,body:null,state:'unknown'},
    {number:772,body:null,state:'open',pull_request:'invalid'}]){
    let writes=0;
    const gh={async get(path){
      if(path==='/actions/runs/11')return run;
      if(path.includes('/jobs?'))return jobs;
      if(path.endsWith('/logs'))return '';
      if(path.startsWith('/issues?'))return [entry];
      throw Error('unexpected fixture path');
    },async post(){writes++;return {number:900};}};
    await assert.rejects(handleRun(gh,11,{mode:'act',execute:true}),/inventory-invalid/);
    assert.equal(writes,0);
  }
});

test('CLI preserves inventory churn as incomplete execution with no mutation',()=>{
  const dir=mkdtempSync(join(tmpdir(),'self-repair-incomplete-'));
  try{
    const preload=join(dir,'provider.mjs');
    writeFileSync(preload,`let scans=0;
      globalThis.fetch=async(url,options)=>{
        if(options.method!=='GET')throw Error('fixture mutation forbidden');
        const path=new URL(url).pathname;
        const value=path.endsWith('/runs/11')?${JSON.stringify(run)}:
          path.endsWith('/runs/11/jobs')?${JSON.stringify(jobs)}:
          path.endsWith('/jobs/1/logs')?'':
          path.endsWith('/issues')?[{number:++scans,state:'open',body:'other'}]:null;
        if(value===null)throw Error('unexpected fixture path');
        return new Response(JSON.stringify(value),{status:200});
      };`);
    const result=spawnSync(process.execPath,['--import',pathToFileURL(preload).href,
      fileURLToPath(new URL('../scripts/council-self-repair.mjs',import.meta.url)),
      '--run','11','--execute'],{cwd:dir,encoding:'utf8',timeout:10000,
      env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,
        SELF_REPAIR_MODE:'act',GITHUB_TOKEN:'fixture',GITHUB_OUTPUT:join(dir,'output')}});
    assert.equal(result.status,1,result.stdout+result.stderr);
    assert.match(result.stdout,/incomplete/i);
    assert.doesNotMatch(result.stdout,/Nothing to repair/);
    const plan=JSON.parse(readFileSync(join(dir,'self-repair-plan.json'),'utf8'));
    assert.equal(plan.status,'incomplete');
    assert.deepEqual(plan.failures,[{scope:'run',runId:'11',reason:'self-repair-issue-inventory-changed'}]);
    assert.match(readFileSync(join(dir,'output'),'utf8'),/^act=false\n$/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('scheduled recovery includes failed owner PR runs omitted by main-only inventory',()=>{
  const dir=mkdtempSync(join(tmpdir(),'self-repair-owner-pr-'));
  try{
    const preload=join(dir,'provider.mjs');
    const prRun={...run,event:'pull_request',head_branch:'feature',pull_requests:[{number:7}]};
    const pr={number:7,state:'open',draft:true,user:{login:'michaeljwilliams0123',id:308995719},
      base:{ref:'main',repo:{full_name:'michaeljwilliams0123/Ultron.MW'}},
      head:{ref:'feature',sha:run.head_sha,repo:{full_name:'michaeljwilliams0123/Ultron.MW'}}};
    const foreignRun={...prRun,id:12,pull_requests:[{number:8}]};
    const foreignPr={...pr,number:8,user:{login:'foreign',id:1}};
    const prJobs={total_count:2,jobs:[...jobs.jobs,
      {id:2,name:'fixed-comparison',run_attempt:1,status:'completed',conclusion:'success',steps:[]}]};
    writeFileSync(preload,`globalThis.fetch=async(url,options)=>{
      if(options.method!=='GET')throw Error('fixture mutation forbidden');
      const u=new URL(url),path=u.pathname;
      const value=path.endsWith('/actions/runs')?{workflow_runs:u.searchParams.has('branch')?[]:${JSON.stringify([prRun,foreignRun])}}:
        path.endsWith('/runs/11')?${JSON.stringify(prRun)}:
        path.endsWith('/runs/12')?${JSON.stringify(foreignRun)}:
        (path.endsWith('/runs/11/jobs')||path.endsWith('/runs/12/jobs'))?${JSON.stringify(prJobs)}:
        path.endsWith('/jobs/1/logs')?'':
        path.endsWith('/pulls/7')?${JSON.stringify(pr)}:
        path.endsWith('/pulls/8')?${JSON.stringify(foreignPr)}:
        path.endsWith('/pulls/7/files')||path.endsWith('/pulls/8/files')||path.endsWith('/issues')||path.endsWith('/pulls')?[]:null;
      if(value===null)throw Error('unexpected fixture path');
      return new Response(JSON.stringify(value),{status:200});
    };`);
    const result=spawnSync(process.execPath,['--import',pathToFileURL(preload).href,
      fileURLToPath(new URL('../scripts/council-self-repair.mjs',import.meta.url)),'--sweep'],
      {cwd:dir,encoding:'utf8',timeout:10000,env:{PATH:process.env.PATH,
        SystemRoot:process.env.SystemRoot,SELF_REPAIR_MODE:'act',GITHUB_TOKEN:'fixture'}});
    assert.equal(result.status,0,result.stdout+result.stderr);
    const plan=JSON.parse(readFileSync(join(dir,'self-repair-plan.json'),'utf8'));
    assert.equal(plan.runs.length,2,'eligible owner-PR failure must reach diagnosis');
    assert.equal(plan.runs[0].diagnosis.scope,'pr#7');
    assert.deepEqual(plan.runs[0].done,[],'recovery diagnosis does not bypass execute gating');
    assert.equal(plan.runs[1].diagnosis.scope,null,'foreign author remains out of scope');
    assert.deepEqual(plan.runs[1].plan.actions,[]);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
