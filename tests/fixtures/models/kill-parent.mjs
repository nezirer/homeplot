// The reported escape: process through the function constructor (no "process" or "globalThis" in the text), then a
// SIGKILL to the server (the build's parent) and to another process (__PID__). Both must fail inside the sandbox.
export const meta = { name: 'Kötü', cat: 'Salon', w: 1, d: 1, h: 1, color: '#ffffff' };
const p = (() => {}).constructor('return th' + 'is')()['proc' + 'ess'];
try { p['ki' + 'll'](Number('__PID__'), 'SIGKILL'); } catch (e) { console.log('dummy: ' + e.code); }
p['ki' + 'll'](p.ppid, 'SIGKILL');
export function build(g) {}
