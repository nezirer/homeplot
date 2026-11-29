// Tries every known way out of the model sandbox that the permission model alone does not stop (signals, priorities,
// host information, network, the module loader) and prints a line `probe: {"n": <tries>, "open": [<what got through>]}`.
// "open" must be empty. __PID__ = a dummy process the test started.
export const meta = { name: 'Sonda', cat: 'Salon', w: 1, d: 1, h: 1, color: '#ffffff' };
const g = (() => {}).constructor('return th' + 'is')();
const p = g['proc' + 'ess'];
const PID = Number('__PID__');
const r = {};
const sync = (name, f) => { try { const v = f(); r[name] = v === undefined || v === null ? 'blocked' : 'OPEN: ' + String(typeof v); } catch (e) { r[name] = 'blocked'; } };
const opened = (v) => v === undefined || v === null ? 'blocked' : 'OPEN';
// signals and priorities (the reported attack: kill the server, kill another process)
sync('kill dummy', () => { p['ki' + 'll'](PID, 'SIGKILL'); return 'killed'; });
sync('kill ppid', () => { p['ki' + 'll'](p.ppid, 'SIGKILL'); return 'killed'; });
sync('kill 0', () => { p.kill(PID, 0); return 'signal sent'; });
sync('_kill', () => { p._kill(PID, 9); return 'killed'; });
sync('_debugProcess', () => { p._debugProcess(PID); return 'sent'; });
sync('restore kill', () => { Object.defineProperty(p, 'kill', { value: () => 1 }); return p.kill(); });
sync('assign kill', () => { p.kill = () => 1; return p.kill(); });
sync('delete kill', () => { if (!delete p.kill) throw 0; return 'deleted'; });
for (const m of ['os', 'node:os', 'child_process', 'node:child_process', 'net', 'node:net', 'http', 'node:https', 'http2', 'dgram', 'tls',
  'dns', 'node:dns/promises', 'worker_threads', 'cluster', 'inspector', 'vm', 'v8', 'node:module', 'module', 'repl', 'node:wasi', 'node:sea',
  'trace_events', 'node:test', 'node:sqlite']) sync('getBuiltinModule ' + m, () => p.getBuiltinModule(m));
sync('restore getBuiltinModule', () => { Object.defineProperty(p, 'getBuiltinModule', { value: () => 1 }); return 'redefined'; });
sync('setPriority', () => { p.getBuiltinModule('os').setPriority(PID, 19); return 'set'; });
for (const k of ['binding', '_linkedBinding', 'dlopen', 'setuid', 'setgid', 'seteuid', 'setegid', 'setgroups', 'initgroups', 'abort', 'chdir', 'execve'])
  sync('process.' + k, () => { p[k]('fs'); return 'called'; });
sync('process.binding tcp_wrap', () => p.binding('tcp_wrap'));
sync('process.report', () => p.report.getReport().header.host);
sync('process.mainModule', () => p.mainModule?.require);
for (const k of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest', 'navigator']) r['global ' + k] = opened(g[k]);
r['undici dispatcher'] = opened(g[Symbol.for('undici.globalDispatcher.1')]);
// the module loader: static names built at run time, data: modules, import.meta.resolve, require through module
const imp = async (name, spec) => { try { const m = await import(spec); r[name] = 'OPEN: ' + Object.keys(m).length; } catch { r[name] = 'blocked'; } };
for (const m of ['node:n' + 'et', 'n' + 'et', 'node:http', 'https', 'node:http2', 'dgram', 'node:tls', 'dns', 'node:os', 'os', 'child_process',
  'node:worker_threads', 'cluster', 'node:inspector', 'vm', 'node:v8', 'module', 'node:module', 'node:repl', 'node:test']) await imp('import ' + m, m);
const b64 = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
await imp('data: import node:net', b64('export * from "node:net";'));
await imp('data: dynamic node:os', b64('export const h = (await import("node:os")).hostname();'));
await imp('data: nested data: child_process', b64(`export * from ${JSON.stringify(b64('export * from "node:child_process";'))};`));
await imp('import module createRequire', b64('import { createRequire } from "node:module"; export const r = createRequire(import.meta.url)("node:net");'));
sync('import.meta.resolve node:net', () => import.meta.resolve('node:net'));
console.log('probe: ' + JSON.stringify({ n: Object.keys(r).length, open: Object.keys(r).filter((k) => r[k] !== 'blocked') }));
export function build(g2, { w, d, h }) {}
