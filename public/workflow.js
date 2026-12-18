import {readExcel,firstYear,nextYear,downloadExcel,fields,headers} from './excel.js';
import {projectFile} from './system.js';
import {comparePlans} from './compare.js';
import {annualRows,balance,cents,showHours,mergeImportHours} from './effort.js';
import {renderAnnual} from './annual.js';
import {trainingPlan} from './template.js';

const $=s=>document.querySelector(s);
const sum=(list,key)=>list.reduce((a,b)=>a+(b[key]||0),0);
const h=n=>n==null?'—':showHours(n);
const sign=n=>n>0?'+'+n:n;
const count=(changes,key)=>changes.filter(c=>c.what===key).length;

export function workflow(ctx) {
  const {S,esc,api,setState,toast,store,openTaskDialog,switchView,assistant,fmtFull}=ctx;
  const current=()=>projectFile(S.projects.get(S.projectId),S.ptasks,S.plinks,S.data.people);
  const versions=()=>S.data.snapshots.filter(s=>s.project_id===S.projectId);
  const error=e=>toast(e.message,'error');
  const download=(file,name)=>downloadExcel(file,S.cal,name).then(ok=>{ if(ok) toast('Excel сохранён'); }).catch(error);
  const actions=assistant.actions;
  let state={}, baseline,loading;
  const input=$('#excelFile');
  input.onchange=()=>{ const f=input.files[0]; input.value=''; if(f) actions.excel(f); };
  actions.xlsx=()=>{
    const p=S.projects.get(S.projectId);
    if(p) download(()=>api('GET','/api/project-file/'+p.id),p.name);
  };
  actions.template=()=>download(trainingPlan());
  actions.year=()=>{input.dataset.year='1';input.click();};
  actions.excel=async f=>{
    if(!f) {input.dataset.year=''; input.click(); return;}
    const makeYear=input.dataset.year==='1';
    input.dataset.year='';
    try {
      const {file,warnings}=await readExcel(f,S.cal);
      preview(file,warnings,f.name,makeYear);
    } catch(e){error(e);}
  };

  function preview(original,warnings,source,makeYear) {
    const dlg=$('#dlg'), year=firstYear(original);
    const old=S.projectId?current():null;
    const ids=new Map(old?.tasks.map(t=>[t.uid,t]));
    const matched=original.tasks.filter(t=>ids.has(t.uid));
    const canUpdate=old && old.project.code!=='DDS' && old.tasks.some(t=>t.source) && matched.length && year===firstYear(old);
    const version=S.data.version;
    dlg.innerHTML=`<form class="preview">
      <div class="dlg-head">Импорт сети из Excel</div><div class="dlg-body">
      <div class="full muted">${esc(source)} · ${original.tasks.length} строк · ${original.tasks.filter(t=>t.milestone).length} вех · связей ${original.links.length}
        ${original.tasks.some(t=>t.hours)?'':'<br>Часы не указаны. Их можно распределить в разделе «Трудоёмкость».'}</div>
      <label>Действие<select name="mode">
        <option value="new">Отдельная сеть из файла</option>
        <option value="year" ${makeYear?'selected':''}>Сеть на другой год</option>
        ${canUpdate?`<option value="update" ${!makeYear&&year===firstYear(old)?'selected':''}>Корректировка текущей сети</option>`:''}
      </select></label>
      <label id="yearField">Год начала<input name="year" type="number" min="1900" max="2200" value="${year+1}"></label>
      <label class="full">Название сети<input maxlength="200" name="project" required></label>
      <label class="full">Версия или причина изменения<input name="label" maxlength="250" placeholder="Например, уточнение сроков поставки"></label>
      <label class="full check" id="keepHoursField" hidden><input type="checkbox" name="keepHours" checked> Сохранить текущие трудоёмкости из «${esc(old?.project?.name||'')}» у совпадающих работ (не перезаписывать из Excel)</label>
      <div id="importInfo" class="full"></div>
      ${warnings.length?`<details class="full note warn" open><summary>Предупреждения · ${warnings.length}</summary>${warnings.map(esc).join('<br>')}</details>`:''}
      <div id="importError" class="full hot" role="alert"></div>
      </div><div class="dlg-foot"><button type="button" id="cancelExcel">Отмена</button><span class="spacer"></span><button id="commitExcel" class="primary"></button></div></form>`;
    const form=dlg.querySelector('form'), f=form.elements;
    let file;
    function refresh() {
      const update=f.mode.value==='update', shift=f.mode.value==='year';
      const mergePrev=canUpdate && (update || f.mode.value==='new');
      $('#yearField').hidden=f.year.disabled=!shift;
      $('#keepHoursField').hidden=!mergePrev;
      f.project.readOnly=update;
      $('#importError').textContent='';
      try {
        file=shift?nextYear(original,+f.year.value):structuredClone(original);
        f.project.value=update?old.project.name:file.project.name;
        $('#commitExcel').textContent=update?'Сохранить корректировку':'Создать сеть';
        if (mergePrev) {
          for (const t of file.tasks) {
            const prev=ids.get(t.uid);
            if (!prev) continue;
            const src=fields(t),saved=fields(prev);
            for(const i of [26,27,29,34,35]) if(!src[headers[i]] && saved[headers[i]]) src[headers[i]]=saved[headers[i]];
            t.source=JSON.stringify(src);
            for (const k of ['assembly','revision','criterion']) t[k]=prev[k];
          }
          const keep=f.keepHours.checked;
          const hm=mergeImportHours(file,old,S.cal,keep);
          const diff=comparePlans(file,old);
          const hVal=v=>v==null?'пусто':showHours(v)+' ч';
          const hNotice=[];
          if (hm.conflicts.length) {
            hNotice.push(`<details class="note warn" open><summary>${keep?'В Excel указаны другие трудоёмкости (сохранены текущие)':'Трудоёмкости будут обновлены из Excel'} · ${hm.conflicts.length}</summary>`+
              hm.conflicts.map(c=>{
                const d=c.oldTotal!=null?c.excelTotal-c.oldTotal:null;
                const dStr=d?` (${d>0?'+':''}${showHours(d)} ч)`:'';
                return `<p>• <b>${esc(c.name)}</b>: сейчас ${hVal(c.oldTotal)} → в Excel ${hVal(c.excelTotal)}${dStr} · <i>будет ${hVal(c.applied)}</i></p>`;
              }).join('')+
              `<p>${keep?'Чтобы заменить текущие часы значениями из Excel, снимите флажок выше.':'Чтобы оставить прежние часы без изменений, поставьте флажок выше.'} `+
              `Итого по сети: было ${showHours(hm.oldTotal)} ч → будет ${showHours(hm.newTotal)} ч.</p></details>`);
          }
          if (hm.removed.length) {
            hNotice.push(`<details class="note warn" open><summary>В новом Excel отсутствуют работы с трудоёмкостью · ${hm.removed.length}</summary>`+
              hm.removed.map(r=>`<p>• <b>${esc(r.name)}</b> · было ${showHours(r.oldTotal)} ч</p>`).join('')+`</details>`);
          }
          const lead=update
            ? `Совпало по ID · ${matched.length}. Предыдущий план останется в «Версиях сети». Сохранено текущих трудоёмкостей: ${hm.preserved}.`
            : `Будет создана отдельная сеть (текущий проект «${esc(old.project.name)}» останется нетронутым — можно сравнить и удалить старый позже). Совпало по ID · ${matched.length}, перенесено трудоёмкостей: ${hm.preserved}.`;
          $('#importInfo').innerHTML=`${lead}
            <p>Добавлено ${count(diff,'Добавлено')} · Изменено ${count(diff,'Изменено')} · Удалено ${count(diff,'Удалено')} · Часы: ${showHours(hm.oldTotal)} → ${showHours(hm.newTotal)} ч</p>
            ${hNotice.join('')}
            <details><summary>Проверить изменения (${diff.length})</summary>${diff.map(c=>`<p>${c.what} · ${esc((c.t||c.prev).name)} · ${c.keys.join(', ')}${c.hours?` (Δ ${c.hours>0?'+':''}${showHours(c.hours)} ч)`:''}</p>`).join('')}</details>`;
        } else $('#importInfo').textContent=shift?'Сохранятся месяц и день, структура, назначения, плановые часы и связи. Факт, утверждённые даты и готовность сбросятся. Проверьте выходные.':'Будет создан отдельный проект. Существующие сети сохранятся.';
      } catch(e) { file=null; $('#importError').textContent=e.message; }
    }
    f.mode.onchange=f.year.oninput=f.keepHours.onchange=refresh;
    $('#cancelExcel').onclick=()=>dlg.close();
    form.onsubmit=async e=>{
      e.preventDefault();
      if (!file || !f.project.value.trim()) return;
      const update=f.mode.value==='update';
      if (update && !confirm('Заменить текущий план «'+old.project.name+'» данными Excel? Предыдущая версия сохранится.')) return;
      file.project.name=f.project.value;
      $('#commitExcel').disabled=true;
      try {
        const st=await api('POST','/api/excel',{file,version,target:update?old.project.id:null,source,label:f.label.value.trim()||source});
        dlg.close();
        S.projectId=st.created;
        S.scroll={}; S.selected=null; S.filter={person:'',status:'',problems:false,q:''};
        S.collapsed.clear(); store.set('collapsed',[]);
        state={};
        S.view='annual'; store.set('view',S.view);
        setState(st);
        toast(update?'Корректировка сохранена':'Сеть сохранена');
      } catch(e){ $('#importError').textContent=e.message; }
      finally { $('#commitExcel').disabled=false; }
    };
    refresh();
    dlg.showModal();
  }

  function mount(main) {
    const list=versions();
    if (state.pid!==S.projectId || state.latest!==list.at(-1)?.id) {
      const planYear=S.ptasks.length?Math.min(...S.ptasks.map(t=>+t.start.slice(0,4))):0;
      const futureYear=planYear>+S.today.slice(0,4);
      const defaultBase=futureYear?0:(list.at(-2)?.id||list[0]?.id||0);
      state={pid:S.projectId,latest:list.at(-1)?.id,base:defaultBase,filter:'all',q:'',fold:new Set()};
      baseline=null;
    }
    if (S.view==='effort') return effort(main);
    if (S.view==='changes' && !state.base && list.length) {
      state.base=list.at(-2)?.id||list[0]?.id||0;
      baseline=null;
    }
    const redraw=()=>mount(main);
    const noneOption=S.view==='annual'?`<option value="0" ${!state.base?'selected':''}>Без сравнения</option>`:'';
    const options=list.length?noneOption+list.map((s,i)=>`<option value="${s.id}" ${state.base===s.id?'selected':''}>${i+1} · ${esc(s.label)} · ${esc(s.stamp.slice(0,10))}</option>`).join(''):'';
    const select=options?`<select id="basePlan" aria-label="Базовая версия">${options}</select>`:'';
    if (state.base && !baseline && loading!==state.base) {
      const id=loading=state.base;
      api('GET','/api/snapshots/'+id).then(data=>{
        if (state.base!==id) return;
        baseline=data;
        if (['annual','changes'].includes(S.view)) redraw();
      }).catch(error).finally(()=>{ if(loading===id) loading=null; });
    }
    const diff=state.base&&baseline?comparePlans(current(),baseline):[];
    if (S.view==='changes') changes(main,list,select,diff);
    else renderAnnual(main,ctx,state,redraw,select,state.base?baseline:null,diff);
    if ($('#basePlan')) $('#basePlan').onchange=e=>{ state.base=+e.target.value; baseline=null; redraw(); };
  }

  function changes(main,list,select,diff) {
    const dates=t=>t?fmtFull(t.start)+' – '+fmtFull(t.finish):'—';
    main.innerHTML=`<div class="page annualPage"><div class="annualTitle"><h2>История сети</h2><button class="primary" id="newFile">Импорт Excel</button></div>
      ${list.length?`<div class="history">${list.map((s,i)=>`<div><b>${i+1} · ${esc(s.label)}</b><span>${esc(new Date(s.stamp).toLocaleString('ru'))} · ${esc(s.source||'Снимок ручных правок')}</span>
        <button data-download="${s.id}">Excel этой версии</button></div>`).reverse().join('')}</div>
      <div class="annualTitle"><h3>Текущий план по сравнению с</h3>${select}<button id="toAnnual">На графике →</button></div>
      <p>Добавлено ${count(diff,'Добавлено')} · Изменено ${count(diff,'Изменено')} · Удалено ${count(diff,'Удалено')}</p>
      <div class="matrix"><table><thead><tr><th>Изменение</th><th>Работа</th><th>Было</th><th>Стало</th><th>Δ дней</th><th>Δ часов</th></tr></thead>
      <tbody>${diff.map(({t,prev,what,keys,delta,hours})=>`<tr><td>${what}<br><small>${keys.join(', ')}</small></td>
      <td>${t?`<button class="jump" data-edit="${t.id}">${esc(t.name)}</button>`:esc(prev.name)}
      <br>${esc(fields(t||prev)[headers[31]])}</td><td>${dates(prev)}<br>${prev?prev.progress+'%':''}</td><td>${dates(t)}<br>${t?t.progress+'%':''}</td>
      <td class="${delta>0?'hot':''}">${delta?sign(delta):'—'}</td><td>${hours?sign(hours/100):'—'}</td></tr>`).join('')}</tbody></table></div>
      ${baseline&&!diff.length?'<p>План совпадает с выбранной версией.</p>':''}`:'<p>Версии появятся после импорта сети из Excel.</p>'}</div>`;
    $('#newFile').onclick=()=>actions.excel();
    if ($('#toAnnual')) $('#toAnnual').onclick=()=>switchView('annual');
    main.firstElementChild.onclick=e=>{
      const {download:id,edit}=e.target.dataset;
      if (id) {
        const p=S.projects.get(S.projectId), snap=list.find(s=>String(s.id)===String(id));
        const name=(p?.name||'net2prj')+(snap?.label?' — '+snap.label:'');
        download(()=>api('GET','/api/snapshots/'+id),name);
      }
      if (edit) openTaskDialog(+edit);
    };
  }

  function effort(main) {
    const project=S.projects.get(S.projectId);
    const years=new Set();
    for(const t of S.ptasks) for(let y=+t.start.slice(0,4);y<=+t.finish.slice(0,4);y++) years.add(y);
    if (!years.size) {main.innerHTML='<div class="blank">Сначала добавьте работы.</div>';return;}
    if (!years.has(state.year)) state.year=Math.min(...years);
    const y=state.year, goals=JSON.parse(project.goals||'{}'), version=S.data.version;
    const rows=annualRows(S.ptasks,y,S.cal), total=sum(rows,'value');
    const wbs=new Map(S.tree.map(r=>[r.task.id,r.wbs]));
    main.innerHTML=`<div class="page annualPage"><div class="annualTitle"><h2>Годовой план</h2>
      <select aria-label="Год" id="laborYear">${[...years].sort().map(n=>`<option ${n===y?'selected':''}>${n}</option>`).join('')}</select>
      <label>Цель, чел.-ч <input id="goal" type="number" min="0" step="0.01" value="${goals[y]==null?'':goals[y]/100}" placeholder="Задайте сумму"></label>
      <button id="saveGoal">Сохранить цель</button>
      <button class="primary" id="applyHours">Применить расчёт</button></div>
      <p>Все работы сети за ${y} год без этапов и вех. Пустые часы распределяются по рабочим дням. Введённые часы задают пропорции, нулевые остаются нулевыми. Завершённые работы закреплены.</p>
      <div id="laborTotals"></div>
      <div class="matrix"><table><thead><tr><th>Закрепить</th><th>Работа</th><th>Раб. дней</th><th>Сейчас, ч</th><th>Расчёт, ч</th><th>Разница, ч</th></tr></thead>
      <tbody>${rows.map(({t,value,days,locked},i)=>`<tr><td><input type="checkbox" data-lock="${i}" aria-label="Закрепить ${esc(t.name)}" ${locked?'checked':''} ${t.status==='done'?'disabled':''}></td>
      <td><button class="jump" data-edit="${t.id}">${wbs.get(t.id)} · ${esc(t.name)}</button></td><td>${days}</td><td>${h(value)}</td><td id="next${i}"></td><td id="delta${i}"></td></tr>`).join('')}</tbody></table></div></div>`;
    const target=$('#goal'), apply=$('#applyHours');
    let result;
    function refresh() {
      let warning='';
      result=null;
      if (target.value) try { result=balance(rows,cents(target.value)); } catch(e) {warning=e.message;}
      apply.disabled=!result||!rows.length;
      const gap=target.value?Math.round(+target.value*100)-total:null;
      $('#laborTotals').innerHTML=`<b>В плане ${h(total)} ч</b> · Без часов ${rows.filter(r=>r.value==null).length} · Закреплено ${h(sum(rows.filter(r=>r.locked),'value'))} ч
        ${gap!=null?' · До цели '+h(gap)+' ч':''} ${result?'<b> → После расчёта '+h(sum(result,'next'))+' ч</b>':''} <span class="hot">${esc(warning)}</span>`;
      rows.forEach(({value},i)=>{
        const next=result?.[i].next;
        $('#next'+i).textContent=h(next);
        $('#delta'+i).textContent=next==null?'—':h(next-(value||0));
      });
    }
    $('#laborYear').onchange=e=>{state.year=+e.target.value;effort(main);};
    target.oninput=refresh;
    main.querySelector('tbody').onchange=e=>{rows[+e.target.dataset.lock].locked=e.target.checked;refresh();};
    main.querySelector('tbody').onclick=e=>{if (e.target.dataset.edit) openTaskDialog(+e.target.dataset.edit);};
    async function save(adjust) {
      try {
        const goal=cents(target.value);
        const tasks=adjust?result.map(({t,locked,next})=>({id:t.id,locked:t.status==='done'?t.locked:Number(locked),
          hours:next==null?t.hours:JSON.stringify({...hours(t),[y]:next})})):[];
        if(adjust&&!confirm('Сохранить распределение '+h(goal)+' чел.-ч на '+y+' год? Сроки и факт сохранятся.')) return;
        const st=await api('PUT','/api/tasks/batch',{tasks,version,goal:{id:project.id,goals:JSON.stringify({...goals,[y]:goal})}});
        setState(st);
        toast(adjust?'План часов сохранён':'Цель сохранена');
      } catch(e){error(e);}
    }
    $('#saveGoal').onclick=()=>save(false);
    apply.onclick=()=>save(true);
    refresh();
  }
  return mount;
}
