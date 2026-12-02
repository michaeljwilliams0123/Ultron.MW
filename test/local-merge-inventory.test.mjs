import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseLocalMergeInventory} from '../src/local-merge-inventory.mjs';

// Test-only acquisition of real Git fixture objects; no production command runner.
function observeLocalMergeInventory({cwd,baseSha,headSha}){
 const sha=/^[a-f0-9]{40}$/;
 if(typeof baseSha!=='string'||baseSha.length!==40||!sha.test(baseSha)||typeof headSha!=='string'||headSha.length!==40||!sha.test(headSha))
  throw Error('merge-inventory-commit-invalid');
 const git=(...args)=>execFileSync('git',['-C',cwd,'--no-replace-objects',...args],{timeout:10000,maxBuffer:64*1024,stdio:['ignore','pipe','pipe']});
 try{
  assert.equal(git('cat-file','-t',baseSha).toString().trim(),'commit');
  assert.equal(git('cat-file','-t',headSha).toString().trim(),'commit');
 }catch{throw Error('merge-inventory-commit-invalid');}
 try{git('merge-base','--is-ancestor',baseSha,headSha);}catch{throw Error('merge-inventory-lineage-invalid');}
 let raw;
 try{raw=git('diff-tree','--no-commit-id','--raw','-z','--no-abbrev','-r','--no-renames','--no-ext-diff','--no-textconv','--no-relative','--ignore-submodules=none',baseSha,headSha,'--');}
 catch{throw Error('merge-inventory-invalid');}
 return parseLocalMergeInventory({raw,baseSha,headSha});
}

function repo(t){
 const cwd=mkdtempSync(join(tmpdir(),'ultron-merge-inventory-'));
 t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8'}).trim();
 git('init','-q','-b','main');
 git('config','user.name','Ultron Test');
 git('config','user.email','ultron@example.invalid');
 const file=(name,content)=>writeFileSync(join(cwd,name),content);
 const commit=message=>{git('add','-A');git('commit','-qm',message);return git('rev-parse','HEAD');};
 return {cwd,git,file,commit};
}

test('observes add, modify and delete from immutable commit trees',t=>{
 const {cwd,file,commit}=repo(t);
 file('edit.txt','before');
 file('old.txt','remove');
 const baseSha=commit('base');
 file('edit.txt','after');
 file('new.txt','new');
 unlinkSync(join(cwd,'old.txt'));
 const headSha=commit('candidate');
 const a=observeLocalMergeInventory({cwd,baseSha,headSha});
 file('edit.txt','uncommitted bytes');
 const b=observeLocalMergeInventory({cwd,baseSha,headSha});
 assert.deepEqual(a,b);
 assert.equal(a.count,3);
 assert.match(a.digest,/^[a-f0-9]{64}$/);
 assert.equal(a.authorizesMerge,false);
 assert.equal(a.source,'operator-supplied-git-diff');
 assert.equal(a.baseSha,baseSha);
 assert.equal(a.headSha,headSha);
});

test('base refresh preserves an identical change inventory and rejects divergent lineage',t=>{
 const {cwd,git,file,commit}=repo(t);
 file('edit.txt','before');
 const oldBase=commit('base');
 git('branch','candidate');
 file('unrelated.txt','main');
 const baseSha=commit('advance main');
 git('switch','-q','candidate');
 file('edit.txt','after');
 const oldHead=commit('candidate');
 assert.throws(()=>observeLocalMergeInventory({cwd,baseSha,headSha:oldHead}),/merge-inventory-lineage-invalid/);
 git('merge','-q','--no-edit','main');
 const headSha=git('rev-parse','HEAD');
 assert.equal(
  observeLocalMergeInventory({cwd,baseSha:oldBase,headSha:oldHead}).digest,
  observeLocalMergeInventory({cwd,baseSha,headSha}).digest);
});

test('rejects symbolic object IDs and non-file tree entries',t=>{
 const {cwd,git,file,commit}=repo(t);
 file('base.txt','before');
 const baseSha=commit('base');
 // Build an actual symlink-mode Git object without requiring OS symlink privilege.
 const linkBlob=execFileSync('git',['-C',cwd,'hash-object','-w','--stdin'],{input:'base.txt',encoding:'utf8'}).trim();
 git('update-index','--add','--cacheinfo','120000,'+linkBlob+',link.txt');
 git('commit','-qm','unsupported tree entry');
 const headSha=git('rev-parse','HEAD');
 assert.throws(()=>observeLocalMergeInventory({cwd,baseSha:'main',headSha}),/merge-inventory-commit-invalid/);
 assert.throws(()=>observeLocalMergeInventory({cwd,baseSha,headSha}),/merge-inventory-invalid/);
});

test('rejects oversized and empty inventory instead of exposing a partial digest',t=>{
 const {cwd,file,commit}=repo(t);
 file('base.txt','before');
 const baseSha=commit('base');
 assert.throws(()=>observeLocalMergeInventory({cwd,baseSha,headSha:baseSha}),/merge-inventory-invalid/);
 for(let i=0;i<81;i++)file('new-'+i.toString().padStart(3,'0')+'.txt','x');
 const headSha=commit('oversized');
 assert.throws(()=>observeLocalMergeInventory({cwd,baseSha,headSha}),/merge-inventory-invalid/);
});

test('runtime parser rejects truncated, invalid UTF-8, oversized, or non-byte observations',()=>{
 const baseSha='a'.repeat(40),headSha='b'.repeat(40);
 for(const raw of [new Uint8Array(65537),new Uint8Array([255]),new TextEncoder().encode('truncated'),'not bytes']){
  assert.throws(()=>parseLocalMergeInventory({raw,baseSha,headSha}),/merge-inventory-invalid/);
 }
});
