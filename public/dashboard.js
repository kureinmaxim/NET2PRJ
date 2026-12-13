import * as P from './plan.js';

export function indicators(tasks, analysis) {
  const leaves = tasks.filter(t => !analysis.eff.get(t.id).summary);
  const jobs = leaves.filter(t => !t.milestone);
  const done = jobs.filter(t => t.status === 'done').length;
  const late = leaves.filter(t => analysis.overdue.has(t.id));
  const active = jobs.filter(t => t.status === 'in_progress');
  const milestones = leaves.filter(t => t.milestone).sort((a,b) => a.finish.localeCompare(b.finish));
  const dates = leaves.map(t => analysis.eff.get(t.id));
  return {
    jobs, done, late, active, milestones, leaves,
    percent: jobs.length ? Math.round(done * 100 / jobs.length) : 0,
    start: Math.min(...dates.map(e => e.start)), end: Math.max(...dates.map(e => e.finish))
  };
}

export function dashboard({ S, esc, fmtFull, personChip, problemsOf, openTaskDialog, switchView, setState }) {
  const td = P.toDay(S.today);
  const stats = indicators(S.ptasks, S.an);
  const range = d => d.leaves.length ? `${fmtFull(d.start)} — ${fmtFull(d.end)}` : 'Сроки не заданы';
  const edit = t => `<button class="edit" data-edit="${t.id}">${esc(t.name)}</button>`;
  const meter = n => `<progress max="100" value="${n}"></progress> <b>${n}%</b>`;
  const blank = text => `<div class="blank">${text}</div>`;
  const table = (heads, rows) => `<div class="matrix"><table><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  const go = (view, label) => `<button class="jump" data-route="${view}">${label} →</button>`;
  const heading = (name, action='') => `<h2>${name}${action}</h2>`;
  function portfolio() {
    return table(['Проект','Плановые сроки','Выполнено задач','Просрочено','Ближайшая открытая веха'], S.data.projects.map(p=>{
      const d = indicators(S.data.tasks.filter(t=>t.project_id===p.id), S.an);
      const m = d.milestones.find(t=>t.status!=='done');
      return `<tr><td><button class="edit" data-project="${p.id}">${esc(p.name)}</button><div class="muted">${esc(p.code)}</div></td>
        <td>${range(d)}</td><td>${d.jobs.length ? meter(d.percent) : '—'} (${d.done}/${d.jobs.length})</td>
        <td class="${d.late.length?'hot':''}">${d.late.length}</td><td>${m?fmtFull(m.finish)+' · '+esc(m.name):'—'}</td></tr>`;
    }));
  }

  function timeline() {
    const { start, end } = stats;
    const rootRack = S.tree[0]?.task.kind==='Стойка' && S.tree.filter(x=>!x.depth).length===1 && S.tree.length>1;
    const pos = day => 100*(day-start)/(end-start+1);
    const ticks = Array.from({length:4}, (_,i) => fmtFull(Math.round(start+(end-start)*i/3)));
    return `<section>${heading('План по этапам',go('gantt','Открыть Гант'))}
      <div class="road"><div class="axis">${ticks.map(x=>`<span>${x}</span>`).join('')}</div>
      ${S.tree.filter(r=>r.depth===(rootRack?1:0)).map(({task:t})=>{
        const e = S.an.eff.get(t.id);
        return `<div class="lane">${edit(t)}<div class="track">
          <div class="span" title="${fmtFull(e.start)} — ${fmtFull(e.finish)}" style="left:${pos(e.start)}%;width:${pos(e.finish+1)-pos(e.start)}%">
          <div style="width:${e.progress}%"></div></div>
          ${td>=start && td<=end ? `<i style="left:${pos(td)}%"></i>` : ''}</div><b>${e.progress}%</b></div>`;
      }).join('')}</div></section>`;
  }

  function overview() {
    const d = stats;
    if (!d.leaves.length) return blank('<button data-act="new-task">Создать первую задачу</button>');
    const issues = d.leaves.filter(t=>t.status!=='done').map(t=>({t, flags:problemsOf(t)}))
      .filter(x=>x.flags.length).sort((a,b)=>a.t.finish.localeCompare(b.t.finish));
    const checks = S.ptasks.filter(t=>t.criterion && !t.result);
    return `<div class="titleline"><h1>${esc(S.projects.get(S.projectId).name)}</h1><span>${range(d)}</span></div>
      <div class="metrics">
        <button data-route="tasks"><span class="ring" style="--pct:${d.percent}%"><b>${d.percent}%</b></span><span>Выполнено задач<strong>${d.done} из ${d.jobs.length}</strong></span></button>
        <button data-route="active"><span class="symbol blue">▶</span><span>В работе<strong>${d.active.length}</strong></span></button>
        <button data-route="late"><span class="symbol pink">!</span><span>Просрочено<strong>${d.late.length}</strong></span></button>
        <button data-route="pending"><span class="symbol teal">✓</span><span>Проверки без результата<strong>${checks.length}</strong></span></button>
      </div>
      <div class="pair">${timeline()}<section>${heading('Контрольные точки')}
      ${d.milestones.map(t=>{
        const ready = t.status==='done';
        const inputs = S.plinks.filter(l=>l.to_id===t.id).map(l=>S.byId.get(l.from_id));
        const waiting = inputs.filter(x=>isIncomplete(x));
        return `<div class="checkpoint ${ready?'passed':''}"><time class="${S.an.overdue.has(t.id)?'hot':''}">${fmtFull(t.finish)}</time>
          ${edit(t)}<div class="muted">${ready?'Выполнено':waiting.length?'Незавершённые работы · '+waiting.length:S.an.overdue.has(t.id)?'Просрочено':'По плану'}</div>
          ${ready?'':waiting.map(edit).join('')}</div>`;
      }).join('') || blank('Вехи пока не заданы')}</section></div>
      <section>${heading('Требуют внимания',go('issues','К задачам'))}
      ${issues.length ? table(['Задача','Ответственный','Срок','Отклонение'],issues.map(({t,flags})=>`<tr><td>${edit(t)}</td><td>${personChip(t.assignee_id)}</td><td style="white-space:nowrap">${fmtFull(t.finish)}</td>
      <td>${flags.map(f=>`<span class="flag ${f.cls}">${esc(f.text)}</span>`).join(' ')}</td></tr>`)) : blank('Открытых задач с отклонениями нет')}</section>`;
  }
  function isIncomplete(t) {
    const e = S.an.eff.get(t.id);
    return e.summary ? e.progress<100 : t.status!=='done';
  }

  function register(root) {
    root.innerHTML = `<div class="toolbar"><input type="search" placeholder="Узел, ревизия, задача, протокол" aria-label="Поиск по реестру">
      <select aria-label="Отбор проверок"><option value="">Все работы</option><option value="pending">Без результата при заданном критерии</option>
      <option value="missing">Нет критерия</option><option value="result">Есть результат</option></select></div><section></section>`;
    const search = root.querySelector('input'), filter = root.querySelector('select');
    filter.value = S.checkFilter || '';
    search.value = S.checkSearch || '';
    function refresh() {
      S.checkFilter = filter.value;
      S.checkSearch = search.value;
      const rows = S.tree.map(r=>r.task).filter(t=> {
        if (S.an.eff.get(t.id).summary && !(t.assembly || t.revision || t.criterion || t.result)) return false;
        if (filter.value==='pending' && (!t.criterion || t.result)) return false;
        if (filter.value==='missing' && t.criterion) return false;
        if (filter.value==='result' && !t.result) return false;
        return [t.name,t.assembly,t.revision,t.criterion,t.result].join(' ').toLowerCase().includes(search.value.trim().toLowerCase());
      });
      root.querySelector('section').innerHTML = rows.length ? table(['Узел','Ревизия','Работа','Ответственный','Критерий приёмки','Результат / протокол'],rows.map(t=>
        `<tr><td>${esc(t.assembly)||'—'}</td><td>${esc(t.revision)||'—'}</td><td>${edit(t)}</td><td>${personChip(t.assignee_id)}</td>
        <td>${esc(t.criterion)||'—'}</td><td>${esc(t.result)||(t.criterion?'<span class="flag">Не заполнено</span>':'—')}</td></tr>`)) : blank('Нет работ по выбранным условиям');
    }
    search.oninput = filter.onchange = refresh;
    refresh();
  }

  return function mount(main) {
    main.innerHTML = '<div class="page dash"></div>';
    const root = main.firstElementChild;
    if (!S.projectId) root.innerHTML = blank('<button data-act="new-project">Создать проект</button>');
    else if (S.view==='engineering') register(root);
    else root.innerHTML = S.view==='portfolio' ? `<section>${portfolio()}</section>` : overview();
    root.onclick = e=>{
      const b = e.target.closest('button');
      if (!b) return;
      const { edit, project, route } = b.dataset;
      if (edit) openTaskDialog(+edit);
      if (project) {
        S.projectId = +project;
        S.scroll = {};
        setState(S.data);
        switchView('overview');
      }
      if (!route) return;
      if (route==='gantt') return switchView(route);
      if (route==='pending') {
        S.checkFilter = 'pending';
        S.checkSearch = '';
        return switchView('engineering');
      }
      S.filter = {person:'',status:route==='active'?'in_progress':'',problems:route==='issues',q:'',late:route==='late',jobs:['active','tasks'].includes(route)};
      switchView('tasks');
    };
  };
}
