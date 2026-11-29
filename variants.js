// Design variants: several designs of the same flat. No three.js import so it runs in Node.
// Index INDEX = { active, prev?, list: [{ id, name }] }. Variant BASE is the original save under STORE, untouched;
// the others live under STORE + ':' + id. Without an index there is only BASE, so the app works exactly as before.
// Notes and catalog requests belong to the house, not to a variant: only the BASE save holds them, and every
// variant reads them from there and writes them back there.
export const INDEX = 'ev-variants', DEFAULT_INDEX = INDEX, BASE = 'main', SHARED = ['notes', 'requests'];

// ls: () => localStorage (a function, so a blocked storage throws inside the caller's try, not at import).
// STORE/INDEX come from the active project (projects.js keys()); the defaults are project 'ev'.
export function variantStore(ls, STORE, INDEX = DEFAULT_INDEX) {
  const parse = (k) => JSON.parse(ls().getItem(k));
  const index = () => {
    let x = null;
    try { x = parse(INDEX); } catch {}
    if (!x?.list?.length) return { active: BASE, list: [{ id: BASE, name: 'Tasarım 1' }] };
    if (!x.list.some((v) => v.id === x.active)) x.active = x.list[0].id;
    return x;
  };
  const setIndex = (x) => ls().setItem(INDEX, JSON.stringify(x));
  const active = () => index().active;
  const key = (id = active()) => (id === BASE ? STORE : STORE + ':' + id);
  const strip = (s) => { for (const k of SHARED) delete s[k]; return s; };
  // The house's notes/requests ({} if the base save is missing or unreadable).
  const shared = () => {
    try { const b = parse(STORE) || {}; return Object.fromEntries(SHARED.filter((k) => k in b).map((k) => [k, b[k]])); } catch { return {}; }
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
  function write(json, id = active()) {
    if (id === BASE) return ls().setItem(STORE, json);
    const s = JSON.parse(json), b = parse(STORE) || {}; // an unreadable base throws here: never overwrite it
    let dirty = false;
    for (const k of SHARED) if (k in s && JSON.stringify(s[k]) !== JSON.stringify(b[k])) { b[k] = s[k]; dirty = true; }
    ls().setItem(key(id), JSON.stringify(strip(s)));
    if (dirty) ls().setItem(STORE, JSON.stringify(b));
  }
  // New variant from a full design JSON (copy or fresh plan); its notes/requests are dropped, the house's stay.
  function create(name, json) {
    const x = index(), id = 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    ls().setItem(key(id), JSON.stringify(strip(JSON.parse(json)))); // data first: a full storage leaves no dangling index entry
    x.list.push({ id, name });
    setIndex(x);
    return id;
  }
  function rename(id, name) { const x = index(), v = x.list.find((v) => v.id === id); if (v) { v.name = name; setIndex(x); } }
  function setActive(id) { const x = index(); if (x.active !== id && x.list.some((v) => v.id === id)) { x.prev = x.active; x.active = id; setIndex(x); } }
  // Deletes a variant; the last one is protected (returns false). Deleting BASE promotes the next variant into STORE
  // together with the house's notes/requests, so they are never lost.
  function remove(id) {
    const x = index();
    if (x.list.length < 2 || !x.list.some((v) => v.id === id)) return false;
    if (id === BASE) {
      const next = x.list.find((v) => v.id !== BASE);
      ls().setItem(STORE, JSON.stringify(read(next.id)));
      ls().removeItem(key(next.id));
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
    setIndex(x);
    return true;
  }
  return { index, active, key, shared, read, write, create, rename, setActive, remove };
}
