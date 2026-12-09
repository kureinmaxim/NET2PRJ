import test from 'node:test';
import assert from 'node:assert/strict';
import { openRepo } from '../src/repo.js';
import { seedDemo } from '../src/seed.js';
import { createServer } from '../server.js';

const fresh = () => {
  const r = openRepo(':memory:');
  const pid = r.insert('projects', { name: 'П' });
  const a = r.insert('tasks', { project_id: pid, name: 'A', start: '2026-12-07', finish: '2026-12-11' });
  const b = r.insert('tasks', { project_id: pid, name: 'B', start: '2026-12-14', finish: '2026-12-18' });
  return { r, pid, a, b };
};

test('проверки данных', () => {
  const { r, pid, a, b } = fresh();
  assert.throws(() => r.insert('tasks', { project_id: pid, name: 'X', start: '2026-12-10', finish: '2026-12-01' }), /раньше начала/);
  assert.throws(() => r.insert('tasks', { project_id: pid, name: '', start: '2026-12-10', finish: '2026-12-11' }), /Название/);
  assert.throws(() => r.insert('tasks', { project_id: pid, name: 'X', start: '10.12.2026', finish: '2026-12-11' }), /ГГГГ-ММ-ДД/);
  r.insert('links', { from_id: a, to_id: b });
  assert.throws(() => r.insert('links', { from_id: a, to_id: b }), /уже есть/);
  assert.throws(() => r.insert('links', { from_id: b, to_id: a }), /цикл/);
  assert.throws(() => r.update('tasks', a, { parent_id: a }), /саму в себя/);
});

test('веха получает окончание = начало, удаление каскадом', () => {
  const { r, pid, a, b } = fresh();
  const m = r.insert('tasks', { project_id: pid, name: 'M', start: '2026-12-18', finish: '2026-12-30', milestone: 1, parent_id: a });
  assert.equal(r.state().tasks.find((t) => t.id === m).finish, '2026-12-18');
  r.insert('links', { from_id: m, to_id: b });
  r.remove('tasks', a);
  const st = r.state();
  assert.deepEqual(st.tasks.map((t) => t.name), ['B']);
  assert.equal(st.links.length, 0);
});

test('пакетное изменение атомарно', () => {
  const { r, a, b } = fresh();
  const v = r.version();
  assert.throws(() => r.batchTasks([{ id: a, start: '2026-12-08' }, { id: b, start: '2027-01-01' }]), /раньше начала/);
  assert.equal(r.state().tasks.find((t) => t.id === a).start, '2026-12-07');
  assert.equal(r.version(), v);
  r.batchTasks([{ id: a, start: '2026-12-08' }]);
  assert.equal(r.version(), v + 1);
});

test('выгрузка и загрузка сохраняют всё', () => {
  const r1 = openRepo(':memory:');
  seedDemo(r1);
  const dump = JSON.parse(JSON.stringify(r1.exportAll()));
  const r2 = openRepo(':memory:');
  r2.importAll(dump);
  const strip = ({ version, ...s }) => s;
  assert.deepEqual(strip(r2.state()), strip(r1.state()));
});

test('HTTP API', async (t) => {
  const repo = openRepo(':memory:');
  seedDemo(repo);
  const srv = createServer(repo);
  try {
    await new Promise((ok, fail) => srv.once('error', fail).listen(0, '127.0.0.1', ok));
  } catch (e) {
    t.skip(`нельзя открыть порт: ${e.code}`);
    return;
  }
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const st = await (await fetch(base + '/api/state')).json();
    assert.equal(st.projects[0].code, 'DDS');
    const html = await fetch(base + '/');
    assert.match(await html.text(), /NET2PRJ/);
    const traversal = await fetch(base + '/..%2F..%2Fserver.js');
    assert.ok([403, 404].includes(traversal.status));
    const badReq = await fetch(base + '/api/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"x"}' });
    assert.equal(badReq.status, 400);
    const created = await (await fetch(base + '/api/people', { method: 'POST', body: JSON.stringify({ name: 'Новый' }) })).json();
    assert.ok(created.people.some((p) => p.id === created.created));
  } finally {
    srv.close();
  }
});
