import {mergeChangeInventory} from './merge-change-inventory.mjs';

const SHA=/^[a-f0-9]{40}$/;
const HEADER=/^:([0-7]{6}) ([0-7]{6}) ([a-f0-9]{40}) ([a-f0-9]{40}) [AMD]$/;
const MAX_RAW_BYTES=64*1024;

// Parse independently obtained raw Git object differences. This module has no
// subprocess, filesystem or provider access. The operator must establish exact
// commit identities, ancestry and completeness outside this parser.
export function parseLocalMergeInventory({raw,baseSha,headSha}={}){
 if(typeof baseSha!=='string'||baseSha.length!==40||!SHA.test(baseSha)||
  typeof headSha!=='string'||headSha.length!==40||!SHA.test(headSha))
  throw Error('merge-inventory-commit-invalid');
 if(!(raw instanceof Uint8Array)||raw.byteLength>MAX_RAW_BYTES)throw Error('merge-inventory-invalid');
 let decoded;
 try{decoded=new TextDecoder('utf-8',{fatal:true}).decode(raw);}catch{throw Error('merge-inventory-invalid');}
 const fields=decoded.split('\0');
 if(fields.pop()!==''||fields.length%2!==0)throw Error('merge-inventory-invalid');
 const entries=[];
 for(let i=0;i<fields.length;i+=2){
  const header=HEADER.exec(fields[i]);
  if(!header)throw Error('merge-inventory-invalid');
  const [,oldMode,newMode,oldSha,newSha]=header;
  entries.push({path:fields[i+1],oldMode,newMode,oldSha,newSha});
 }
 return Object.freeze({...mergeChangeInventory(entries),source:'operator-supplied-git-diff',baseSha,headSha});
}
