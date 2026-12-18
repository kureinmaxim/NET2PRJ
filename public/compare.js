import {toDay,childrenMap,orderTree} from './plan.js';
import {totalHours} from './effort.js';
import {fields,headers} from './excel.js';

export function comparePlans(current,base) {
  const old=new Map(base.tasks.map(t=>[t.uid,t]));
  const changes=[];
  function attributes(file) {
    const codes=new Map(orderTree(file.tasks).map(r=>[r.task.id,r.wbs]));
    const ids=new Map(file.tasks.map(t=>[t.id,t.uid]));
    const names=new Map(file.people.map(p=>[p.id,p.name]));
    const preds=new Map();
    for (const l of file.links) {
      if(!preds.has(l.to_id)) preds.set(l.to_id,[]);
      preds.get(l.to_id).push(ids.get(l.from_id)+'+'+l.lag);
    }
    return t=>[t.name,t.start,t.finish,t.progress,t.status,names.get(t.assignee_id)||'',t.hours||'',ids.get(t.parent_id),
      (preds.get(t.id)||[]).sort().join(),+t.milestone,t.result||'',t.notes||'',t.load??100,
      ...[4,6,7,10,11,27,29,31].map(i=>fields(t)[headers[i]]||''),codes.get(t.id)];
  }
  const before=attributes(base),after=attributes(current);
  const labels=['Название','Начало','Окончание','Готовность','Статус','Исполнитель','Часы','Этап','Связи','Веха','Результат','Описание','Загрузка',
    'Руководитель','Утв. начало','Утв. окончание','Факт начала','Факт окончания','Документ','Факт часов','Причина','Номер в структуре'];
  for(const t of current.tasks) {
    const prev=old.get(t.uid);
    old.delete(t.uid);
    if (!prev) changes.push({t,what:'Добавлено',keys:[]});
    else {
      const a=before(prev),b=after(t);
      const keys=labels.filter((_,i)=>a[i]!==b[i]);
      if (keys.length) changes.push({t,prev,what:'Изменено',keys,delta:toDay(t.finish)-toDay(prev.finish),
        hours:totalHours(t)-totalHours(prev)});
    }
  }
  for(const prev of old.values()) changes.push({prev,what:'Удалено',keys:[]});
  return changes;
}

// Сравниваем окончания по устойчивому ID. Просрочка считается отдельно, на сегодня.
export function finishShifts(leaves,eff,before) {
  const shifts=new Map();
  for(const t of leaves){
    const base=before.get(t.uid);
    if(!base) continue;
    const finish=eff.get(t.id).finish, delta=finish-base.finish;
    if(delta) shifts.set(t.id,{delta,from:base.finish,to:finish,tone:delta>0?'later':'earlier'});
  }
  return shifts;
}

export function trace(links,id,backward=false) {
  const neighbors=new Map();
  for(const l of links) {
    const a=backward?l.to_id:l.from_id, b=backward?l.from_id:l.to_id;
    if (!neighbors.has(a)) neighbors.set(a,[]);
    neighbors.get(a).push(b);
  }
  const seen=new Set([id]);
  for (const a of seen) for (const b of neighbors.get(a)||[]) seen.add(b);
  seen.delete(id);
  return seen;
}

export function pointType(t) {
  const type=fields(t)[headers[2]]||'';
  if (/Веха ДТ/i.test(type)) return 'dt';
  if (/Веха КТ/i.test(type)) return 'kt';
  return 'other';
}

export function scheduleIssues(tasks) {
  const issues=new Map(), parents=childrenMap(tasks);
  const dt=new Map();
  for (const t of tasks) if (pointType(t)==='dt') dt.set(t.name.split(/\s/)[0],t);
  const byId=new Map(tasks.map(t=>[t.id,t]));
  for (const t of tasks) {
    if (parents.has(t.id)) continue;
    const saved=fields(t);
    const approved=saved[headers[7]], actual=saved[headers[11]];
    const labels=[];
    if (approved && (actual||t.finish)>approved) labels.push('Позже утверждённого срока '+approved);
    if (actual && actual>t.finish) labels.push('Фактическое завершение позже плана');
    if (pointType(t)==='kt') {
      const directive=dt.get(byId.get(t.parent_id)?.name.trim());
      if (directive && (actual||t.finish)>directive.finish) labels.push('КТ позже '+directive.name.split(' ')[0]+' · '+directive.finish);
    }
    if (labels.length) issues.set(t.id,labels);
  }
  return issues;
}
