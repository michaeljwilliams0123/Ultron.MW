import { parse } from '@babel/parser';

// Advisory, bounded JS/TS analysis. This code only parses source; it never evaluates it.
export const TAINT_IR_VERSION = 'ultron.taint-ir.v1';
const MAX_BYTES = 64 * 1024;
const MAX_NODES = 8000;
const MAX_CALL_DEPTH = 12;
const MAX_IR_EDGES = 1000;
const MAX_LOOP_PASSES = 4;
const MAX_EVALUATION_STEPS = 40000;
const USER_INPUTS = new Set(['req', 'request', 'event', 'payload', 'params', 'input', 'userInput', 'message', 'webhook']);
const EXEC_METHODS = new Set(['exec', 'execSync', 'execFile', 'execFileSync', 'spawn', 'spawnSync']);
const NODE_FIELDS = new Set(['loc', 'start', 'end', 'leadingComments', 'innerComments', 'trailingComments', 'extra', 'tokens', 'comments', 'errors']);
const PROMISE_CHAIN_METHODS = new Set(['then','catch','finally']);
const PROMISE_STATIC_METHODS = new Set(['Promise.resolve','Promise.reject','Promise.all','Promise.allSettled','Promise.race','Promise.any','Promise.withResolvers','Promise.try']);
const PROMISE_RESULT_METHODS = new Set(['json','text','arrayBuffer','blob','formData']);
const COLLECTION_CALLBACK_METHODS = new Set(['map','filter','flatMap','some','every','find','findIndex','reduce','reduceRight','forEach']);
const ARRAY_FACTORY_METHODS = new Set(['Array.from','Array.of','Int8Array.from','Uint8Array.from','Uint8ClampedArray.from','Int16Array.from','Uint16Array.from','Int32Array.from','Uint32Array.from','Float16Array.from','Float32Array.from','Float64Array.from','BigInt64Array.from','BigUint64Array.from']);
const ARRAY_CONSTRUCTORS = new Set(['Array','Int8Array','Uint8Array','Uint8ClampedArray','Int16Array','Uint16Array','Int32Array','Uint32Array','Float16Array','Float32Array','Float64Array','BigInt64Array','BigUint64Array']);
const SAFE_PREDICATE_CALLS = new Set(['Array.isArray','Number.isFinite','Number.isInteger','Number.isNaN','Number.isSafeInteger']);
const FUNCTION_TYPES = new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression','ObjectMethod']);
const PRIMITIVE_LITERALS = new Set(['NumericLiteral','StringLiteral','BooleanLiteral','NullLiteral','BigIntLiteral']);
const DOM_ROOTS = new Set(['document','window']);
const DOM_FACTORY_METHODS = new Set(['getElementById','querySelector','createElement','createElementNS','getRootNode','closest']);

function property(node) {
  if (!node) return null;
  if (node.type === 'Identifier' && !node.computed) return node.name;
  if (node.type === 'StringLiteral' || node.type === 'Literal') return String(node.value);
  return null;
}
function memberName(node) {
  if (!node) return null;
  if (node.type === 'Identifier') return node.name;
  if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') return null;
  const object = memberName(node.object);
  const key = node.computed ? property(node.property) : node.property?.name;
  return object && key != null ? object + '.' + key : null;
}
function staticMember(node) {
  if (node?.type !== 'MemberExpression' && node?.type !== 'OptionalMemberExpression') return null;
  if (node.computed) {
    const key = property(node.property);
    return typeof key === 'string' ? key : null;
  }
  return node.property?.name || null;
}
function callbackFunction(node) {
  return node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression' ? node : null;
}
function collectionValue(node) {
  if (node?.type === 'ArrayExpression')
    return { known: true, primitiveItems: node.elements.every(item => !item || PRIMITIVE_LITERALS.has(item.type)) };
  if (node?.type === 'CallExpression' || node?.type === 'OptionalCallExpression') {
    const name = memberName(node.callee);
    if (ARRAY_FACTORY_METHODS.has(name)) return { known: true, primitiveItems: false };
  }
  if (node?.type === 'NewExpression' && ARRAY_CONSTRUCTORS.has(memberName(node.callee)))
    return { known: true, primitiveItems: false };
  return { known: false, primitiveItems: false };
}
function outerFunctionScope(scope, parents) {
  let node = parents.get(scope);
  while (node && node.type !== 'Program' && !FUNCTION_TYPES.has(node.type)) node = parents.get(node);
  return node?.type === 'Program' || FUNCTION_TYPES.has(node?.type) ? node : null;
}
function boundCollection(node, callScope, collectionBindings, parents) {
  if (node?.type !== 'Identifier') return null;
  let scope = callScope;
  while (scope) {
    const binding = collectionBindings.get(scope)?.get(node.name);
    if (binding) return binding;
    scope = outerFunctionScope(scope, parents);
  }
  return null;
}
function sameStaticMember(left, right) {
  const a = memberName(left), b = memberName(right);
  return a && b && a === b;
}
function arrayGuarded(node, call, parents) {
  let branch = call, parent = parents.get(branch);
  while (parent) {
    if (parent.type === 'ConditionalExpression' && branch === parent.consequent &&
      parent.test?.type === 'CallExpression' && memberName(parent.test.callee) === 'Array.isArray' &&
      parent.test.arguments?.length === 1 && sameStaticMember(parent.test.arguments[0], node))
      return true;
    if (FUNCTION_TYPES.has(parent.type) || parent.type === 'Program') break;
    branch = parent;
    parent = parents.get(parent);
  }
  return false;
}
function knownCollection(node, call, context) {
  const direct = collectionValue(node);
  if (direct.known) return direct;
  if (node?.type === 'Identifier') return boundCollection(node, context.nodeScopes.get(call), context.collectionBindings, context.parents);
  return arrayGuarded(node, call, context.parents) ? { known: true, primitiveItems: false } : null;
}
function boundFlag(node, callScope, bindings, parents) {
  if (node?.type !== 'Identifier') return false;
  let scope = callScope;
  while (scope) {
    if (bindings.get(scope)?.has(node.name)) return true;
    scope = outerFunctionScope(scope, parents);
  }
  return false;
}
function knownDomValue(node, scope, context, depth = 0) {
  if (!node || depth > MAX_CALL_DEPTH) return false;
  if (node.type === 'Identifier')
    return DOM_ROOTS.has(node.name) || boundFlag(node, scope, context.domBindings, context.parents);
  if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression')
    return knownDomValue(node.object, scope, context, depth + 1);
  if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') return false;
  const name = memberName(node.callee), method = staticMember(node.callee);
  if (DOM_FACTORY_METHODS.has(method) &&
    (name?.startsWith('document.') || knownDomValue(node.callee.object, scope, context, depth + 1)))
    return true;
  return node.callee?.type === 'Identifier' && context.functions.has(node.callee.name) &&
    context.domFunctions.has(context.functions.get(node.callee.name));
}
function functionReturnsDom(fn, context) {
  if (!fn || fn.async) return false;
  if (fn.body?.type !== 'BlockStatement') return knownDomValue(fn.body, fn, context);
  const returns = [];
  let visited = 0;
  function walk(node, root = false) {
    if (!node || typeof node !== 'object' || ++visited > 1000) return;
    if (Array.isArray(node)) { for (const child of node) walk(child, root); return; }
    if (!root && FUNCTION_TYPES.has(node.type)) return;
    if (node.type === 'ReturnStatement') { returns.push(node.argument); return; }
    for (const [field, value] of Object.entries(node))
      if (!NODE_FIELDS.has(field) && value && typeof value === 'object') walk(value);
  }
  walk(fn.body, true);
  return returns.length > 0 && returns.every(value => knownDomValue(value, fn, context));
}
function knownResponseValue(node, context, depth = 0) {
  if (!node || depth > MAX_CALL_DEPTH) return false;
  if (node.type === 'Identifier')
    return boundFlag(node, context.nodeScopes.get(node), context.responseBindings, context.parents);
  if (node.type === 'AwaitExpression' &&
    ['CallExpression','OptionalCallExpression'].includes(node.argument?.type))
    return memberName(node.argument.callee) === 'fetch';
  return false;
}
function knownPromiseValue(node, functions, context, depth = 0) {
  if (!node || depth > MAX_CALL_DEPTH) return false;
  if (node.type === 'NewExpression' && memberName(node.callee) === 'Promise') return true;
  if (node.type === 'Identifier')
    return boundFlag(node, context.nodeScopes.get(node), context.promiseBindings, context.parents);
  if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') return false;
  const name = memberName(node.callee);
  const method = staticMember(node.callee);
  if (name === 'fetch' || PROMISE_STATIC_METHODS.has(name)) return true;
  if (PROMISE_RESULT_METHODS.has(method) &&
    knownResponseValue(node.callee.object, context, depth + 1)) return true;
  if (node.callee?.type === 'Import') return true;
  if (node.callee?.type === 'Identifier' && functions.get(node.callee.name)?.async) return true;
  return PROMISE_CHAIN_METHODS.has(method) &&
    knownPromiseValue(node.callee.object, functions, context, depth + 1);
}
function forwardsEventCallback(fn, argumentIndex) {
  const param = fn?.params?.[argumentIndex];
  if (param?.type !== 'Identifier') return false;
  let found = false, visited = 0;
  function walk(node, root = false) {
    if (found || !node || typeof node !== 'object' || ++visited > 1000) return;
    if (Array.isArray(node)) { for (const child of node) walk(child, root); return; }
    if (!root && FUNCTION_TYPES.has(node.type)) return;
    if (['CallExpression','OptionalCallExpression'].includes(node.type) &&
      staticMember(node.callee) === 'addEventListener' &&
      node.arguments?.[1]?.type === 'Identifier' && node.arguments[1].name === param.name)
      { found = true; return; }
    for (const [field, value] of Object.entries(node))
      if (!NODE_FIELDS.has(field) && value && typeof value === 'object') walk(value);
  }
  walk(fn.body, true);
  return found;
}
function callbackInvocation(node, functions, context) {
  if (!['CallExpression','OptionalCallExpression'].includes(node?.type)) return null;
  const method = staticMember(node.callee);
  if (method === 'addEventListener' && callbackFunction(node.arguments?.[1]) &&
    (node.arguments[0]?.type === 'StringLiteral' || node.arguments[0]?.type === 'Literal') &&
    knownDomValue(node.callee.object, context.nodeScopes.get(node), context))
    return {kind:'event'};
  if (PROMISE_CHAIN_METHODS.has(method) && knownPromiseValue(node.callee.object, functions, context) &&
    node.arguments?.some(callbackFunction))
    return {kind:'promise'};
  const callbacks = (node.arguments || []).map(callbackFunction).filter(Boolean);
  if (COLLECTION_CALLBACK_METHODS.has(method) && callbacks.length &&
    callbacks.every(fn => !fn.async && fn.body?.type !== 'BlockStatement')) {
    const collection = knownCollection(node.callee.object, node, context);
    if (collection) return {kind:'collection', primitiveItems:collection.primitiveItems};
  }
  if (ARRAY_FACTORY_METHODS.has(memberName(node.callee)) && callbacks.length &&
    callbacks.every(fn => !fn.async && fn.body?.type !== 'BlockStatement'))
    return {kind:'collection', primitiveItems:false};
  if (node.callee?.type === 'Identifier' && functions.has(node.callee.name)) {
    const indexes = (node.arguments || []).map((arg, index) => callbackFunction(arg) ? index : -1).filter(index => index >= 0);
    if (indexes.length && indexes.every(index => forwardsEventCallback(functions.get(node.callee.name), index)))
      return {kind:'local'};
  }
  return null;
}
const union = (...values) => new Set(values.flatMap(x => [...(x || [])]));
const clone = env => new Map([...env].map(([k, v]) => [k, new Set(v)]));
function bind(pattern, origins, env, edges, line) {
  if (!pattern) return;
  if (pattern.type === 'Identifier') {
    env.set(pattern.name, new Set(origins));
    if (origins.size && edges.length < MAX_IR_EDGES)
      for (const source of origins) edges.push({ from: source, to: pattern.name, line });
  } else if (pattern.type === 'AssignmentPattern') bind(pattern.left, origins, env, edges, line);
  else if (pattern.type === 'RestElement') bind(pattern.argument, origins, env, edges, line);
  else if (pattern.type === 'ObjectPattern') {
    for (const p of pattern.properties) bind(p.value || p.argument, origins, env, edges, line);
  } else if (pattern.type === 'ArrayPattern') {
    for (const p of pattern.elements) bind(p, origins, env, edges, line);
  }
}
function sameEnv(a, b) {
  if (a.size !== b.size) return false;
  for (const [key, values] of a) {
    const other = b.get(key);
    if (!other || values.size !== other.size || [...values].some(value => !other.has(value))) return false;
  }
  return true;
}
// Only expression-bodied callbacks with a deliberately small, side-effect-free AST
// are modeled as literal-array map/predicate operations. Everything else retains uncertainty.
function pureCallbackExpression(node) {
  if (!node) return false;
  switch (node.type) {
    case 'Identifier': case 'NumericLiteral': case 'StringLiteral':
    case 'BooleanLiteral': case 'NullLiteral': return true;
    case 'BinaryExpression': return ['+','-','*','/','%','**','===','!==','<','>','<=','>='].includes(node.operator) && pureCallbackExpression(node.left) && pureCallbackExpression(node.right);
    case 'LogicalExpression': return pureCallbackExpression(node.left) && pureCallbackExpression(node.right);
    case 'ConditionalExpression': return pureCallbackExpression(node.test) && pureCallbackExpression(node.consequent) && pureCallbackExpression(node.alternate);
    case 'UnaryExpression': return ['!','+','-','~','typeof','void'].includes(node.operator) && pureCallbackExpression(node.argument);
    default: return false;
  }
}
// JavaScript coercion may invoke user-defined code. Only known primitive
// operands can support a no-known-flow result for coercive operators.
function provenPrimitive(node, primitiveNames) {
  if (!node) return false;
  if (PRIMITIVE_LITERALS.has(node.type)) return true;
  if (node.type === 'Identifier') return primitiveNames.has(node.name);
  if (node.type === 'UnaryExpression') return ['!','typeof','void','+','-','~'].includes(node.operator);
  if (node.type === 'BinaryExpression') return true;
  if (node.type === 'LogicalExpression') return provenPrimitive(node.left, primitiveNames) && provenPrimitive(node.right, primitiveNames);
  if (node.type === 'ConditionalExpression') return provenPrimitive(node.consequent, primitiveNames) && provenPrimitive(node.alternate, primitiveNames);
  return false;
}
function unprovenCoercion(node, primitiveNames) {
  if (!node) return false;
  if (node.type === 'BinaryExpression') {
    if (!['===','!=='].includes(node.operator) &&
        (!provenPrimitive(node.left, primitiveNames) || !provenPrimitive(node.right, primitiveNames))) return true;
    return unprovenCoercion(node.left, primitiveNames) || unprovenCoercion(node.right, primitiveNames);
  }
  if (node.type === 'UnaryExpression') {
    return (['+','-','~'].includes(node.operator) && !provenPrimitive(node.argument, primitiveNames)) ||
      unprovenCoercion(node.argument, primitiveNames);
  }
  if (node.type === 'LogicalExpression') return unprovenCoercion(node.left, primitiveNames) || unprovenCoercion(node.right, primitiveNames);
  if (node.type === 'ConditionalExpression') return unprovenCoercion(node.test, primitiveNames) || unprovenCoercion(node.consequent, primitiveNames) || unprovenCoercion(node.alternate, primitiveNames);
  return false;
}
function literalArrayCallback(node) {
  const callee = node.callee, fn = node.arguments?.[0];
  return node.type === 'CallExpression' && callee?.type === 'MemberExpression' &&
    !callee.computed && ['map','some','every'].includes(callee.property?.name) && callee.object?.type === 'ArrayExpression' &&
    node.arguments.length === 1 && fn?.type === 'ArrowFunctionExpression' && !fn.async &&
    fn.params.length <= 3 && fn.params.every(p => p.type === 'Identifier') && pureCallbackExpression(fn.body);
}
// Only direct, synchronous node:test registrations at the end of a module.
// No aliases derived at runtime, nested registrations, deferred mutable
// bindings or options/hooks. This models registration, not test correctness.
function directTestRegistrations(program) {
  const names = new Set(), registrations = new Map();
  for (const stmt of program.body) {
    if (stmt.type !== 'ImportDeclaration' || stmt.source?.value !== 'node:test' || stmt.importKind === 'type') continue;
    for (const spec of stmt.specifiers) {
      if (spec.importKind !== 'type' && (spec.type === 'ImportDefaultSpecifier' ||
        (spec.type === 'ImportSpecifier' && spec.imported?.name === 'test')))
        names.add(spec.local.name);
    }
  }
  let registered = false;
  for (const stmt of program.body) {
    const call = stmt.type === 'ExpressionStatement' ? stmt.expression : null;
    const cb = call?.arguments?.[1];
    if (call?.type === 'CallExpression' && call.callee?.type === 'Identifier' &&
      names.has(call.callee.name) && call.arguments.length === 2 &&
      call.arguments[0]?.type === 'StringLiteral' && cb?.type === 'ArrowFunctionExpression' &&
      !cb.async && cb.params.length <= 1 && cb.params.every(p => p.type === 'Identifier')) {
      registrations.set(call, cb);
      registered = true;
    } else if (registered || !['ImportDeclaration','FunctionDeclaration','VariableDeclaration'].includes(stmt.type) ||
      (stmt.type === 'VariableDeclaration' && stmt.kind !== 'const')) return new Map();
  }
  return registrations;
}
// Keep the model inside the evaluator's bounded syntax; unknown nested calls
// retain their own diagnostics. Closure writes remain unmodeled.
const TEST_SYNTAX = new Set([
  'ArrowFunctionExpression','Identifier','StringLiteral','NumericLiteral','BooleanLiteral','NullLiteral','RegExpLiteral',
  'BlockStatement','ExpressionStatement','VariableDeclaration','VariableDeclarator','ReturnStatement','ThrowStatement',
  'IfStatement','ArrayExpression','ObjectExpression','ObjectProperty',
  'BinaryExpression','LogicalExpression','ConditionalExpression','UnaryExpression'
]);
function mergeEnv(target, a, b) {
  for (const key of new Set([...a.keys(), ...b.keys()])) target.set(key, union(a.get(key), b.get(key)));
}

export function analyzePayloadAST(codeSnippet) {
  const violations = [];
  const flows = [];
  const edges = [];
  const callGraph = [];
  const activeCalls = [];
  const unknowns = [];
  const reported = new Set();
  const functions = new Map();
  const lexicalSinks = [];
  const callbacks = [];
  const imports = new Map();
  const moduleNames = new Set(['child_process']);
  let nodes = 0;
  let evaluationSteps = 0;

  function result(status) {
    return {
      schema: TAINT_IR_VERSION,
      isSafe: status === 'no-known-flow', // Not a certification of safety.
      status,
      violations,
      flows,
      ir: { edges, callGraph },
      unknowns,
      coverage: { parsed: status !== 'parse-error', visitedNodes: nodes, language: 'javascript-typescript', scope: 'single-snippet' },
    };
  }
  if (typeof codeSnippet !== 'string' || Buffer.byteLength(codeSnippet, 'utf8') > MAX_BYTES) {
    violations.push('AST Parsing Failure: non-string or oversized input');
    return result('parse-error');
  }
  let ast;
  try {
    ast = parse(codeSnippet, { sourceType: 'unambiguous', plugins: ['typescript', 'jsx'], errorRecovery: false });
  } catch (error) {
    violations.push('AST Parsing Failure: ' + (error instanceof Error ? error.message.slice(0, 200) : 'invalid syntax'));
    return result('parse-error');
  }
  const unknown = msg => { if (!unknowns.includes(msg)) unknowns.push(msg); };
  try {
    const modeledTests = directTestRegistrations(ast.program);
    const testRoots = new Map();
    for (const [call, cb] of modeledTests) testRoots.set(cb, call);
    const parents = new WeakMap();
    const nodeScopes = new WeakMap();
    const collectionBindings = new Map();
    const domBindings = new Map();
    const promiseBindings = new Map();
    const responseBindings = new Map();
    const variableInitializers = [];
    let explicitWrites = false;
    function visit(node, fn, testCall = null, scope = ast.program, parent = null) {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { for (const child of node) visit(child, fn, testCall, scope, parent); return; }
      if (typeof node.type !== 'string') return;
      if (++nodes > MAX_NODES) throw new Error('AST node budget exceeded');
      parents.set(node, parent);
      nodeScopes.set(node, scope);
      testCall = testRoots.get(node) || testCall;
      if (node.type === 'AssignmentExpression' || node.type === 'UpdateExpression' ||
        (node.type === 'UnaryExpression' && node.operator === 'delete')) explicitWrites = true;
      if (testCall && (!TEST_SYNTAX.has(node.type) ||
        (node.type === 'ArrowFunctionExpression' && node !== modeledTests.get(testCall)) ||
        (node.type === 'VariableDeclaration' && node.kind !== 'const') ||
        (node.type === 'VariableDeclarator' && node.id?.type !== 'Identifier') ||
        (node.type === 'ObjectProperty' && node.computed) ||
        unprovenCoercion(node, new Set()) ||
        (node.type === 'ReturnStatement' && node.argument && !provenPrimitive(node.argument, new Set())) ||
        (node === modeledTests.get(testCall) && node.body?.type !== 'BlockStatement' && !provenPrimitive(node.body, new Set())))) modeledTests.delete(testCall);
      fn(node, scope);
      const childScope = FUNCTION_TYPES.has(node.type) ? node : scope;
      for (const [field, value] of Object.entries(node)) {
        if (!NODE_FIELDS.has(field) && value && typeof value === 'object') visit(value, fn, testCall, childScope, node);
      }
    }
    visit(ast.program, (node, scope) => {
      if (['CallExpression', 'NewExpression', 'OptionalCallExpression'].includes(node.type)) {
        if (['eval', 'Function', 'globalThis.eval', 'globalThis.Function', 'window.eval', 'window.Function'].includes(memberName(node.callee)))
          lexicalSinks.push({ sink: memberName(node.callee), node });
        if (!literalArrayCallback(node) && node.arguments?.some(arg => ['ArrowFunctionExpression', 'FunctionExpression'].includes(arg?.type)))
          callbacks.push(node);
      }
      if (['MemberExpression', 'OptionalMemberExpression'].includes(node.type) &&
        ['document.cookie', 'window.document.cookie'].includes(memberName(node)))
        lexicalSinks.push({ sink: 'document.cookie', node });
      if (node.type === 'FunctionDeclaration' && node.id?.name) functions.set(node.id.name, node);
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
        ['ArrowFunctionExpression', 'FunctionExpression'].includes(node.init?.type)) functions.set(node.id.name, node.init);
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
        parents.get(node)?.type === 'VariableDeclaration' && parents.get(node).kind === 'const') {
        variableInitializers.push({id:node.id.name,init:node.init,scope});
        const collection = collectionValue(node.init);
        if (collection.known) {
          if (!collectionBindings.has(scope)) collectionBindings.set(scope, new Map());
          collectionBindings.get(scope).set(node.id.name, collection);
        }
      }
      if (node.type === 'ImportDeclaration' && ['child_process', 'node:child_process'].includes(node.source?.value)) {
        for (const spec of node.specifiers) {
          if (spec.type === 'ImportSpecifier') imports.set(spec.local.name, spec.imported.name || spec.imported.value);
          else if (spec.local?.name) moduleNames.add(spec.local.name);
        }
      }
    });
    const domFunctions = new Set();
    const callbackContext = {
      collectionBindings,domBindings,domFunctions,functions,nodeScopes,parents,
      promiseBindings,responseBindings
    };
    for (let pass = 0; pass < MAX_CALL_DEPTH; pass++) {
      let changed = false;
      for (const entry of variableInitializers) {
        if (!domBindings.get(entry.scope)?.has(entry.id) && knownDomValue(entry.init, entry.scope, callbackContext)) {
          if (!domBindings.has(entry.scope)) domBindings.set(entry.scope, new Map());
          domBindings.get(entry.scope).set(entry.id, true);
          changed = true;
        }
      }
      for (const fn of functions.values()) {
        if (!domFunctions.has(fn) && functionReturnsDom(fn, callbackContext)) {
          domFunctions.add(fn);
          changed = true;
        }
      }
      for (const entry of variableInitializers) {
        if (entry.init?.type === 'AwaitExpression' &&
          memberName(entry.init.argument?.callee) === 'fetch' &&
          !responseBindings.get(entry.scope)?.has(entry.id)) {
          if (!responseBindings.has(entry.scope)) responseBindings.set(entry.scope, new Map());
          responseBindings.get(entry.scope).set(entry.id, true);
          changed = true;
        } else if (!promiseBindings.get(entry.scope)?.has(entry.id) &&
          knownPromiseValue(entry.init, functions, callbackContext)) {
          if (!promiseBindings.has(entry.scope)) promiseBindings.set(entry.scope, new Map());
          promiseBindings.get(entry.scope).set(entry.id, true);
          changed = true;
        }
      }
      if (!changed) break;
    }
    const mark = (sink, node, origins, unconditional = false) => {
      if (!unconditional && !origins.size) return;
      const line = node.loc?.start?.line || 1;
      const key = sink + ':' + node.start;
      if (reported.has(key)) return;
      reported.add(key);
      const sourceList = [...origins].sort();
      violations.push((unconditional ? 'Dangerous execution sink' : 'Tainted data reaches sink') + ': ' + sink + ' at line ' + line);
      flows.push({ sink, line, sources: sourceList, kind: unconditional ? 'unconditional-sink' : 'taint-flow' });
      for (const source of sourceList) {
        if (edges.length < MAX_IR_EDGES) edges.push({ from: source, to: sink, line });
      }
    };
    if (explicitWrites) modeledTests.clear();
    const callbackModels = new Map();
    for (const call of callbacks) {
      const model = callbackInvocation(call, functions, callbackContext);
      if (model) callbackModels.set(call, model);
    }
    const incompleteCallbacks = callbacks.filter(call => !modeledTests.has(call) && !callbackModels.has(call)).map(call => call.loc?.start?.line || 1);
    if (incompleteCallbacks.length) unknown('Callback analysis incomplete at lines ' + [...new Set(incompleteCallbacks)].join(','));
    const isExec = name => EXEC_METHODS.has(imports.get(name)) ||
      [...moduleNames].some(mod => name?.startsWith(mod + '.') && EXEC_METHODS.has(name.slice(mod.length + 1))) ||
      /^require\(['"](?:node:)?child_process['"]\)\.(?:exec|execSync|spawn|spawnSync|execFile|execFileSync)$/.test(name || '');
    const isGlobalEval = name => ['eval', 'Function', 'globalThis.eval', 'globalThis.Function', 'window.eval', 'window.Function'].includes(name);
    const registerDestructuredImports = (pattern, sourceIsChildProcess) => {
      if (!sourceIsChildProcess || pattern?.type !== 'ObjectPattern') return;
      for (const spec of pattern.properties) {
        if (spec.type !== 'ObjectProperty') continue;
        const imported = spec.computed ? property(spec.key) : spec.key?.name ?? spec.key?.value;
        const binding = spec.value?.type === 'AssignmentPattern' ? spec.value.left : spec.value;
        if (EXEC_METHODS.has(imported) && binding?.type === 'Identifier')
          imports.set(binding.name, imported);
      }
    };

    function evaluate(node, env, depth = 0) {
      if (!node || typeof node !== 'object') return new Set();
      if (++evaluationSteps > MAX_EVALUATION_STEPS) throw Error('Evaluation budget exceeded');
      if (depth > MAX_CALL_DEPTH * 3) { unknown('Expression depth exceeded'); return new Set(); }
      const next = x => evaluate(x, env, depth + 1);
      switch (node.type) {
        case 'Identifier': return env.has(node.name) ? new Set(env.get(node.name)) :
          USER_INPUTS.has(node.name) ? new Set([node.name]) : new Set();
        case 'MemberExpression':
        case 'OptionalMemberExpression': {
          const name = memberName(node);
          if (name === 'document.cookie' || name === 'window.document.cookie') {
            mark('document.cookie', node, new Set(['document.cookie']), true);
            return new Set(['document.cookie']);
          }
          if (/^(?:process\.env|import\.meta\.env|window\.location|document\.location)(?:\.|$)/.test(name || ''))
            return new Set([name]);
          if (node.computed && !property(node.property)) {
            const key = next(node.property);
            if (key.size) unknown('Dynamic property access at line ' + (node.loc?.start?.line || 1));
            return union(next(node.object), key);
          }
          return next(node.object);
        }
        case 'CallExpression':
        case 'OptionalCallExpression':
        case 'NewExpression': {
          const name = memberName(node.callee);
          const args = (node.arguments || []).map(a => next(a));
          const all = union(...args);
          const callbackModel = callbackModels.get(node);
          if (callbackModel && callbackModel.kind !== 'local') {
            const receiver = node.callee?.object ? next(node.callee.object) : new Set();
            const callbackInput = callbackModel.kind === 'collection' && callbackModel.primitiveItems ?
              union(receiver, all) : union(receiver, all, new Set(['unknown-callback-input']));
            const results = [];
            const indexes = callbackModel.kind === 'event' ? [1] :
              (node.arguments || []).map((arg, index) => callbackFunction(arg) ? index : -1).filter(index => index >= 0);
            for (const index of indexes) {
              const cb = node.arguments[index];
              const params = (cb.params || []).map(() => new Set(callbackInput));
              results.push(executeFunction(cb, params, env, depth + 1, '<' + callbackModel.kind + '-callback>'));
            }
            return ['promise','collection'].includes(callbackModel.kind) ? union(receiver, ...results) : new Set();
          }
          if (modeledTests.has(node)) {
            const cb = modeledTests.get(node);
            // Inspect the entire body with conservative context taint; no real execution.
            return union(all, executeFunction(cb, cb.params.map(() => new Set(['unknown-callback-input'])), env, depth + 1, '<node-test>'));
          }
          if (literalArrayCallback(node)) {
            const receiver = next(node.callee.object);
            const cb = node.arguments[0], primitiveNames = new Set();
            if (cb.params[0] && node.callee.object.elements.every(e => e && PRIMITIVE_LITERALS.has(e.type))) primitiveNames.add(cb.params[0].name);
            if (cb.params[1]) primitiveNames.add(cb.params[1].name);
            if (unprovenCoercion(cb.body, primitiveNames))
              unknown('Callback analysis incomplete: implicit coercion at line ' + (node.loc?.start?.line || 1));
            const value = executeFunction(cb, [receiver, new Set(), receiver], env, depth + 1, '<literal-array-callback>');
            // Conservatively preserve input and callback-result taint.
            return union(receiver, value);
          }
          // Inspect unsupported callback bodies as well as retaining the lexical
          // coverage warning. Unknown callers may supply untrusted values.
          for (const [index, arg] of (node.arguments || []).entries()) {
            if (!['ArrowFunctionExpression', 'FunctionExpression'].includes(arg?.type)) continue;
            const origins = union(all, new Set(['unknown-callback-input']));
            const callbackResult = executeFunction(arg, (arg.params || []).map(() => origins), env, depth + 1, '<unknown-callback>');
            // An unresolved caller can return its callback's result. Preserve
            // possible origins without removing the existing uncertainty.
            for (const source of callbackResult) {
              all.add(source);
              args[index].add(source);
            }
          }
          // A tainted callable parameter may return its carried origins even
          // when the target cannot be resolved. Retain the unresolved diagnostic.
          if (node.callee?.type === 'Identifier' && !functions.has(name) && !imports.has(name) && !isGlobalEval(name))
            for (const source of env.get(name) || []) all.add(source);
          if (isGlobalEval(name) || imports.get(name) === 'eval') mark(name || 'eval', node, all, true);
          if (isExec(name)) mark(name, node, all);
          if (SAFE_PREDICATE_CALLS.has(name)) return new Set();
          if (name === 'setTimeout' || name === 'setInterval') mark(name, node, args[0] || new Set());
          if (name?.endsWith('.insertAdjacentHTML')) mark(name, node, args[1] || new Set());
          if (['document.write', 'document.writeln'].includes(name)) mark(name, node, all);
          if (name && functions.has(name)) {
            if (depth > MAX_CALL_DEPTH) { unknown('Call depth exceeded for ' + name); return all; }
            if (callGraph.length < MAX_IR_EDGES) callGraph.push({ caller: activeCalls.at(-1) || '<module>', callee: name, line: node.loc?.start?.line || 1 });
            return executeFunction(functions.get(name), args, env, depth + 1, name);
          }
          if (node.callee?.type === 'Identifier' && env.has('$sink:' + name)) {
            mark(name, node, all, true);
          }
          if (all.size && name && !isExec(name) && !isGlobalEval(name) &&
            imports.get(name) !== 'eval' && !functions.has(name) &&
            !(node.callee?.type === 'Identifier' && env.has('$sink:' + name)))
            unknown('Tainted data passed to unresolved call ' + name + ' at line ' + (node.loc?.start?.line || 1));
          if (!name && union(all, next(node.callee)).size) unknown('Unresolved dynamic call at line ' + (node.loc?.start?.line || 1));
          // Unknown function results may preserve taint; absence of a finding is not a policy approval.
          return all;
        }
        case 'AssignmentExpression': {
          const value = next(node.right);
          if (node.left.type === 'Identifier') bind(node.left, value, env, edges, node.loc?.start?.line || 1);
          else {
            const name = memberName(node.left);
            if (name?.endsWith('.innerHTML') || name?.endsWith('.outerHTML') || name?.endsWith('.srcdoc')) mark(name, node, value);
            if (name === 'document.cookie') mark(name, node, value, true);
            next(node.left.object);
          }
          return value;
        }
        case 'TemplateLiteral': return union(...node.expressions.map(next));
        case 'BinaryExpression': case 'LogicalExpression': return union(next(node.left), next(node.right));
        case 'ConditionalExpression': return union(next(node.test), next(node.consequent), next(node.alternate));
        case 'ArrayExpression': return union(...node.elements.map(next));
        case 'ObjectExpression': return union(...node.properties.map(p => {
          if (p?.type === 'ObjectMethod') {
            if (p.computed) next(p.key);
            return executeFunction(p, [], env, depth + 1, property(p.key) || '<method>');
          }
          if (p?.computed) next(p.key);
          const val = p?.value || p?.argument;
          if (['ArrowFunctionExpression', 'FunctionExpression'].includes(val?.type)) {
            return executeFunction(val, [], env, depth + 1, property(p?.key) || '<method>');
          }
          return next(val);
        }));
        case 'SequenceExpression': return union(...node.expressions.map(next));
        case 'UnaryExpression': case 'AwaitExpression': case 'YieldExpression':
        case 'SpreadElement': case 'TSAsExpression': case 'TSTypeAssertion':
        case 'TSNonNullExpression': case 'ParenthesizedExpression': return next(node.argument || node.expression);
        case 'TaggedTemplateExpression': return next(node.quasi);
        case 'UpdateExpression': return next(node.argument);
        default: return new Set();
      }
    }
    function executeFunction(fn, args, closureEnv, depth, name = '<anonymous>') {
      if (depth > MAX_CALL_DEPTH) { unknown('Interprocedural call budget exceeded'); return union(...args); }
      activeCalls.push(name);
      try {
      const scope = clone(closureEnv);
      (fn.params || []).forEach((p, i) => bind(p, args[i] || new Set(), scope, edges, fn.loc?.start?.line || 1));
      const returns = [];
      const body = fn.body?.type === 'BlockStatement' ? fn.body.body : null;
      if (body) runStatements(body, scope, returns, depth);
      else returns.push(evaluate(fn.body, scope, depth));
      return union(...returns);
      } finally { activeCalls.pop(); }
    }
    function runStatements(statements, env, returns, depth = 0, loopContinues = null) {
      for (const stmt of statements || []) {
        if (!stmt) continue;
        if (++evaluationSteps > MAX_EVALUATION_STEPS) throw Error('Evaluation budget exceeded');
        const line = stmt.loc?.start?.line || 1;
        switch (stmt.type) {
          case 'BlockStatement': runStatements(stmt.body, env, returns, depth, loopContinues); break;
          case 'ContinueStatement':
            if (stmt.label || !loopContinues) unknown('Unsupported statement ContinueStatement at line ' + line);
            else { loopContinues.push(clone(env)); return; }
            break;
          case 'VariableDeclaration':
            for (const decl of stmt.declarations) {
              const requiredModule = decl.init?.type === 'CallExpression' && decl.init.callee?.name === 'require'
                ? decl.init.arguments?.[0]?.value
                : null;
              const isChildProcessRequire = ['child_process', 'node:child_process'].includes(requiredModule);
              if (decl.id?.type === 'Identifier' && isChildProcessRequire)
                moduleNames.add(decl.id.name);
              else if (decl.id?.type === 'Identifier' && decl.init?.type === 'Identifier' && moduleNames.has(decl.init.name))
                moduleNames.add(decl.id.name);
              const sourceIsChildProcess = isChildProcessRequire ||
                (decl.init?.type === 'Identifier' && moduleNames.has(decl.init.name));
              registerDestructuredImports(decl.id, sourceIsChildProcess);
              const value = evaluate(decl.init, env, depth);
              bind(decl.id, value, env, edges, line);
              const assigned = decl.id?.name;
              const sinkAlias = memberName(decl.init);
              if (assigned && decl.init?.type === 'Identifier' && imports.has(decl.init.name))
                imports.set(assigned, imports.get(decl.init.name));
              if (assigned && (isGlobalEval(sinkAlias) || isExec(sinkAlias))) env.set('$sink:' + assigned, new Set([sinkAlias]));
            }
            break;
          case 'ExpressionStatement': evaluate(stmt.expression, env, depth); break;
          case 'ReturnStatement': returns.push(evaluate(stmt.argument, env, depth)); break;
          case 'ThrowStatement': evaluate(stmt.argument, env, depth); break;
          case 'IfStatement': {
            evaluate(stmt.test, env, depth);
            const left = clone(env), right = clone(env);
            runStatements(stmt.consequent.type === 'BlockStatement' ? stmt.consequent.body : [stmt.consequent], left, returns, depth, loopContinues);
            if (stmt.alternate) runStatements(stmt.alternate.type === 'BlockStatement' ? stmt.alternate.body : [stmt.alternate], right, returns, depth, loopContinues);
            mergeEnv(env, left, right); break;
          }
          case 'ForStatement': case 'WhileStatement': case 'DoWhileStatement':
          case 'ForOfStatement': case 'ForInStatement': {
            const prior = clone(env), entry = clone(env);
            if (stmt.init?.type === 'VariableDeclaration') runStatements([stmt.init], entry, returns, depth);
            else evaluate(stmt.init, entry, depth);
            const iterating = stmt.type === 'ForOfStatement' || stmt.type === 'ForInStatement';
            const iterableOrigins = iterating ? evaluate(stmt.right, entry, depth) : null;
            let state = entry, stable = false;
            for (let pass = 0; pass < MAX_LOOP_PASSES; pass++) {
              const loop = clone(state), continues = [];
              if (iterating) {
                const origins = iterableOrigins;
                if (stmt.left?.type === 'VariableDeclaration') {
                  for (const decl of stmt.left.declarations) bind(decl.id, origins, loop, edges, line);
                } else if (stmt.left?.type === 'Identifier' || stmt.left?.type === 'ObjectPattern' || stmt.left?.type === 'ArrayPattern') bind(stmt.left, origins, loop, edges, line);
                else unknown('Unsupported loop binding at line ' + line);
              } else if (stmt.type !== 'DoWhileStatement') evaluate(stmt.test, loop, depth);
              runStatements(stmt.body?.type === 'BlockStatement' ? stmt.body.body : [stmt.body], loop, returns, depth, continues);
              for (const skipped of continues) mergeEnv(loop, loop, skipped);
              if (stmt.type === 'DoWhileStatement') evaluate(stmt.test, loop, depth);
              evaluate(stmt.update, loop, depth);
              const joined = clone(state);
              mergeEnv(joined, state, loop);
              if (sameEnv(joined, state)) { stable = true; state = joined; break; }
              state = joined;
            }
            if (!stable) unknown('Loop analysis budget exceeded at line ' + line);
            mergeEnv(env, prior, state); break;
          }
          case 'TryStatement': {
            const attempted = clone(env), caught = clone(env);
            runStatements(stmt.block?.body, attempted, returns, depth, loopContinues);
            runStatements(stmt.handler?.body?.body, caught, returns, depth, loopContinues);
            mergeEnv(env, attempted, caught);
            if (stmt.finalizer) {
              // A finally block can alter a pending continue; do not certify that
              // complex control flow with the bounded loop model.
              if (loopContinues) unknown('Unsupported statement TryFinallyInLoop at line ' + line);
              runStatements(stmt.finalizer.body, env, returns, depth, loopContinues);
            } break;
          }
          case 'ExportNamedDeclaration':
            if (stmt.declaration) runStatements([stmt.declaration], env, returns, depth); break;
          case 'ExportDefaultDeclaration':
            if (!stmt.declaration) break;
            if (['FunctionDeclaration', 'VariableDeclaration'].includes(stmt.declaration.type)) {
              runStatements([stmt.declaration], env, returns, depth);
              if (stmt.declaration.type === 'FunctionDeclaration' && !stmt.declaration.id?.name)
                executeFunction(stmt.declaration, [], env, depth + 1, '<default-export>');
            } else if (['ArrowFunctionExpression', 'FunctionExpression'].includes(stmt.declaration.type)) {
              executeFunction(stmt.declaration, [], env, depth + 1, '<default-export>');
            } else if (stmt.declaration.type !== 'ClassDeclaration') {
              evaluate(stmt.declaration, env, depth);
            } else {
              unknown('Unsupported statement ' + stmt.declaration.type + ' at line ' + line);
            }
            break;
          // Interfaces and aliases are erased by TypeScript; unlike enums or namespaces,
          // they have no runtime statements to evaluate. Lexical inspection remains intact.
          case 'TSInterfaceDeclaration': case 'TSTypeAliasDeclaration': break;
          case 'FunctionDeclaration': case 'ImportDeclaration': break;
          default:
            // Unsupported control flow must not silently produce a safe verdict.
            unknown('Unsupported statement ' + stmt.type + ' at line ' + line);
        }
      }
    }
    const root = new Map();
    runStatements(ast.program.body, root, [], 0);
    // Scan uncalled functions for direct sinks, but do not assume unknown callers are safe.
    for (const [name, fn] of functions) executeFunction(fn, [], root, 0, name);
    for (const hit of lexicalSinks) mark(hit.sink, hit.node, new Set(), true);
  } catch (error) {
    unknown(error instanceof Error ? error.message : 'Analysis failed');
  }
  return result(violations.length ? 'findings' : unknowns.length ? 'unknown' : 'no-known-flow');
}
