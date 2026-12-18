import test from 'node:test';
import assert from 'node:assert/strict';
import {headers,parseSchedule,sheetRows,nextYear,fields} from '../public/excel.js';
import {makeCalendar} from '../public/plan.js';
import {comparePlans,trace,scheduleIssues} from '../public/compare.js';
import {annualRows,balance,cents,hours,splitHours,mergeImportHours} from '../public/effort.js';
import {openRepo} from '../src/repo.js';
import {seedDemo} from '../src/seed.js';

const line=(uid,level,type,name,start,finish=start,extra={})=>Object.assign([uid,level,type,name],{8:start,9:finish,...extra});
function sample() {
  return [headers,
    line('root',0,'0_Модель','Сеть_28_01','2028-01-01','2028-06-30'),
    line('a',1,'0_Заказ','Заказ','2028-01-01','2028-06-30'),
    line('b',2,'0_Работа','Измерения','29.02.2028','2028-03-01',{4:'Руководитель',5:'Исполнитель',12:'В работе',14:'30%',28:'10,5'}),
    line('c',2,'0_Работа','Проверка','2028-03-02','2028-03-02',{24:'1',28:'0'}),
    line('d',1,'5_Веха ДТ','ДТ1.01 Сдача','2028-06-30','2028-06-30',{24:'1'})];
}
const plan=()=>parseSchedule(sample(),[['b','c','FS',0],['c','d','FS',2]]).file;
const options={source:'plan.xlsm',label:'test'};

test('Структура, трёхуровневое дерево, часы, статусы, связи и предупреждения',()=>{
  const {file,warnings}=parseSchedule(sample(),[['b','c','FS',1],['unknown','d','FS',1],['b','d','SS',0]]);
  assert.equal(warnings.length,2);
  const {tasks,links}=file;
  assert.deepEqual(tasks.map(t=>t.parent_id),[null,1,1,null]);
  assert.deepEqual(links,[{from_id:2,to_id:3,lag:1}]);
  assert.equal(fields(tasks[1])[headers[4]],'Руководитель');
  assert.equal(tasks[1].progress,30);
  assert.equal(tasks[1].status,'in_progress');
  assert.equal(hours(tasks[1])[2028],1050);
  assert.equal(tasks[2].milestone,0);
  assert.equal(hours(tasks[2])[2028],0);
  assert.equal(tasks[3].milestone,1);
  assert.deepEqual(comparePlans(parseSchedule(...sheetRows(file)).file,file),[]);
});

test('ошибочные структуры и даты отклоняются с номером строки',()=>{
  for (const [col,v] of [[0,'a'],[1,4],[8,'2028-02-30'],[14,120],[28,-1]]) {
    const rows=sample();
    rows[3][col]=v;
    assert.throws(()=>parseSchedule(rows),/строка 4/);
  }
  assert.throws(()=>parseSchedule([]),/Структура/);
  const rows=sample();
  rows[3][8]='46753.5';
  assert.equal(parseSchedule(rows).file.tasks[1].start,'2028-01-01');
});

test('новый год, 29 февраля, перенос часов и обнуление факта',()=>{
  const file=plan(), copy=nextYear(file,2029);
  assert.equal(copy.project.name,'Сеть_29_01');
  assert.equal(copy.tasks[1].start,'2029-02-28');
  assert.equal(copy.tasks[1].progress,0);
  assert.equal(hours(copy.tasks[1])[2029],1050);
  assert.equal(file.tasks[1].progress,30);
  assert.equal(file.tasks[1].start,'2028-02-29');
  assert.deepEqual(copy.links,file.links);
});

test('цель выдерживается до сотой часа, ноль и фиксации сохраняются',()=>{
  const fixed={value:100,locked:true,days:1};
  const rows=[fixed,{value:0,days:10},{value:100,days:1},{value:200,days:2},{days:1}];
  assert.deepEqual(balance(rows,501).map(r=>r.next),[100,0,100,201,100]);
  assert.deepEqual(balance([{days:2},{days:1}],100).map(r=>r.next),[67,33]);
  assert.throws(()=>balance(rows,50),/Закреплено/);
  assert.throws(()=>balance([fixed],101),/Нет доступных/);
  assert.throws(()=>cents('4.127'));
  const many=Array.from({length:38},(_,i)=>({days:i+1}));
  assert.equal(balance(many,cents('9850,93')).reduce((s,r)=>s+r.next,0),985093);
});

test('только работы выбранного года, завершённые закреплены, часы смежных лет раздельны',()=>{
  const tasks=plan().tasks,cal=makeCalendar();
  tasks[1].status='done';
  tasks[2].finish='2029-02-01';
  tasks[2].hours=splitHours(tasks[2],101,cal);
  const rows=annualRows(tasks,2028,cal);
  assert.equal(rows.length,2);
  assert.equal(rows[0].locked,true);
  const other=annualRows(tasks,2029,cal);
  assert.equal(other.length,1);
  assert.equal(rows[1].value+other[0].value,101);
});

test('цепочки в обе стороны, контрольная точка за директивным сроком',()=>{
  const file=plan();
  assert.deepEqual([...trace(file.links,2)],[3,4]);
  assert.deepEqual([...trace(file.links,4,true)],[3,2]);
  const rows=sample();
  rows.push(line('e',1,'5_Группа КТ','ДТ1.01','2028-07-01'),line('f',2,'5_Веха КТ','КТ1.01.1','2028-07-01'));
  assert.match(scheduleIssues(parseSchedule(rows).file.tasks).get(6)[0],/КТ позже/);
});

test('архив Excel, правки, сравнение и восстановление с сохранением DDS',t=>{
  const repo=openRepo(':memory:'),copy=openRepo(':memory:');
  t.after(()=>{repo.close();copy.close()});
  seedDemo(repo);
  const dds=repo.state();
  const pid=repo.addProject(plan(),false,options);
  const prev=repo.projectFile(pid);
  const id=prev.tasks[1].id;
  repo.batchTasks([{id,progress:45}],repo.version(),{id:pid,goals:'{"2028":40000}'});
  const change=plan();
  change.tasks[1].finish='2028-03-04';
  const edit={...options,target:pid,version:repo.version()};
  const broken=structuredClone(change);
  broken.links.push({from_id:4,to_id:2});
  assert.throws(()=>repo.addProject(broken,false,edit),/цикл/);
  assert.equal(repo.state().snapshots.length,1);
  assert.throws(()=>repo.addProject(change,false,{...edit,target:dds.projects[0].id}),/Excel/);
  assert.throws(()=>repo.addProject(nextYear(change,2029),false,edit),/другого года/);
  repo.addProject(change,false,edit);
  assert.throws(()=>repo.addProject(change,false,edit),/изменились/);
  assert.throws(()=>repo.update('tasks',id,{progress:100}),/не найдена/);
  const state=repo.state();
  assert.deepEqual(state.tasks.filter(task=>task.project_id!==pid),dds.tasks);
  assert.equal(state.snapshots.length,3);
  const before=repo.snapshot(state.snapshots[1].id);
  assert.equal(before.tasks[1].progress,45);
  assert.equal(comparePlans(repo.projectFile(pid),before)[0].delta,3);
  copy.importAll(JSON.parse(JSON.stringify(repo.exportAll())));
  assert.deepEqual(copy.projectFile(pid),repo.projectFile(pid));
  const newId=copy.addProject(repo.projectFile(pid));
  assert.equal(copy.projectFile(newId).snapshots.length,3);
});

test('mergeImportHours защищает текущие трудоёмкости и фиксирует расхождения и удаления',()=>{
  const cal=makeCalendar();
  const old={
    project:{name:'04435_27_02',goals:'{"2027":60000}'},
    tasks:[
      {id:1,uid:'a',name:'Согласование КД',start:'2027-01-11',finish:'2027-03-31',hours:'{"2027":2000}',locked:1},
      {id:2,uid:'b',name:'ПЛИС БФ',start:'2027-01-11',finish:'2027-12-15',hours:'{"2027":40000}',locked:0},
      {id:3,uid:'c',name:'Удалённая работа',start:'2027-02-01',finish:'2027-02-10',hours:'{"2027":5000}',locked:0},
    ],
  };
  const incoming=()=>({
    project:{name:'04435_27_02',goals:''},
    tasks:[
      {id:1,uid:'a',name:'Согласование КД',start:'2027-01-11',finish:'2027-03-31',hours:'{"2027":5000}',locked:0},
      {id:2,uid:'b',name:'ПЛИС БФ',start:'2027-01-11',finish:'2027-12-15',hours:'',locked:0},
    ],
  });
  const keepFile=incoming();
  const rKeep=mergeImportHours(keepFile,old,cal,true);
  assert.equal(keepFile.tasks[0].hours,'{"2027":2000}');
  assert.equal(keepFile.tasks[0].locked,1);
  assert.equal(keepFile.tasks[1].hours,'{"2027":40000}');
  assert.equal(keepFile.project.goals,'{"2027":60000}');
  assert.equal(rKeep.preserved,2);
  assert.equal(rKeep.conflicts.length,1);
  assert.deepEqual(rKeep.conflicts[0],{uid:'a',name:'Согласование КД',oldTotal:2000,excelTotal:5000,applied:2000});
  assert.equal(rKeep.removed.length,1);
  assert.equal(rKeep.removed[0].oldTotal,5000);

  const takeFile=incoming();
  const rTake=mergeImportHours(takeFile,old,cal,false);
  assert.equal(takeFile.tasks[0].hours,'{"2027":5000}');
  assert.equal(takeFile.tasks[1].hours,'{"2027":40000}');
  assert.equal(rTake.conflicts[0].applied,5000);
  assert.equal(rTake.oldTotal,47000);
  assert.equal(rTake.newTotal,45000);
});
