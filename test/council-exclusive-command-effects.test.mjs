import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const load=name=>readFileSync(new URL('../.github/workflows/'+name,import.meta.url),'utf8');
const condition=(source,job)=>{
 const section=source.split('\n  '+job+':\n')[1];
 assert.ok(section,job);
 const expression=section.match(/^    if: >-\n((?:^      .*\n)+)/m)?.[1];
 assert.ok(expression,job+' condition');
 return expression;
};

function evaluate(condition,context){
 const raw=condition.trim(),pattern=/\s*(?:(\&\&|\|\||==|!=|[!(),>])|'([^']*)'|([A-Za-z0-9_.\[\]]+))/gy;
 const tokens=[];let end=0,m,i=0;
 while((m=pattern.exec(raw))){
  tokens.push(m[1]?['op',m[1]]:m[2]!==undefined?['string',m[2]]:['word',m[3]]);
  end=pattern.lastIndex;
 }
 assert.equal(end,raw.length,'unsupported workflow expression');
 const token=()=>tokens[i]?.[1];
 const take=op=>token()===op&&(i++,true);
 const need=op=>assert.ok(take(op),'expected '+op);
 const normal=x=>typeof x==='string'?x.toLowerCase():x;
 function primary(){
  if(take('!'))return !primary();
  if(take('(')){const v=or();need(')');return v;}
  const [type,word]=tokens[i++]??[];
  assert.ok(type);
  if(type==='string')return word;
  assert.equal(type,'word');
  if(word==='null')return null;
  if(/^\d+$/.test(word))return Number(word);
  if(word==='startsWith'){need('(');const a=or();need(',');const b=or();need(')');return String(normal(a??'')).startsWith(String(normal(b??'')));}
  const path=word.replace(/\[(\d+)\]/g,'.$1');
  assert.match(path,/^(?:github|inputs)\.[A-Za-z0-9_.]+$/);
  return path.split('.').reduce((node,key)=>node?.[key],context)??null;
 }
 function compare(){
  const a=primary();
  if(take('=='))return normal(a)===normal(primary());
  if(take('!='))return normal(a)!==normal(primary());
  if(take('>'))return Number(a)>Number(primary());
  return a;
 }
 function and(){let a=compare();while(take('&&')){const b=compare();a=Boolean(a&&b);}return a;}
 function or(){let a=and();while(take('||')){const b=and();a=Boolean(a||b);}return a;}
 const value=Boolean(or());
 assert.equal(i,tokens.length,'unconsumed workflow expression');
 return value;
}

const router=load('owner-comment-router.yml'),trusted=load('council-required-status.yml');
const advisory=condition(router,'council-command'),conversation=condition(router,'pr-conversation');
const gate=condition(trusted,'trusted-council-status');
const owner='michaeljwilliams0123';
const cases=[
 ['authorize','/council authorize 675 sha sha -- approved',['trusted-gate']],
 ['override','/council override 675 sha sha nonce -- scoped',['trusted-gate']],
 ['recheck','/council recheck',['trusted-gate']],
 ['review','/council review this',['advisory']],
 ['handoff','HANDOFF -> review',[]],
 ['ordinary','Please explain this change',['conversation']],
 ['issue','/council recheck',['advisory'],{plainIssue:true}],
 ['foreign','/council recheck',[],{foreign:true}],
 ['inline','Please explain this inline',['conversation'],{inline:true}]
];
for(const [name,body,expected,opts={}] of cases)test('sandbox effect routes '+name+' to exactly the intended lanes',t=>{
 const dir=mkdtempSync(join(tmpdir(),'ultron-router-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const login=opts.foreign?'other':owner;
 const context={github:{event_name:opts.inline?'pull_request_review_comment':'issue_comment',repository:owner+'/Ultron.MW',actor:login,actor_id:opts.foreign?'99':'308995719',
  event:{comment:{body,user:{login,id:opts.foreign?99:308995719}},
   issue:opts.inline?undefined:{pull_request:opts.plainIssue?null:{},state:'open'},
   pull_request:opts.inline?{number:675,state:'open'}:undefined}},inputs:{}};
 for(const [lane,expr] of [['advisory',advisory],['trusted-gate',gate],['conversation',conversation]]){
  if(evaluate(expr,context))writeFileSync(join(dir,lane),JSON.stringify({fixture:name,lane}),{flag:'wx'});
 }
 assert.deepEqual(readdirSync(dir).sort(),expected.slice().sort());
 for(const lane of expected)assert.deepEqual(JSON.parse(readFileSync(join(dir,lane),'utf8')),{fixture:name,lane});
});
