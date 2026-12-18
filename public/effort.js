import {toDay,countWorkdays,childrenMap} from './plan.js';

// Точность расчёта — сотая часа. Остатки распределяются по наибольшим дробным частям.
export function cents(value) {
  const s=String(value).trim().replace(',','.');
  if (!/^\d+(\.\d{1,2})?$/.test(s) || +s>1e9) throw Error('Укажите часы от 0 до 1 млрд с точностью до сотых');
  return Math.round(+s*100);
}

export function apportion(total,weights) {
  const sum=weights.reduce((a,b)=>a+b,0);
  if (!sum && total) throw Error('Нет доступных работ для распределения');
  const shares=weights.map(w=>sum ? total*w/sum : 0);
  const out=shares.map(Math.floor);
  const left=total-out.reduce((a,b)=>a+b,0);
  const order=shares.map((v,i)=>({i,rest:v-out[i]})).sort((a,b)=>b.rest-a.rest);
  for (const {i} of order.slice(0,left)) out[i]++;
  return out;
}

export function yearDays(t,cal) {
  const days={};
  const first=+t.start.slice(0,4), last=+t.finish.slice(0,4);
  if (last-first>100) throw Error('Проверьте даты работы');
  for (let y=first;y<=last;y++) {
    days[y]=countWorkdays(Math.max(toDay(t.start),toDay(y+'-01-01')),Math.min(toDay(t.finish),toDay(y+'-12-31')),cal);
  }
  return days;
}

export function splitHours(t,total,cal) {
  const days=yearDays(t,cal), weights=Object.values(days);
  const shares=apportion(total,weights.some(Boolean)?weights:weights.map(()=>1));
  return JSON.stringify(Object.fromEntries(Object.keys(days).map((y,i)=>[y,shares[i]])));
}
export const hours=t=>JSON.parse(t.hours||'{}');
export const totalHours=t=>Object.values(hours(t)).reduce((a,b)=>a+b,0);
export const showHours=n=>(n/100).toLocaleString('ru-RU',{maximumFractionDigits:2});

export function annualRows(tasks,year,cal) {
  const parents=childrenMap(tasks);
  return tasks.filter(t=>!parents.has(t.id) && !t.milestone && t.start<=year+'-12-31' && t.finish>=year+'-01-01')
    .map(t=>{
      const src=JSON.parse(t.source||'{}');
      const duration=parseInt(src['Продолжительность'],10);
      const useSource=duration>0 && t.start.slice(0,4)===t.finish.slice(0,4) &&
        t.start===src['Планируемая дата начала'] && t.finish===src['Планируемая дата завершения'];
      const days=useSource?duration:Math.max(1,yearDays(t,cal)[year]);
      return {t,value:hours(t)[year],days,locked:!!t.locked || t.status==='done'};
    });
}

export function balance(rows,target) {
  const fixed=r=>r.locked;
  const kept=rows.reduce((n,r)=>n+(fixed(r)?r.value||0:0),0);
  if (kept>target) throw Error('Закреплено больше целевой суммы на '+showHours(kept-target)+' ч');
  const free=rows.filter(r=>!fixed(r));
  const entered=free.filter(r=>r.value>0);
  const rate=entered.length ? entered.reduce((n,r)=>n+r.value,0)/entered.reduce((n,r)=>n+Math.max(1,r.days),0) : 1;
  const weights=free.map(r=>r.value??Math.max(1,r.days)*rate);
  const shares=apportion(target-kept,weights);
  let i=0;
  return rows.map(r=>({...r,next:fixed(r)?r.value:shares[i++]}));
}

/**
 * Согласует трудоёмкости импортируемого Excel с существующим проектом old по uid.
 * Пустые часы в Excel никогда не затирают заполненные часы существующей работы.
 * При keepExisting=true текущие часы сохраняются, а отличия с Excel попадают в conflicts.
 */
export function mergeImportHours(file,old,cal,keepExisting=true,choices=new Map()) {
  const byUid=new Map((old?.tasks||[]).map(t=>[t.uid,t]));
  const seen=new Set(), conflicts=[], removed=[], review=[];
  let preserved=0;
  const carry=(t,prev)=>{
    const map=hours(prev);
    const same=Object.keys(map).every(y=>y>=t.start.slice(0,4)&&y<=t.finish.slice(0,4));
    t.hours=same?prev.hours:splitHours(t,totalHours(prev),cal);
    t.locked=prev.locked;
  };
  for (const t of file.tasks) {
    const prev=byUid.get(t.uid);
    const excelTotal=t.hours&&t.hours!=='{}'?totalHours(t):null;
    if (!prev) {
      if(excelTotal!=null) review.push({uid:t.uid,name:t.name,excelTotal,applied:excelTotal,kind:'added'});
      continue;
    }
    seen.add(t.uid);
    const oldTotal=prev.hours&&prev.hours!=='{}'?totalHours(prev):null;
    const different=oldTotal!==excelTotal || (oldTotal!=null && JSON.stringify(hours(prev))!==JSON.stringify(hours(t)));
    // Закрепление остаётся свойством текущей работы даже при равных часах.
    if(prev.locked) t.locked=1;
    if(!different) continue;
    const keep=excelTotal==null || (choices.get(t.uid)??(keepExisting && oldTotal!=null));
    const incoming=hours(t);
    if(keep){
      if(oldTotal!=null){carry(t,prev);preserved++;}
      else t.hours='';
    }
    const applied=keep?oldTotal:excelTotal;
    const row={uid:t.uid,name:t.name,oldTotal,excelTotal,applied};
    if(excelTotal!=null) conflicts.push(row);
    review.push({...row,kind:excelTotal==null?'blank':'choice',keep,locked:!!prev.locked,
      before:hours(prev),incoming,after:hours(t),previousName:prev.name});
  }
  for (const prev of old?.tasks||[]) {
    if (!seen.has(prev.uid) && prev.hours && prev.hours!=='{}') {
      const item={uid:prev.uid,name:prev.name,oldTotal:totalHours(prev)};
      removed.push(item);
      review.push({...item,kind:'removed'});
    }
  }
  if (!file.project.goals && old?.project?.goals) file.project.goals=old.project.goals;
  const sumJobs=tasks=>{
    const parents=childrenMap(tasks);
    return tasks.reduce((s,t)=>s+(!parents.has(t.id)&&!t.milestone?totalHours(t):0),0);
  };
  const oldTotal=sumJobs(old?.tasks||[]), newTotal=sumJobs(file.tasks);
  return {preserved,conflicts,removed,oldTotal,newTotal,review};
}
