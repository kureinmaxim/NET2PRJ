import {toDay,fromDay,effectiveDates,STATUS} from './plan.js';
import {pointType,trace,finishShifts} from './compare.js';
import {showHours,totalHours} from './effort.js';
import {fitPercent} from './display.js';

const months=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];

export function renderAnnual(main,ctx,state,redraw,select,baseline,diff) {
  const {S,esc,fmtFull,problemsOf,openTaskDialog,switchView,chart}=ctx;
  const prevScroll=main.querySelector('.yearGrid');
  const offset=[prevScroll?.scrollLeft||0,prevScroll?.scrollTop||0];
  const eff=S.an.eff, leaves=S.ptasks.filter(t=>!eff.get(t.id).summary);
  if (!leaves.length) {
    chart.use();
    main.innerHTML='<div class="blank"><button data-act="new-task">Добавить работу</button></div>'; return;
  }
  const baseEff=effectiveDates(baseline?.tasks||[]);
  const before=new Map(baseline?.tasks.map(t=>[t.uid,baseEff.get(t.id)]));
  const changed=new Set(diff.filter(c=>c.t).map(c=>c.t.id));
  const shifts=finishShifts(leaves,eff,before);
  const overdue=new Set(leaves.filter(t=>S.an.overdue.has(t.id)).map(t=>t.id));
  const tone=id=>overdue.has(id)?'pastDue':shifts.get(id)?.tone||'';
  const shiftText=id=>{
    const s=shifts.get(id);
    return s?'Окончание '+fmtFull(s.from)+' → '+fmtFull(s.to)+' · на '+Math.abs(s.delta)+' календ. дн. '+(s.delta>0?'позже':'раньше')+' базы':'';
  };
  const flags=new Map();
  for(const t of leaves) {
    const issues=problemsOf(t).map(p=>p.text);
    if (issues.length) flags.set(t.id,issues);
  }
  const jobs=leaves.filter(t=>!t.milestone), points=leaves.filter(t=>t.milestone);
  const visiblePoints=points.some(t=>pointType(t)!=='other')?
    [['dt','Директивные точки'],['kt','Контрольные точки']]:[['other','Вехи']];
  const starts=leaves.map(t=>eff.get(t.id).start), ends=leaves.map(t=>eff.get(t.id).finish);
  const start=Math.min(...starts),end=Math.max(...ends);
  const all=[...baseEff.values()];
  const first=Math.min(start,...all.map(e=>e.start)),last=Math.max(end,...all.map(e=>e.finish));
  const year=d=>+fromDay(d).slice(0,4);
  const full=year(first)===year(last);
  const d0=toDay(full?year(first)+'-01-01':fromDay(first).slice(0,7)+'-01');
  const until=new Date(last*86400000);
  const d1=full?toDay((year(last)+1)+'-01-01'):Date.UTC(year(last),until.getUTCMonth()+1,1)/86400000;
  const pos=d=>100*(d-d0)/(d1-d0);
  const span=(s,f)=>`left:${pos(s)}%;width:${pos(f+1)-pos(s)}%`;
  // Ширина столбца названий и свободное место зависят от окна и шрифта — измеряем их до отрисовки.
  main.innerHTML='<section class="annual"><div class="yearGrid" style="overflow-y:scroll"><i class="probe"></i></div></section>';
  const probe=main.querySelector('.probe');
  const room=probe.parentElement.clientWidth-probe.offsetWidth;
  const num=(year(d1-1)-year(d0))*12+new Date((d1-1)*86400000).getUTCMonth()-new Date(d0*86400000).getUTCMonth()+1;
  const whole=Math.max(440,num*42,room); // при 100% календарь занимает всё свободное место
  const scale=chart.use('annual',()=>fitPercent([room,whole]));
  const calendar=Math.round(whole*scale), font=parseFloat(getComputedStyle(document.documentElement).fontSize)/13;
  const everyMonth=[1,2,3,4,6,12].find(n=>calendar/num*n>=(full?30:46)*font)||12;
  let grid='',axis='';
  for(let d=d0,i=0;d<d1;i++) {
    const m=new Date(d*86400000).getUTCMonth();
    const next=Date.UTC(year(d),m+1,1)/86400000;
    const style=span(d,next-1);
    grid+=`<i style="${style}" class="${m%3===0?'quarter':''}"></i>`;
    axis+=`<span style="${style}" class="${everyMonth>1?'sparse':''}">${i%everyMonth?'':months[m]+(!full?' '+String(year(d)).slice(-2):'')}</span>`;
    d=next;
  }
  const td=toDay(S.today);
  if (td>=d0&&td<d1) grid+=`<i class="todayLine" style="left:${pos(td)}%"></i>`;
  const tracks=visiblePoints.map(([type,title])=>{
    const list=points.filter(t=>pointType(t)===type).sort((a,b)=>a.finish.localeCompare(b.finish));
    if(!list.length) return '';
    const lanes=[];
    const pins=list.map(t=>{
      const edge=Math.min(50,1300/calendar); // половина ширины метки
      const x=Math.max(edge,Math.min(100-edge,pos(toDay(t.finish)+.5)));
      let level=lanes.findIndex(p=>x-p>2500/calendar);
      if(level<0) level=lanes.length;
      lanes[level]=x;
      const label=t.name.match(/^(?:ДТ|КТ)\d+\.(\d+)/i)?.[1]||t.finish.slice(8);
      const hint=esc(t.name+' · '+fmtFull(t.finish)+' · '+STATUS[t.status]+(shiftText(t.id)?' · '+shiftText(t.id):'')+(flags.has(t.id)?' · '+flags.get(t.id).join(' · '):''));
      return `<button data-edit="${t.id}" class="pin ${type} ${tone(t.id)||(t.status==='done'?'complete':'')}" title="${hint}" aria-label="${hint}" style="left:${x}%;top:${level*26+3}px">${esc(label)}</button>`;
    }).join('');
    return `<div class="yrow rail"><div class="yname"><i class="key ${type}"></i>${title} <b>${list.length}</b></div><div class="ypins" style="height:${lanes.length*26+6}px">${pins}</div></div>`;
  }).join('');
  const selected=state.focus;
  const pred=trace(S.plinks,selected,true),succ=trace(S.plinks,selected);
  const criterion=t=>{
    const search=[t.name,S.people.get(t.assignee_id)?.name,STATUS[t.status],...(flags.get(t.id)||[])].join(' ').toLowerCase();
    return search.includes(state.q.trim().toLowerCase()) && (state.filter==='all' ||
      state.filter==='overdue' && overdue.has(t.id) || shifts.get(t.id)?.tone===state.filter ||
      state.filter==='issues' && flags.has(t.id) || state.filter==='changes' && changed.has(t.id) ||
      state.filter==='points' && t.milestone || state.filter==='jobs' && !t.milestone&&!eff.get(t.id).summary ||
      state.filter==='path' && (t.id===selected||pred.has(t.id)||succ.has(t.id)));
  };
  const filtering=state.filter!=='all'||state.q;
  const show=new Set();
  for (const t of S.ptasks) if(criterion(t)) {
    for(let a=t;a&&!show.has(a.id);a=S.byId.get(a.parent_id)) show.add(a.id);
  }
  let depth=Infinity;
  const rows=S.tree.filter(r=>{
    if (filtering) return show.has(r.task.id);
    if (r.depth>depth) return false;
    depth=state.fold.has(r.task.id)?r.depth:Infinity;
    return true;
  });
  const linked=new Set(S.plinks.flatMap(l=>[l.from_id,l.to_id]));
  const lines=rows.map(({task:t,wbs,depth})=>{
    const e=eff.get(t.id), base=before.get(t.uid), issues=flags.get(t.id)||[];
    const shift=shifts.get(t.id), delta=shift?.delta||0;
    const path=t.id===selected?'chosen':pred.has(t.id)?'pred':succ.has(t.id)?'succ':'';
    const hint=esc([wbs+' '+t.name,fmtFull(e.start)+' – '+fmtFull(e.finish),S.people.get(t.assignee_id)?.name,shiftText(t.id),...issues].filter(Boolean).join('\n'));
    const dates=fmtFull(e.start).slice(0,5)+' – '+fmtFull(e.finish).slice(0,5);
    const subtitle=['issues','overdue'].includes(state.filter)&&issues.length?issues.join(' · '):
      shift&&['later','earlier'].includes(state.filter)?shiftText(t.id):state.detail?
      [dates,S.people.get(t.assignee_id)?.name,e.summary?'':STATUS[t.status]].filter(Boolean).join(' · '):'';
    const type=pointType(t);
    const bar=t.milestone?`<i class="diamond ${type}" style="left:${pos(e.finish+.5)}%"></i>`:
      `<i class="duration" style="${span(e.start,e.finish)}"><b style="width:${e.progress}%"></b></i>`;
    const moved=base&&(base.start!==e.start||base.finish!==e.finish);
    const barStart=pos(e.start), barEnd=t.milestone?pos(e.finish+.5):pos(e.finish+1);
    const place=!delta?'':barEnd<=86?'after':barStart>=14?'before':'edge';
    const deltaTag=!delta?'':place==='after'
      ?`<em class="delta ${shift.tone} after" style="left:${barEnd}%">${delta>0?'+':''}${delta} дн.</em>`
      :place==='before'
        ?`<em class="delta ${shift.tone} before" style="right:${100-barStart}%">${delta>0?'+':''}${delta} дн.</em>`
        :`<em class="delta ${shift.tone} edge" style="right:${Math.max(.4,100-barEnd)}%">${delta>0?'+':''}${delta} дн.</em>`;
    return `<div class="yrow work ${e.summary?'group':''} ${tone(t.id)} ${path} ${t.status}" title="${hint}">
      <div class="yname"><small>${wbs}</small><div style="padding-left:${Math.min(depth,5)*11}px">
        ${e.summary?`<button data-fold="${t.id}" aria-label="Свернуть или раскрыть">${state.fold.has(t.id)&&!filtering?'▸':'▾'}</button>`:'<span class="indent"></span>'}
        <button class="workName ${subtitle?'expanded':''}" data-edit="${t.id}">${esc(t.name)}${subtitle?`<span class="subline">${esc(subtitle)}</span>`:''}</button>
        ${linked.has(t.id)?`<button data-trace="${t.id}" title="Показать цепочку связей" aria-label="Цепочка связей">⇄</button>`:''}
        ${issues.length?`<b class="${overdue.has(t.id)?'hot':'warningMark'}">!</b>`:''}</div>
        <span class="amount">${e.summary||t.milestone||!t.hours?'':showHours(totalHours(t))}</span><span>${e.progress}%</span></div>
      <button class="ybar ${place==='edge'?'has-edge':''}" data-edit="${t.id}" aria-label="${hint}">${bar}
      ${moved?`<i class="ghostbar" style="${span(base.start,base.finish)}"></i>`:''}
      ${deltaTag}</button></div>`;
  }).join('');
  const filters=[['all','Все'],['jobs','Работы · '+jobs.length],['points','Вехи · '+points.length],['overdue','Просрочено · '+overdue.size],['issues','Проблемы · '+flags.size]];
  if (baseline) {
    const later=[...shifts.values()].filter(s=>s.delta>0).length;
    filters.push(['later','Позже базы · '+later],['earlier','Раньше базы · '+(shifts.size-later)],['changes','Изменения · '+changed.size]);
  }
  const goal=JSON.parse(S.projects.get(S.projectId).goals||'{}')[year(start)];
  const total=jobs.reduce((n,t)=>n+totalHours(t),0);
  main.innerHTML=`<section class="annual">
    <div class="annualTitle"><h2>${full?year(first):year(first)+'–'+year(last)}</h2>
      <span>${fmtFull(start)} — ${fmtFull(end)}</span>
      <button data-route="tasks">Выполнено <b>${jobs.filter(t=>t.status==='done').length} из ${jobs.length}</b></button>
      <button data-route="effort">План <b>${jobs.some(t=>t.hours)?showHours(total):'—'}${full&&goal!=null?' / '+showHours(goal):''} ч</b></button>
      <span class="spacer"></span>${select?'<label>База '+select+'</label>':''}
    </div>
    <div class="filters">${filters.map(([k,v])=>`<button class="${state.filter===k?'active':''}" data-filter="${k}">${v}</button>`).join('')}
      <span class="spacer"></span><input type="search" aria-label="Поиск по сети" placeholder="Работа или исполнитель" value="${esc(state.q)}">
      <button data-details aria-pressed="${!!state.detail}" class="${state.detail?'active':''}">Подробно</button>
      <button data-fold="all">${state.fold.size?'Раскрыть':'Свернуть'}</button></div>
    ${selected?`<div class="traceInfo">Цепочка · ${esc(S.byId.get(selected)?.name)} <b>До · ${pred.size}</b><b>После · ${succ.size}</b><button data-filter="all">Сбросить ×</button></div>`:''}
    <div class="yearGrid"><div class="yearInner" style="--calendar:${calendar}px;--chart:${scale}">
      <div class="yhead"><div class="yrow axisRow"><div class="yname"><small>Код</small><div>Структура работ</div><span class="amount">Часы</span><span>Готово</span></div><div class="yaxis">${axis}</div></div>${tracks}</div>
      <div class="ybody"><div class="ygrid">${grid}</div>${lines||'<p class="blank">По этому фильтру работ нет.</p>'}</div>
    </div></div>
    <div class="yfoot"><span><i></i>План</span><span><i></i>Выполнено</span><span><i></i>Просрочено</span>${baseline?'<span><i class="baseKey"></i>База</span><span><i class="laterKey"></i>+ дн. позже базы</span><span><i class="earlierKey"></i>− дн. раньше базы</span>':''}
      <span class="spacer"></span>${S.plinks.length?'⇄ Цепочка связей · '+S.plinks.length+' связей':'Связи работ не заданы'}</div>
  </section>`;
  const root=main.firstElementChild, gridEl=root.querySelector('.yearGrid');
  gridEl.scrollTo(...offset);
  const input=root.querySelector('input');
  input.oninput=()=>{
    const pos=input.selectionStart;
    state.q=input.value; redraw();
    const el=main.querySelector('input'); el.focus();el.setSelectionRange(pos,pos);
  };
  root.onclick=e=>{
    const b=e.target.closest('button');
    if(!b) return;
    const {edit,fold,filter,trace:id,route}=b.dataset;
    if (b.hasAttribute('data-details')) {state.detail=!state.detail;return redraw();}
    if(edit) return openTaskDialog(+edit);
    if(route) return switchView(route);
    if(fold==='all') {
      state.fold=state.fold.size?new Set():new Set(S.tree.filter(r=>eff.get(r.task.id).summary).map(r=>r.task.id));
      state.filter='all';state.q='';state.focus=null;
    } else if(fold) {
      if (filtering) {state.filter='all'; state.q='';state.focus=null; state.fold.clear();}
      if(state.fold.has(+fold)) state.fold.delete(+fold);else state.fold.add(+fold);
    } else if(filter) {state.filter=filter;state.focus=null;}
    else if(id) {state.focus=+id;state.filter='path';state.q='';}
    if(!fold||fold==='all') gridEl.scrollTop=0;
    redraw();
  };
}
