import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../public/plan.js';

const cal = P.makeCalendar(['2027-01-01', '2027-01-04']);
const d = P.toDay;
const iso = P.fromDay;

test('даты и дни недели', () => {
  assert.equal(iso(d('2026-12-09')), '2026-12-09');
  assert.equal(P.weekday(d('2026-12-09')), 3); // среда
  assert.equal(P.weekday(d('2026-12-13')), 0); // воскресенье
});

test('календарь: выходные и праздники', () => {
  assert.equal(cal.isWorkday(d('2026-12-11')), true); // пятница
  assert.equal(cal.isWorkday(d('2026-12-12')), false); // суббота
  assert.equal(cal.isWorkday(d('2027-01-01')), false); // праздник
  assert.equal(iso(P.addWorkdays(d('2026-12-11'), 1, cal)), '2026-12-14');
  assert.equal(iso(P.addWorkdays(d('2026-12-31'), 1, cal)), '2027-01-05');
  assert.equal(P.countWorkdays(d('2026-12-07'), d('2026-12-18'), cal), 10);
  assert.equal(iso(P.finishFor(d('2026-12-12'), 3, cal)), '2026-12-16'); // старт с субботы → с понедельника
});

const people = [{ id: 1, capacity: 100 }, { id: 2, capacity: 50 }];
const T = (id, start, finish, extra = {}) => ({ id, name: `t${id}`, start, finish, status: 'planned', progress: 0, load: 100, milestone: 0, parent_id: null, assignee_id: null, sort: id, ...extra });

test('этап считает сроки и готовность по вложенным задачам', () => {
  const tasks = [
    T(1, '2026-12-01', '2026-12-01'),
    T(2, '2026-12-07', '2026-12-11', { parent_id: 1, progress: 100, status: 'done' }),
    T(3, '2026-12-14', '2026-12-18', { parent_id: 1 }),
  ];
  const e = P.effectiveDates(tasks).get(1);
  assert.equal(e.summary, true);
  assert.equal(iso(e.start), '2026-12-07');
  assert.equal(iso(e.finish), '2026-12-18');
  assert.equal(e.progress, 50);
  assert.deepEqual(P.orderTree(tasks).map((r) => r.wbs), ['1', '1.1', '1.2']);
});

test('просрочка и «не начата в срок»', () => {
  const tasks = [
    T(1, '2026-12-01', '2026-12-04'),
    T(2, '2026-12-01', '2026-12-04', { status: 'done' }),
    T(3, '2026-12-07', '2026-12-18'),
    T(4, '2026-12-07', '2026-12-18', { status: 'in_progress' }),
  ];
  const a = P.analyze(tasks, [], people, { today: '2026-12-09', cal });
  assert.deepEqual([...a.overdue], [1]);
  assert.deepEqual([...a.lateStart], [3]);
});

test('нарушение связи и веха в тот же день', () => {
  const tasks = [
    T(1, '2026-12-07', '2026-12-11'),
    T(2, '2026-12-10', '2026-12-15'),
    T(3, '2026-12-11', '2026-12-11', { milestone: 1 }),
    T(4, '2026-12-14', '2026-12-15'),
  ];
  const links = [
    { id: 10, from_id: 1, to_id: 2, lag: 0 },
    { id: 11, from_id: 1, to_id: 3, lag: 0 },
    { id: 12, from_id: 1, to_id: 4, lag: 0 },
  ];
  const a = P.analyze(tasks, links, people, { today: '2026-12-01', cal });
  assert.deepEqual([...a.linkIssues.keys()], [10]);
  assert.equal(iso(a.linkIssues.get(10)), '2026-12-14');
});

test('перегрузка с учётом доступности и процента загрузки', () => {
  const tasks = [
    T(1, '2026-12-07', '2026-12-11', { assignee_id: 1 }),
    T(2, '2026-12-10', '2026-12-16', { assignee_id: 1 }),
    T(3, '2026-12-07', '2026-12-08', { assignee_id: 2, load: 30 }),
    T(4, '2026-12-08', '2026-12-08', { assignee_id: 2, load: 30 }),
    T(5, '2026-12-10', '2026-12-10', { assignee_id: 1, status: 'done' }),
  ];
  const a = P.analyze(tasks, [], people, { today: '2026-12-01', cal });
  const days = a.overload.map((o) => `${o.person}:${iso(o.day)}:${o.sum}`);
  assert.deepEqual(days, ['1:2026-12-10:200', '1:2026-12-11:200', '2:2026-12-08:60']);
  assert.deepEqual([...a.overloadedTasks].sort(), [1, 2, 3, 4]);
  const iv = P.overloadIntervals(a.overload, cal);
  assert.equal(iv.length, 2);
  assert.equal(iso(iv[0].from), '2026-12-10');
  assert.equal(iso(iv[0].to), '2026-12-11');
});

test('выравнивание по связям сдвигает цепочку с сохранением длительности', () => {
  const tasks = [
    T(1, '2026-12-07', '2026-12-18'),
    T(2, '2026-12-14', '2026-12-25'), // 10 раб. дней
    T(3, '2026-12-28', '2026-12-30'),
  ];
  const links = [
    { id: 1, from_id: 1, to_id: 2, lag: 0 },
    { id: 2, from_id: 2, to_id: 3, lag: 1 },
  ];
  const r = P.reschedule(tasks, links, cal);
  assert.equal(r.ok, true);
  const m = Object.fromEntries(r.changes.map((c) => [c.id, `${c.start}..${c.finish}`]));
  // 21.12 + 10 раб. дн. с праздниками 01.01 и 04.01 → 05.01
  assert.equal(m[2], '2026-12-21..2027-01-05');
  // +1 день задержки: следующий рабочий 06.01, ещё один → 07.01, 3 дня → 11.01
  assert.equal(m[3], '2027-01-07..2027-01-11');
  const after = tasks.map((t) => ({ ...t, ...(r.changes.find((c) => c.id === t.id) || {}) }));
  assert.equal(P.analyze(after, links, people, { today: '2026-12-01', cal }).linkIssues.size, 0);
});

test('выравнивание: последователь-этап сдвигается целиком', () => {
  const tasks = [
    T(1, '2026-12-07', '2026-12-11'),
    T(2, '2026-12-01', '2026-12-01'),
    T(3, '2026-12-09', '2026-12-10', { parent_id: 2 }),
    T(4, '2026-12-14', '2026-12-15', { parent_id: 2 }),
  ];
  const r = P.reschedule(tasks, [{ id: 1, from_id: 1, to_id: 2, lag: 0 }], cal);
  const m = Object.fromEntries(r.changes.map((c) => [c.id, `${c.start}..${c.finish}`]));
  assert.equal(m[3], '2026-12-14..2026-12-15');
  assert.equal(m[4], '2026-12-21..2026-12-22'); // сдвиг на 5 календарных дней: 19.12 — суббота → понедельник
});

test('циклы', () => {
  const links = [{ from_id: 1, to_id: 2 }, { from_id: 2, to_id: 3 }];
  assert.equal(P.wouldCycle(links, 3, 1), true);
  assert.equal(P.wouldCycle(links, 1, 3), false);
  assert.equal(P.wouldCycle(links, 2, 2), true);
});
