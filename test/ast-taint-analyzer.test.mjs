import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePayloadAST, TAINT_IR_VERSION } from '../src/security/ast_taint_analyzer.mjs';
const scan = code => analyzePayloadAST(code);
const sinks = code => scan(code).flows.map(flow => flow.sink);

test('clean code produces bounded no-known-flow rather than an authorization', () => {
  const result = scan("const command = 'fixed'; console.log(command);");
  assert.equal(result.schema, TAINT_IR_VERSION);
  assert.equal(result.status, 'no-known-flow');
  assert.equal(result.isSafe, true);
  assert.equal(result.coverage.scope, 'single-snippet');
});

test('flags direct evaluation and constructor sinks even with literal input', () => {
  assert.ok(sinks('eval("2 + 2")').includes('eval'));
  assert.ok(sinks('new Function("return 1")').includes('Function'));
  assert.ok(sinks("globalThis['eval']('1')").includes('globalThis.eval'));
  assert.ok(sinks('const execute = eval; execute("1")').includes('execute'));
});

test('propagates aliases from request bodies to imported shell command execution', () => {
  const result = scan("import {exec as run} from 'node:child_process';\nconst raw = req.body;\nconst cmd = raw.command;\nrun(cmd);");
  assert.equal(result.status, 'findings');
  assert.ok(result.flows.some(flow => flow.sink === 'run' && flow.sources.includes('req')));
  assert.ok(result.ir.edges.some(edge => edge.to === 'cmd'));
});

test('constant command execution is not a tainted flow', () => {
  const result = scan("import {exec} from 'node:child_process'; exec('echo fixed')");
  assert.equal(result.status, 'no-known-flow');
});

test('resolves namespace imports and CommonJS child_process calls', () => {
  assert.ok(sinks("import * as cp from 'node:child_process'; cp.execSync(req.body.cmd)").includes('cp.execSync'));
  assert.ok(sinks("const cp = require('child_process'); cp.exec(req.body.cmd)").includes('cp.exec'));
});

test('resolves destructured CommonJS child_process execution methods and aliases', () => {
  const cases = [
    ["const { exec } = require('child_process'); exec(req.body.cmd);", 'exec'],
    ["const { exec: run } = require('node:child_process'); run(req.body.cmd);", 'run'],
    ["const cp = require('child_process'); const { execSync: run } = cp; run(request.body.cmd);", 'run'],
    ["const cp = require('child_process'); const alias = cp; const { exec } = alias; exec(event.body.cmd);", 'exec'],
    ["const cp = require('node:child_process'); const { ['spawn']: launch } = cp; launch('tool', [event.body.arg]);", 'launch'],
    ["const { exec = fallback } = require('child_process'); exec(payload.cmd);", 'exec'],
    ["const { exec } = require('child_process'); const run = exec; run(payload.cmd);", 'run'],
  ];
  for (const [code, sink] of cases) {
    const result = scan(code);
    assert.equal(result.status, 'findings', code);
    assert.equal(result.isSafe, false, code);
    assert.ok(result.flows.some(flow => flow.sink === sink && flow.sources.length), code);
  }
});

test('tainted arguments to unresolved calls are unknown, not safe', () => {
  const result = scan('unmodeledCommand(req.body.cmd)');
  assert.equal(result.status, 'unknown');
  assert.equal(result.isSafe, false);
  assert.ok(result.unknowns.some(message => message.includes('Tainted data passed to unresolved call')));
});

test('benign non-execution CommonJS destructuring stays no-known-flow', () => {
  const result = scan("const { join } = require('path'); join('fixed', 'path');");
  assert.equal(result.status, 'no-known-flow');
  assert.equal(result.isSafe, true);
});

test('follows interprocedural returns and records a call graph', () => {
  const result = scan("function forward(value) { return value; }\nconst param = forward(request.query.value);\neval(param);");
  assert.ok(result.ir.callGraph.some(edge => edge.callee === 'forward'));
  assert.ok(result.flows.some(flow => flow.sink === 'eval' && flow.sources.includes('request')));
});

test('handles arrow functions, destructuring and unresolved dynamic dispatch conservatively', () => {
  const result = scan("const take = x => x;\nconst {cmd} = req.body;\nconst value = take(cmd);\nhandlers[req.body.action](value);");
  assert.equal(result.isSafe, false);
  assert.equal(result.status, 'unknown');
});

test('flags HTML assignment sinks including static computed properties', () => {
  assert.ok(sinks('element.innerHTML = userInput').includes('element.innerHTML'));
  assert.ok(sinks("element['outerHTML'] = req.body.html").includes('element.outerHTML'));
  assert.ok(sinks('frame.srcdoc = req.body.html').includes('frame.srcdoc'));
});

test('flags HTML writer and document.cookie access', () => {
  assert.ok(sinks("element.insertAdjacentHTML('beforeend', payload.html)").includes('element.insertAdjacentHTML'));
  assert.ok(sinks('document.write(req.body.markup)').includes('document.write'));
  assert.ok(sinks("const secret = document['cookie']").includes('document.cookie'));
});

test('preserves taint across the branches of a conditional', () => {
  const result = scan("import {exec} from 'node:child_process';\nlet value = 'fixed';\nif (event.ok) { value = event.body; } else { value = 'safe'; }\nexec(value);");
  assert.ok(result.flows.some(flow => flow.sink === 'exec' && flow.sources.includes('event')));
});

test('parses TypeScript assertions without executing the source', () => {
  const result = scan('const value: string = req.body.code as string; eval(value);');
  assert.ok(result.flows.some(flow => flow.sink === 'eval' && flow.sources.includes('req')));
});

test('parser failures are not safe verdicts', () => {
  for (const value of ['function (', 'x'.repeat(66000), null]) {
    const result = scan(value);
    assert.equal(result.status, 'parse-error');
    assert.equal(result.isSafe, false);
    assert.match(result.violations[0], /^AST Parsing Failure/);
  }
});

test('the analyzer never evaluates a payload', () => {
  globalThis.__taintCanary = 0;
  const result = scan('globalThis.__taintCanary += 1;');
  assert.equal(globalThis.__taintCanary, 0);
  assert.equal(result.status, 'no-known-flow');
  delete globalThis.__taintCanary;
});

test('flags direct eval even inside an unmodeled immediate closure', () => {
  const result = scan('(() => { eval(req.body.code); })();');
  assert.ok(result.flows.some(flow => flow.sink === 'eval'));
});

test('does not clear tainted computed function dispatch without arguments', () => {
  const result = scan('handlers[req.body.action]()');
  assert.equal(result.status, 'unknown');
  assert.equal(result.isSafe, false);
});

test('records nested caller-to-callee edges and propagated return taint', () => {
  const result = scan('function inner(value) { return value; } function outer(value) { return inner(value); } eval(outer(req.body.cmd));');
  assert.ok(result.ir.callGraph.some(edge => edge.caller === '<module>' && edge.callee === 'outer'));
  assert.ok(result.ir.callGraph.some(edge => edge.caller === 'outer' && edge.callee === 'inner'));
  assert.ok(result.flows.some(flow => flow.sink === 'eval' && flow.sources.includes('req')));
});

test('models a literal-array pure callback and carries its result taint', () => {
  assert.equal(scan('const values = [1,2].map(x => x+1);').status, 'no-known-flow');
  const result = scan("import {exec} from 'node:child_process'; const values = [req.body.cmd].map(x => x); exec(values[0]);");
  assert.equal(result.status, 'findings');
  assert.ok(result.flows.some(flow => flow.sink === 'exec' && flow.sources.includes('req')));
});

test('unknown callback invocation stays unknown but its captured command flow is examined', () => {
  assert.equal(scan('customInvoke(() => 1);').status, 'unknown');
  const result = scan("import {exec} from 'node:child_process'; const command = req.body.cmd; customInvoke(() => exec(command));");
  assert.equal(result.status, 'findings');
  assert.ok(result.flows.some(flow => flow.sink === 'exec' && flow.sources.includes('req')));
  assert.ok(result.unknowns.some(message => message.includes('Callback analysis incomplete')));
});

test('models DOM event listeners without discarding callback sink evidence', () => {
  const clean = scan("const button = document.getElementById('button'); button.addEventListener('click', event => { event.preventDefault(); });");
  assert.equal(clean.status, 'no-known-flow', JSON.stringify(clean.unknowns));
  const unsafe = scan("document.addEventListener('click', event => eval(event.target.value));");
  assert.equal(unsafe.status, 'findings');
  assert.ok(unsafe.flows.some(flow => flow.sink === 'eval' && flow.sources.includes('unknown-callback-input')));
  assert.equal(scan("customTarget.addEventListener('click', event => event.preventDefault());").status, 'unknown');
});

test('models identifiable Promise chains but leaves arbitrary thenables unknown', () => {
  const clean = scan("Promise.resolve(fetch('/api')).then(response => response.json()).then(data => data.ok).catch(() => false);");
  assert.equal(clean.status, 'no-known-flow', JSON.stringify(clean.unknowns));
  const unsafe = scan("Promise.resolve(req.body.code).then(value => eval(value));");
  assert.equal(unsafe.status, 'findings');
  assert.ok(unsafe.flows.some(flow => flow.sink === 'eval' && flow.sources.includes('req')));
  assert.equal(scan('customThenable.then(value => value+1);').status, 'unknown');
  assert.equal(scan('customResponse.json().then(value => value.ok);').status, 'unknown');
});

test('models lexically known collections and resolved local callback helpers', () => {
  const clean = scan(`const fields = ['name'];
const valid = object => fields.every(key => typeof object[key] === 'string');
const values = [...document.querySelectorAll('input')].map(item => item.value);
const bytes = Uint8Array.from('abc', value => value.charCodeAt(0));
const filtered = Array.isArray(payload.items) ? payload.items.filter(value => typeof value === 'string') : [];`);
  assert.equal(clean.status, 'no-known-flow', JSON.stringify(clean.unknowns));
  const unsafe = scan(`function register(handler) {
  button.addEventListener('click', handler);
}
register(event => eval(req.body.code));`);
  assert.equal(unsafe.status, 'findings');
  assert.ok(unsafe.flows.some(flow => flow.sink === 'eval' && flow.sources.includes('req')));
  assert.equal(scan('externalCollection.map(value => value+1);').status, 'unknown');
  assert.equal(scan('let values=[1]; values=externalCollection; values.map(value=>value+1);').status, 'unknown');
});

test('loop continue retains taint on the next iteration and does not clear labelled uncertainty', () => {
  assert.equal(scan('for (const x of [1,2]) { if (x) continue; console.log(x); }').status, 'no-known-flow');
  const result = scan("import {exec} from 'node:child_process'; let command='fixed'; for (const x of [1,2]) { exec(command); command=req.body.cmd; continue; }");
  assert.equal(result.status, 'findings');
  assert.ok(result.flows.some(flow => flow.sink === 'exec' && flow.sources.includes('req')));
  assert.equal(scan('outer: for (const x of [1,2]) { continue outer; }').status, 'unknown');
});

test('unmodeled callback parameter and tainted loop item still reach command sinks', () => {
  const callback = scan("import {exec} from 'node:child_process'; customInvoke(value => exec(value));");
  assert.equal(callback.status, 'findings');
  assert.ok(callback.flows.some(flow => flow.sources.includes('unknown-callback-input')));
  const loop = scan("import {exec} from 'node:child_process'; for (const value of req.body.items) { exec(value); }");
  assert.equal(loop.status, 'findings');
  assert.ok(loop.flows.some(flow => flow.sources.includes('req')));
  assert.equal(scan('external.map(x => x+1);').status,'unknown');
});

test('evaluation budget exhaustion returns uncertainty instead of throwing',()=>{
 const source='function f(){'+'0;'.repeat(50)+'}'+'f();'.repeat(500);
 const result=scan(source);
 assert.equal(result.status,'unknown');
 assert.ok(result.unknowns.some(message=>/budget exceeded/i.test(message)));
 assert.equal(result.isSafe,false);
});

test('for-of iterable side effects happen before the first iteration, not every convergence pass',()=>{
 const result=scan("import {exec} from 'node:child_process'; let command='fixed'; for(const value of (command='fixed',[1,2])) { exec(command); command=req.body.cmd; continue; }");
 assert.equal(result.status,'findings');
 assert.ok(result.flows.some(flow=>flow.sink==='exec'&&flow.sources.includes('req')));
});

test('do-while executes its body before a clearing test expression',()=>{
 const result=scan("import {exec} from 'node:child_process'; let command=req.body.cmd; do { exec(command); continue; } while ((command='fixed',false));");
 assert.equal(result.status,'findings');
 assert.ok(result.flows.some(flow=>flow.sink==='exec'&&flow.sources.includes('req')));
});

test('models literal-array pure some and every predicates without discarding taint',()=>{
 for(const method of ['some','every']){
  assert.equal(scan('const yes=[1,2].'+method+'(x => x>0);').status,'no-known-flow');
  const r=scan("import {exec} from 'node:child_process'; const yes=[req.body.value]."+method+"(x => x>0); exec(yes);");
  assert.equal(r.status,'findings');
  assert.ok(r.flows.some(f=>f.sink==='exec'&&f.sources.includes('req')));
  const captured=scan("import {exec} from 'node:child_process'; const yes=[1]."+method+"(x => x===req.body.value); exec(yes);");
  assert.equal(captured.status,'findings');
  assert.ok(captured.flows.some(f=>f.sources.includes('req')));
 }
});
test('unmodeled predicate dispatch and effectful callbacks retain uncertainty and findings',()=>{
 for(const source of [
  'external.some(x => x>0);',
  'const v=[1].every(async x => x>0);',
  'const v=[1].some(x => { return x>0; });'
 ]) assert.equal(scan(source).status,'unknown');
 assert.equal(scan('const v=[1,2].filter(x => x>1);').status,'no-known-flow');
 const r=scan("import {exec} from 'node:child_process'; [1].some(x => exec(req.body.command));");
 assert.equal(r.status,'findings');
 assert.ok(!r.unknowns.some(x=>x.includes('Callback analysis incomplete')));
});

test('models directly imported node:test top-level synchronous registration',()=>{
 for(const source of [
  "import test from 'node:test'; test('fixture',()=>{const a=1; return 1;});",
  "import {test as check} from 'node:test'; check('fixture',()=>{const a=1; return 1;});"
 ]) assert.equal(scan(source).status,'no-known-flow');
});
test('node:test model retains sinks and unknown context taint',()=>{
 const r=scan("import test from 'node:test'; import {exec} from 'node:child_process'; test('fixture',t=>exec(t.name));");
 assert.equal(r.status,'findings');
 assert.ok(r.flows.some(f=>f.sink==='exec'&&f.sources.includes('unknown-callback-input')));
 const captured=scan("import test from 'node:test'; import {exec} from 'node:child_process'; const cmd=req.body.cmd; test('fixture',()=>exec(cmd));");
 assert.equal(captured.status,'findings');
 assert.ok(captured.flows.some(f=>f.sink==='exec'&&f.sources.includes('req')));
});
test('test lookalikes, nested registration, async and closure writes remain unknown',()=>{
 for(const source of [
  "import test from 'other'; test('x',()=>1);",
  "import test from 'node:test'; test('x',()=>{const a=1; console.log(a);});",
  "import test from 'node:test'; function f(test){test('x',()=>1);}",
  "import test from 'node:test'; test('x',async()=>1);",
  "import test from 'node:test'; let x=0; test('x',()=>{x=1;});",
  "import test from 'node:test'; test('x',()=>customInvoke(()=>1));",
  "import test from 'node:test'; test('x',()=>{withUnknown(req.body.value);});"
 ]) assert.equal(scan(source).status,'unknown');
});

test('implicit coercion of unproven objects in collection callbacks remains unknown',()=>{
 for(const source of [
  'const obj={valueOf(){return req.body.value;}}; [obj].some(x=>x>0);',
  'const obj={valueOf(){return req.body.value;}}; [1].map(x=>x+obj);',
  'const obj={valueOf(){return req.body.value;}}; [obj].every(x=>+x>0);'
 ]) assert.notEqual(scan(source).status,'no-known-flow');
 assert.equal(scan('const ok=[1,2].some(x=>x>0);').status,'no-known-flow');
});
test('indirect effects and cross-registration mutable state remain unknown',()=>{
 for(const source of [
  "import test from 'node:test'; const state=[]; test('a',()=>state.push('fixed')); test('b',()=>console.log(state[0]));",
  "import test from 'node:test'; const state=[]; function mutate(){state.push('fixed');} test('a',()=>mutate()); test('b',()=>state[0]);"
 ]) assert.notEqual(scan(source).status,'no-known-flow');
});
test('unsupported callback return origins survive resolved local argument binding',()=>{
 for(const body of ['return cb();','return forwardAgain(cb);']){
  const r=scan("import {exec} from 'node:child_process'; function forwardAgain(cb){return cb();} function forward(cb){"+body+"} const cmd=forward(()=>req.body.command); exec(cmd);");
  assert.equal(r.status,'findings');
  assert.ok(r.flows.some(f=>f.sink==='exec'&&f.sources.includes('req')));
  assert.ok(r.unknowns.some(x=>x.includes('Callback analysis incomplete')));
 }
});

test('models default-exported object expressions and scans object methods without clearing sinks',()=>{
 const clean=scan("export default { name:'tool', inputSchema:{type:'object'}, async handler(args,ctx){ const v=args?.x; return {ok:true,v}; } };");
 assert.equal(clean.status,'no-known-flow');
 assert.equal(clean.unknowns.length,0);
 for(const source of [
  "import {exec} from 'node:child_process'; export default { handler(){ exec(req.body.cmd); } };",
  "export default { handler:()=>{ eval(req.body.code); } };",
  "import {exec} from 'node:child_process'; export default exec(req.body.cmd);",
  "export default ()=>{ eval(req.body.code); };",
  "export default function(){ eval(req.body.code); }"
 ]){
  const r=scan(source);
  assert.equal(r.status,'findings',source);
  assert.ok(r.flows.length>0,source);
 }
 assert.equal(scan("export default class Foo {}").status,'unknown');
});

test('erased TypeScript interfaces and aliases do not imply runtime uncertainty', () => {
  const code = 'export interface Env { name: string }\nexport type Key = string;\ninterface Local { key: Key }\ntype Alias = Local;\nconst fixed: Key = "x";';
  const result = scan(code);
  assert.equal(result.status, 'no-known-flow', JSON.stringify(result.unknowns));
  assert.equal(result.unknowns.length, 0);
});

test('erased types never hide runtime sinks or unsupported runtime constructs', () => {
  assert.equal(scan('interface Env { cmd: string }; type Cmd = string; eval(req.body.cmd as Cmd);').status, 'findings');
  const runtimeEnum = scan('enum E { A = 1 }');
  assert.equal(runtimeEnum.status, 'unknown');
  assert.ok(runtimeEnum.unknowns.some(x => x.includes('TSEnumDeclaration')));
  assert.equal(scan('type X = string; handlers[req.body.action](req.body.value);').status, 'unknown');
});
