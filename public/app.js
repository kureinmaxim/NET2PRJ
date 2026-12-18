// NET2PRJ — интерфейс: Гант, список задач, загрузка, сотрудники.
import { applyFont, fontPercent, restoreWindow, chartPercent, stepChart, fitPercent, FONT_MIN, FONT_MAX, FONT_STEP, CHART_MIN, CHART_MAX } from './display.js';
import { tools } from './assistant.js';
import { kinds, cables } from './system.js';
import { dashboard } from './dashboard.js';
import * as P from './plan.js';
import { workflow } from './workflow.js';
import { setupExport } from './report-ui.js';
import { scheduleIssues } from './compare.js';
import { saveFile, FILE_TYPES } from './save-file.js';
import { fields, headers } from './excel.js';
import { cents, totalHours, splitHours } from './effort.js';

let RH = 30; // высота строки, px: растёт с масштабом графика, но вмещает текст
const setRows = (k) => { RH = Math.round(Math.max(30 * k, 21 * fontSize / 100)); };
const em = () => Math.max(1, fontSize / 100);
const narrow = () => window.innerWidth <= 700; // в узком окне таблица слева показывает только главное
// ширина таблицы слева от диаграммы — от ширины окна
const leftWidth = () => Math.round(narrow() ? window.innerWidth * 0.48
  : Math.min(600 * em(), window.innerWidth * 0.5, Math.max(400 * em(), window.innerWidth * 0.42)));
const px = (n) => Math.round(n * em()) + 'px';
const columns = () => (narrow() ? `minmax(0,1fr) ${px(40)}` : `${px(40)} minmax(0,1fr) ${px(118)} ${px(52)} ${px(52)} ${px(36)} ${px(40)}`);
const loadColumns = () => (narrow() ? `minmax(0,1fr) ${px(50)}` : `minmax(0,1fr) ${px(150)} ${px(80)} ${px(90)}`);
const DW = { day: 26, week: 9, month: 3 }; // ширина дня при масштабе графика 100%, px
const LOAD_DW = { day: 28, week: 12, month: 5 };
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_FULL = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const iso = (d) => (typeof d === 'number' ? P.fromDay(d) : d);
const fmt = (d) => { const s = iso(d); return `${s.slice(8, 10)}.${s.slice(5, 7)}`; };
const fmtFull = (d) => { const s = iso(d); return `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`; };
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('net2prj.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem('net2prj.' + k, JSON.stringify(v)),
};

let fontSize = fontPercent(store.get('fontSize', 100));
applyFont(fontSize);
restoreWindow(window, store);

// Масштаб графика хранится для каждого вида отдельно: «Вписать» на большой
// схеме не должно сжимать годовой график.
const chart = {
  values: { ...store.get('chartScale', {}) },
  key: null,
  fit: null,
  percent: (key) => chartPercent(chart.values[key]),
  /** Раздел сообщает, какой график показан и как вписать его в окно. */
  use(key = null, fit = null) {
    chart.key = key;
    chart.fit = fit;
    showScales();
    return chart.percent(key) / 100;
  },
};

const S = {
  data: null,
  projectId: store.get('project', null),
  view: store.get('view', 'annual'),
  zoom: store.get('zoom', 'day'),
  collapsed: new Set(store.get('collapsed', [])),
  filter: { person: '', status: '', problems: false, q: '' },
  scroll: {},
  drag: null,
  selected: null,
};

const assistant = tools({S,esc,fmt,store,api,toast,setState,switchView,openTaskDialog,openProjectDialog,chart});
const schedule=workflow({S,esc,fmtFull,store,api,toast,setState,switchView,openTaskDialog,assistant,problemsOf,chart});
setupExport({S,problemsOf,actions:assistant.actions});
assistant.actions.remove = async () => {
  const p = S.projects.get(S.projectId);
  if (!p || !confirm(`Удалить проект «${p.name}» и все его задачи (${S.ptasks.length})? Для восстановления сначала сохраните проект в файл.`)) return;
  await mutate('DELETE', '/api/projects/'+p.id).catch(()=>{});
};

// ---------------- сервер ----------------

async function api(method, url, body) {
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Ошибка сервера ${r.status}`);
  return j;
}

async function mutate(method, url, body) {
  try {
    const st = await api(method, url, body);
    setState(st);
    return st;
  } catch (e) {
    toast(e.message, 'error');
    render(); // вернуть полосы на место после неудачного перетаскивания
    throw e;
  }
}

async function load() {
  setState(await api('GET', '/api/state'));
}

function setState(st) {
  if (!S.data) {
    const requested = Number(new URLSearchParams(location.search).get('project'));
    if (requested > 0 && st.projects.some(p => p.id === requested)) {
      S.projectId = requested;
      S.view = 'annual';
    }
  }
  S.data = st;
  S.cal = P.makeCalendar(st.holidays || []);
  S.today = P.todayIso();
  if (!st.projects.some((p) => p.id === S.projectId)) S.projectId = st.projects[0]?.id ?? null;
  store.set('project', S.projectId);
  S.an = P.analyze(st.tasks, st.links, st.people, { today: S.today, cal: S.cal });
  S.byId = new Map(st.tasks.map((t) => [t.id, t]));
  S.people = new Map(st.people.map((p) => [p.id, p]));
  S.projects = new Map(st.projects.map((p) => [p.id, p]));
  S.ptasks = st.tasks.filter((t) => t.project_id === S.projectId);
  const ids = new Set(S.ptasks.map((t) => t.id));
  S.plinks = st.links.filter((l) => ids.has(l.from_id) && ids.has(l.to_id));
  S.tree = P.orderTree(S.ptasks);
  S.issues = scheduleIssues(S.ptasks);
  render();
}

// ---------------- общее ----------------

const isSummary = (id) => !!S.an.eff.get(id)?.summary;
const taskName = (id) => S.byId.get(id)?.name ?? '—';

function problemsOf(t) {
  const out = (S.issues.get(t.id)||[]).map(text=>({text,cls:'red',mk:'!'}));
  const a = S.an;
  const e = a.eff.get(t.id);
  const td = P.toDay(S.today);
  if (a.overdue.has(t.id)) out.push({ cls: 'red', mk: '!', text: `Просрочена на ${td - e.finish} дн.` });
  if (a.lateStart.has(t.id)) out.push({ cls: 'amber', mk: '›', text: 'Не начата в срок' });
  if (a.overloadedTasks.has(t.id)) {
    const days = a.overload.filter((o) => o.tasks.includes(t.id));
    const peak = Math.max(...days.map((o) => o.sum));
    out.push({ cls: 'orange', mk: '≡', text: `Перегрузка ответственного: до ${peak}% (${days.length} раб. дн.)` });
  }
  for (const l of S.data.links) {
    if (l.to_id === t.id && a.linkIssues.has(l.id)) {
      out.push({ cls: 'violet', mk: '⛓', text: `По связи с «${taskName(l.from_id)}» начало не раньше ${fmt(a.linkIssues.get(l.id))}` });
    }
  }
  if (e?.summary) {
    const ds = P.descendants(S.data.tasks, t.id);
    const n = ds.filter((d) => a.overdue.has(d.id)).length;
    if (n) out.push({ cls: 'red', mk: n, text: `Просроченных задач внутри: ${n}` });
  }
  return out;
}

function marks(t) {
  return problemsOf(t).map((p) => `<span class="mk ${p.cls}" title="${esc(p.text)}">${esc(p.mk)}</span>`).join('');
}

function personChip(id) {
  const p = S.people.get(id);
  if (!p) return '<span class="muted">—</span>';
  return `<span class="who"><span class="dot" style="background:${esc(p.color)}"></span><span class="txt">${esc(p.name)}</span></span>`;
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = kind;
  el.textContent = msg;
  $('#toast').replaceChildren(el);
  setTimeout(() => el.remove(), kind === 'error' ? 6000 : 3000);
}

function saveScroll() {
  const el = $('#main .g-scroll, #main .page');
  if (el) S.scroll[S.view + ':' + S.zoom] = { left: el.scrollLeft, top: el.scrollTop };
}

// ---------------- отрисовка ----------------

function render() {
  if (!S.data) return;
  saveScroll();
  chart.use();
  renderTop();
  renderAlerts();
  const main = $('#main');
  if (!S.projectId && !['people','load'].includes(S.view)) return assistant.home(main);
  if (['annual','changes','effort'].includes(S.view)) return schedule(main);
  if (S.view === 'network') return assistant.network(main);
  if (['overview','portfolio','engineering'].includes(S.view)) {
    return dashboard({ S, esc, fmtFull, personChip, problemsOf, openTaskDialog, switchView, setState })(main);
  }
  ({ gantt: renderGantt, tasks: renderTasks, load: renderLoad, people: renderPeople })[S.view](main);
}

function renderTop() {
  const portfolio = S.view === 'portfolio';
  const badge = $('.versionBadge');
  badge.textContent = 'v' + S.data.appVersion;
  badge.hidden = !S.data.appVersion;
  document.title = S.data.appVersion ? 'NET2PRJ · ' + badge.textContent : 'NET2PRJ';
  $('#viewName').textContent = $(`[data-view="${S.view}"]`).textContent;
  $('#projectTools').hidden = !S.projectId;
  for (const op of ['remove','save']) $(`#projectTools [data-op="${op}"]`).hidden = portfolio;
  $('#date').textContent = fmtFull(S.today);
  $('#alerts').hidden = !S.projectId || !['tasks','gantt'].includes(S.view);
  $('#project').hidden = $('#projectBtn').hidden = portfolio;
  $('#addTask').textContent = portfolio ? '+ Проект' : '+ Задача';
  const sel = $('#project');
  sel.innerHTML = S.data.projects.length
    ? S.data.projects.map((p) => `<option value="${p.id}" ${p.id === S.projectId ? 'selected' : ''}>${esc(p.code ? `${p.code} — ${p.name}` : p.name)}</option>`).join('')
    : '<option>Нет проектов</option>';
  for (const b of $$('#tabs button')) b.classList.toggle('on', b.dataset.view === S.view);
  for (const b of $$('#zoom button')) b.classList.toggle('on', b.dataset.zoom === S.zoom);
  $('#zoom').classList.toggle('hidden', !(S.view === 'gantt' || S.view === 'load'));
  $('#addTask').disabled = !portfolio && !S.projectId;
}

function renderAlerts() {
  const el = $('#alerts');
  if (!S.projectId) {
    el.innerHTML = '<span class="muted">Создайте первый проект кнопкой «Проект…»</span>';
    return;
  }
  const a = S.an;
  const ids = new Set(S.ptasks.map((t) => t.id));
  const td = P.toDay(S.today);
  const overdue = [...a.overdue].filter((id) => ids.has(id)).length;
  const late = [...a.lateStart].filter((id) => ids.has(id)).length;
  const badLinks = S.plinks.filter((l) => a.linkIssues.has(l.id)).length;
  const future = a.overload.filter((o) => o.day >= td && o.tasks.some((id) => ids.has(id)));
  const overPeople = new Set(future.map((o) => o.person)).size;
  const leaves = S.ptasks.filter((t) => !isSummary(t.id) && !t.milestone);
  const done = leaves.filter((t) => t.status === 'done').length;

  const chips = [];
  if (overdue) chips.push(`<span class="chip red" data-go="problems">Просрочено: <b>${overdue}</b></span>`);
  if (late) chips.push(`<span class="chip amber" data-go="problems">Не начаты в срок: <b>${late}</b></span>`);
  if (badLinks) chips.push(`<span class="chip violet" data-go="align" title="Сдвинуть последователей так, чтобы связи соблюдались">Нарушены связи: <b>${badLinks}</b> — выровнять…</span>`);
  if (overPeople) chips.push(`<span class="chip orange" data-go="load">Перегрузка: <b>${overPeople}</b> сотр., ${new Set(future.map((o) => o.person + ':' + o.day)).size} раб. дн.</span>`);
  if (!chips.length) chips.push('<span class="chip green">Просрочек, нарушенных связей и перегрузок нет</span>');

  const range = S.ptasks.length
    ? (() => { const e = [...S.ptasks].map((t) => a.eff.get(t.id)); return `${fmtFull(Math.min(...e.map((x) => x.start)))} — ${fmtFull(Math.max(...e.map((x) => x.finish)))}`; })()
    : '';
  el.innerHTML = `<span class="title">Сегодня ${fmtFull(S.today)}</span>${chips.join('')}
    <span class="proj-meta">${range ? `Сроки: ${range} · ` : ''}выполнено ${done} из ${leaves.length}</span>`;
}

// ---------- Гант ----------

function visibleRows() {
  const out = [];
  let hide = Infinity;
  for (const r of S.tree) {
    if (r.depth > hide) continue;
    hide = Infinity;
    out.push(r);
    if (S.collapsed.has(r.task.id) && isSummary(r.task.id)) hide = r.depth;
  }
  return out;
}

function timeRange(days, pad = [10, 21]) {
  const td = P.toDay(S.today);
  let min = Math.min(td, ...days), max = Math.max(td, ...days);
  min -= pad[0];
  min -= (P.weekday(min) + 6) % 7; // к понедельнику
  max += pad[1];
  return [min, max];
}

/** «Вписать» для шкалы времени: если период слишком длинный для дней, берутся недели или месяцы. */
function fitTime(main, widths, days) {
  const room = main.clientWidth - leftWidth() - 18; // 18 — полоса прокрутки
  const units = ['day', 'week', 'month'];
  for (const unit of units.slice(units.indexOf(S.zoom))) {
    const p = fitPercent([room, widths[unit] * days]);
    if (p < 45 && unit !== 'month') continue;
    S.zoom = unit;
    store.set('zoom', unit);
    return p;
  }
}

function timeHeader(d0, d1, dw) {
  let s = '';
  for (let d = d0; d <= d1;) {
    const x = P.fromDay(d);
    const y = +x.slice(0, 4), m = +x.slice(5, 7) - 1;
    const next = P.toDay(m === 11 ? `${y + 1}-01-01` : `${y}-${String(m + 2).padStart(2, '0')}-01`);
    const b = Math.min(next - 1, d1);
    const xa = (d - d0) * dw, w = (b - d + 1) * dw;
    const label = w > 110 * em() ? `${MONTHS_FULL[m]} ${y}` : w > 44 * em() ? `${MONTHS[m]} ${String(y).slice(2)}`
      : w > 30 * em() ? (m === 0 ? y : MONTHS[m]) : w > 14 * em() && m === 0 ? `’${String(y).slice(2)}` : '';
    s += `<rect class="hm" x="${xa}" y="0" width="${w}" height="24"/><text class="ht" x="${xa + (w > 44 * em() ? 6 : 2)}" y="16">${label}</text>`;
    d = next;
  }
  for (let d = d0; d <= d1; d++) {
    const x = (d - d0) * dw;
    const off = !S.cal.isWorkday(d);
    if (dw >= 16 * em()) {
      s += `<rect class="hd ${off ? 'off' : ''}" x="${x}" y="24" width="${dw}" height="24"/>
        <text class="hn ${off ? 'off' : ''}" x="${x + dw / 2}" y="40" text-anchor="middle">${+P.fromDay(d).slice(8)}</text>`;
    } else if (P.weekday(d) === 1) {
      s += `<line class="hl" x1="${x}" x2="${x}" y1="24" y2="48"/>`;
      if (dw * 7 >= 38 * em()) s += `<text class="hn" x="${x + 3}" y="40">${fmt(d)}</text>`;
    }
  }
  return s;
}

function timeBackground(d0, d1, dw, rows, H) {
  const W = (d1 - d0 + 1) * dw;
  let s = '';
  for (let i = 1; i < rows; i += 2) s += `<rect class="stripe" x="0" y="${i * RH}" width="${W}" height="${RH}"/>`;
  for (let d = d0; d <= d1; d++) {
    if (!S.cal.isWorkday(d) && dw >= 2) s += `<rect class="off" x="${(d - d0) * dw}" y="0" width="${dw}" height="${H}"/>`;
    if (dw < 16 && P.fromDay(d).endsWith('-01')) s += `<line class="mline" x1="${(d - d0) * dw}" x2="${(d - d0) * dw}" y1="0" y2="${H}"/>`;
  }
  const tx = (P.toDay(S.today) - d0) * dw + dw / 2;
  s += `<line class="today" x1="${tx}" x2="${tx}" y1="0" y2="${H}"/>`;
  return s;
}

function shell({ leftHead, leftBody, head, body, W, H, cls = '' }) {
  const LW = leftWidth();
  return `<div class="g-scroll ${cls} ${narrow() ? 'compact' : ''}" style="--rh:${RH}px">
    <div class="g-head"><div class="g-lhead" style="width:${LW}px">${leftHead}</div>
      <svg width="${W}" height="48">${head}</svg></div>
    <div class="g-body"><div class="g-lbody" style="width:${LW}px">${leftBody}</div>
      <svg class="tl" width="${W}" height="${H}">${body}</svg></div>
  </div>`;
}

function restoreScroll(el, fallbackLeft) {
  const s = S.scroll[S.view + ':' + S.zoom];
  if (s) { el.scrollLeft = s.left; el.scrollTop = s.top; }
  else el.scrollLeft = Math.max(0, fallbackLeft);
}

function barSvg(r, i, x, dw) {
  const t = r.task;
  const a = S.an;
  const e = a.eff.get(t.id);
  const y = i * RH;
  const bx = x(e.start), bw = (e.finish - e.start + 1) * dw;
  const tip = `${t.name}\n${fmtFull(e.start)} — ${fmtFull(e.finish)}` +
    (t.assignee_id ? `\n${S.people.get(t.assignee_id)?.name ?? ''}` : '') +
    problemsOf(t).map((p) => `\n• ${p.text}`).join('');
  const over = a.overdue.has(t.id) || (e.summary && P.descendants(S.data.tasks, t.id).some((d) => a.overdue.has(d.id)));
  const cls = `${over ? 'overdue' : ''} st-${t.status}`;
  const mid = y + RH / 2, bh = Math.round(RH * 16 / 30), top = mid - bh / 2;
  const tooth = Math.min(7, bw / 2);

  if (e.summary) {
    return `<g class="bar summary ${cls}" data-id="${t.id}" data-kind="summary"><title>${esc(tip)}</title>
      <rect class="hit" x="${bx}" y="${y + 4}" width="${bw}" height="${RH - 8}"/>
      <rect class="b" x="${bx}" y="${mid - 5}" width="${bw}" height="7"/>
      <path class="sum-end" d="M${bx},${mid + 2} v6 l${tooth},-6 z M${bx + bw},${mid + 2} v6 l-${tooth},-6 z"/>
      <circle class="conn" cx="${bx + bw + 7}" cy="${mid - 2}" r="4"/>
      <text class="bl sum" x="${bx + bw + 15}" y="${mid + 4}">${e.progress}%</text></g>`;
  }
  if (t.milestone) {
    const cx = bx + dw / 2, cy = mid, s = Math.max(5, RH * 7 / 30);
    return `<g class="bar ms ${cls}" data-id="${t.id}" data-kind="ms"><title>${esc(tip)}</title>
      <rect class="hit" x="${cx - 9}" y="${y + 4}" width="18" height="${RH - 8}"/>
      <path class="b" d="M${cx},${cy - s} L${cx + s},${cy} L${cx},${cy + s} L${cx - s},${cy} Z"/>
      <circle class="conn" cx="${cx + s + 6}" cy="${cy}" r="4"/>
      <text class="bl" x="${cx + s + 14}" y="${cy + 4}">${esc(t.name)} · ${fmt(e.start)}</text></g>`;
  }
  const who = S.people.get(t.assignee_id);
  const label = [who?.name, t.load !== 100 ? `${t.load}%` : ''].filter(Boolean).join(' · ');
  const pw = Math.max(0, Math.min(bw, (bw * (t.status === 'done' ? 100 : t.progress)) / 100));
  const grip = Math.min(7, 3 + bw / 3); // у короткой полосы середина остаётся для сдвига
  return `<g class="bar leaf ${cls}" data-id="${t.id}" data-kind="leaf"><title>${esc(tip)}</title>
    <rect class="b" x="${bx}" y="${top}" width="${bw}" height="${bh}" rx="3"/>
    ${pw ? `<rect class="p" x="${bx}" y="${top}" width="${pw}" height="${bh}" rx="3"/>` : ''}
    ${a.overloadedTasks.has(t.id) ? `<rect x="${bx}" y="${top}" width="${bw}" height="${bh}" rx="3" fill="url(#hatch)" pointer-events="none"/>` : ''}
    <rect class="h-l" x="${bx - 3}" y="${top - 2}" width="${grip}" height="${bh + 4}"/>
    <rect class="h-r" x="${bx + bw + 3 - grip}" y="${top - 2}" width="${grip}" height="${bh + 4}"/>
    <circle class="conn" cx="${bx + bw + 7}" cy="${mid}" r="4"/>
    <text class="bl" x="${bx + bw + 15}" y="${mid + 4}">${esc(label)}</text></g>`;
}

function linkSvg(l, rowIndex, x, dw) {
  const ia = rowIndex.get(l.from_id), ib = rowIndex.get(l.to_id);
  if (ia == null || ib == null) return '';
  const a = S.an.eff.get(l.from_id), b = S.an.eff.get(l.to_id);
  const fromMs = S.byId.get(l.from_id).milestone, toMs = S.byId.get(l.to_id).milestone;
  const ms = Math.max(5, RH * 7 / 30);
  const x1 = fromMs ? x(a.finish) + dw / 2 + ms : x(a.finish + 1);
  const y1 = ia * RH + RH / 2;
  const x2 = toMs ? x(b.start) + dw / 2 - ms : x(b.start);
  const y2 = ib * RH + RH / 2;
  let d;
  if (x2 - x1 >= 14) d = `M${x1},${y1} H${x1 + 7} V${y2} H${x2 - 1}`;
  else {
    const ym = ib > ia ? ib * RH : (ib + 1) * RH;
    d = `M${x1},${y1} H${x1 + 7} V${ym} H${x2 - 9} V${y2} H${x2 - 1}`;
  }
  const bad = S.an.linkIssues.has(l.id);
  const title = `${taskName(l.from_id)} → ${taskName(l.to_id)}${l.lag ? ` (+${l.lag} раб. дн.)` : ''}` +
    (bad ? `\nНарушена: начало не раньше ${fmtFull(S.an.linkIssues.get(l.id))}` : '') + '\nЩелчок — удалить связь';
  return `<path class="link-hit" data-link="${l.id}" d="${d}"><title>${esc(title)}</title></path>
    <path class="link ${bad ? 'bad' : ''}" d="${d}" marker-end="url(#${bad ? 'arrBad' : 'arr'})"/>`;
}

function renderGantt(main) {
  if (!S.projectId) {
    main.innerHTML = '<div class="empty">Проектов пока нет.<br><button class="primary" data-act="new-project">Создать проект</button></div>';
    return;
  }
  const rows = visibleRows();
  if (!rows.length) {
    main.innerHTML = '<div class="empty">В проекте нет задач.<br><button class="primary" data-act="new-task">Добавить первую задачу</button></div>';
    return;
  }
  const eff = S.an.eff;
  const days = S.ptasks.flatMap((t) => [eff.get(t.id).start, eff.get(t.id).finish]);
  const [d0, d1] = timeRange(days);
  const k = chart.use('gantt', () => fitTime(main, DW, d1 - d0 + 1));
  setRows(k);
  const dw = DW[S.zoom] * k;
  const W = (d1 - d0 + 1) * dw, H = rows.length * RH;
  const x = (d) => (d - d0) * dw;
  const rowIndex = new Map(rows.map((r, i) => [r.task.id, i]));

  const leftHead = `<div class="cols" style="grid-template-columns:${columns()}">
    <div class="num opt">№</div><div>Задача</div><div class="opt">Ответственный</div><div class="opt">Начало</div><div class="opt">Конец</div><div class="num opt" title="Рабочих дней">Дн</div><div class="num">%</div></div>`;
  const leftBody = rows.map((r) => {
    const t = r.task, e = eff.get(t.id), sum = e.summary;
    const tog = sum ? `<span class="tog" data-tog="${t.id}">${S.collapsed.has(t.id) ? '▸' : '▾'}</span>` : '<span class="tog"></span>';
    const dur = t.milestone ? '◆' : P.countWorkdays(e.start, e.finish, S.cal);
    return `<div class="g-row cols ${sum ? 'summary' : ''} ${S.selected === t.id ? 'sel' : ''}" data-row="${t.id}" style="grid-template-columns:${columns()}">
      <div class="num wbs opt">${r.wbs}</div>
      <div class="name" style="padding-left:${6 + r.depth * 16}px">${tog}<span class="txt" title="${esc(t.name)}">${esc(t.name)}</span>${marks(t)}</div>
      <div class="opt">${sum ? '' : personChip(t.assignee_id)}</div>
      <div class="opt">${fmt(e.start)}</div><div class="opt">${fmt(e.finish)}</div>
      <div class="num opt">${dur}</div><div class="num">${e.progress}</div></div>`;
  }).join('');

  const defs = `<defs>
    <marker id="arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#8a94a8"/></marker>
    <marker id="arrBad" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#7c3aed"/></marker>
    <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="6" fill="#f08c00" opacity=".75"/></pattern>
  </defs>`;
  const body = defs + timeBackground(d0, d1, dw, rows.length, H) +
    `<g class="links">${S.plinks.map((l) => linkSvg(l, rowIndex, x, dw)).join('')}</g>` +
    rows.map((r, i) => barSvg(r, i, x, dw)).join('');

  main.innerHTML = shell({ leftHead, leftBody, head: timeHeader(d0, d1, dw), body, W, H }) + legend();
  const sc = $('.g-scroll', main);
  restoreScroll(sc, x(P.toDay(S.today)) - 6 * Math.max(dw, 8) * 2);
  bindGantt(sc, { d0, dw });
}

function legend() {
  return `<div class="legend">
    <span><i style="background:var(--planned)"></i>Запланирована</span>
    <span><i style="background:var(--in_progress)"></i>В работе</span>
    <span><i style="background:var(--paused)"></i>Приостановлена</span>
    <span><i style="background:var(--done)"></i>Выполнена</span>
    <span><i style="background:#f7a6a8;outline:2px solid var(--red)"></i>Просрочена</span>
    <span><i style="background:repeating-linear-gradient(45deg,#f08c00 0 3px,#fff 3px 6px)"></i>Перегрузка ответственного</span>
    <span><i style="background:none;border-top:2px dashed var(--violet);height:0"></i>Нарушенная связь</span>
    <span class="muted">Перетащите полосу — сдвиг, край — длительность, кружок справа — связь к другой задаче</span>
  </div>`;
}

function bindGantt(sc, { d0, dw }) {
  const svg = $('svg.tl', sc);
  const tip = $('#tip');

  sc.addEventListener('click', (e) => {
    const tog = e.target.closest('[data-tog]');
    if (tog) {
      const id = +tog.dataset.tog;
      S.collapsed.has(id) ? S.collapsed.delete(id) : S.collapsed.add(id);
      store.set('collapsed', [...S.collapsed]);
      render();
      return;
    }
    const row = e.target.closest('[data-row]');
    if (row) return openTaskDialog(+row.dataset.row);
    const link = e.target.closest('[data-link]');
    if (link) {
      const l = S.data.links.find((x) => x.id === +link.dataset.link);
      if (l && confirm(`Удалить связь «${taskName(l.from_id)}» → «${taskName(l.to_id)}»?`)) mutate('DELETE', `/api/links/${l.id}`);
    }
  });

  const svgX = (ev) => ev.clientX - svg.getBoundingClientRect().left;
  const svgY = (ev) => ev.clientY - svg.getBoundingClientRect().top;

  svg.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const g = ev.target.closest('g.bar');
    if (!g) return;
    const id = +g.dataset.id;
    const kind = g.dataset.kind;
    const c = ev.target.classList;
    let mode = c.contains('conn') ? 'link' : c.contains('h-r') ? 'resize-r' : c.contains('h-l') ? 'resize-l' : 'move';
    if (kind !== 'leaf' && mode.startsWith('resize')) mode = 'move';
    const b = $('.b', g);
    S.drag = { id, kind, mode, g, x0: ev.clientX, y0: ev.clientY, moved: false, days: 0,
      bx: b.x?.baseVal?.value ?? 0, bw: b.width?.baseVal?.value ?? 0 };
    if (mode === 'link') {
      const cc = $('.conn', g);
      S.drag.lx = +cc.getAttribute('cx');
      S.drag.ly = +cc.getAttribute('cy');
    }
    svg.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  });

  svg.addEventListener('pointermove', (ev) => {
    const d = S.drag;
    if (!d) return;
    const dx = ev.clientX - d.x0;
    if (!d.moved && Math.abs(dx) < 4 && Math.abs(ev.clientY - d.y0) < 4) return;
    d.moved = true;
    if (d.mode === 'link') {
      let line = $('#tmpLink', svg);
      if (!line) {
        line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.id = 'tmpLink';
        line.setAttribute('class', 'tmp-link');
        svg.append(line);
      }
      line.setAttribute('x1', d.lx); line.setAttribute('y1', d.ly);
      line.setAttribute('x2', svgX(ev)); line.setAttribute('y2', svgY(ev));
      return;
    }
    d.days = Math.round(dx / dw);
    d.g.classList.add('drag');
    const e = S.an.eff.get(d.id);
    let s = e.start, f = e.finish;
    if (d.mode === 'move') {
      d.g.setAttribute('transform', `translate(${d.days * dw},0)`);
      s += d.days; f += d.days;
    } else {
      const b = $('.b', d.g);
      $('.p', d.g)?.setAttribute('width', 0);
      if (d.mode === 'resize-r') {
        d.days = Math.max(d.days, e.start - e.finish);
        f += d.days;
        b.setAttribute('width', d.bw + d.days * dw);
      } else {
        d.days = Math.min(d.days, e.finish - e.start);
        s += d.days;
        b.setAttribute('x', d.bx + d.days * dw);
        b.setAttribute('width', d.bw - d.days * dw);
      }
    }
    tip.hidden = false;
    tip.style.left = ev.clientX + 14 + 'px';
    tip.style.top = ev.clientY + 14 + 'px';
    tip.textContent = `${fmtFull(s)} — ${fmtFull(f)} · ${P.countWorkdays(s, f, S.cal)} раб. дн.`;
  });

  const finish = async (ev) => {
    const d = S.drag;
    if (!d) return;
    S.drag = null;
    tip.hidden = true;
    if (!d.moved) {
      if (d.mode !== 'link') openTaskDialog(d.id);
      return;
    }
    if (d.mode === 'link') {
      $('#tmpLink', svg)?.remove();
      const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('g.bar');
      const to = target ? +target.dataset.id : null;
      if (!to || to === d.id) return;
      await mutate('POST', '/api/links', { from_id: d.id, to_id: to, lag: 0 }).catch(() => {});
      return;
    }
    if (!d.days) return render();
    const shift = (t, ds, df) => ({ id: t.id, start: P.fromDay(P.toDay(t.start) + ds), finish: P.fromDay(P.toDay(t.finish) + df) });
    let changes;
    if (d.kind === 'summary') {
      changes = P.descendants(S.data.tasks, d.id).filter((t) => !isSummary(t.id)).map((t) => shift(t, d.days, d.days));
    } else {
      const t = S.byId.get(d.id);
      if (d.mode === 'move') changes = [shift(t, d.days, d.days)];
      else if (d.mode === 'resize-r') changes = [shift(t, 0, d.days)];
      else changes = [shift(t, d.days, 0)];
    }
    await mutate('PUT', '/api/tasks/batch', changes).catch(() => {});
  };
  svg.addEventListener('pointerup', finish);
  svg.addEventListener('pointercancel', () => { S.drag = null; tip.hidden = true; render(); });
}

// ---------- список задач ----------

function renderTasks(main) {
  if (!S.projectId) return renderGantt(main);
  const f = S.filter;
  const filtering = f.jobs || f.late || f.person || f.status || f.problems || f.q;
  const q = f.q.trim().toLowerCase();
  const parentName = (t) => (t.parent_id ? taskName(t.parent_id) : '');
  const rows = S.tree.filter(({ task: t }) => {
    if (!filtering) return true;
    if (isSummary(t.id)) return false;
    if (f.late && !S.an.overdue.has(t.id)) return false;
    if (f.jobs && t.milestone) return false;
    if (f.person && String(t.assignee_id) !== f.person) return false;
    if (f.status && t.status !== f.status) return false;
    if (f.problems && !problemsOf(t).length) return false;
    if (q && !(`${t.name} ${t.notes} ${parentName(t)}`.toLowerCase().includes(q))) return false;
    return true;
  });

  const tr = ({ task: t, wbs, depth }) => {
    const e = S.an.eff.get(t.id);
    if (e.summary) {
      return `<tr class="group click" data-open="${t.id}"><td class="num muted">${wbs}</td>
        <td colspan="5" style="padding-left:${8 + depth * 16}px">${esc(t.name)}</td>
        <td>${fmt(e.start)} — ${fmt(e.finish)}</td><td class="num">${e.progress}%</td><td><div class="probs">${problemsOf(t).map((p) => `<span class="${p.cls}">${esc(p.text)}</span>`).join('')}</div></td></tr>`;
    }
    const st = t.milestone
      ? '<span class="pill">веха</span>'
      : `<select data-status="${t.id}">${Object.entries(P.STATUS).map(([k, v]) => `<option value="${k}" ${k === t.status ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
    return `<tr class="click" data-open="${t.id}"><td class="num muted">${wbs}</td>
      <td style="padding-left:${8 + depth * 16}px">${esc(t.name)}</td>
      <td class="muted">${esc(parentName(t))}</td>
      <td>${personChip(t.assignee_id)}</td>
      <td class="num">${t.milestone ? '' : `${t.load}%`}</td>
      <td>${st}</td>
      <td>${fmt(e.start)} — ${fmt(e.finish)} <span class="muted">(${t.milestone ? 0 : P.countWorkdays(e.start, e.finish, S.cal)} дн.)</span></td>
      <td class="num">${e.progress}%</td>
      <td><div class="probs">${problemsOf(t).map((p) => `<span class="${p.cls}">${esc(p.text)}</span>`).join('') || '<span class="muted">—</span>'}</div></td></tr>`;
  };

  main.innerHTML = `<div class="page">
    <div class="toolbar">
      ${filtering ? `<button id="resetFilters">${f.late?'Просрочено':f.jobs?'Без вех':'Сбросить фильтры'} ×</button>` : ''}
      <input type="search" id="fq" placeholder="Поиск по названию и заметкам" value="${esc(f.q)}">
      <select id="fperson"><option value="">Все ответственные</option>${S.data.people.map((p) => `<option value="${p.id}" ${String(p.id) === f.person ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <select id="fstatus"><option value="">Все статусы</option>${Object.entries(P.STATUS).map(([k, v]) => `<option value="${k}" ${k === f.status ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <label><input type="checkbox" id="fprob" ${f.problems ? 'checked' : ''}> только с замечаниями</label>
      <span class="muted">${filtering ? `Найдено: ${rows.length}` : ''}</span>
    </div>
    <table class="grid"><thead><tr><th>№</th><th>Задача</th><th>Этап</th><th>Ответственный</th><th>Загр.</th><th>Статус</th><th>Сроки</th><th>Готово</th><th>Замечания</th></tr></thead>
    <tbody>${rows.map(tr).join('') || '<tr><td colspan="9" class="muted">Нет задач по условиям отбора</td></tr>'}</tbody></table></div>`;

  const page = $('.page', main);
  const s = S.scroll[S.view + ':' + S.zoom];
  if (s) page.scrollTop = s.top;
  $('#resetFilters', page)?.addEventListener('click', () => {
    S.filter = {person:'', status:'', problems:false, q:''};
    render();
  });
  $('#fq', page).addEventListener('input', (e) => { f.q = e.target.value; rerenderKeepFocus('#fq'); });
  $('#fperson', page).addEventListener('change', (e) => { f.person = e.target.value; render(); });
  $('#fstatus', page).addEventListener('change', (e) => { f.status = e.target.value; render(); });
  $('#fprob', page).addEventListener('change', (e) => { f.problems = e.target.checked; render(); });
  page.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-status]');
    if (!sel) return;
    const body = { status: sel.value };
    if (sel.value === 'done') body.progress = 100;
    mutate('PUT', `/api/tasks/${sel.dataset.status}`, body).catch(() => {});
  });
  page.addEventListener('click', (e) => {
    if (e.target.closest('select, input, label')) return;
    const tr = e.target.closest('[data-open]');
    if (tr) openTaskDialog(+tr.dataset.open);
  });
}

function rerenderKeepFocus(sel) {
  const el = $(sel);
  const pos = el?.selectionStart;
  render();
  const n = $(sel);
  if (n) { n.focus(); if (pos != null) n.setSelectionRange(pos, pos); }
}

// ---------- загрузка ----------

function renderLoad(main) {
  const people = S.data.people;
  if (!people.length) {
    main.innerHTML = '<div class="empty">Сотрудников пока нет — добавьте их на вкладке «Сотрудники».</div>';
    return;
  }
  const td = P.toDay(S.today);
  const active = S.data.tasks.filter((t) => t.status !== 'done' && !isSummary(t.id));
  const days = active.flatMap((t) => [S.an.eff.get(t.id).start, S.an.eff.get(t.id).finish]);
  const [d0, d1] = timeRange(days.length ? days : [td + 56], [14, 7]);
  const k = chart.use('load', () => fitTime(main, LOAD_DW, d1 - d0 + 1));
  setRows(k);
  const dw = LOAD_DW[S.zoom] * k;
  const W = (d1 - d0 + 1) * dw, H = people.length * RH;
  const projCode = (t) => S.projects.get(t.project_id)?.code || S.projects.get(t.project_id)?.name || '';

  const leftHead = `<div class="cols" style="grid-template-columns:${loadColumns()}">
    <div>Сотрудник</div><div class="opt">Роль</div><div class="num opt">Доступн.</div><div class="num" title="Рабочих дней с перегрузкой начиная с сегодняшнего">Перегр. дн.</div></div>`;
  const leftBody = people.map((p) => {
    const n = S.an.overload.filter((o) => o.person === p.id && o.day >= td).length;
    return `<div class="g-row cols" data-person="${p.id}" style="grid-template-columns:${loadColumns()}">
      <div>${personChip(p.id)}</div><div class="muted opt">${esc(p.role)}</div><div class="num opt">${p.capacity}%</div>
      <div class="num">${n ? `<span class="mk orange">${n}</span>` : '<span class="muted">—</span>'}</div></div>`;
  }).join('');

  let body = timeBackground(d0, d1, dw, people.length, H);
  people.forEach((p, i) => {
    const pm = S.an.load.get(p.id);
    const cap = p.capacity || 100;
    for (let d = d0; d <= d1; d++) {
      if (!S.cal.isWorkday(d)) continue;
      const c = pm?.get(d);
      const sum = c?.sum || 0;
      if (!sum) continue;
      const r = sum / cap;
      const cls = r > 1.5 ? 'over2' : r > 1 ? 'over' : r > 0.75 ? 'l3' : r > 0.4 ? 'l2' : 'l1';
      const x = (d - d0) * dw;
      const title = `${p.name}, ${fmtFull(d)}: ${sum}% из ${cap}%\n` +
        c.tasks.map((id) => { const t = S.byId.get(id); return `• ${projCode(t)}: ${t.name} (${t.load}%)`; }).join('\n');
      body += `<rect class="lc ${cls}" x="${x}" y="${i * RH + 3}" width="${dw}" height="${RH - 6}"><title>${esc(title)}</title></rect>`;
      if (dw >= 24 * em()) body += `<text class="lv ${r > 1 || r > 0.75 ? 'w' : ''}" x="${x + dw / 2}" y="${i * RH + RH / 2 + 4}" text-anchor="middle">${sum}</text>`;
    }
  });

  const intervals = P.overloadIntervals(S.an.overload.filter((o) => o.day >= td), S.cal);
  const list = intervals.length
    ? intervals.map((iv) => {
      const p = S.people.get(iv.person);
      return `<div class="card"><div class="t">${personChip(iv.person)} — ${fmtFull(iv.from)}${iv.to !== iv.from ? ` … ${fmtFull(iv.to)}` : ''}: до ${iv.peak}% при доступности ${p?.capacity ?? 100}%</div>
        <div class="muted">${iv.tasks.map((id) => { const t = S.byId.get(id); return `<a class="link-task" data-open="${id}">${esc(projCode(t))}: ${esc(t.name)}</a> (${t.load}%)`; }).join(' · ')}</div></div>`;
    }).join('')
    : '<div class="card muted">Начиная с сегодняшнего дня перегрузок нет.</div>';

  main.innerHTML = shell({ leftHead, leftBody, head: timeHeader(d0, d1, dw), body, W, H, cls: 'load' }) +
    `<div class="legend"><span>Загрузка по всем проектам, % от доступности:</span>
      <span><i style="background:#cfe9dc"></i>до 40</span><span><i style="background:#8fd3b2"></i>до 75</span>
      <span><i style="background:#3fae7c"></i>до 100</span><span><i style="background:#f28b8e"></i>выше 100</span>
      <span><i style="background:var(--red)"></i>выше 150</span><span class="muted">Выполненные задачи и вехи не учитываются</span></div>
    <div class="page" style="flex:none;max-height:34vh;padding-top:4px"><h2>Перегрузки впереди</h2><div class="cards">${list}</div></div>`;
  const sc = $('.g-scroll', main);
  sc.style.flex = '1';
  restoreScroll(sc, (td - d0) * dw - 4 * dw);
}

// ---------- сотрудники ----------

function renderPeople(main) {
  const td = P.toDay(S.today);
  const rows = S.data.people.map((p) => {
    const tasks = S.data.tasks.filter((t) => t.assignee_id === p.id && t.status !== 'done' && !isSummary(t.id));
    const over = S.an.overload.filter((o) => o.person === p.id && o.day >= td).length;
    return `<tr data-pid="${p.id}">
      <td><input type="color" data-f="color" value="${esc(p.color)}"></td>
      <td><input data-f="name" value="${esc(p.name)}" style="width:100%"></td>
      <td><input data-f="role" value="${esc(p.role)}" style="width:100%"></td>
      <td><input data-f="capacity" type="number" min="1" max="1000" step="5" value="${p.capacity}" style="width:80px"> %</td>
      <td class="num">${tasks.length}</td>
      <td class="num">${over ? `<span class="mk orange">${over}</span>` : '—'}</td>
      <td><button class="danger" data-del="${p.id}">Удалить</button></td></tr>`;
  }).join('');
  main.innerHTML = `<div class="page">
    <table class="grid"><thead><tr><th>Цвет</th><th>Имя</th><th>Роль</th><th title="Сколько процентов рабочего времени сотрудник может отдавать задачам">Доступность</th><th>Открытых задач</th><th>Дней перегрузки</th><th></th></tr></thead>
    <tbody>${rows || '<tr><td colspan="7" class="muted">Пока никого нет</td></tr>'}</tbody></table>
    <h2>Добавить сотрудника</h2>
    <form id="addPerson" class="toolbar">
      <input name="name" placeholder="Имя или должность" required>
      <input name="role" placeholder="Роль, участок">
      <input name="capacity" type="number" min="1" max="1000" value="100" style="width:80px"> %
      <input name="color" type="color" value="#4f7cff">
      <button class="primary">Добавить</button>
    </form>
    <p class="muted">Доступность 50% — сотрудник занят в проектах полдня; перегрузка считается от этого значения.
    Загрузка задачи (по умолчанию 100%) задаётся в её карточке.</p></div>`;
  const page = $('.page', main);
  page.addEventListener('change', (e) => {
    const inp = e.target.closest('[data-f]');
    if (!inp) return;
    const id = inp.closest('[data-pid]').dataset.pid;
    mutate('PUT', `/api/people/${id}`, { [inp.dataset.f]: inp.value }).catch(() => {});
  });
  page.addEventListener('click', (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    const p = S.people.get(+b.dataset.del);
    const n = S.data.tasks.filter((t) => t.assignee_id === p.id).length;
    if (confirm(`Удалить «${p.name}»?${n ? ` С ${n} задач будет снят ответственный.` : ''}`)) mutate('DELETE', `/api/people/${p.id}`).catch(() => {});
  });
  $('#addPerson', page).addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    mutate('POST', '/api/people', fd).catch(() => {});
  });
}

// ---------------- диалоги ----------------

function openDialog(html, onSubmit, bind) {
  const dlg = $('#dlg');
  dlg.innerHTML = `<form method="dialog" novalidate>${html}</form>`;
  const form = $('form', dlg);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (e.submitter?.value === 'cancel') return dlg.close();
    try {
      await onSubmit(form, e.submitter?.value);
      dlg.close();
    } catch { /* ошибка уже показана */ }
  });
  bind?.(form);
  dlg.showModal();
  return form;
}

function openTaskDialog(id, preset = {}) {
  const existing = id != null ? S.byId.get(id) : null;
  const projectId = existing?.project_id ?? S.projectId;
  const t = existing ?? {
    kind:preset.kind||'', name: '', project_id: projectId, parent_id: preset.parent_id ?? null, assignee_id: null,
    start: S.ptasks[0]?.start||S.today, finish: P.fromDay(P.finishFor(P.toDay(S.ptasks[0]?.start||S.today), 5, S.cal)),
    progress: 0, status: 'planned', load: 100, milestone: 0, notes: '',
  };
  S.selected = existing?.id ?? null;
  const summary = existing && isSummary(existing.id);
  const all = S.data.tasks.filter((x) => x.project_id === projectId);
  const tree = P.orderTree(all);
  const desc = existing ? new Set(P.descendants(all, existing.id).map((x) => x.id)) : new Set();
  const ancestors = new Set();
  for (let p = t.parent_id; p != null; p = S.byId.get(p)?.parent_id) ancestors.add(p);

  const parentOpts = tree
    .filter((r) => r.task.id !== existing?.id && !desc.has(r.task.id) && !r.task.milestone)
    .map((r) => `<option value="${r.task.id}" ${r.task.id === t.parent_id ? 'selected' : ''}>${'  '.repeat(r.depth)}${r.wbs} ${esc(r.task.name)}</option>`).join('');
  const peopleOpts = S.data.people.map((p) => `<option value="${p.id}" ${p.id === t.assignee_id ? 'selected' : ''}>${esc(p.name)}${p.role ? ` — ${esc(p.role)}` : ''}</option>`).join('');
  const e = existing ? S.an.eff.get(existing.id) : { start: P.toDay(t.start), finish: P.toDay(t.finish) };
  const dur = P.countWorkdays(e.start, e.finish, S.cal);

  // предшественники: существующие связи + добавленные в диалоге до сохранения
  let preds = existing ? S.data.links.filter((l) => l.to_id === existing.id).map((l) => ({ ...l })) : [];
  const removed = [];
  const predCandidates = () => tree.filter((r) => r.task.id !== existing?.id && !desc.has(r.task.id) && !ancestors.has(r.task.id) && !preds.some((p) => p.from_id === r.task.id));

  const ends = side => `<label>${side==='a'?'Откуда':'Куда'}<select name="end_${side}"><option value="">Не указан</option>${tree
    .filter(r=>r.task.id!==existing?.id && r.task.kind && !cables.includes(r.task.kind))
    .map(r=>`<option value="${r.task.id}" ${r.task.id===t['end_'+side]?'selected':''}>${r.wbs} ${esc(r.task.name)}</option>`).join('')}</select></label>
    <label>Разъём ${side==='a'?'А':'Б'}<input name="port_${side}" maxlength="120" value="${esc(t['port_'+side])}"></label>`;
  const src=fields(t);
  const html = `<div class="dlg-head">${existing ? (summary ? 'Этап' : t.milestone ? 'Веха' : 'Задача') : 'Новая задача'} ${esc(src[headers[23]])}</div>
  <div class="dlg-body">
    <label class="full">Название<input name="name" value="${esc(t.name)}" required autofocus></label>
    <label>Этап (родитель)<select name="parent_id"><option value="">— верхний уровень —</option>${parentOpts}</select></label>
    <label>Ответственный<select name="assignee_id" ${summary ? 'disabled' : ''}><option value="">— не назначен —</option>${peopleOpts}</select></label>
    ${summary ? `<div class="full note">Сроки и готовность этапа считаются по вложенным задачам: ${fmtFull(e.start)} — ${fmtFull(e.finish)}, ${S.an.eff.get(existing.id).progress}%. Перетаскивание полосы этапа на диаграмме сдвигает все его задачи.</div>` : `
    <label>Начало<input type="date" name="start" value="${t.start}" required></label>
    <label>Окончание<input type="date" name="finish" value="${t.finish}" required></label>
    <label>Длительность, рабочих дней<input type="number" name="dur" min="1" value="${Math.max(1, dur)}"></label>
    <label class="check" style="align-self:end"><input type="checkbox" name="milestone" ${t.milestone ? 'checked' : ''}> Веха (контрольная точка)</label>
    <label>Статус<select name="status">${Object.entries(P.STATUS).map(([k, v]) => `<option value="${k}" ${k === t.status ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label>Готовность, %<input type="number" name="progress" min="0" max="100" step="5" value="${t.progress}"></label>
    <label>Загрузка ответственного, %<input type="number" name="load" min="0" max="1000" step="10" value="${t.load}" title="Какую долю рабочего дня задача занимает у ответственного"></label>
    <label>План, чел.-ч за весь срок<input name="hours" type="number" min="0" step="0.01" value="${t.hours?totalHours(t)/100:''}"></label>
    <label class="check"><input type="checkbox" name="locked" ${t.locked?'checked':''}> Закрепить часы</label>`}
    <details class="full source"><summary>Реквизиты сети и факт</summary>
      <div>${[4,26,27,29,6,7,10,11,31,34,35,23].map(i=>`<label>${headers[i]}<input name="src${i}" type="${[6,7,10,11].includes(i)?'date':'text'}" value="${esc(src[headers[i]])}"></label>`).join('')}</div>
      <p>${[0,2,13,25].filter(i=>src[headers[i]]).map(i=>headers[i]+' · '+esc(src[headers[i]])).join('<br>')}</p>
    </details>
    <div class="full"><div class="muted" style="font-size:calc(12px * var(--font-scale, 1));margin-bottom:4px">Предшественники (связь «окончание → начало»)</div>
      <div class="preds" id="preds"></div>
      <div class="add-pred" style="margin-top:6px"><select id="predSel"></select>
        <input type="number" id="predLag" min="0" value="0" title="Задержка, рабочих дней"><button type="button" id="predAdd">Добавить</button></div></div>
    <div class="full" id="probs"></div>
    <label>Тип позиции<select name="kind"><option value="">Обычная работа</option>${kinds.map(k=>`<option ${t.kind===k?'selected':''}>${k}</option>`).join('')}</select></label>
    <label>Количество, шт.<input name="quantity" type="number" min="1" max="9999" value="${t.quantity||1}"></label>
    <div class="full cableEnds" hidden>${ends('a')}${ends('b')}</div>
    <label>Узел / обозначение<input name="assembly" list="assemblies" maxlength="160" value="${esc(t.assembly)}"></label>
    <datalist id="assemblies">${[...new Set(all.map(x=>x.assembly).filter(Boolean))].map(x=>`<option value="${esc(x)}"></option>`).join('')}</datalist>
    <label>Ревизия<input name="revision" maxlength="60" value="${esc(t.revision)}"></label>
    <label>Критерий приёмки<input name="criterion" maxlength="1000" value="${esc(t.criterion)}"></label>
    <label>Результат / протокол<input name="result" maxlength="1000" value="${esc(t.result)}"></label>
    <label class="full">Заметки<textarea name="notes">${esc(t.notes)}</textarea></label>
  </div>
  <div class="dlg-foot">
    ${existing ? '<button type="submit" value="delete" class="danger" formnovalidate>Удалить</button><button type="submit" value="child" formnovalidate title="Создать задачу внутри">+ Подзадача</button>' : ''}
    <span class="spacer"></span>
    <button type="submit" value="cancel" formnovalidate>Отмена</button>
    <button type="submit" value="save" class="primary">Сохранить</button>
  </div>`;

  const drawPreds = (form) => {
    $('#preds', form).innerHTML = preds.length
      ? preds.map((l, i) => {
        const bad = l.id && S.an.linkIssues.has(l.id);
        return `<div class="pred ${bad ? 'bad' : ''}"><span class="t">${esc(taskName(l.from_id))}${bad ? ` — <b>нарушена</b>, начало не раньше ${fmtFull(S.an.linkIssues.get(l.id))}` : ''}</span>
          <span class="muted">+${l.lag} дн.</span><button type="button" data-rm="${i}">×</button></div>`;
      }).join('')
      : '<span class="muted">Нет — задача может начинаться независимо</span>';
    $('#predSel', form).innerHTML = '<option value="">выберите задачу…</option>' +
      predCandidates().map((r) => `<option value="${r.task.id}">${r.wbs} ${esc(r.task.name)}</option>`).join('');
  };

  const form = openDialog(html, async (form, action) => {
    if (action === 'delete') {
      const n = existing ? P.descendants(S.data.tasks, existing.id).length : 0;
      if (!confirm(`Удалить «${existing.name}»${n ? ` и ${n} вложенных задач` : ''}?`)) throw new Error('cancel');
      await mutate('DELETE', `/api/tasks/${existing.id}`);
      return;
    }
    const fd = new FormData(form);
    const body = { name: fd.get('name'), parent_id: fd.get('parent_id') || null, notes: fd.get('notes') };
    for(const i of [4,26,27,29,6,7,10,11,31,34,35,23]) {
      if(fd.get('src'+i)) src[headers[i]]=fd.get('src'+i); else delete src[headers[i]];
    }
    body.source=Object.keys(src).length?JSON.stringify(src):'';
    body.kind=fd.get('kind');
    body.quantity=fd.get('quantity');
    for(const key of ['end_a','end_b','port_a','port_b']) body[key]=cables.includes(body.kind)?fd.get(key):null;
    for (const key of ['assembly','revision','criterion','result']) body[key] = fd.get(key);
    if (!String(body.name).trim()) { toast('Укажите название', 'error'); throw new Error('name'); }
    if (!summary) {
      Object.assign(body, {
        assignee_id: fd.get('assignee_id') || null,
        start: fd.get('start'), finish: fd.get('finish'),
        status: fd.get('status'), progress: fd.get('progress'), load: fd.get('load'),
        milestone: fd.get('milestone') ? 1 : 0,
      });
      if (body.milestone) body.finish = body.start;
      if (body.start > body.finish) { toast('Окончание раньше начала', 'error'); throw new Error('dates'); }
      body.locked=fd.get('locked')?1:0;
      try {
        if (!fd.get('hours') || body.milestone) body.hours='';
        else if (!t.hours || cents(fd.get('hours'))!==totalHours(t) || body.start!==t.start || body.finish!==t.finish)
          body.hours=splitHours(body,cents(fd.get('hours')),S.cal);
      } catch(e) { toast(e.message,'error');throw e; }
    }
    let tid = existing?.id;
    if (existing) await mutate('PUT', `/api/tasks/${tid}`, body);
    else tid = (await mutate('POST', '/api/tasks', { ...body, project_id: projectId })).created;
    for (const l of removed) await mutate('DELETE', `/api/links/${l.id}`);
    for (const l of preds.filter((p) => !p.id)) await mutate('POST', '/api/links', { from_id: l.from_id, to_id: tid, lag: l.lag });
    if (action === 'child') setTimeout(() => openTaskDialog(null, { parent_id: tid }), 0);
  }, (form) => {
    drawPreds(form);
    if (existing) $('#probs', form).innerHTML = problemsOf(existing).map((p) => `<div class="note warn">${esc(p.text)}</div>`).join('');
    $('#predAdd', form).addEventListener('click', () => {
      const from = +$('#predSel', form).value;
      if (!from) return;
      const lag = Math.max(0, +$('#predLag', form).value || 0);
      const candidate = [...S.data.links.filter((l) => !removed.includes(l)), ...preds.map((p) => ({ ...p, to_id: existing?.id ?? -1 }))];
      if (existing && P.wouldCycle(candidate, from, existing.id)) return toast('Такая связь образует цикл', 'error');
      preds.push({ from_id: from, lag });
      drawPreds(form);
    });
    $('#preds', form).addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-rm]');
      if (!b) return;
      const [l] = preds.splice(+b.dataset.rm, 1);
      if (l.id) removed.push(l);
      drawPreds(form);
    });
    const f = form.elements;
    const showEnds=()=>{ $('.cableEnds',form).hidden=!cables.includes(f.kind.value); };
    f.kind.onchange=showEnds;
    showEnds();
    if (summary) return;
    const syncDur = () => {
      if (!f.start.value || !f.finish.value) return;
      f.dur.value = Math.max(1, P.countWorkdays(P.toDay(f.start.value), P.toDay(f.finish.value), S.cal));
    };
    f.start.addEventListener('change', () => {
      if (!f.start.value) return;
      f.finish.value = P.fromDay(f.milestone.checked ? P.toDay(f.start.value) : P.finishFor(P.toDay(f.start.value), +f.dur.value || 1, S.cal));
    });
    f.finish.addEventListener('change', syncDur);
    f.dur.addEventListener('change', () => {
      if (f.start.value) f.finish.value = P.fromDay(P.finishFor(P.toDay(f.start.value), Math.max(1, +f.dur.value || 1), S.cal));
    });
    const msToggle = () => {
      const on = f.milestone.checked;
      f.finish.disabled = on; f.dur.disabled = on; f.load.disabled = on;
      if (on) f.finish.value = f.start.value;
    };
    f.milestone.addEventListener('change', msToggle);
    msToggle();
    f.status.addEventListener('change', () => { if (f.status.value === 'done') f.progress.value = 100; });
  });
  $('#dlg').addEventListener('close', () => { S.selected = null; }, { once: true });
  return form;
}

function openProjectDialog(isNew = false) {
  const p = isNew ? { name: '', code: '', description: '' } : S.projects.get(S.projectId);
  if (!p) return openProjectDialog(true);
  const n = isNew ? 0 : S.ptasks.length;
  openDialog(`<div class="dlg-head">${isNew ? 'Новый проект' : 'Проект'}</div>
    <div class="dlg-body">
      <label class="full">Название<input name="name" value="${esc(p.name)}" required autofocus></label>
      <label>Шифр (коротко)<input name="code" value="${esc(p.code)}" maxlength="40"></label><div></div>
      <label class="full">Описание<textarea name="description">${esc(p.description)}</textarea></label>
    </div>
    <div class="dlg-foot">
      ${isNew ? '' : '<button type="submit" value="delete" class="danger" formnovalidate>Удалить проект</button><button type="submit" value="new" formnovalidate>Новый проект…</button>'}
      <span class="spacer"></span>
      <button type="submit" value="cancel" formnovalidate>Отмена</button>
      <button type="submit" value="save" class="primary">Сохранить</button>
    </div>`, async (form, action) => {
    if (action === 'new') return setTimeout(() => openProjectDialog(true), 0);
    if (action === 'delete') {
      if (!confirm(`Удалить проект «${p.name}» вместе с ${n} задачами? Отменить это нельзя (останется только ежедневная резервная копия).`)) throw new Error('cancel');
      await mutate('DELETE', `/api/projects/${p.id}`);
      return;
    }
    const body = Object.fromEntries(new FormData(form));
    if (!body.name.trim()) { toast('Укажите название', 'error'); throw new Error('name'); }
    if (isNew) {
      const st = await api('POST', '/api/projects', body).catch((e) => { toast(e.message, 'error'); throw e; });
      S.projectId = st.created;
      setState(st);
    } else await mutate('PUT', `/api/projects/${p.id}`, body);
  });
}

function openSettings() {
  const hol = (S.data.holidays || []).map(fmtFull).join('\n');
  openDialog(`<div class="dlg-head">Настройки</div>
    <div class="dlg-body">
      <div class="full textSettings">
        <label for="textScale">Размер текста на этом устройстве</label>
        <output for="textScale" id="textValue">${fontSize}%</output>
        <button type="button" id="resetText">Сбросить</button>
        <input id="textScale" type="range" min="${FONT_MIN}" max="${FONT_MAX}" step="${FONT_STEP}" value="${fontSize}">
        <div class="note" id="textHint">Сохраняется сразу, только на этом устройстве. Масштаб графика задаётся отдельно, на нижней панели.</div>
      </div>
      <label class="full">Нерабочие праздничные дни (по одному в строке, ДД.ММ.ГГГГ). Субботы и воскресенья учитываются сами.
        <textarea name="holidays" style="min-height:150px;font-family:ui-monospace,monospace">${esc(hol)}</textarea></label>
      <div class="full note">Данные хранятся на сервере в одном файле <code>data/net2prj.db</code>; раз в сутки делается копия в <code>data/backups/</code>.
        Все компьютеры, открывающие один адрес сервера, видят один и тот же план — изменения подхватываются в течение нескольких секунд.</div>
      <div class="full" style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" id="expBtn">Выгрузить всё в JSON</button>
        <label class="check"><button type="button" id="impBtn">Загрузить из JSON…</button><input type="file" id="impFile" accept=".json,application/json" hidden></label>
      </div>
    </div>
    <div class="dlg-foot"><button type="button" class="versionBadge" aria-haspopup="dialog" aria-controls="about" lang="en" title="About NET2PRJ">NET2PRJ v${esc(S.data.appVersion)}</button><span class="spacer"></span>
      <button type="submit" value="cancel" formnovalidate>Отмена</button>
      <button type="submit" value="save" class="primary">Сохранить</button></div>`, async (form) => {
    if (form.elements.holidays.value === hol) return;
    const lines = form.elements.holidays.value.split(/[\s,;]+/).filter(Boolean);
    const out = [];
    for (const s of lines) {
      let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
      if (m) out.push(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
      else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) out.push(s);
      else { toast(`Не понял дату «${s}»`, 'error'); throw new Error('date'); }
    }
    await mutate('PUT', '/api/settings', { holidays: out });
  }, (form) => {
    const scale = $('#textScale', form);
    const change = value => {
      if (!setFont(value)) $('#textHint', form).textContent = 'Не удалось сохранить размер текста на этом устройстве.';
      scale.value = fontSize;
      $('#textValue', form).textContent = fontSize + '%';
    };
    scale.oninput = () => change(scale.valueAsNumber);
    $('#resetText', form).onclick = () => change(100);
    $('#expBtn', form).addEventListener('click', async () => {
      const day = new Date().toISOString().slice(0, 10);
      try {
        const ok = await saveFile(
          `net2prj-${day}.json`,
          async () => new Blob([JSON.stringify(await api('GET', '/api/export'), null, 2)], { type: 'application/json' }),
          FILE_TYPES.backup,
        );
        if (ok) toast('Копия базы сохранена');
      } catch (e) { toast(e.message, 'error'); }
    });
    $('#impBtn', form).addEventListener('click', () => $('#impFile', form).click());
    $('#impFile', form).addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      let data;
      try { data = JSON.parse(await file.text()); } catch { return toast('Файл не похож на JSON', 'error'); }
      if (!confirm('Заменить ВСЕ проекты, задачи и сотрудников на сервере содержимым файла?')) return;
      await mutate('POST', '/api/import', data).then(() => { $('#dlg').close(); toast('Данные загружены'); }).catch(() => {});
    });
  });
}

async function alignByLinks() {
  const res = P.reschedule(S.ptasks, S.plinks, S.cal);
  if (!res.ok) return toast('Связи образуют цикл — выровнять нельзя', 'error');
  if (!res.changes.length) return toast('Все задачи уже соответствуют связям');
  const rows = res.changes.map((c) => {
    const t = S.byId.get(c.id);
    return `<div>${esc(t.name)}</div><div class="muted">${fmt(t.start)}–${fmt(t.finish)} → <b>${fmt(c.start)}–${fmt(c.finish)}</b></div>`;
  }).join('');
  openDialog(`<div class="dlg-head">Выровнять сроки по связям</div>
    <div class="dlg-body"><div class="full note">Задачи, которые начинаются раньше, чем закончатся их предшественники, сдвигаются вперёд с сохранением длительности в рабочих днях. Назад ничего не двигается.</div>
    <div class="full changes">${rows}</div></div>
    <div class="dlg-foot"><span class="spacer"></span><button type="submit" value="cancel" formnovalidate>Отмена</button>
    <button type="submit" value="save" class="primary">Сдвинуть ${res.changes.length} задач</button></div>`,
  async () => { await mutate('PUT', '/api/tasks/batch', res.changes); toast(`Сдвинуто задач: ${res.changes.length}`); });
}

function switchView(v) {
  saveScroll();
  S.view = v;
  store.set('view', v);
  render();
}

// ---------------- масштаб графика и шрифта ----------------

function showScales() {
  const p = chart.percent(chart.key);
  $('#chartScale').hidden = !chart.key;
  $('#chartValue').textContent = p + '%';
  $('#fontValue').textContent = fontSize + '%';
  const off = { 'chart:minus': p <= CHART_MIN, 'chart:plus': p >= CHART_MAX, 'font:minus': fontSize <= FONT_MIN, 'font:plus': fontSize >= FONT_MAX };
  for (const [op, disabled] of Object.entries(off)) $(`[data-scale="${op}"]`).disabled = disabled;
}

function setFont(value) {
  fontSize = fontPercent(value);
  applyFont(fontSize);
  render();
  showScales();
  try { store.set('fontSize', fontSize); return true; } catch { return false; }
}

function setChart(value) {
  const key = chart.key;
  if (!key) return;
  // Середина видимой части остаётся на месте; закреплённая таблица слева не масштабируется.
  const area = () => {
    const el = $('.g-scroll, .yearGrid, .net-scroll, .rackView');
    const left = el && $('.g-lbody, .axisRow .yname', el)?.offsetWidth || 0;
    return el && { el, left, w: el.scrollWidth - left, h: el.scrollHeight, half: (el.clientWidth - left) / 2, x: el.scrollLeft, y: el.scrollTop };
  };
  const old = area();
  chart.values[key] = chartPercent(value);
  render();
  const now = area();
  if (old && now) now.el.scrollTo((old.x + old.half) * now.w / old.w - now.half, old.y * now.h / old.h);
  try { store.set('chartScale', chart.values); } catch { toastOnce('Не удалось сохранить масштаб на этом устройстве.'); }
}

$('#scales').addEventListener('click', (e) => {
  const [what, op] = e.target.closest('[data-scale]')?.dataset.scale.split(':') ?? [];
  if (!what) return;
  const dir = op === 'plus' ? 1 : -1;
  if (what === 'font') return setFont(op === 'reset' ? 100 : Math.max(FONT_MIN, Math.min(FONT_MAX, fontSize + dir * FONT_STEP)));
  if (op === 'fit') return chart.fit && setChart(chart.fit());
  setChart(op === 'reset' ? 100 : stepChart(chart.percent(chart.key), dir));
});

// ---------------- события верхней панели ----------------

$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) switchView(b.dataset.view); });
$('#zoom').addEventListener('click', (e) => {
  const b = e.target.closest('[data-zoom]');
  if (!b) return;
  saveScroll();
  S.zoom = b.dataset.zoom;
  store.set('zoom', S.zoom);
  render();
});
$('#project').addEventListener('change', (e) => {
  S.projectId = +e.target.value;
  S.scroll = {};
  setState(S.data);
});
$('#projectBtn').addEventListener('click', () => openProjectDialog(!S.projectId));
$('#addTask').addEventListener('click', () => S.view === 'portfolio' ? openProjectDialog(true) : openTaskDialog(null));
$('#settingsBtn').addEventListener('click', openSettings);
document.addEventListener('click', e => {
  if (!e.target.closest('.versionBadge')) return;
  const { appVersion, buildDate } = S.data;
  $('#aboutVersion').textContent = 'Version ' + appVersion;
  $('#buildLabel').hidden = $('#buildDate').hidden = !buildDate;
  $('#buildDate').textContent = buildDate ? new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
  }).format(new Date(buildDate)) : '';
  $('#about').showModal();
});
$('#alerts').addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]')?.dataset.go;
  if (go === 'problems') { S.filter = { person: '', status: '', problems: true, q: '' }; switchView('tasks'); }
  if (go === 'load') switchView('load');
  if (go === 'align') alignByLinks();
});
$('#main').addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'new-project') openProjectDialog(true);
  if (act === 'new-task') openTaskDialog(null);
  if (S.view !== 'load') return;
  const a = e.target.closest('a.link-task[data-open]');
  if (a) return openTaskDialog(+a.dataset.open);
  const pr = e.target.closest('[data-person]');
  if (pr) { S.filter = { person: pr.dataset.person, problems: false, status: '', q: '' }; switchView('tasks'); }
});

// ---------------- синхронизация между компьютерами ----------------

function setSync(ok) {
  const el = $('#sync');
  $('#connection').textContent = ok ? 'Сервер доступен' : 'Нет связи';
  el.className = 'sync ' + (ok ? 'ok' : 'err');
  el.title = ok ? 'Связь с сервером есть' : 'Нет связи с сервером';
}

// Скрытое окно опрашивает сервер реже — но опрашивает: настольная версия
// останавливает локальный сервер, когда запросов нет несколько минут.
let tick = 0;
setInterval(async () => {
  tick++;
  if (!S.data || (document.hidden && tick % 8)) return;
  try {
    const { version } = await api('GET', '/api/version');
    setSync(true);
    if (version !== S.data.version && !S.drag && !document.querySelector('dialog[open]')) await load();
    else if (S.today !== P.todayIso()) setState(S.data); // наступил новый день
  } catch {
    setSync(false);
    toastOnce('Нет связи с сервером. Если это настольная версия — запустите NET2PRJ снова.');
  }
}, 4000);

let lastToast = 0;
function toastOnce(msg) {
  if (Date.now() - lastToast < 60000) return;
  lastToast = Date.now();
  toast(msg, 'error');
}

let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); });

load().then(() => setSync(true)).catch((e) => {
  setSync(false);
  $('#main').innerHTML = `<div class="empty">Не удалось загрузить данные: ${esc(e.message)}</div>`;
});
