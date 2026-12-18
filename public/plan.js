// Расчёты плана: календарь, иерархия, просрочки, связи, загрузка.
// Один модуль для браузера и для тестов на Node — без зависимостей.
// Даты хранятся строками ГГГГ-ММ-ДД, внутри считаются номерами дней (UTC).

const DAY = 86400000;

export const STATUS = {
  planned: 'Запланирована',
  in_progress: 'В работе',
  paused: 'Приостановлена',
  done: 'Выполнена',
};

export function toDay(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}

export function fromDay(n) {
  return new Date(n * DAY).toISOString().slice(0, 10);
}

export function todayIso(now = new Date()) {
  const p = (x) => String(x).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** День недели: 0 — воскресенье … 6 — суббота (01.01.1970 — четверг). */
export function weekday(n) {
  return (((n + 4) % 7) + 7) % 7;
}

/** Календарь: суббота, воскресенье и праздники из списка — нерабочие. */
export function makeCalendar(holidays = []) {
  const off = new Set(holidays.map(toDay));
  return {
    isHoliday: (n) => off.has(n),
    isWorkday: (n) => {
      const w = weekday(n);
      return w !== 0 && w !== 6 && !off.has(n);
    },
  };
}

export function nextWorkday(n, cal) {
  let d = n;
  for (let i = 0; i < 400 && !cal.isWorkday(d); i++) d++;
  return d;
}

/** Сдвиг вперёд на k рабочих дней (k = 0 — тот же день). */
export function addWorkdays(n, k, cal) {
  let d = n;
  let left = k;
  for (let guard = 0; left > 0 && guard < 20000; guard++) {
    d++;
    if (cal.isWorkday(d)) left--;
  }
  return d;
}

export function countWorkdays(a, b, cal) {
  let c = 0;
  for (let d = a; d <= b; d++) if (cal.isWorkday(d)) c++;
  return c;
}

/** Окончание задачи длительностью duration рабочих дней от start. */
export function finishFor(startDay, duration, cal) {
  const s = nextWorkday(startDay, cal);
  return duration <= 1 ? s : addWorkdays(s, duration - 1, cal);
}

// ---------- иерархия ----------

export function childrenMap(tasks) {
  const ids = new Set(tasks.map((t) => t.id));
  const m = new Map();
  for (const t of tasks) {
    if (t.parent_id == null || !ids.has(t.parent_id)) continue;
    if (!m.has(t.parent_id)) m.set(t.parent_id, []);
    m.get(t.parent_id).push(t);
  }
  return m;
}

const bySort = (a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id;

/** Задачи в порядке дерева: [{task, depth, wbs}], wbs — номер вида 2.3. */
export function orderTree(tasks) {
  const ids = new Set(tasks.map((t) => t.id));
  const kids = childrenMap(tasks);
  const out = [];
  const seen = new Set();
  const walk = (list, depth, prefix) => {
    [...list].sort(bySort).forEach((t, i) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      const code=t.source && JSON.parse(t.source)['Номер в структуре'];
      const wbs = (code && /^\d+(\.\d+)*$/.test(code)) ? code : prefix ? `${prefix}.${i + 1}` : String(i + 1);
      out.push({ task: t, depth, wbs });
      walk(kids.get(t.id) || [], depth + 1, wbs);
    });
  };
  walk(tasks.filter((t) => t.parent_id == null || !ids.has(t.parent_id)), 0, '');
  return out;
}

export function descendants(tasks, id) {
  const kids = childrenMap(tasks);
  const out = [];
  const stack = [...(kids.get(id) || [])];
  while (stack.length) {
    const t = stack.pop();
    out.push(t);
    stack.push(...(kids.get(t.id) || []));
  }
  return out;
}

/**
 * Фактические сроки: у этапа (задачи с подзадачами) начало, окончание
 * и готовность считаются по вложенным задачам.
 * Map id -> {start, finish, progress, summary} (start/finish — номера дней).
 */
export function effectiveDates(tasks) {
  const kids = childrenMap(tasks);
  const res = new Map();
  const visit = (t, path) => {
    if (res.has(t.id)) return res.get(t.id);
    const ch = kids.get(t.id);
    if (!ch || !ch.length || path.has(t.id)) {
      const r = {
        start: toDay(t.start),
        finish: toDay(t.finish),
        progress: t.status === 'done' ? 100 : t.progress || 0,
        summary: false,
      };
      res.set(t.id, r);
      return r;
    }
    path.add(t.id);
    let s = Infinity, f = -Infinity, w = 0, p = 0;
    for (const c of ch) {
      const r = visit(c, path);
      s = Math.min(s, r.start);
      f = Math.max(f, r.finish);
      const dur = r.finish - r.start + 1;
      w += dur;
      p += dur * r.progress;
    }
    path.delete(t.id);
    const r = { start: s, finish: f, progress: w ? Math.round(p / w) : 0, summary: true };
    res.set(t.id, r);
    return r;
  };
  for (const t of tasks) visit(t, new Set());
  return res;
}

// ---------- связи ----------

/**
 * Самое раннее допустимое начало последователя по связи «окончание → начало».
 * Обычная задача начинается на следующий рабочий день после окончания
 * предшественника (+ задержка lag рабочих дней). Веха может стоять в тот же день.
 */
export function earliestStart(predFinish, lag, succIsMilestone, cal) {
  const l = Math.max(0, lag || 0);
  return succIsMilestone ? addWorkdays(predFinish, l, cal) : addWorkdays(predFinish, 1 + l, cal);
}

export function hasPath(links, from, to) {
  const out = new Map();
  for (const l of links) {
    if (!out.has(l.from_id)) out.set(l.from_id, []);
    out.get(l.from_id).push(l.to_id);
  }
  const seen = new Set([from]);
  const stack = [from];
  while (stack.length) {
    const x = stack.pop();
    if (x === to) return true;
    for (const y of out.get(x) || []) if (!seen.has(y)) { seen.add(y); stack.push(y); }
  }
  return false;
}

/** Создаст ли связь from → to цикл. */
export function wouldCycle(links, from, to) {
  return from === to || hasPath(links, to, from);
}

// ---------- анализ ----------

/**
 * overdue      — не выполнена, окончание раньше сегодняшнего дня;
 * lateStart    — ещё «запланирована», хотя начало уже прошло;
 * linkIssues   — Map linkId -> самое раннее допустимое начало последователя;
 * load         — Map personId -> Map(day -> {sum, tasks}) по рабочим дням;
 * overload     — дни, где сумма загрузки выше доступности сотрудника.
 * Выполненные задачи и вехи в загрузку не входят.
 */
export function analyze(tasks, links, people, { today, cal }) {
  const td = toDay(today);
  const eff = effectiveDates(tasks);
  const byId = new Map(tasks.map((t) => [t.id, t]));

  const overdue = new Set();
  const lateStart = new Set();
  for (const t of tasks) {
    const e = eff.get(t.id);
    if (e.summary || t.status === 'done') continue;
    if (e.finish < td) overdue.add(t.id);
    else if (t.status === 'planned' && e.start < td) lateStart.add(t.id);
  }

  const linkIssues = new Map();
  for (const l of links) {
    const p = eff.get(l.from_id), s = eff.get(l.to_id);
    if (!p || !s) continue;
    const earliest = earliestStart(p.finish, l.lag, !!byId.get(l.to_id).milestone, cal);
    if (s.start < earliest) linkIssues.set(l.id, earliest);
  }

  const cap = new Map(people.map((p) => [p.id, p.capacity || 100]));
  const load = new Map();
  for (const t of tasks) {
    const e = eff.get(t.id);
    if (e.summary || t.milestone || t.status === 'done' || t.assignee_id == null) continue;
    const w = t.load ?? 100;
    if (w <= 0) continue;
    let pm = load.get(t.assignee_id);
    if (!pm) load.set(t.assignee_id, (pm = new Map()));
    for (let d = e.start; d <= e.finish; d++) {
      if (!cal.isWorkday(d)) continue;
      let c = pm.get(d);
      if (!c) pm.set(d, (c = { sum: 0, tasks: [] }));
      c.sum += w;
      c.tasks.push(t.id);
    }
  }

  const overload = [];
  const overloadedTasks = new Set();
  for (const [pid, pm] of load) {
    const limit = cap.get(pid) ?? 100;
    for (const [d, c] of pm) {
      if (c.sum <= limit) continue;
      overload.push({ person: pid, day: d, sum: c.sum, tasks: c.tasks });
      for (const id of c.tasks) overloadedTasks.add(id);
    }
  }
  overload.sort((a, b) => a.person - b.person || a.day - b.day);

  return { eff, overdue, lateStart, linkIssues, load, overload, overloadedTasks };
}

/** Склеивает дни перегрузки в интервалы с одинаковым набором задач. */
export function overloadIntervals(overload, cal) {
  const out = [];
  for (const o of overload) {
    const key = [...o.tasks].sort((a, b) => a - b).join(',');
    const last = out[out.length - 1];
    if (last && last.person === o.person && last.key === key && addWorkdays(last.to, 1, cal) === o.day) {
      last.to = o.day;
      last.peak = Math.max(last.peak, o.sum);
    } else {
      out.push({ person: o.person, from: o.day, to: o.day, peak: o.sum, tasks: [...o.tasks], key });
    }
  }
  return out;
}

/**
 * Выравнивание по связям: последователи, начинающиеся раньше допустимого,
 * сдвигаются вперёд с сохранением длительности в рабочих днях.
 * Если последователь — этап, сдвигаются все его задачи. Назад ничего не двигается.
 * Возвращает {ok, changes: [{id, start, finish}]}; ok=false — в связях цикл.
 */
export function reschedule(tasks, links, cal) {
  const work = tasks.map((t) => ({ ...t }));
  const byId = new Map(work.map((t) => [t.id, t]));
  const kids = childrenMap(work);
  const changed = new Set();

  const leavesOf = (id) => {
    const ch = kids.get(id);
    if (!ch || !ch.length) return [byId.get(id)];
    return ch.flatMap((c) => leavesOf(c.id));
  };
  const shift = (t, delta) => {
    const s0 = toDay(t.start), f0 = toDay(t.finish);
    const ns = nextWorkday(s0 + delta, cal);
    let nf;
    if (t.milestone) nf = ns;
    else nf = finishFor(ns, Math.max(1, countWorkdays(s0, f0, cal)), cal);
    t.start = fromDay(ns);
    t.finish = fromDay(nf);
    changed.add(t.id);
  };

  // Цикл в связях (в том числе через этапы) не даст процессу сойтись —
  // ограничиваем число сдвигов и сообщаем об ошибке.
  const limit = (links.length + 1) * (work.length + 1) + 10;
  for (let iter = 0; iter < limit; iter++) {
    const eff = effectiveDates(work);
    let moved = false;
    for (const l of links) {
      const p = eff.get(l.from_id), s = eff.get(l.to_id);
      if (!p || !s) continue;
      const succ = byId.get(l.to_id);
      const earliest = earliestStart(p.finish, l.lag, !!succ.milestone, cal);
      if (s.start >= earliest) continue;
      const delta = earliest - s.start;
      for (const leaf of leavesOf(succ.id)) shift(leaf, delta);
      moved = true;
      break; // сроки изменились — пересчитать этапы заново
    }
    if (!moved) {
      return {
        ok: true,
        changes: [...changed].map((id) => ({ id, start: byId.get(id).start, finish: byId.get(id).finish })),
      };
    }
  }
  return { ok: false, changes: [] };
}
