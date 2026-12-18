import {firstYear,nextYear,downloadExcel,headers} from './excel.js';
import {annualRows,balance,cents,hours,showHours} from './effort.js';
import {childrenMap,toDay} from './plan.js';

export function prepareYear(source,year,cal,{target='',adjust=false,clearPeople=false}={}){
  if(year===firstYear(source)) throw Error('Укажите другой год начала.');
  const file=nextYear(source,year);
  const goals=JSON.parse(file.project.goals||'{}');
  if(target!=='') goals[year]=cents(target);
  else if(adjust) throw Error('Для распределения укажите цель.');
  file.project.goals=JSON.stringify(goals);
  const jobs=annualRows(file.tasks,year,cal);
  const total=jobs.reduce((n,r)=>n+(r.value||0),0);
  const changes=[];
  if(adjust){
    for(const {t,next,value} of balance(jobs,goals[year])){
      if(next==null||next===value) continue;
      t.hours=JSON.stringify({...hours(t),[year]:next});
      changes.push(t.name+' · '+(value==null?'—':showHours(value))+' → '+showHours(next)+' ч');
    }
  }
  const parents=childrenMap(file.tasks), weekends=[];
  let points=0;
  for(const t of file.tasks){
    if(clearPeople){
      t.assignee_id=null;
      const src=JSON.parse(t.source);
      for(const i of [4,5,34,35]) delete src[headers[i]];
      t.source=JSON.stringify(src);
    }
    if(parents.has(t.id)) continue;
    if(t.milestone) points++;
    const dates=[...new Set([t.start,t.finish])].filter(d=>!cal.isWorkday(toDay(d)));
    if(dates.length) weekends.push(t.name+' · '+dates.map(d=>d.split('-').reverse().join('.')).join(', '));
  }
  if(clearPeople) file.people=[];
  return {file,total,goal:goals[year],jobs:jobs.length,points,changes,weekends};
}

export function yearDialog(ctx,source,choose){
  const {S,esc,toast}=ctx;
  const dlg=document.querySelector('#dlg'), old=firstYear(source);
  const goal=JSON.parse(source.project.goals||'{}')[old];
  dlg.innerHTML=`<form class="preview">
    <div class="dlg-head">Сеть на новый год</div>
    <div class="dlg-body">
      <div class="full">Основа · <b>${esc(source.project.name)}</b><br>
      Сохраните черновик, проверьте его в Excel и загрузите готовую книгу как отдельную сеть.</div>
      <label>Год начала<input name="year" type="number" min="1900" max="2200" value="${old+1}" required></label>
      <label>Цель, чел.-ч<input name="goal" type="number" min="0" step="0.01" value="${goal==null?'':goal/100}"></label>
      <label class="full">Название новой сети<input name="project" required maxlength="200"></label>
      <label class="full check"><input name="adjust" type="checkbox">Распределить часы до цели с учётом закреплённых работ</label>
      <label class="full check"><input name="clearPeople" type="checkbox">Очистить назначения и коды исполнителей</label>
      <div class="full" id="yearSummary"></div>
      <div class="full muted">Даты сохраняют месяц и день. Факт, готовность, результаты и утверждённые даты сбрасываются. Исходный проект останется без изменений.</div>
      <button type="button" id="otherYear" class="full">Перенести другой Excel на новый год…</button>
    </div>
    <div class="dlg-foot"><button type="button" id="cancelYear">Отмена</button><span class="spacer"></span>
      <button type="submit" class="primary" id="saveYear">Сохранить Excel</button>
      <button type="button" id="loadYear">Загрузить готовый Excel</button></div></form>`;
  const form=dlg.querySelector('form'), f=form.elements, summary=dlg.querySelector('#yearSummary');
  let draft,autoName;
  const details=(title,items)=>items.length?`<details><summary>${title} · ${items.length}</summary>${items.map(esc).join('<br>')}</details>`:'';
  function refresh(){
    try{
      const data=prepareYear(source,+f.year.value,S.cal,{target:f.goal.value,adjust:f.adjust.checked,clearPeople:f.clearPeople.checked});
      draft=data.file;
      if(!f.project.value||f.project.value===autoName) f.project.value=draft.project.name;
      autoName=draft.project.name;
      const {total,goal,jobs,points,changes,weekends}=data;
      summary.innerHTML=`<b>Работ за год · ${jobs} &nbsp; Вех в сети · ${points}</b><br>
        План · ${showHours(total)} ч ${f.adjust.checked?' → '+showHours(goal)+' ч':goal!=null?' · До цели '+showHours(goal-total)+' ч':''}
        · Связей · ${draft.links.length}
        ${details('Изменение часов',changes)}
        ${details('Проверить даты на нерабочих днях',weekends)}`;
    }catch(e){draft=null;summary.textContent=e.message;}
    f.saveYear.disabled=!draft;
  }
  f.year.oninput=f.goal.oninput=f.adjust.onchange=f.clearPeople.onchange=refresh;
  f.cancelYear.onclick=()=>dlg.close();
  f.otherYear.onclick=()=>{dlg.close();choose('shift');};
  f.loadYear.onclick=()=>{dlg.close();choose('ready');};
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!draft||!f.project.value.trim()) return;
    draft.project.name=f.project.value.trim();
    f.saveYear.disabled=true;
    try{
      if(await downloadExcel(draft,S.cal)){
        f.loadYear.classList.add('primary');
        f.saveYear.classList.remove('primary');
        toast('Черновик сохранён. Проверьте Excel и загрузите готовый файл.');
      }
    }catch(e){toast(e.message,'error');}
    finally{f.saveYear.disabled=!draft;}
  };
  refresh();
  dlg.showModal();
}
