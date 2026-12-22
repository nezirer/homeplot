// Modal windows (⚙ Ayarlar, Yeni proje, Ürün listesi, istek, model…): when one opens, focus moves into it; Tab and
// Shift+Tab stay inside; when it closes (Esc, ✕, a click outside: however its own code hides it), focus goes back to
// the control that had it before. Works on the `hidden` attribute, so the windows' own open/close code stays as it is.
// The Ölçek window (ai-ui.js) and the render modal keep their own handling; a handler that already moved focus calls
// preventDefault, and trapTab then leaves the key alone (nested windows).
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]:not([tabindex="-1"])';

export const focusables = (el) => [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.getClientRects().length && !n.closest('[hidden], [inert]'));

// Keeps a Tab press inside `el`.
export function trapTab(el, e) {
  if (e.key !== 'Tab' || e.defaultPrevented) return;
  const f = focusables(el);
  if (!f.length) { e.preventDefault(); return; }
  const i = f.indexOf(document.activeElement);
  const n = i < 0 ? f[e.shiftKey ? f.length - 1 : 0] : f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length];
  e.preventDefault(); n.focus();
}

let lastOutside = null; // the element that had focus before a window opened (focus can move in before we hear of the open)
const open = new Set();
// Event targets still identify the modal when its own Escape handler has already hidden it.
const overlays = '[data-modal], #cmp, #viewer, #lightbox, #calib';
export function overlayOpen(event) {
  return !!(event?.target.closest?.(overlays) || document.querySelector(`dialog[open], :is(${overlays}):not([hidden])`));
}
addEventListener('focusin', (e) => { if (![...open].some((m) => m.contains(e.target))) lastOutside = e.target; }, true);

// Wires one modal (its outer element, the one that gets `hidden`). Idempotent.
export function modal(el) {
  if (!el || el.dataset.modal) return;
  el.dataset.modal = '1';
  let back = null;
  const sync = () => {
    if (!el.hidden && !open.has(el)) {
      open.add(el);
      back = el.contains(document.activeElement) ? lastOutside : document.activeElement;
      requestAnimationFrame(() => { // after the opener's own focus() call, if it made one
        if (el.hidden || el.contains(document.activeElement)) return;
        const box = el.querySelector('[role=dialog]') || el, f = focusables(box);
        (f.find((n) => n.matches('[autofocus], [role=tab][aria-selected=true]')) || f[0] || box).focus({ preventScroll: true });
      });
    } else if (el.hidden && open.has(el)) {
      open.delete(el);
      const b = back; back = null;
      const a = document.activeElement;
      if (b?.isConnected && !b.closest('[hidden]') && (!a || a === document.body || el.contains(a))) b.focus({ preventScroll: true });
    }
  };
  new MutationObserver(sync).observe(el, { attributes: true, attributeFilter: ['hidden'] });
  el.addEventListener('keydown', (e) => trapTab(el, e));
  sync();
}
export const modals = (...sel) => sel.forEach((s) => modal(document.querySelector(s)));

// Shortcut labels: ⌘ on Apple devices, Ctrl elsewhere. kbd('Z') = "⌘Z" / "Ctrl+Z". Static markup marks a label with
// data-kbd="<key>" (its text) or data-kbd-title="… {mod}+D …" (its title); kbdLabels() fills them in.
export const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = IS_MAC ? '⌘' : 'Ctrl';
export const kbd = (k) => (IS_MAC ? '⌘' + k : 'Ctrl+' + k);
export function kbdLabels(root = document) {
  root.querySelectorAll('[data-kbd]').forEach((n) => { n.textContent = kbd(n.dataset.kbd); });
  root.querySelectorAll('[data-kbd-title]').forEach((n) => { n.title = n.dataset.kbdTitle.replaceAll('{mod}', MOD); });
}
kbdLabels();

// Form validation in Turkish: the browser's own messages come in the browser's language. data-msg-missing on a field
// overrides the empty-field text.
export function validityText(el) {
  const v = el.validity, n = (x) => String(x).replace('.', ',');
  if (v.valueMissing) return el.dataset.msgMissing || (el.type === 'file' ? 'Bir dosya seç.' : 'Bu alanı doldur.');
  if (v.badInput) return 'Bir sayı yaz.';
  if (v.rangeUnderflow) return `En az ${n(el.min)} olmalı.`;
  if (v.rangeOverflow) return `En çok ${n(el.max)} olmalı.`;
  if (v.stepMismatch) return `${n(el.step)} ve katları olmalı.`;
  if (v.tooLong) return `En çok ${el.maxLength} karakter.`;
  if (v.typeMismatch) return el.type === 'url' ? 'Geçerli bir adres yaz (https://…).' : el.type === 'email' ? 'Geçerli bir e-posta yaz.' : 'Geçersiz değer.';
  if (v.patternMismatch) return el.title || 'Biçim uygun değil.';
  return '';
}
addEventListener('invalid', (e) => { const el = e.target; el.setCustomValidity(''); const t = validityText(el); if (t) el.setCustomValidity(t); }, true);
addEventListener('input', (e) => { if (e.target.setCustomValidity && e.target.validationMessage) e.target.setCustomValidity(''); }, true);

// Keep application-level shortcuts from affecting the window underneath this dialog.
addEventListener('keydown', (e) => { if (document.querySelector('.ask-dialog[open]')) e.stopImmediatePropagation(); }, true);

// Small confirmation and text-entry dialogs, including when another modal is already open.
export function ask(message, { value, confirmLabel = 'Onayla' } = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog'), form = document.createElement('form');
    dialog.className = 'ask-dialog'; dialog.setAttribute('aria-label', message); form.method = 'dialog';
    const text = document.createElement('p'); text.textContent = message; form.append(text);
    let input;
    if (value !== undefined) { input = document.createElement('input'); input.value = value; input.setAttribute('aria-label', message); input.maxLength = 80; form.append(input); }
    const row = document.createElement('div'); row.className = 'row';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Vazgeç';
    const ok = document.createElement('button'); ok.type = 'submit'; ok.className = 'on'; ok.textContent = confirmLabel;
    row.append(cancel, ok); form.append(row); dialog.append(form); document.body.append(dialog);
    const finish = (result) => { dialog.close(); dialog.remove(); resolve(result); };
    cancel.onclick = () => finish(value === undefined ? false : null);
    form.onsubmit = (e) => { e.preventDefault(); finish(input ? input.value : true); };
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(value === undefined ? false : null); });
    dialog.showModal(); (input || cancel).focus(); if (input) input.select();
  });
}

// File pickers: a label around a hidden <input type=file> is not focusable, so make it a keyboard button
// (Enter / Space opens the picker), and announce every chosen file for screen readers. Inputs that are not
// hidden (batch drop zones) and drops with their own tabindex/handler (plan, DXF) already work.
export function filePickers() {
  document.querySelectorAll('label:not([tabindex]) > input[type=file][hidden]').forEach((i) => {
    const l = i.parentElement; l.tabIndex = 0; l.setAttribute('role', 'button'); l.dataset.fp = '';
  });
  document.addEventListener('keydown', (e) => {
    const l = e.target.closest?.('label[data-fp]');
    if (l && e.target === l && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); l.querySelector('input').click(); }
  });
  const say = Object.assign(document.createElement('div'), { className: 'sr-only' });
  say.setAttribute('role', 'status'); say.setAttribute('aria-live', 'polite'); document.body.append(say);
  document.addEventListener('change', (e) => { // capture: runs before handlers that clear the input
    const i = e.target, n = i.files?.length;
    if (i.type !== 'file' || !n) return;
    say.textContent = /image/.test(i.accept) ? `${n} fotoğraf seçildi` : `${i.files[0].name} seçildi`;
  }, true);
}
filePickers();
