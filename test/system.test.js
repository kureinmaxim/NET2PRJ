import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../public/system.js';
import * as P from '../public/plan.js';
import {openRepo} from '../src/repo.js';
import {seedDemo} from '../src/seed.js';

const cal=P.makeCalendar(['2026-12-14']);
const fixture=()=>{
  const d=M.example();
  d.start='2026-12-13';
  M.addBlock(d);
  return d;
};

test('четыре блока, встречные физические линии и рабочий календарь',()=>{
  const d=fixture();
  M.addWire(d,d.blocks[1].id,d.blocks[0].id);
  const {tasks,links}=M.buildSystem(d,cal,[]);
  assert.equal(tasks.filter(t=>t.kind==='Блок').length,4);
  assert.equal(tasks.find(t=>t.kind==='Стойка').start,'2026-12-15');
  assert.equal(tasks.filter(t=>t.end_a).length,7);
  assert.equal(P.analyze(tasks,links,[],{today:d.start,cal}).linkIssues.size,0);
  assert.equal(M.layers(tasks,links).at(-1)[0].milestone,1);
  const internal=tasks.find(t=>t.name==='К6');
  const build=tasks.find(t=>t.name.startsWith('Сборка · Б2'));
  assert.ok(P.hasPath(links,internal.id,build.id));
  for (const t of tasks.filter(t=>t.kind==='Блок')) {
    const test=tasks.find(x=>x.parent_id===t.id && x.name.startsWith('Проверка'));
    assert.ok(P.hasPath(links,test.id,tasks.at(-1).id));
  }
});

test('нельзя соединить узел с собой, задать ноль дней или создать цикл',()=>{
  const d=fixture();
  d.wires[0].to=d.wires[0].from;
  assert.throws(()=>M.validate(d),/разных/);
  d.wires=[];
  d.days.design=0;
  assert.throws(()=>M.validate(d),/365/);
  assert.throws(()=>M.layers([{id:1}],[{from_id:1,to_id:1}]),/Цикл/);
});

test('файл одного проекта переносит концы кабелей, статусы, назначения и связи без замены других проектов',()=>{
  const r=openRepo(':memory:');
  seedDemo(r);
  const before=r.state(),d=fixture();
  d.blocks[0].owner=before.people[0].id;
  const pid=r.addProject(M.buildSystem(d,cal,before.people));
  const first=r.state().tasks.find(t=>t.project_id===pid && t.kind==='ВЧ-модуль');
  r.update('tasks',first.id,{status:'done',result:'Акт 1'});
  const s=r.state(),tasks=s.tasks.filter(t=>t.project_id===pid);
  const file=M.projectFile(s.projects.find(p=>p.id===pid),tasks,s.links.filter(l=>tasks.some(t=>t.id===l.from_id)),s.people);
  file.tasks.reverse();
  const copy=r.addProject(JSON.parse(JSON.stringify(file)));
  r.remove('projects',pid);
  const st=r.state(), cloned=st.tasks.filter(t=>t.project_id===copy);
  assert.equal(cloned.length,tasks.length);
  assert.deepEqual(st.people,before.people);
  assert.deepEqual(st.holidays,before.holidays);
  assert.deepEqual(st.tasks.filter(t=>t.project_id!==copy),before.tasks);
  assert.equal(st.links.length,before.links.length+file.links.length);
  const part=cloned.find(t=>t.kind==='ВЧ-модуль');
  assert.deepEqual([part.status,part.result,part.assignee_id],['done','Акт 1',first.assignee_id]);
  for (const wire of cloned.filter(t=>t.end_a)) for (const key of ['end_a','end_b']) {
    assert.equal(cloned.find(t=>t.id===wire[key]).name,tasks.find(t=>t.id===tasks.find(w=>w.name===wire.name)[key]).name);
  }
  const r2=openRepo(':memory:');
  r2.importAll(r.exportAll());
  assert.deepEqual(r2.state().tasks,st.tasks);
  assert.throws(()=>r.addProject({...file,links:[{from_id:99999,to_id:first.id}]}),/ссылка/);
  assert.deepEqual(r.state(),st);
});

test('удаление DDS не удаляет сотрудников, назначенных на рабочие задачи',()=>{
  const r=openRepo(':memory:'),tmp=openRepo(':memory:');
  seedDemo(tmp);
  const {projects,people,tasks,links}=tmp.state();
  const id=r.addProject(M.projectFile(projects[0],tasks,links,people),true);
  const person=r.state().people[0].id;
  const project_id=r.insert('projects',{name:'Рабочий'});
  r.insert('tasks',{project_id,name:'А',assignee_id:person,start:'2026-12-15',finish:'2026-12-16'});
  r.remove('projects',id);
  assert.deepEqual(r.state().people.map(p=>p.id),[person]);
  assert.deepEqual(r.state().holidays,[]);
  assert.equal(r.state().tasks.length,1);
});
