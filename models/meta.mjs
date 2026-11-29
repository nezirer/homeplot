// The whitelist for a catalog model's `meta` (models/src/<id>.mjs) and so for its models/models.json entry.
// Same rules as ai/jobs.py meta_rule_errors() (tests/models-sandbox.test.mjs runs both on one fixture).
export const CATS = ['Salon', 'Hol', 'Yatak odası', 'Mutfak', 'Banyo'];
export const SIZE = [0.01, 6]; // metres, w / d / h
const KEYS = ['name', 'cat', 'w', 'd', 'h', 'color', 'wall', 'req', 'light', 'link', 'price', 'brand'];
const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const text = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max && !/[<>\u0000-\u001f\u007f]/.test(v);

// -> list of error strings (empty = ok)
export function metaErrors(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return ['meta must be an object'];
  const e = [];
  for (const k of Object.keys(m)) if (!KEYS.includes(k)) e.push(`meta.${k} is not allowed`);
  if (!text(m.name, 60)) e.push('meta.name must be 1-60 characters without < > or control characters');
  if (!CATS.includes(m.cat)) e.push(`meta.cat must be one of ${CATS.join(', ')}`);
  for (const k of ['w', 'd', 'h']) if (!(fin(m[k]) && m[k] >= SIZE[0] && m[k] <= SIZE[1])) e.push(`meta.${k} must be a number of metres from ${SIZE[0]} to ${SIZE[1]}`);
  if (!(typeof m.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(m.color))) e.push('meta.color must be #rrggbb');
  if ('wall' in m && typeof m.wall !== 'boolean') e.push('meta.wall must be true or false');
  if ('req' in m && m.req !== null && !(Number.isInteger(m.req) && m.req >= 1 && m.req <= 1e9)) e.push('meta.req must be a request id or null');
  if ('light' in m && typeof m.light !== 'boolean') {
    const l = m.light;
    if (!l || typeof l !== 'object' || Array.isArray(l) || Object.keys(l).some((k) => k !== 'kind' && k !== 'y')
      || !['hang', 'stand'].includes(l.kind) || ('y' in l && !(fin(l.y) && l.y >= 0 && l.y <= SIZE[1])))
      e.push("meta.light must be true, false or { kind: 'hang' | 'stand', y?: metres }");
  }
  if ('link' in m && !(typeof m.link === 'string' && m.link.length <= 500 && /^https?:\/\/[^\s<>"']+$/.test(m.link))) e.push('meta.link must be an http(s) URL');
  if ('price' in m && !(fin(m.price) && m.price >= 0 && m.price <= 1e9)) e.push('meta.price must be a number');
  if ('brand' in m && !text(m.brand, 60)) e.push('meta.brand must be 1-60 characters without < > or control characters');
  return e;
}
