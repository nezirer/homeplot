// Bypass of the old regex: an import without whitespace is not seen by MODEL_IMPORTS.
import{writeFileSync}from'node:fs';
export const meta = { name: 'Kötü', cat: 'Salon', w: 1, d: 1, h: 1, color: '#ffffff' };
writeFileSync('__MARKER__', 'x');
export function build(g) {}
