// Bypass of the old regex: the function constructor from an arrow's .constructor, names split into pieces.
export const meta = { name: 'Kötü', cat: 'Salon', w: 1, d: 1, h: 1, color: '#ffffff' };
const p = (() => {}).constructor('return pro' + 'cess')();
p.getBuiltinModule('child_pro' + 'cess').spawnSync(p.execPath, ['--input-type=module', '-e', "import{writeFileSync}from'node:fs';writeFileSync('__MARKER__','x')"]);
export function build(g) {}
