// Design variants: several designs of the same flat. No three.js import so it runs in Node.
// Index INDEX = { active, prev?, list: [{ id, name }] }. Variant BASE is the original save under STORE, untouched;
// the others live under STORE + ':' + id. Without an index there is only BASE, so the app works exactly as before.
// Notes and catalog requests belong to the house, not to a variant: only the BASE save holds them, and every
// variant reads them from there and writes them back there.
export const INDEX = 'ev-variants', DEFAULT_INDEX = INDEX, BASE = 'main', SHARED = ['notes', 'requests'];

// ls: () => localStorage (a function, so a blocked storage throws inside the caller's try, not at import).
// STORE/INDEX come from the active project (projects.js keys()); the defaults are project 'ev'.
// A store is one tab's view: it stays on the variant it opened (`bound`) even when another tab switches the shared
// index, and write() refuses (VariantConflict) to overwrite a key another tab changed since this store last read or
// wrote it, or to write a variant another tab deleted.
export class VariantConflict extends Error {}
export function variantStore(ls, STORE, INDEX = DEFAULT_INDEX) {
  const seen = new Map(); // key -> raw text this store last read or wrote
  const get = (k) => { const v = ls().getItem(k); seen.set(k, v); return v; };
  const set = (k, v) => { ls().setItem(k, v); seen.set(k, v); };
  const parse = (k) => JSON.parse(get(k));
  const check = (k) => {
    if (seen.has(k) && ls().getItem(k) !== seen.get(k)) throw new VariantConflict('changed in another tab: ' + k);
  };
  const index = () => {
    let x = null;
    try { x = parse(INDEX); } catch {}
    if (!x?.list?.length) return { active: BASE, list: [{ id: BASE, name: 'Tasarım 1' }] };
    if (!x.list.some((v) => v.id === x.active)) x.active = x.list[0].id;
    return x;
  };
  const setIndex = (x) => ls().setItem(INDEX, JSON.stringify(x));
  let bound = index().active;
  const exists = (id) => id === BASE || index().list.some((v) => v.id === id);
  const active = () => (exists(bound) ? bound : index().active);
  const key = (id = active()) => (id === BASE ? STORE : STORE + ':' + id);
  const strip = (s) => { for (const k of SHARED) delete s[k]; return s; };
  // The house's notes/requests ({} if the base save is missing or unreadable).
  const shared = () => {
    try { const b = JSON.parse(ls().getItem(STORE)) || {}; return Object.fromEntries(SHARED.filter((k) => k in b).map((k) => [k, b[k]])); } catch { return {}; }
  };

  // Parsed save of a variant with the house's notes/requests, or null if it has none. Throws on unreadable JSON.
  function read(id = active()) {
    const s = parse(key(id));
    if (!s || id === BASE) return s;
    const b = parse(STORE) || {};
    for (const k of SHARED) if (k in b) s[k] = b[k]; else delete s[k];
    return s;
  }
  // json = JSON.stringify(state) as save() makes it. BASE is written as is (as before variants existed).
  // Default id = the variant this store is bound to, never the shared index's choice of another tab.
  function write(json, id = bound) {
    if (!exists(id)) throw new VariantConflict('variant deleted in another tab: ' + id);
    check(key(id));
    if (id === BASE) return set(STORE, json);
    const s = JSON.parse(json), raw = ls().getItem(STORE), b = JSON.parse(raw) || {}; // an unreadable base throws here: never overwrite it
    const was = seen.has(STORE) && seen.get(STORE) !== raw ? JSON.parse(seen.get(STORE)) || {} : null; // base as this tab last knew it
    let dirty = false;
    for (const k of SHARED) {
      if (!(k in s) || JSON.stringify(s[k]) === JSON.stringify(b[k])) continue;
      if (was && JSON.stringify(was[k]) !== JSON.stringify(b[k])) { // another tab changed the house's notes/requests since
        if (JSON.stringify(s[k]) === JSON.stringify(was[k])) continue; // only they did: keep theirs
        throw new VariantConflict('changed in another tab: ' + STORE); // both did: never write ours over theirs
      }
      b[k] = s[k]; dirty = true;
    }
    set(key(id), JSON.stringify(strip(s)));
    if (dirty) set(STORE, JSON.stringify(b));
  }
  // New variant from a full design JSON (copy or fresh plan); its notes/requests are dropped, the house's stay.
  function create(name, json) {
    const x = index(), id = 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const k = key(id);
    set(k, JSON.stringify(strip(JSON.parse(json)))); // data first: a full storage leaves no dangling index entry
    x.list.push({ id, name });
    try { setIndex(x); } catch (err) { ls().removeItem(k); seen.delete(k); throw err; } // no orphan save eating the quota
    return id;
  }
  function rename(id, name) { const x = index(), v = x.list.find((v) => v.id === id); if (v) { v.name = name; setIndex(x); } }
  function setActive(id) {
    const x = index();
    if (!x.list.some((v) => v.id === id)) return;
    bound = id;
    if (x.active !== id) { x.prev = x.active; x.active = id; setIndex(x); }
  }
  // Deletes a variant; the last one is protected (returns false). Deleting BASE promotes the next variant into STORE
  // together with the house's notes/requests, so they are never lost.
  function remove(id) {
    const x = index(), wasBound = bound === id;
    if (x.list.length < 2 || !x.list.some((v) => v.id === id)) return false;
    if (id === BASE) {
      const next = x.list.find((v) => v.id !== BASE);
      set(STORE, JSON.stringify(read(next.id) ?? read(BASE))); // no save of its own: keep this one, never lose the notes
      ls().removeItem(key(next.id));
      if (bound === next.id) bound = BASE;
      if (x.active === next.id) x.active = BASE;
      if (x.prev === next.id) x.prev = BASE; else if (x.prev === BASE) delete x.prev;
      x.list = x.list.filter((v) => v.id !== BASE);
      next.id = BASE;
    } else {
      ls().removeItem(key(id));
      x.list = x.list.filter((v) => v.id !== id);
      if (x.active === id) x.active = x.list[0].id;
      if (x.prev === id) delete x.prev;
    }
    if (x.prev === x.active) delete x.prev;
    if (wasBound) bound = x.active;
    setIndex(x);
    return true;
  }
  // Take a separate snapshot: reading an inactive design must not acknowledge
  // concurrent edits to the active design or its shared notes.
  function inactiveSnapshot() {
    check(key(bound));
    return index().list.filter(({ id }) => id !== bound).map(({ id }) => {
      const raw = ls().getItem(key(id));
      return { id, raw, items: JSON.parse(raw)?.items || [] };
    });
  }
  function shiftInactive(snapshot, moves) {
    const changes = [], written = [];
    const current = inactiveSnapshot();
    if (current.length !== snapshot.length) throw new VariantConflict('variant list changed');
    for (const { id, raw } of snapshot) {
      if (current.find((v) => v.id === id)?.raw !== raw) throw new VariantConflict('variant changed');
      const deltas = moves.filter((m) => m.variant === id);
      if (!deltas.length) continue;
      const data = JSON.parse(raw);
      for (const { uid, dx, dz } of deltas) {
        const matches = data.items.filter((it) => it.uid === uid);
        if (uid == null || matches.length !== 1) throw new VariantConflict('ambiguous fitting');
        const it = matches[0];
        it.x = Math.round((it.x + dx) * 1000) / 1000;
        it.z = Math.round((it.z + dz) * 1000) / 1000;
      }
      changes.push({ k: key(id), raw, next: JSON.stringify(data) });
    }
    try {
      for (const change of changes) {
        if (ls().getItem(change.k) !== change.raw) throw new VariantConflict('variant changed');
        set(change.k, change.next);
        written.push(change);
      }
    } catch (error) {
      for (const { k, raw, next } of written.reverse()) if (ls().getItem(k) === next) set(k, raw);
      throw error;
    }
  }
  return { index, active, key, shared, read, write, create, rename, setActive, remove, inactiveSnapshot, shiftInactive };
}
