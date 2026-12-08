import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../cloud/hatchable/public/' + p, import.meta.url), 'utf8');

test('ultron-tokens.css defines canonical design tokens from ULTRON-DESIGN.md', () => {
  const tokens = read('ultron-tokens.css');
  for (const expected of [
    '--u-paper: #fafafa',
    '--u-surface: #ffffff',
    '--u-ink: #202124',
    '--u-muted: #58616b',
    '--u-line: #dfe2e5',
    '--u-side: #24262a',
    '--u-side-text: #e1e3e6',
    '--u-accent: #17695e',
    '--u-soft: #e7f2ed',
    '--u-focus: #17695e',
  ]) {
    assert.ok(tokens.includes(expected), `missing token: ${expected}`);
  }
});

test('workspace-shell.css imports canonical tokens and eliminates unnecessary !important overrides', () => {
  const shell = read('workspace-shell.css');
  assert.match(shell, /@import\s+url\(["']\/ultron-tokens\.css["']\)/);
  const importantCount = (shell.match(/!important/g) || []).length;
  assert.ok(importantCount <= 6, `expected <= 6 !important overrides, found ${importantCount}`);
  assert.match(shell, /overflow-x:\s*clip/);
  assert.match(shell, /min-height:\s*44px/);
  assert.match(shell, /prefers-reduced-motion:\s*reduce/);
  assert.match(shell, /forced-colors:\s*active/);
});

test('connectivity.css, hf-lab.css, and action-desk.css consume canonical tokens without dark-theme overrides', () => {
  for (const file of ['connectivity.css', 'hf-lab.css', 'action-desk.css']) {
    const css = read(file);
    assert.doesNotMatch(css, /#0c192b|#152a46|#162a46/i, `${file} retains legacy dark-navy surface`);
    const nonHiddenImportant = css
      .split('\n')
      .filter((line) => line.includes('!important') && !line.includes('[hidden]'));
    assert.equal(nonHiddenImportant.length, 0, `${file} has non-hidden !important: ${nonHiddenImportant.join('; ')}`);
  }
});
