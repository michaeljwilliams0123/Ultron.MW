export function parseVerifyShard(argv = [], env = {}) {
  let raw = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (arg.startsWith('--shard=')) {
      raw = arg.slice('--shard='.length).trim();
      break;
    }
    if (arg === '--shard' && i + 1 < argv.length) {
      raw = String(argv[i + 1] || '').trim();
      break;
    }
  }
  if (!raw && (env.VERIFY_SHARD_INDEX !== undefined || env.VERIFY_SHARD_TOTAL !== undefined)) {
    const idx = String(env.VERIFY_SHARD_INDEX ?? '').trim();
    const tot = String(env.VERIFY_SHARD_TOTAL ?? '').trim();
    if (!idx || !tot) {
      throw new Error('Both VERIFY_SHARD_INDEX and VERIFY_SHARD_TOTAL must be set when sharding via env');
    }
    raw = `${idx}/${tot}`;
  }
  if (!raw) return null;
  const match = /^(\d+)\/(\d+)$/.exec(raw);
  if (!match) {
    throw new Error(`Invalid shard specification "${raw}"; expected "<index>/<total>" (1-based)`);
  }
  const index = Number.parseInt(match[1], 10);
  const total = Number.parseInt(match[2], 10);
  if (!Number.isSafeInteger(total) || total < 1) {
    throw new Error(`Invalid shard total ${total}; must be >= 1`);
  }
  if (!Number.isSafeInteger(index) || index < 1 || index > total) {
    throw new Error(`Invalid shard index ${index}; must be between 1 and ${total}`);
  }
  return { index, total };
}

export function selectVerifyShard(items, shard) {
  const list = Array.isArray(items) ? [...items] : [];
  if (!shard) return list;
  const { index, total } = shard;
  if (!Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(index) || index < 1 || index > total) {
    throw new Error(`Invalid shard specification ${index}/${total}`);
  }
  return list.filter((_, idx) => (idx % total) === (index - 1));
}
