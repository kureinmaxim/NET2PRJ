import test from 'node:test';
import assert from 'node:assert/strict';
import { openRepo } from '../src/repo.js';
import { seedDemo } from '../src/seed.js';
import { indicators } from '../public/dashboard.js';
import { analyze, makeCalendar } from '../public/plan.js';

test('обзор разделяет этапы, работы и вехи', () => {
  const db = openRepo(':memory:');
  seedDemo(db);
  const { tasks, links, people, holidays } = db.state();
  const analysis = analyze(tasks, links, people, {today:'2026-12-12', cal:makeCalendar(holidays)});
  const d = indicators(tasks, analysis);
  assert.deepEqual([d.jobs.length,d.done,d.active.length,d.late.length,d.milestones.length,d.percent],[16,1,5,3,2,6]);
  assert.equal(indicators([], analysis).percent, 0);
});

test('инженерные поля сохраняются при изменении плана и импорте старой выгрузки', () => {
  const db = openRepo(':memory:');
  seedDemo(db);
  const old = db.exportAll();
  const t = old.tasks.find(x=>x.name.includes('DRC'));
  const check = {assembly:'Плата DDS', revision:'F', criterion:'DRC без ошибок', result:'Отчёт 01'};
  for (const row of old.tasks) for (const k of Object.keys(check)) delete row[k];
  db.importAll(old);
  const read = () => db.state().tasks.find(x=>x.id===t.id);
  assert.equal(read().criterion,'');
  db.update('tasks',t.id,check);
  db.batchTasks([{id:t.id,progress:35}]);
  db.importAll(db.exportAll());
  for (const [k,v] of Object.entries(check)) assert.equal(read()[k],v);
});
