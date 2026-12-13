// Pure helpers for the notes/requests mirror (notlar/) and the fix-notes job input; tested in Node.

// One write queue per file: only one PUT is in flight and the newest text always goes last, so a slow earlier
// PUT can never land after a newer one. `intent` keeps "the list was emptied" across a tab close (a timer that
// never ran), cleared after a successful write; without it an empty list is still never written by a tab that
// did not know a non-empty one.
export function createMirror({ put, intent = {} }) {
  const done = {}, want = {}, busy = {};
  const known = (n) => want[n] ?? done[n];
  async function pump(n) {
    if (busy[n]) return;
    busy[n] = true;
    try {
      while (want[n] !== undefined) {
        const t = want[n];
        const ok = await put(n, t).catch(() => false);
        if (ok) { done[n] = t; intent.clear?.(n); }
        if (want[n] === t) want[n] = undefined; // a failed write is retried by the next change (not skipped as "same")
      }
    } finally { busy[n] = false; }
  }
  return {
    seed(n, text) { done[n] = text; }, // the disk already holds this
    intend(n) { if (known(n) != null) intent.set?.(n); },
    write(n, text, any) {
      if (known(n) === text || (!any && known(n) == null && !intent.get?.(n))) return;
      want[n] = text;
      return pump(n);
    },
  };
}

// The notes the job will get, from one list: whole notes up to maxChars, photos up to maxPhotos.
// `line(n)` = the note's text line; counts what is left out so the user can be told before sending.
export function pickNotes(list, line, { maxChars = 50000, maxPhotos = 12, head = '# Ev notları' } = {}) {
  let text = head, used = 0;
  const photos = [];
  for (const n of list) {
    const l = line(n);
    if (text.length + 1 + l.length > maxChars) break;
    text += '\n' + l; used++;
    photos.push(...(n.photos || []));
  }
  const total = list.reduce((s, n) => s + (n.photos?.length || 0), 0);
  return { text, photos: photos.slice(0, maxPhotos), omittedNotes: list.length - used, omittedPhotos: total - Math.min(photos.length, maxPhotos) };
}
