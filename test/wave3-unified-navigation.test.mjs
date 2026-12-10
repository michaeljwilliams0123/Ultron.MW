import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../cloud/hatchable/public/workspace-shell.js', import.meta.url), 'utf8');

function runShell(pathname) {
  const nodes = [];
  class Node {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.attrs = {};
      this.events = {};
      this.inert = false;
      this.hidden = false;
      this.id = '';
      this.className = '';
      this.textContent = '';
      this.namespaceURI = 'http://www.w3.org/2000/svg';
      const cls = new Set();
      this.classList = {
        add: (x) => cls.add(x),
        remove: (x) => cls.delete(x),
        contains: (x) => cls.has(x),
        toggle: (x) => (cls.has(x) ? (cls.delete(x), false) : (cls.add(x), true)),
      };
      nodes.push(this);
    }
    append(...xs) { this.children.push(...xs); }
    prepend(...xs) { this.children.unshift(...xs); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    hasAttribute(k) { return k in this.attrs; }
    removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(k, fn) { this.events[k] = fn; }
    focus() {}
    contains(x) { return x === this || this.children.some((c) => c.contains(x)); }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    getClientRects() { return [{}]; }
    remove() {}
  }
  const body = new Node('body');
  const main = new Node('main');
  body.append(main);
  const doc = {
    body,
    createElement: (t) => new Node(t),
    createElementNS: (_, t) => new Node(t),
    querySelector: (s) => (s === 'main' ? main : null),
    querySelectorAll: () => [],
    getElementById: () => null,
    events: {},
    addEventListener(k, fn) { this.events[k] = fn; },
    dispatchEvent() {},
    get activeElement() { return null; },
  };
  const media = { matches: false, addEventListener() {} };
  runInNewContext(source, { document: doc, location: { pathname }, matchMedia: () => media, CustomEvent: class {} });
  const modules = nodes.filter((n) => n.className === 'u-module');
  const subnav = nodes.find((n) => n.className === 'u-section-subnav') || null;
  return { modules, subnav };
}

test('primary navigation collapses into exactly four operational sections', () => {
  const { modules } = runShell('/council-room.html');
  assert.deepEqual(
    modules.map((m) => m.children[1].textContent),
    ['Conversation', 'Activity', 'Approvals', 'Systems'],
  );
  assert.deepEqual(
    modules.map((m) => m.href),
    ['/council-room.html', '/workspace.html', '/passkey-owner.html', '/monitoring.html'],
  );
});

test('all legacy routes map to their parent section and preserve deep links in subnav', () => {
  const expectations = [
    ['/council-room.html', 'Conversation', 0],
    ['/workspace.html', 'Activity', 3],
    ['/repair-operations.html', 'Activity', 3],
    ['/local-workbooks.html', 'Activity', 3],
    ['/passkey-owner.html', 'Approvals', 7],
    ['/owner-mobile.html', 'Approvals', 7],
    ['/admin-sandbox-owner.html', 'Approvals', 7],
    ['/execution-canary.html', 'Approvals', 7],
    ['/browser-write-acceptance.html', 'Approvals', 7],
    ['/release-owner.html', 'Approvals', 7],
    ['/github-pr-comment-canary.html', 'Approvals', 7],
    ['/monitoring.html', 'Systems', 4],
    ['/connectors.html', 'Systems', 4],
    ['/agent-federation.html', 'Systems', 4],
    ['/index.html', 'Systems', 4],
  ];
  for (const [path, sectionTitle, subnavCount] of expectations) {
    const { modules, subnav } = runShell(path);
    const active = modules.filter((m) => m.getAttribute('aria-current') === 'page');
    assert.equal(active.length, 1, path);
    assert.equal(active[0].children[1].textContent, sectionTitle, path);
    if (subnavCount === 0) {
      assert.equal(subnav, null, path);
    } else {
      assert.ok(subnav, `${path} should render section subnav`);
      assert.equal(subnav.children.length, subnavCount, path);
      const activeSub = subnav.children.filter((c) => c.getAttribute('aria-current') === 'page');
      assert.equal(activeSub.length, 1, `${path} subnav active link`);
    }
  }
});
