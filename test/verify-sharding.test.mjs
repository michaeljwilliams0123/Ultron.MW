import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVerifyShard, selectVerifyShard } from '../scripts/verify-sharding.mjs';

test('parseVerifyShard returns null when unsharded', () => {
  assert.equal(parseVerifyShard([], {}), null);
});

test('parseVerifyShard parses --shard=i/n, --shard i/n, and env vars', () => {
  assert.deepEqual(parseVerifyShard(['--shard=2/4'], {}), { index: 2, total: 4 });
  assert.deepEqual(parseVerifyShard(['--shard', '3/4'], {}), { index: 3, total: 4 });
  assert.deepEqual(parseVerifyShard([], { VERIFY_SHARD_INDEX: '1', VERIFY_SHARD_TOTAL: '4' }), { index: 1, total: 4 });
});

test('parseVerifyShard fails closed on malformed or out-of-range shards', () => {
  assert.throws(() => parseVerifyShard(['--shard=0/4'], {}), /Invalid shard index/);
  assert.throws(() => parseVerifyShard(['--shard=5/4'], {}), /Invalid shard index/);
  assert.throws(() => parseVerifyShard(['--shard=1/0'], {}), /Invalid shard total/);
  assert.throws(() => parseVerifyShard(['--shard=abc'], {}), /Invalid shard specification/);
  assert.throws(() => parseVerifyShard([], { VERIFY_SHARD_INDEX: '1' }), /Both VERIFY_SHARD_INDEX/);
});

test('selectVerifyShard partitions deterministically with complete disjoint coverage', () => {
  const files = ['a.test.mjs', 'b.test.mjs', 'c.test.mjs', 'd.test.mjs', 'e.test.mjs', 'f.test.mjs', 'g.test.mjs'];
  const s1 = selectVerifyShard(files, { index: 1, total: 3 });
  const s2 = selectVerifyShard(files, { index: 2, total: 3 });
  const s3 = selectVerifyShard(files, { index: 3, total: 3 });
  assert.deepEqual(s1, ['a.test.mjs', 'd.test.mjs', 'g.test.mjs']);
  assert.deepEqual(s2, ['b.test.mjs', 'e.test.mjs']);
  assert.deepEqual(s3, ['c.test.mjs', 'f.test.mjs']);
  assert.deepEqual([...s1, ...s2, ...s3].sort(), files);
});
