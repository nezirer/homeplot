// Server-side copy of the design (all variants), pure helpers + the fetch calls. The design lives in this browser's
// localStorage; projects/<id>/design-backup.json keeps a copy so clearing site data is not the end of it.
// Not covered: note photos, the sky photo (IndexedDB) and user-added GLB models (see ROADMAP.md).
import { keys } from './projects.js';

export const FORMAT = 'homeplot-design-backup-1';
export const holdKey = (id) => 'ev-backup-hold:' + id; // set while a backup waits for this empty browser's decision

// The project's saves as they are in localStorage: { index, designs: { main|<variant id>: parsed save } } or null.
export function readDesigns(ls, id) {
  const k = keys(id);
  let index = null;
  try { index = JSON.parse(ls.getItem(k.index)); } catch {}
  const designs = {};
  for (const v of ['main', ...(index?.list || []).map((x) => x.id).filter((x) => x !== 'main')]) {
    try { const d = JSON.parse(ls.getItem(v === 'main' ? k.store : k.store + ':' + v)); if (d) designs[v] = d; } catch {}
  }
  return Object.keys(designs).length ? { format: FORMAT, t: Date.now(), index, designs } : null;
}

// Whether this tab may overwrite the server backup. mirror = a localhost tab (the user's own); serverHas = a backup
// exists; hadDesign = this browser held a design for the project when the tab opened; hold = it was empty while a
// backup existed and nobody has restored or dismissed it yet. An empty browser never wipes a backup.
export const mayWriteBackup = ({ mirror, serverHas, hadDesign, hold }) => !!mirror && (!serverHas || (hadDesign && !hold));

// Validates a fetched backup and writes it into storage under the project's keys (migrate() runs on the next load).
export function applyBackup(ls, id, b) {
  if (b?.format !== FORMAT || !b.designs || typeof b.designs !== 'object') throw new Error('Yedek dosyası geçersiz.');
  const k = keys(id), ids = Object.keys(b.designs);
  if (!ids.length || !ids.every((v) => /^(main|[a-z0-9-]{1,40})$/.test(v) && Array.isArray(b.designs[v]?.items))) throw new Error('Yedek dosyası geçersiz.');
  const done = [];
  try {
    for (const v of ids) { const n = v === 'main' ? k.store : k.store + ':' + v; ls.setItem(n, JSON.stringify(b.designs[v])); done.push(n); }
    if (b.index) ls.setItem(k.index, JSON.stringify(b.index));
  } catch (e) { done.forEach((n) => ls.removeItem(n)); throw e; }
}

const url = (id) => `projects/${id}/design-backup.json`;
export const fetchBackup = (id) => fetch(url(id), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null), () => null);
export const putBackup = (id, b) => fetch(url(id), { method: 'PUT', body: JSON.stringify(b) }).then((r) => r.ok, () => false);
