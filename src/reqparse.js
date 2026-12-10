// Pure parser for the one-box "Yeni çizim isteği": first line = name, rest = details, sizes (cm) pulled from the text.
const N = '(\\d+(?:[.,]\\d+)?)', UNIT = '\\s*(mm|cm|m)?(?![\\p{L}\\d])';
const toCm = (v, u) => Math.round(parseFloat(String(v).replace(',', '.')) * (u === 'm' ? 100 : u === 'mm' ? 0.1 : 1)) || null;

// shortcut: "A x B" with two numbers reads as en × derinlik and cm is assumed unless a unit follows; upgrade if m-vs-cm guessing is needed.
export function parseSize(text) {
  const t = String(text);
  const dims = t.match(new RegExp(`${N}\\s*[x×*]\\s*${N}(?:\\s*[x×*]\\s*${N})?${UNIT}`, 'iu'));
  if (dims) { const u = dims[4]?.toLowerCase(); return { w: toCm(dims[1], u), d: toCm(dims[2], u), h: dims[3] ? toCm(dims[3], u) : null }; }
  const by = (re) => { const m = t.match(new RegExp(`(?<![\\p{L}])${re}\\s*:?\\s*${N}${UNIT}`, 'iu')); return m ? toCm(m[1], m[2]?.toLowerCase()) : null; };
  return { w: by('(?:en|genişlik)'), d: by('derinlik'), h: by('(?:yükseklik|boy)') };
}

export function parseRequest(text) {
  const t = String(text).trim(), nl = t.indexOf('\n'), first = (nl < 0 ? t : t.slice(0, nl)).trim();
  const long = first.length > 80;
  return { name: long ? first.slice(0, 60).trim() + '…' : first, text: long ? t : nl < 0 ? '' : t.slice(nl + 1).trim(), ...parseSize(t) };
}
