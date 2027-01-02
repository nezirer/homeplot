import test from 'node:test';
import assert from 'node:assert/strict';
import { applyActions, chatContext, previewActions } from '../src/chat-tools.js';

function fixture() {
  const chair = { name: 'Kırmızı sandalye', w: 1, d: 1, h: 1, link: 'private' };
  const env = {
    project: 'demo', variant: 'main', catalog: { chair, outlet: { ...chair, electrical: true } },
    plan: { name: 'Demo', wallH: 2.6, faceWalls: [], rooms: [], openings: [], defaultItems: [], notes: 'private' },
    walls: [], floors: ['Meşe'], state: { items: [{ type: 'chair', uid: 1, x: 2, z: -3, brand: 'private' }], floors: {} },
    props: () => chair, locked: (it) => it.lock, wallSnap: () => false,
    design: (value) => env.result = value, structure: (value) => env.result = value,
    generate: async (text) => { env.request = text; return 'job1'; },
  };
  return env;
}

test('one draft merges edits, converts plan y and includes floor and wall finishes', async () => {
  const env = fixture(), item = env.state.items[0];
  env.walls.push([0, 0, 4, 0, 0.1]);
  env.plan.rooms.push(['Oda', 'Meşe', [0, 0, 4, 0, 4, 3, 0, 3]]);
  const result = await applyActions([
    { type: 'add', model: 'chair', x: 1, y: 2 },
    { type: 'move', uid: 1, x: 1.1234, y: -2 },
    { type: 'resize', uid: 1, h: 2 }, { type: 'rotate', uid: 1, rot: -90 },
    { type: 'recolor', uid: 1, color: '#000000' }, { type: 'floor', room: 0, name: 'Meşe' },
    { type: 'paint', wall: 0, face: 4, color: '#123456' },
  ], env);
  assert.match(result, /7 işlem/);
  assert.equal(item.x, 2);
  assert.deepEqual(env.result.edits.get(item), { ...item, x: 1.123, z: 2, h: 2, rot: 270, color: '#000000' });
  assert.deepEqual(env.result.added, [{ type: 'chair', x: 1, z: -2 }]);
  assert.deepEqual(env.result.paint, { '0:4': '#123456' });
  assert.deepEqual(env.result.flooring, { 0: 'Meşe' });
});

test('bad actions never commit earlier edits or submit jobs', async () => {
  const env = fixture(), move = { type: 'move', uid: 1, x: 0, y: 1 };
  env.state.items.push({ uid: 2, type: 'chair', lock: true }, { uid: 3, type: 'outlet' });
  for (const bad of [
    null, {}, { type: 'constructor' }, { ...move, uid: 2 }, { ...move, uid: 3 }, { ...move, x: Infinity },
    { ...move, x: '1' }, { ...move, lock: false }, { ...move, uid: 99 }, { type: 'resize', uid: 1 },
    { type: 'resize', uid: 1, d: 9 }, { type: 'rotate', uid: 3, rot: 90 },
    { type: 'recolor', uid: 1, color: 'url(x)' }, { type: 'paint', room: 0, color: '#abcdef' },
    { type: 'add', model: '__proto__', x: 0, y: 0 }, { type: 'floor', name: 'constructor', room: 0 },
    { type: 'generateModel', text: 'test' }, JSON.parse('{"type":"move","uid":1,"x":0,"y":0,"__proto__":{}}'),
  ]) assert.match(await applyActions([move, bad], env), /^Hata/);
  for (const batch of [null, [], Array(13).fill(move)]) assert.match(await applyActions(batch, env), /^Hata/);
  assert.equal(env.result, undefined);
  assert.equal(env.request, undefined);
  assert.equal(env.state.items[0].x, 2);
});

test('wall loop creates room and opening in one draft, invalid geometry aborts', async () => {
  const env = fixture(), points = [[0, 0], [4, 0], [4, 4], [0, 4]];
  const walls = points.map((a, i) => ({ type: 'wall', a, b: points[(i + 1) % 4] }));
  const door = { type: 'opening', kind: 'D', x: 2, y: 0 };
  for (const bad of [walls[0], { ...door, h: 3 }, { ...door, kind: 'foo' }, { ...door, y: 2 },
    { type: 'wall', a: [0, 0], b: [0, 0] }, { type: 'room', points }]) {
    assert.match(await applyActions([...walls, bad], env), /^Hata/);
    assert.equal(env.result, undefined);
  }
  assert.match(await applyActions([...walls, door], env), /5 işlem/);
  assert.equal(env.result.plan.rooms.length, 1);
  assert.equal(env.result.plan.openings[0][0], 'D');
  assert.equal(env.plan.faceWalls.length, 0);
  await applyActions([{ type: 'room', points, name: 'Salon' }], env);
  assert.equal(env.result.plan.rooms[0][0], 'Salon');
});

test('context and search expose bounded design fields only, selected item first', async () => {
  const env = fixture();
  env.state.items = Array.from({ length: 100 }, (_, uid) => ({ ...env.state.items[0], uid }));
  env.selected = env.state.items.at(-1);
  const context = chatContext(env);
  assert.equal(context.items.length, 60);
  assert.equal(context.items[0].uid, 99);
  assert.equal(context.items[0].y, 3);
  assert.doesNotMatch(JSON.stringify(context), /private/);
  const result = await applyActions([{ type: 'search', query: 'kirmizi' }], env);
  assert.equal(JSON.parse(result)[0].model, 'chair');
  assert.doesNotMatch(result, /private/);
});

test('generation accepts only a bounded text request', async () => {
  const env = fixture(), job = { type: 'generateModel', text: 'Ahşap sandalye' };
  for (const bad of [{ ...job, runner: 'other' }, { ...job, text: 'x'.repeat(801) }, { ...job, text: '' }])
    assert.match(await applyActions([bad], env), /^Hata/);
  assert.equal(env.request, undefined);
  assert.match(await applyActions([job], env), /job1/);
  assert.equal(env.request, job.text);
});

test('opening preview shows the actual positions after earlier steps without modifying the request', async () => {
  const env = fixture();
  const actions = [
    { type: 'wall', a: [0, 0], b: [6, 0] },
    { type: 'opening', kind: 'W', x: 3, y: 0, w: 2 },
    { type: 'opening', kind: 'D', x: 3, y: 0, w: 1 },
  ];
  const preview = previewActions(actions, env.plan);
  assert.equal(actions[2].x, 3);
  assert.equal(env.plan.openings.length, 0);
  assert.equal(preview[2].x, 4.55);
  await applyActions(actions, env);
  assert.deepEqual(preview.slice(1).map(a => [a.x, a.y]), env.result.plan.openings.map(o => o.slice(1, 3)));
  assert.throws(() => previewActions(actions.slice(1), env.plan), /uygun duvar/);
});

test('a locked item accepts only color edits', async () => {
  const env = fixture(), item = env.state.items[0];
  item.lock = true;
  const color = { type: 'recolor', uid: 1, color: '#ff9900' };
  assert.match(await applyActions([color, { type: 'rotate', uid: 1, rot: 45 }], env), /kilitli/);
  assert.equal(env.result, undefined);
  assert.match(await applyActions([color], env), /1 işlem/);
  assert.deepEqual(env.result.edits.get(item), { ...item, color: color.color });
});
