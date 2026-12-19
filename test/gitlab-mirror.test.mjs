import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {legacyView} from './workflow-lane-view.mjs';

const script=resolve(import.meta.dirname,'../scripts/mirror-gitlab.sh');
// Hosts may set safe.bareRepository=explicit; these tests only use their own temp bare repos.
Object.assign(process.env,{GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'safe.bareRepository',GIT_CONFIG_VALUE_0:'all'});
const bash=process.platform==='win32' ? [
  process.env.BASH,
  process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,'Programs/Git/bin/bash.exe'),
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Git/bin/bash.exe'),
].find(value=>value&&existsSync(value))||'bash' : 'bash';
const git=(cwd,...args)=>{
  const run=spawnSync('git',args,{cwd,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  return run.stdout.trim();
};
const bareGit=(cwd,...args)=>git(cwd,'--git-dir=.',...args);
test('mirror fast-forwards exactly, is idempotent, and never overwrites divergence',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ultron-mirror-'));
  const src=join(dir,'source'),dst=join(dir,'mirror.git'),other=join(dir,'other');
  try{
    git(dir,'init','-b','main','source');
    git(src,'config','user.name','Ultron CI');git(src,'config','user.email','ultron@example.test');
    git(src,'-c','commit.gpgsign=false','commit','--allow-empty','-m','initial');
    git(dir,'clone','--bare',src,dst);
    git(src,'-c','commit.gpgsign=false','commit','--allow-empty','-m','next');
    const sha=git(src,'rev-parse','HEAD');
    const success=spawnSync(bash,[script,dst],{cwd:src,encoding:'utf8'});
    assert.equal(success.status,0,success.stderr);
    assert.match(success.stdout,/SYNCHRONIZED/);
    assert.equal(bareGit(dst,'rev-parse','refs/heads/main'),sha);
    const repeated=spawnSync(bash,[script,dst],{cwd:src,encoding:'utf8'});
    assert.equal(repeated.status,0,repeated.stderr);
    assert.match(repeated.stdout,/PARITY/);
    git(dir,'clone',dst,other);
    git(other,'config','user.name','Ultron CI');git(other,'config','user.email','ultron@example.test');
    git(other,'-c','commit.gpgsign=false','commit','--allow-empty','-m','diverge');
    git(other,'push','origin','HEAD:main');
    git(src,'-c','commit.gpgsign=false','commit','--allow-empty','-m','separate');
    const conflict=spawnSync(bash,[script,dst],{cwd:src,encoding:'utf8'});
    assert.equal(conflict.status,4);
    assert.match(conflict.stderr,/CONFLICT/);
    assert.notEqual(bareGit(dst,'rev-parse','HEAD'),git(src,'rev-parse','HEAD'));
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('a superseded verified source exits neutrally without mutating the mirror',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ultron-mirror-race-'));
  const src=join(dir,'source'),dst=join(dir,'mirror.git');
  const canonical=join(dir,'canonical.git'),updater=join(dir,'updater');
  try{
    git(dir,'init','-b','main','source');
    git(src,'config','user.name','Ultron CI');git(src,'config','user.email','ultron@example.test');
    git(src,'-c','commit.gpgsign=false','commit','--allow-empty','-m','initial');
    git(dir,'clone','--bare',src,dst);
    const mirrorBefore=bareGit(dst,'rev-parse','refs/heads/main');

    git(src,'-c','commit.gpgsign=false','commit','--allow-empty','-m','verified candidate');
    const staleSource=git(src,'rev-parse','HEAD');
    git(dir,'clone','--bare',src,canonical);
    git(dir,'clone',canonical,updater);
    git(updater,'config','user.name','Ultron Main');git(updater,'config','user.email','main@example.test');
    git(updater,'-c','commit.gpgsign=false','commit','--allow-empty','-m','newer main');
    git(updater,'push','origin','HEAD:main');
    const currentMain=bareGit(canonical,'rev-parse','refs/heads/main');
    assert.notEqual(currentMain,staleSource);

    const run=spawnSync(bash,[script,dst,canonical],{cwd:src,encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    assert.match(run.stdout,/SUPERSEDED/);
    assert.equal(bareGit(dst,'rev-parse','refs/heads/main'),mirrorBefore,
      'an obsolete run must not publish its older verified commit');
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('an unreadable canonical main fails closed without mutating the mirror',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ultron-mirror-unreadable-'));
  const src=join(dir,'source'),dst=join(dir,'mirror.git');
  const missing=join(dir,'missing-canonical.git');
  try{
    git(dir,'init','-b','main','source');
    git(src,'config','user.name','Ultron CI');git(src,'config','user.email','ultron@example.test');
    git(src,'-c','commit.gpgsign=false','commit','--allow-empty','-m','initial');
    git(dir,'clone','--bare',src,dst);
    const mirrorBefore=bareGit(dst,'rev-parse','refs/heads/main');
    git(src,'-c','commit.gpgsign=false','commit','--allow-empty','-m','candidate');

    const run=spawnSync(bash,[script,dst,missing],{cwd:src,encoding:'utf8'});
    assert.equal(run.status,6);
    assert.match(run.stderr,/canonical main missing or unreadable/i);
    assert.equal(bareGit(dst,'rev-parse','refs/heads/main'),mirrorBefore);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('mirror action stays disabled until owner config and retains no checkout credential',async()=>{
  const yml=legacyView('gitlab-mirror.yml');
  assert.match(yml,/ULTRON_GITLAB_MIRROR_ENABLED == 'true'/);
  assert.match(yml,/github\.event\.workflow_run\.event == 'push'/);
  assert.match(yml,/persist-credentials: false/);
  assert.doesNotMatch(yml,/\bforce-push\b|git push -f|--force(?!-)/);
  assert.match(yml,/ULTRON_GITLAB_MIRROR_TOKEN/);
  assert.match(yml,/actions: read/);
  assert.match(yml,/actions\/workflows\/verify\.yml\/runs\?branch=main&event=push/);
  assert.match(yml,/\.head_sha == /);
  assert.match(yml,/\.conclusion == /);
  assert.match(yml,/\.status == /);
  assert.match(yml,/BLOCKED: no successful independent main Verify/);
  assert.match(yml,/bash scripts\/mirror-gitlab\.sh https:\/\/gitlab\.com\/michaelj\.williams0123\/Ultron\.MW\.git https:\/\/github\.com\/michaeljwilliams0123\/Ultron\.MW\.git/);
  assert.doesNotMatch(yml,/BLOCKED: exact-head GitHub main changed since verification/);
  assert.ok(yml.indexOf('Confirm independent successful Verify') <
    yml.indexOf('Verify canonical head then fast-forward GitLab'),
    'exact-main verified status must precede any token-authenticated push');

});
test('private canonical read and mirror push use distinct masked credentials scoped to each repository',()=>{
  const yml=legacyView('gitlab-mirror.yml');
  const block=yml.split('- name: Verify canonical head then fast-forward GitLab')[1];
  const step=block.split('run: |\n')[1].split('\n').map(line=>line.slice(10)).join('\n');
  // Replace the final transport with local Git config lookups. Never contact a remote.
  const inspect=`
    bash() {
      [[ "$1" == scripts/mirror-gitlab.sh ]]
      git config --get-urlmatch http.extraheader "$2"
      git config --get-urlmatch http.extraheader "$3"
      if git config --get-urlmatch http.extraheader https://github.com/michaeljwilliams0123/other.git ||
         git config --get-urlmatch http.extraheader https://gitlab.com/michaelj.williams0123/other.git
      then exit 9; fi
    }
  `;
  const execute=(github,gitlab)=>spawnSync(bash,['-c',inspect+step],{encoding:'utf8',
    env:{PATH:process.env.PATH,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',
      GITHUB_TOKEN:github,GITLAB_TOKEN:gitlab}});
  const run=execute('read-fixture','push-fixture');
  assert.equal(run.status,0,run.stderr);
  const gitlab=Buffer.from('oauth2:push-fixture').toString('base64');
  const github=Buffer.from('x-access-token:read-fixture').toString('base64');
  const lines=run.stdout.trim().split('\n');
  assert.deepEqual(lines.slice(0,2).sort(),['::add-mask::'+gitlab,'::add-mask::'+github].sort());
  assert.deepEqual(lines.slice(2),['AUTHORIZATION: basic '+gitlab,'AUTHORIZATION: basic '+github]);
  assert.notEqual(execute('','push-fixture').status,0);
  assert.notEqual(execute('read-fixture','').status,0);
  assert.match(block,/GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
});

test('only the latest completed successful Verify for the exact private main SHA admits sync',()=>{
  const block=legacyView('gitlab-mirror.yml').split('- name: Confirm independent successful Verify')[1];
  const step=block.split('run: |\n')[1].split('\n      - name:')[0];
  const verified={workflow_id:388875616,head_repository:{id:1424939667},head_sha:'a'.repeat(40),
    head_branch:'main',event:'push',status:'completed',conclusion:'success'};
  const check=runs=>spawnSync(bash,['-c',`
    git() { printf '%s' "$GITHUB_SHA"; }
    gh() { printf '%s' "$FIXTURE"; }
    ${step}
  `],{encoding:'utf8', env:{PATH:process.env.PATH,GITHUB_SHA:verified.head_sha,
    GITHUB_REPOSITORY:'fixture',FIXTURE:JSON.stringify({workflow_runs:runs})}});
  const allowed=check([verified]);
  assert.equal(allowed.status,0,allowed.stderr);
  assert.notEqual(check([]).status,0);
  for(const override of [{workflow_id:1},{head_repository:{id:2}},{head_sha:'b'.repeat(40)},
    {event:'pull_request'},{head_branch:'feature'},{status:'queued'},{conclusion:'failure'}]){
    assert.notEqual(check([{...verified,...override},verified]).status,0,JSON.stringify(override));
  }
});
