// Projects: one project = one home (projects/<id>/plan.json). Pure (no DOM, no three.js) so it runs in Node.
// Project 'ev' keeps the storage keys the app used before projects existed, so its save is read as is.
// Other projects live under the 'ev-p:<id>:' prefix (localStorage) and IndexedDB 'ev-photos:<id>'.
export const ID = /^[a-z0-9-]{2,40}$/, HOME = 'ev', LIST = 'ev-projects'; // LIST = { last, opened: { id: ms } }
// A plan or room name as serve.py / tools/check-plan.mjs accept it: no control characters, no < >, spaces collapsed, ≤ max.
export const cleanName = (s, max = 80) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();

export function keys(id) {
  if (id === HOME) return { store: 'ev-tasarim-v1', index: 'ev-variants', photos: 'ev-photos', prefix: null };
  const prefix = `ev-p:${id}:`;
  return { store: prefix + 'tasarim-v1', index: prefix + 'variants', photos: 'ev-photos:' + id, prefix };
}

// The project's own design keys in a storage: the save, its variants and the variant index (not backups).
const own = (ls, id) => {
  const k = keys(id), out = [];
  for (let i = 0; i < ls.length; i++) {
    const n = ls.key(i);
    if (k.prefix ? n.startsWith(k.prefix) : n === k.store || n === k.index || n.startsWith(k.store + ':')) out.push(n);
  }
  return out;
};

// Ids of projects with a design in this browser, also when the server no longer has them (deleted from another address):
// a new project must not take such an id, or it would open with the old design.
export const localIds = (ls) => [...new Set(Array.from({ length: ls?.length ?? 0 }, (_, i) => /^ev-p:([a-z0-9-]+):/.exec(ls.key(i))?.[1]).filter(Boolean))];

// Copies a project's design (all variants, notes, requests) to another project. Rolls back on a full storage.
export function copyData(ls, from, to) {
  const f = keys(from), t = keys(to), done = [];
  try {
    for (const n of own(ls, from)) {
      const m = n === f.index ? t.index : t.store + n.slice(f.store.length);
      ls.setItem(m, ls.getItem(n)); done.push(m);
    }
  } catch (e) { done.forEach((m) => ls.removeItem(m)); throw e; }
}

// Removes a project's browser design data (never for HOME: the user's own save).
export function removeData(ls, id) {
  if (id === HOME) return false;
  own(ls, id).forEach((n) => ls.removeItem(n));
  ls.removeItem(pendingKey(id));
  ls.removeItem('ev-backup-hold:' + id); // design-backup.js holdKey
  const x = readList(ls);
  delete x.opened[id]; if (x.last === id) delete x.last;
  ls.setItem(LIST, JSON.stringify(x));
  return true;
}

export function readList(ls) {
  try { const x = JSON.parse(ls.getItem(LIST)); if (x && typeof x.opened === 'object') return x; } catch {}
  return { opened: {} };
}
export function markOpened(ls, id, now = Date.now()) {
  const x = readList(ls); x.last = id; x.opened[id] = now;
  if (id === HOME) delete x.homeHidden; // opening the sample (link, bookmark) brings it back
  ls.setItem(LIST, JSON.stringify(x));
}
// Project to open on a visit without ?p: the last opened one; before projects existed, the user's own home.
// A hidden sample (see hideHome) is never the answer: the start screen shows instead.
export function lastProject(ls) {
  const x = readList(ls), id = x.last || (ls.getItem(keys(HOME).store) ? HOME : null);
  return id === HOME && x.homeHidden ? null : id;
}
// "Örnek daire" (HOME) cannot be deleted (its browser design may be the user's real home), so it is only hidden from
// the start screen: nothing is removed anywhere. showHome brings it back.
export const isHomeHidden = (ls) => !!readList(ls).homeHidden;
export function setHomeHidden(ls, hidden) {
  const x = readList(ls);
  if (hidden) { x.homeHidden = true; if (x.last === HOME) delete x.last; } else delete x.homeHidden;
  ls.setItem(LIST, JSON.stringify(x));
}

// Unique id from a display name: 'Yazlık Ev' -> 'yazlik-ev' (-2, -3, … when taken).
export function slug(name, taken = []) {
  const tr = { ç: 'c', ğ: 'g', ı: 'i', İ: 'i', ö: 'o', ş: 's', ü: 'u' };
  let base = name.replace(/[çğıİöşü]/gi, (c) => tr[c] || tr[c.toLowerCase()] || c).toLowerCase()
    .normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 34).replace(/-+$/, '');
  if (base.length < 2) base = 'proje';
  let id = base; // same rule in ai/sandbox.py slug()
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

// "Boş dikdörtgen" new-project plan: w × d metres inside, one room, 20 cm walls, one door on the front (-y) wall.
export function blankPlan(name, w, d) {
  const a = w / 2, b = d / 2, t = 0.2;
  return {
    name, wallH: 2.8,
    faceWalls: [[-a, -b, -a, b, t], [-a, b, a, b, t], [a, b, a, -b, t], [a, -b, -a, -b, t]], // clockwise inner faces: body on the left = outside
    openings: [['D', 0, -b - t / 2, 0, 0.9, 2.1, 0]],
    rooms: [['Oda', 'Laminat meşe', [-a, -b, a, -b, a, b, -a, b]]],
    defaultItems: [],
  };
}

// "Duvarları kendin çiz" new-project plan: nothing yet; the app opens it in Yapı → Duvar çiz (?p=<id>&ciz).
export const drawPlan = (name) => ({ name, wallH: 2.8, faceWalls: [], openings: [], rooms: [], defaultItems: [] });

// ---------- Yapı close-time saves ----------
// A plan edit not yet confirmed by the server when the tab goes away is kept in localStorage (keepalive fetches cannot
// carry bodies over 64 KB). Store = { tabs: { <tab id>: rec }, rejected: [rec] }, rec = { base, hash, t, plan } with
// plan = the JSON text to PUT, hash = planHash(plan), base = hash of the plan the server held when that tab last knew it.
// Not under the project prefix, so copyData does not copy it (each copy has its own server plan).
export const pendingKey = (id) => 'ev-plan-pending:' + id;

// 53-bit string hash (cyrb53) as hex: compares plan texts without storing them twice.
export function planHash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

export function readPending(ls, id) {
  try { const x = JSON.parse(ls.getItem(pendingKey(id))); if (x && typeof x.tabs === 'object') return { tabs: x.tabs, rejected: Array.isArray(x.rejected) ? x.rejected : [] }; } catch {}
  return { tabs: {}, rejected: [] };
}

// What to do with the stored records now that the server holds `server` (JSON text of its plan):
// a record equal to the server plan was saved after all (dropped); the newest record whose base is the server plan is
// replayed (`put`, it stays in the store until the PUT succeeds); every other one was overtaken by newer server data
// (another tab, a rename, a hand edit) and is moved to `rejected` (last 3 kept) instead of overwriting it.
export function resolvePending(store, server) {
  const h = planHash(server), out = { tabs: {}, rejected: [...store.rejected] };
  let put = null, putTab = null, conflicts = 0;
  const recs = Object.entries(store.tabs).filter(([, r]) => r && typeof r.plan === 'string').sort((a, b) => b[1].t - a[1].t);
  for (const [tab, r] of recs) {
    if (r.hash === h) continue;
    if (!put && r.base === h) { put = r; putTab = tab; out.tabs[tab] = r; } else { out.rejected.push(r); conflicts++; }
  }
  out.rejected = out.rejected.slice(-3);
  return { put, tab: putTab, conflicts, store: out };
}
