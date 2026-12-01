import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyGitHubs } from '../src/git-hubs.mjs';

// Local verification remains the full suite. Hosted CI may use exactly two
// complementary native Node shards of the same discovered test inventory.
const args=process.argv.slice(2);
if(args.length>1||(args.length===1&&!/^--shard=[12]\/2$/.test(args[0])))throw Error('Expected no arguments, --shard=1/2 or --shard=2/2');
const shard=args.length?['--test-shard='+args[0].slice('--shard='.length)]:[];
const root=fileURLToPath(new URL('../',import.meta.url));
async function sourceFiles(directory){
  const entries=await readdir(resolve(root,directory),{withFileTypes:true});
  const files=[];
  for(const entry of entries){
    const path=directory+'/'+entry.name;
    if(entry.isDirectory())files.push(...await sourceFiles(path));
    else if(/\.(mjs|js)$/.test(entry.name))files.push(path);
  }
  return files.sort();
}
function run(args){
  const result=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit'});
  if(result.error)throw result.error;
  if(result.status!==0)process.exit(result.status||1);
}
for(const directory of ['src','docs','scripts','test']){
  for(const path of await sourceFiles(directory))run(['--check',path]);
}
const hubs=await verifyGitHubs(root);
console.log('Git-backed hubs verified:',hubs.accepted,hubs.indexSha256);
const tests=(await sourceFiles('test')).filter(path=>path.endsWith('.test.mjs'));
// The standalone secondary Admin proof tests live under scripts; include them in
// the required exact-head Verify job rather than relying on an optional npm script.
const requiredScriptTests=['scripts/verify-secondary-admin.test.mjs'];
run(['--test',...shard,...tests,...requiredScriptTests]);
