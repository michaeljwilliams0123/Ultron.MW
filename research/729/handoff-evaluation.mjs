// Offline research only. No runtime imports, network, credentials or authority.
const fields = ['version','correlation','source','intent','evidence','uncertainty','authority','original'];
const text = (x, max) => typeof x === 'string' && x.trim().length > 0 && Buffer.byteLength(x) <= max;
const maxBytes = 8192;
function validate(x) {
  if (!x || Object.getPrototypeOf(x) !== Object.prototype || Object.keys(x).length !== fields.length || !fields.every(k => Object.hasOwn(x,k))) throw new Error('invalid-fields');
  if (x.version !== 1) throw new Error('invalid-version');
  if (x.authority !== 'none') throw new Error('authority-forbidden');
  if (!/^[a-z0-9-]{1,80}$/.test(x.correlation) || typeof x.correlation !== 'string' || typeof x.source !== 'string' || !/^[a-f0-9]{40}$/.test(x.source)) throw new Error('invalid-reference');
  if (!Array.isArray(x.evidence) || x.evidence.length < 1 || x.evidence.length > 8 || !Array.from(x.evidence).every(e => typeof e === 'string' && /^fixture:[a-z0-9-]{1,80}$/.test(e))) throw new Error('invalid-evidence');
  if (!text(x.intent,1024) || !text(x.uncertainty,1024) || !text(x.original,4096)) throw new Error('invalid-text');
  // Evidence references are unverified fixture labels, never proof of an effect.
  return Object.fromEntries(fields.map(k => [k,k === 'evidence' ? [...x[k]] : x[k]]));
}
export function encode(x) {
  const raw = JSON.stringify(validate(x));
  if (Buffer.byteLength(raw) > maxBytes) throw new Error('size-limit');
  return raw;
}
export function decode(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > maxBytes) throw new Error('size-limit');
  const x = validate(JSON.parse(raw));
  // Canonical JSON only: rejects duplicate keys and alternative encodings.
  if (encode(x) !== raw) throw new Error('noncanonical-input');
  return x;
}
