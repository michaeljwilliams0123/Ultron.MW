import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

export const sha1 = (x) => createHash('sha1').update(String(x)).digest('hex');
export const sha256 = (x) => createHash('sha256').update(String(x)).digest('hex');

export function matrix(axes, visit, expectedTotal = null) {
  let n = 0;
  const walk = (prefix, i) => {
    if (i === axes.length) {
      visit(prefix, n++);
      return;
    }
    for (const v of axes[i]) walk([...prefix, v], i + 1);
  };
  walk([], 0);
  if (expectedTotal !== null) assert.equal(n, expectedTotal);
  return n;
}

export function matrix4096(axes, visit) {
  return matrix(axes, visit, 4096);
}
