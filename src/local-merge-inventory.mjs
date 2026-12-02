import {execFileSync} from 'node:child_process';
import {mergeChangeInventory} from './merge-change-inventory.mjs';

const SHA=/^[a-f0-9]{40}$/;
const HEADER=/^:([0-7]{6}) ([0-7]{6}) ([a-f0-9]{40}) ([a-f0-9]{40}) [AMD]$/;
const MAX_RAW_BYTES=64*1024;

function gitEnvironment(){
 const env={...process.env};
 for(const key of Object.keys(env))if(key.startsWith('GIT_'))delete env[key];
 return {...env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'};
}

// This reports immutable objects in an existing local checkout. The caller
// must separately establish authenticated GitHub refs and current provenance.
export function observeLocalMergeInventory({cwd,baseSha,headSha}={}){
 if(typeof cwd!=='string'||!cwd||typeof baseSha!=='string'||typeof headSha!=='string'||
  !SHA.test(baseSha)||!SHA.test(headSha))throw Error('merge-inventory-commit-invalid');
 const options={env:gitEnvironment(),maxBuffer:MAX_RAW_BYTES,timeout:10000,stdio:['ignore','pipe','pipe']};
 const git=(...args)=>execFileSync('git',['-C',cwd,'--no-replace-objects',...args],options);
 let types;
 try{
  types=[git('cat-file','-t',baseSha),git('cat-file','-t',headSha)];
 }catch{throw Error('merge-inventory-commit-invalid');}
 if(types[0].toString('ascii')!=='commit\n'||types[1].toString('ascii')!=='commit\n')
  throw Error('merge-inventory-commit-invalid');
 try{
  git('merge-base','--is-ancestor',baseSha,headSha);
 }catch{throw Error('merge-inventory-lineage-invalid');}

 let raw;
 try{
  raw=new TextDecoder('utf-8',{fatal:true}).decode(git('diff-tree','--no-commit-id',
   '--raw','-z','--no-abbrev','-r','--no-renames','--no-ext-diff','--no-textconv',
   '--no-relative','--ignore-submodules=none',baseSha,headSha,'--'));
 }catch{throw Error('merge-inventory-invalid');}
 const fields=raw.split('\0');
 if(fields.pop()!==''||fields.length%2!==0)throw Error('merge-inventory-invalid');
 const entries=[];
 for(let i=0;i<fields.length;i+=2){
  const header=HEADER.exec(fields[i]);
  if(!header)throw Error('merge-inventory-invalid');
  const [,oldMode,newMode,oldSha,newSha]=header;
  entries.push({path:fields[i+1],oldMode,newMode,oldSha,newSha});
 }
 return Object.freeze({...mergeChangeInventory(entries),source:'local-git-objects',baseSha,headSha});
}
