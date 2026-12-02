#!/usr/bin/env node
// Only a redacted local readback snapshot. No live writes or network access.
import {readFile,stat} from 'node:fs/promises';
import {analyzeProductionObservation} from '../src/production-gate-observation.mjs';
try{
 if(process.argv.length!==3)throw Error('usage');
 const path=process.argv[2];
 const info=await stat(path);
 if(!info.isFile()||info.size>65536)throw Error('input-size');
 const raw=await readFile(path,'utf8');
 if(Buffer.byteLength(raw)>65536)throw Error('input-size');
 const input=JSON.parse(raw);
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('invalid-input');
 const output=analyzeProductionObservation(input);
 process.stdout.write(JSON.stringify(output,null,2)+'\n');
}catch{
 console.error('Production observation unavailable: expected one redacted JSON snapshot (max 64 KiB).');
 process.exitCode=1;
}
