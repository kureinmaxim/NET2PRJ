import test from 'node:test';
import assert from 'node:assert/strict';
import {trainingPlan} from '../public/template.js';
import {prepareYear} from '../public/year-template.js';
import {parseSchedule,sheetRows,headers,fields} from '../public/excel.js';
import {makeCalendar,analyze,effectiveDates,toDay} from '../public/plan.js';
import {finishShifts} from '../public/compare.js';
import {totalHours,mergeImportHours} from '../public/effort.js';

test('Переносы считаются по ID отдельно от просрочек и только с выбранной базой',()=>{
  const tasks=['2027-12-15','2027-09-01','2027-09-30'].map((finish,id)=>({
    id:id+1,uid:'u'+id,start:'2027-01-11',finish,status:id===2?'done':'planned',milestone:0
  }));
  const eff=effectiveDates(tasks), base=new Map(tasks.map(t=>[t.uid,{finish:toDay('2027-09-30')}]));
  assert.equal(finishShifts(tasks,eff,new Map()).size,0);
  const shifts=finishShifts(tasks,eff,base);
  assert.deepEqual([...shifts.values()].map(s=>[s.tone,s.delta]),[['later',76],['earlier',-29]]);
  const due=today=>[...analyze(tasks,[],[],{today,cal:makeCalendar()}).overdue];
  assert.deepEqual(due('2026-12-18'),[]);
  assert.deepEqual(due('2027-12-15'),[2]);
  assert.deepEqual(due('2027-12-16'),[1,2]);
});

test('Черновик следующего года сохраняет связи и закрепления, очищает факт и распределяет цель',()=>{
  const original=trainingPlan(), job=original.tasks[2];
  Object.assign(job,{locked:1,status:'done',progress:100,result:'Принято'});
  job.source=JSON.stringify({...fields(job),[headers[29]]:'10'});
  const prior=structuredClone(original);
  const draft=prepareYear(original,2028,makeCalendar(),{adjust:true,target:'1500,25',clearPeople:true});
  assert.equal(draft.jobs,40);
  assert.equal(draft.points,24);
  assert.ok(draft.weekends.length);
  const {file,warnings}=parseSchedule(...sheetRows(draft.file));
  assert.deepEqual(warnings,[]);
  assert.equal(file.tasks.reduce((s,t)=>s+totalHours(t),0),150025);
  assert.equal(JSON.parse(file.project.goals)[2028],150025);
  assert.equal(file.people.length,0);
  assert.equal(file.tasks[2].status,'planned');
  assert.equal(file.tasks[2].result,'');
  assert.equal(fields(file.tasks[2])[headers[29]],undefined);
  assert.equal(totalHours(file.tasks[2]),totalHours(job));
  assert.deepEqual(file.links,original.links);
  assert.deepEqual(original,prior);
  assert.throws(()=>prepareYear(original,2027,makeCalendar()),/другой год/);
});

test('Повтор кода в Excel виден до сохранения, идентификаторы задач остаются различными',()=>{
  const [rows,links]=sheetRows(trainingPlan());
  rows[5][23]=rows[4][23];
  const {file,warnings}=parseSchedule(rows,links);
  assert.match(warnings.join(' '),/повтор номера/);
  assert.notEqual(file.tasks[2].uid,file.tasks[3].uid);
});

test('Выбор по ID различает явный ноль, пустые часы, закрепление и распределение по годам',()=>{
  const old=trainingPlan();
  const [a,b,c,d]=old.tasks.slice(2,6);
  c.locked=1;
  d.finish='2028-02-03';
  d.hours='{"2027":300,"2028":700}';
  const incoming=structuredClone(old);
  incoming.tasks[2].hours='{"2027":0}';
  incoming.tasks[3].hours='';
  incoming.tasks[4].locked=0;
  incoming.tasks[5].hours='{"2027":700,"2028":300}';
  const result=mergeImportHours(incoming,old,makeCalendar(),true,new Map([[a.uid,false],[b.uid,false]]));
  assert.equal(result.review.length,3);
  assert.equal(result.review[1].kind,'blank');
  assert.equal(totalHours(incoming.tasks[2]),0);
  assert.equal(incoming.tasks[3].hours,b.hours);
  assert.equal(incoming.tasks[4].locked,1);
  assert.equal(incoming.tasks[5].hours,d.hours);
  assert.equal(result.oldTotal-result.newTotal,totalHours(a));
  assert.equal(totalHours(a),1600);
});
