// Read-only source inventory for Coordinator App installation permissions (#687).
import { parse } from '@babel/parser';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ULTRON_REPOSITORY as REPO, requiredTokenPermissions } from '../src/github-principal-policy.mjs';
import { COUNCIL_LIVE_REVIEW_PERMISSIONS } from '../src/council-live-review-token.mjs';

const REPO_OWNER = REPO.split('/')[0];
const COORDINATOR = 'Coordinator';
const TOKEN_ACTION = 'actions/create-github-app-token';
const REVIEWED_ACTION_REF = '64ab729a6294000f5aa4a4bc0b73d1f32bc45510';
const ENDPOINT = '/access_tokens';

// Reviewed credential sources. A configurable transport does not establish
// which installation its callers use in production.
const REQUEST_SOURCES = {
  'cloud/hatchable/lib/chat-executor.js': { app: COORDINATOR },
  'cloud/hatchable/lib/council-deep-dispatch.js': { app: COORDINATOR },
  'cloud/hatchable/lib/github-app-installation-proof.js': { app: COORDINATOR },
  'cloud/hatchable/lib/github-app-read-broker.js': { app: COORDINATOR },
  'cloud/hatchable/lib/github-branch-canary.js': { app: COORDINATOR },
  'cloud/hatchable/lib/github-pr-comment-canary.js': { app: COORDINATOR },
  'cloud/hatchable/lib/mahoraga-actions.js': {
    app: 'Mahoraga',
    permissions: { binding: 'permissions', policy: 'Mahoraga action and readback permission profiles' },
  },
  'scripts/verify-coordinator-6scopes.mjs': { app: COORDINATOR },
  'scripts/verify-admin-operator.mjs': { app: 'Admin Operator', count: 2 },
  'scripts/verify-secondary-admin.mjs': { app: 'Secondary Admin' },
  'src/admin-sandbox-runtime.mjs': { app: 'Admin Operator' },
  'src/computer/github-app-operator.mjs': {
    app: 'Caller-configured',
    repositoryBinding: 'repositoryId',
    permissions: { binding: 'required', policy: 'Repository and permissions supplied to createGitHubAppOperator' },
  },
  'src/council-members.mjs': {
    app: 'Council role credentials',
    permissions: { binding: 'requested', policy: 'normalizeMintPermissions and the Council role caller' },
  },
  'src/identity/github-app-installation-proof.mjs': { app: COORDINATOR },
  'src/security/crypto_auth.mjs': {
    app: 'Caller-configured',
    repositoryBinding: 'ULTRON_REPOSITORY_ID',
    permissions: { binding: 'permissions', policy: 'requiredTokenPermissions in src/github-principal-policy.mjs' },
  },
};

const REVIEWED_COORDINATOR_CALLERS = {
  'src/council-members.mjs': {
    file: 'scripts/council-live-review.mjs',
    workflow: '.github/workflows/council-required-status.yml',
    permissions: COUNCIL_LIVE_REVIEW_PERMISSIONS,
  },
  'src/security/crypto_auth.mjs': {
    file: 'scripts/verify-council-fleet.mjs',
    workflow: '.github/workflows/council-debate.yml',
    operation: 'identity.read',
  },
};

const SKIP_DIRS = new Set(['.git', '.wrangler', 'docs', 'evidence', 'node_modules', 'reports', 'test', 'tests']);
const JS = /\.(?:[cm]?js|[cm]?ts|jsx|tsx)$/;
const YAML = /\.ya?ml$/;

function* sourceFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
      yield* sourceFiles(path);
    } else if (entry.isFile() && !/\.(?:test|spec)\.[^.]+$/.test(entry.name) &&
      (JS.test(entry.name) || YAML.test(entry.name) || /\.(?:sh|py)$/.test(entry.name))) {
      yield path;
    }
  }
}

function bindPattern(pattern, bindings, value) {
  if (pattern?.type === 'Identifier') bindings.set(pattern.name, value);
  if (pattern?.type === 'AssignmentPattern') bindPattern(pattern.left, bindings);
  if (pattern?.type === 'RestElement') bindPattern(pattern.argument, bindings);
  if (pattern?.type === 'ObjectPattern') {
    for (const member of pattern.properties) bindPattern(member.value ?? member.argument, bindings);
  }
  if (pattern?.type === 'ArrayPattern') {
    for (const element of pattern.elements) bindPattern(element, bindings);
  }
}

function indexSyntax(program) {
  const nodes = [];
  const context = new WeakMap();

  function visit(node, scope, site, parent) {
    if (!node?.type) return;
    if (/Function|Method/.test(node.type) && node.params) {
      scope = { parent: scope, bindings: new Map() };
      site = node.id?.name ?? parent?.id?.name ?? site;
      for (const parameter of node.params) bindPattern(parameter, scope.bindings);
    }
    if (['Program', 'BlockStatement', 'ForStatement', 'ForOfStatement', 'ForInStatement', 'CatchClause'].includes(node.type)) {
      scope = { parent: scope, bindings: new Map() };
      bindPattern(node.param, scope.bindings);
    }
    if (node.type === 'VariableDeclarator') {
      bindPattern(node.id, scope.bindings, parent.kind === 'const' ? node.init : undefined);
    }
    nodes.push(node);
    context.set(node, { scope, site });
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) visit(child, scope, site, node);
      } else {
        visit(value, scope, site, node);
      }
    }
  }

  visit(program, null, 'module');
  return { nodes, context };
}

const isIdentifier = (node, name) => node?.type === 'Identifier' && node.name === name;
const isMember = (node, object, property) => node?.type === 'MemberExpression' &&
  !node.computed && isIdentifier(node.object, object) && isIdentifier(node.property, property);
const propertyName = node => node.type === 'Identifier' ? node.name : node.value;

function objectProperties(node) {
  if (node?.type !== 'ObjectExpression') return null;
  const properties = new Map();
  for (const property of node.properties) {
    if (property.type !== 'ObjectProperty' || property.computed) return null;
    const key = propertyName(property.key);
    if (properties.has(key)) return null;
    properties.set(key, property.value);
  }
  return properties;
}

// Resolve only the local literal forms used in the reviewed requests.
function staticValue(node, context, depth = 0) {
  if (!node || depth > 12) return undefined;
  const read = value => staticValue(value, context, depth + 1);
  switch (node.type) {
    case 'StringLiteral':
    case 'NumericLiteral':
    case 'BooleanLiteral':
      return node.value;
    case 'NullLiteral':
      return null;
    case 'Identifier':
      for (let scope = context.get(node)?.scope; scope; scope = scope.parent) {
        if (scope.bindings.has(node.name)) return read(scope.bindings.get(node.name));
      }
      return undefined;
    case 'ArrayExpression': {
      const values = node.elements.map(read);
      return values.every(value => value !== undefined) ? values : undefined;
    }
    case 'ObjectExpression': {
      const properties = objectProperties(node);
      if (!properties) return undefined;
      const entries = [...properties].map(([key, value]) => [key, read(value)]);
      return entries.every(([, value]) => value !== undefined) ? Object.fromEntries(entries) : undefined;
    }
    case 'MemberExpression': {
      const object = read(node.object);
      if (node.computed || !object || !Object.hasOwn(object, propertyName(node.property))) return undefined;
      return object[propertyName(node.property)];
    }
    case 'CallExpression':
      return isMember(node.callee, 'Object', 'freeze') ? read(node.arguments[0]) : undefined;
    default:
      return undefined;
  }
}

function endpointNode(node) {
  if (node?.type === 'StringLiteral' && node.value.endsWith(ENDPOINT)) return node;
  if (node?.type === 'TemplateLiteral') return endpointNode(node.quasis.at(-1));
  if (node?.type === 'TemplateElement' && node.value.cooked?.endsWith(ENDPOINT)) return node;
  if (node?.type === 'BinaryExpression' && node.operator === '+') return endpointNode(node.right);
  return null;
}

function requestPayload(args, optionsIndex) {
  const options = args[optionsIndex];
  if (options?.type === 'StringLiteral' && options.value === 'POST') return args[optionsIndex + 2];
  const properties = objectProperties(options);
  if (properties?.get('method')?.value !== 'POST') return null;
  const body = properties.get('body');
  return body?.type === 'CallExpression' && isMember(body.callee, 'JSON', 'stringify') ? body.arguments[0] : null;
}

function explicitPermissions(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every(access => access === 'read' || access === 'write');
}

function councilDefaultPermissions({ nodes, context }) {
  const mint = nodes.find(node => node.type === 'FunctionDeclaration' && isIdentifier(node.id, 'mintInstallationToken'));
  const pattern = mint?.params[2]?.left;
  const binding = pattern?.properties?.find(property => isIdentifier(property.key, 'permissions'));
  return staticValue(binding?.value?.right, context);
}

function reviewedCoordinatorCallers(file, index, find) {
  const caller = REVIEWED_COORDINATOR_CALLERS[file];
  if (!caller) return [];
  const permissions = caller.permissions ?? (caller.operation ? requiredTokenPermissions(caller.operation) : councilDefaultPermissions(index));
  if (!explicitPermissions(permissions)) {
    find('unresolved-coordinator-caller-permissions');
    return [];
  }
  return [{ app: COORDINATOR, ...caller, permissions }];
}

function requestPermissions(file, expression, index, reviewed, find) {
  const { nodes, context } = index;
  const value = staticValue(expression, context);
  if (explicitPermissions(value)) return { permissionSets: [value] };

  if (file === 'cloud/hatchable/lib/github-branch-canary.js' && isIdentifier(expression, 'permissions')) {
    const sets = nodes
      .filter(node => node.type === 'CallExpression' && isIdentifier(node.callee, 'installationToken'))
      .map(node => staticValue(node.arguments[1], context));
    if (sets.length > 0 && sets.every(explicitPermissions)) return { permissionSets: sets };
  }

  if (value === undefined && reviewed?.permissions && isIdentifier(expression, reviewed.permissions.binding)) {
    return {
      permissionSets: [],
      permissionPolicy: reviewed.permissions.policy,
      reviewedCallers: reviewedCoordinatorCallers(file, index, find),
    };
  }

  find('missing-permissions-scope');
  return { permissionSets: [] };
}

function requestRepository(payload, context, reviewed, find) {
  const keys = ['repository_ids', 'repositories'].filter(key => payload?.has(key));
  const [kind] = keys;
  const expression = payload?.get(kind);
  const values = staticValue(expression, context);
  if (keys.length === 1 && Array.isArray(values) && values.length > 0 && values.every(
    item => kind === 'repository_ids' ? Number.isSafeInteger(item) && item > 0 : typeof item === 'string' && item.trim(),
  )) return { kind, values };

  if (keys.length === 1 && kind === 'repository_ids' && expression?.type === 'ArrayExpression' &&
    expression.elements.length === 1 && reviewed?.repositoryBinding &&
    isIdentifier(expression.elements[0], reviewed.repositoryBinding)) {
    return { kind, values: null, binding: reviewed.repositoryBinding };
  }

  find('missing-repository-scope');
  return null;
}

function inventoryJavaScript(file, source, record, finding) {
  const reviewed = REQUEST_SOURCES[file];
  let index;
  try {
    index = indexSyntax(parse(source, { sourceType: 'unambiguous', plugins: ['typescript', 'jsx'] }).program);
  } catch {
    finding({ file, reason: 'unparseable-mint-source' });
    return;
  }

  const matched = new Set();
  for (const node of index.nodes) {
    if (node.type !== 'CallExpression') continue;
    const endpointIndex = node.arguments.findIndex(endpointNode);
    if (endpointIndex === -1) continue;
    const endpoint = endpointNode(node.arguments[endpointIndex]);
    matched.add(endpoint);
    const line = endpoint.loc.start.line;
    const site = index.context.get(node).site;
    const find = reason => finding({ file, line, reason });
    // The verifier calls gh(path, jwt, options). Keep other transports unchanged.
    const verifierCall = file === 'scripts/verify-coordinator-6scopes.mjs' &&
      isIdentifier(node.callee, 'gh') && endpointIndex === 0 && isIdentifier(node.arguments[1], 'jwt');
    const payload = objectProperties(requestPayload(node.arguments, verifierCall ? 2 : endpointIndex + 1));
    if (!reviewed) find('uninventoried-mint-site');
    record({
      file, line, site, app: reviewed?.app ?? 'Unverified',
      repositoryScope: requestRepository(payload, index.context, reviewed, find),
      ...requestPermissions(file, payload?.get('permissions'), index, reviewed, find),
    });
  }
  for (const node of index.nodes) {
    if (['StringLiteral', 'TemplateElement'].includes(node.type) && endpointNode(node) && !matched.has(node)) {
      finding({ file, line: node.loc.start.line, reason: 'unrecognized-mint-request' });
    }
  }
}

const workflowBinding = (context, name) => '$' + '{{ ' + context + '.' + name + ' }}';

function workflowApp(inputs) {
  const key = inputs.get('private-key');
  const id = inputs.get('client-id');
  if (key === workflowBinding('secrets', 'ULTRON_COORDINATOR_PRIVATE_KEY') &&
    id === workflowBinding('vars', 'ULTRON_BUILDER_CLIENT_ID')) return COORDINATOR;
  if (key === workflowBinding('secrets', 'COUNCIL_GATE_APP_PRIVATE_KEY') &&
    id === workflowBinding('vars', 'COUNCIL_GATE_APP_CLIENT_ID')) return 'Council Gate';
  return 'Unverified';
}

function scalar(text) {
  return text.trim().replace(/\s+#.*$/, '').replace(/^(["'])(.*)\1$/, '$2').trim();
}

// Recognize the block-map steps used in the checked-in workflows. Mark
// layouts and expressions that cannot be read confidently for review.
function workflowStep(lines, index, match) {
  const indent = match[1].length;
  const stepIndent = match[2] ? indent : indent - 2;
  if (stepIndent < 0) return null;
  const propertyIndent = ' '.repeat(stepIndent + 2);
  const boundary = new RegExp('^ {0,' + stepIndent + '}\\S');
  let start = index;
  while (start > 0 && !boundary.test(lines[start])) start--;
  if (!new RegExp('^ {' + stepIndent + '}- +').test(lines[start])) return null;
  let end = index + 1;
  while (end < lines.length && !boundary.test(lines[end])) end++;

  const step = lines.slice(start, end);
  const withIndex = step.findIndex(line => line === propertyIndent + 'with:');
  if (withIndex === -1) return null;
  const inputs = new Map();
  const input = new RegExp('^' + propertyIndent + '  ([a-z][a-z_-]*):\\s*(.*)$');
  for (const line of step.slice(withIndex + 1)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!line.startsWith(propertyIndent + '  ')) break;
    const field = input.exec(line);
    if (!field || inputs.has(field[1])) return null;
    inputs.set(field[1], scalar(field[2]));
  }
  const id = step.find(line => line.startsWith(propertyIndent + 'id:'));
  return { inputs, site: id ? scalar(id.slice(propertyIndent.length + 3)) : 'GitHub App token step' };
}

function inventoryWorkflow(file, source, record, finding) {
  const lines = source.split(/\r?\n/);
  for (const [index, text] of lines.entries()) {
    const line = index + 1;
    const find = reason => finding({ file, line, reason });
    if (text.trimStart().startsWith('#')) continue;
    if (text.includes(ENDPOINT)) find('unrecognized-mint-request');
    if (!text.includes(TOKEN_ACTION + '@')) continue;
    const match = /^( *)(- +)?uses:\s*['"]?actions\/create-github-app-token@([A-Za-z0-9._/-]+)['"]?\s*(?:#.*)?$/.exec(text);
    const step = match && workflowStep(lines, index, match);
    if (!step) {
      find('unrecognized-token-action');
      continue;
    }

    const { inputs, site } = step;
    const app = workflowApp(inputs);
    if (app === 'Unverified') find('unverified-workflow-app');
    const permissions = Object.fromEntries([...inputs]
      .filter(([name]) => name.startsWith('permission-'))
      .map(([name, access]) => [name.slice(11).replaceAll('-', '_'), access]));
    const permissionSets = explicitPermissions(permissions) ? [permissions] : [];
    if (permissionSets.length === 0) find('missing-permissions-scope');

    const repositories = inputs.get('repositories')?.split(',').map(name => name.trim());
    const owner = inputs.get('owner') || REPO_OWNER;
    const canonicalOwner = owner.toLowerCase() === REPO_OWNER;
    let repositoryScope = null;
    if (match[3] !== REVIEWED_ACTION_REF) find('unreviewed-token-action-ref');
    if (canonicalOwner && !inputs.get('enterprise') && repositories?.every(name => {
      const qualified = name.includes('/') ? name : owner + '/' + name;
      return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(qualified) &&
        qualified.split('/')[0].toLowerCase() === REPO_OWNER;
    })) {
      repositoryScope = { kind: 'repositories', values: repositories };
    } else if (!inputs.get('enterprise') && !inputs.get('owner') && !inputs.has('repositories') &&
      match[3] === REVIEWED_ACTION_REF) {
      // The pinned action limits its default token to the workflow repository.
      repositoryScope = { kind: 'current-repository', values: [REPO] };
    }
    if (!repositoryScope) find('missing-repository-scope');
    record({ file, line, site, app, repositoryScope, permissionSets });
  }
}

export function auditCoordinatorAppPermissions(repoRoot = fileURLToPath(new URL('../', import.meta.url))) {
  const inventory = [];
  const findings = [];
  const counts = new Map();
  const finding = entry => findings.push(entry);
  const record = entry => {
    inventory.push(entry);
    counts.set(entry.file, (counts.get(entry.file) ?? 0) + 1);
  };

  for (const full of sourceFiles(repoRoot)) {
    const file = relative(repoRoot, full).replace(/\\/g, '/');
    if (file === 'scripts/audit-coordinator-app-permissions.mjs') continue;
    const source = readFileSync(full, 'utf8');
    if (YAML.test(file) && (source.includes(TOKEN_ACTION + '@') || source.includes(ENDPOINT))) {
      inventoryWorkflow(file, source, record, finding);
    } else if (source.includes(ENDPOINT)) {
      if (JS.test(file)) inventoryJavaScript(file, source, record, finding);
      else finding({ file, reason: 'unrecognized-mint-request' });
    }
  }

  for (const [file, { count = 1 }] of Object.entries(REQUEST_SOURCES)) {
    const observed = counts.get(file) ?? 0;
    if (observed !== count) finding({ file, reason: 'unexpected-mint-site-count', expected: count, observed });
  }

  const coordinatorPermissions = new Set();
  for (const site of inventory) {
    const sets = site.app === COORDINATOR ? [...site.permissionSets] : [];
    for (const caller of site.reviewedCallers ?? []) sets.push(caller.permissions);
    for (const permissions of sets) {
      for (const [name, access] of Object.entries(permissions)) coordinatorPermissions.add(name + ':' + access);
    }
  }

  return {
    ok: findings.length === 0,
    inventoriedCount: inventory.length,
    inventory,
    coordinatorPermissions: [...coordinatorPermissions].sort(),
    liveVerificationRequired: true,
    findings,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = auditCoordinatorAppPermissions();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
