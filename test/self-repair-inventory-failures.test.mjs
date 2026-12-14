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
