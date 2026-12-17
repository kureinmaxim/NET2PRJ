// Хранилище NET2PRJ: один файл SQLite (встроенный node:sqlite), без зависимостей.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { kinds, projectFile } from '../public/system.js';
import { randomUUID } from 'node:crypto';
import { wouldCycle, orderTree, makeCalendar } from '../public/plan.js';
import { splitHours, totalHours, hours } from '../public/effort.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => {
  throw new HttpError(400, msg);
};

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#4f7cff',
  capacity INTEGER NOT NULL DEFAULT 100
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  assignee_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
  start TEXT NOT NULL,
  finish TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'planned',
  load INTEGER NOT NULL DEFAULT 100,
  milestone INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  sort REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS tasks_project ON tasks(project_id);
CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  stamp TEXT NOT NULL, label TEXT NOT NULL, source TEXT NOT NULL, file TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY,
  from_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  lag INTEGER NOT NULL DEFAULT 0,
  UNIQUE (from_id, to_id)
);
`;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = ['planned', 'in_progress', 'paused', 'done'];

const text = (max) => (v) => String(v ?? '').trim().slice(0, max);
const required = (label, max) => (v) => text(max)(v) || bad(`Не заполнено поле «${label}»`);
const int = (label, lo, hi) => (v) => {
  const n = Number(v);
  if (v === '' || v === null || !Number.isFinite(n)) bad(`${label}: нужно число`);
  return Math.min(hi, Math.max(lo, Math.round(n)));
};
const date = (label) => (v) => {
  const s = String(v ?? '');
  if (!ISO.test(s) || Number.isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0,10)!==s) bad(`${label}: дата в формате ГГГГ-ММ-ДД`);
  return s;
};
const ref = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const id = (label) => (v) => Number.isInteger(Number(v)) ? Number(v) : bad(`${label}: неверный номер`);

function annualValues(v) {
  if (!v) return '';
  try {
    const map=JSON.parse(v);
    if (map && typeof map==='object' && !Array.isArray(map) && Object.entries(map).every(([y,n])=>
      /^\d{4}$/.test(y) && Number.isSafeInteger(n) && n>=0 && n<=1e11)) return JSON.stringify(map);
  } catch {}
  bad('Проверьте трудоёмкость по годам');
}

const FIELDS = {
  projects: {
    goals: annualValues,
    name: required('Название', 200),
    code: text(40),
    description: text(4000),
  },
  people: {
    name: required('Имя', 200),
    role: text(200),
    color: (v) => (/^#[0-9a-fA-F]{6}$/.test(String(v)) ? String(v) : '#4f7cff'),
    capacity: int('Доступность', 1, 1000),
  },
  tasks: {
    project_id: id('Проект'),
    parent_id: ref,
    name: required('Название', 2000),
    uid: text(150),
    hours: annualValues,
    locked: int('Закрепление',0,1),
    source: v => {
      if (!v) return '';
      try {
        const x = JSON.parse(v);
        if (x && !Array.isArray(x) && typeof x==='object' && Object.values(x).every(y=>typeof y==='string')) return JSON.stringify(x);
      } catch {}
      bad('Неверные реквизиты Excel');
    },
    assignee_id: ref,
    start: date('Начало'),
    finish: date('Окончание'),
    progress: int('Готовность', 0, 100),
    status: (v) => (STATUSES.includes(v) ? v : bad('Неизвестный статус')),
    load: int('Загрузка', 0, 1000),
    milestone: (v) => (v && v !== '0' ? 1 : 0),
    kind: v => v === '' || kinds.includes(v) ? v : bad('Неизвестный тип позиции'),
    quantity: int('Количество', 1, 9999), end_a: ref, end_b: ref, port_a: text(120), port_b: text(120),
    notes: text(8000),
    assembly: text(160), revision: text(60), criterion: text(1000), result: text(1000),
    sort: (v) => Number(v) || 0,
  },
  links: {
    from_id: id('Предшественник'),
    to_id: id('Последователь'),
    lag: int('Задержка', 0, 365),
  },
};
const REQUIRED = {
  projects: ['name'],
  people: ['name'],
  tasks: ['project_id', 'name', 'start', 'finish'],
  links: ['from_id', 'to_id'],
};
const DEFAULTS = {
  projects: { code: '', description: '', goals:'' },
  people: { role: '', color: '#4f7cff', capacity: 100 },
  tasks: { uid:'', source:'', parent_id: null, assignee_id: null, progress: 0, status: 'planned', load: 100, milestone: 0, kind: '', quantity: 1, end_a: null, end_b: null, port_a: '', port_b: '', notes: '', assembly: '', revision: '', criterion: '', result: '', sort: 0 },
  links: { lag: 0 },
};
export const TABLES = Object.keys(FIELDS);
Object.assign(DEFAULTS.tasks,{hours:'',locked:0});

export function openRepo(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  if (!db.prepare('PRAGMA table_info(projects)').all().some(c=>c.name==='goals'))
    db.exec("ALTER TABLE projects ADD COLUMN goals TEXT NOT NULL DEFAULT ''");
  const columns = db.prepare('PRAGMA table_info(tasks)').all();
  const definitions = {
    locked:'INTEGER NOT NULL DEFAULT 0',
    quantity: 'INTEGER NOT NULL DEFAULT 1',
    end_a: 'INTEGER REFERENCES tasks(id) ON DELETE SET NULL',
    end_b: 'INTEGER REFERENCES tasks(id) ON DELETE SET NULL'
  };
  for (const field of ['hours','locked','uid','source','assembly', 'revision', 'criterion', 'result','kind','quantity','port_a','port_b','end_a','end_b']) {
    if (!columns.some(c => c.name === field)) {
      db.exec(`ALTER TABLE tasks ADD COLUMN ${field} ${definitions[field] ?? "TEXT NOT NULL DEFAULT ''"}`);
    }
  }

  const getMeta = (k) => db.prepare('SELECT value FROM meta WHERE key = ?').get(k)?.value;
  db.exec("UPDATE tasks SET uid='local-'||id WHERE uid=''; CREATE UNIQUE INDEX IF NOT EXISTS object_ids ON tasks(project_id,uid)");
  const setMeta = (k, v) =>
    db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
  const version = () => Number(getMeta('version') || 0);
  const row = (table, rid) => (rid == null ? undefined : db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(rid));
  const all = (table, order = 'id') => db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all().map((r) => ({ ...r }));

  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      setMeta('version', version() + 1);
      db.exec('COMMIT');
      return r;
    } catch (e) {
      db.exec('ROLLBACK');
      if (e instanceof HttpError) throw e;
      if (/tasks.project_id, tasks.uid/.test(e.message)) bad('Повторный ID объекта в проекте');
      if (/UNIQUE/.test(e.message)) bad('Такая связь уже есть');
      if (/FOREIGN KEY/.test(e.message)) bad('Ссылка на несуществующую запись');
      throw e;
    }
  }

  function clean(table, obj, partial) {
    if (!obj || typeof obj !== 'object') bad('Пустой запрос');
    const out = {};
    for (const [k, fn] of Object.entries(FIELDS[table])) if (k in obj) out[k] = fn(obj[k]);
    if (!partial) for (const k of REQUIRED[table]) if (!(k in out)) bad(`Не заполнено поле ${k}`);
    return out;
  }

  const isAncestor = (anc, t) => {
    for (let cur = t, i = 0; cur && i < 10000; i++) {
      if (cur.parent_id === anc.id) return true;
      cur = row('tasks', cur.parent_id);
    }
    return false;
  };

  /** Проверки целостности на собранной записи (merged = текущая + изменения). */
  function check(table, r) {
    if (table === 'tasks') {
      if (r.milestone) r.finish = r.start;
      if (r.start > r.finish) bad('Окончание раньше начала');
      if (+r.finish.slice(0,4)-Number(r.start.slice(0,4))>100) bad('Проверьте диапазон дат');
      if (r.hours && Object.keys(hours(r)).some(y=>y<r.start.slice(0,4)||y>r.finish.slice(0,4)))
        r.hours=splitHours(r,totalHours(r),makeCalendar(JSON.parse(getMeta('holidays')||'[]')));
      if (!row('projects', r.project_id)) bad('Проект не найден');
      if (r.assignee_id != null && !row('people', r.assignee_id)) bad('Сотрудник не найден');
      for (const end of [r.end_a,r.end_b]) {
        if (end != null && (end === r.id || row('tasks', end)?.project_id !== r.project_id)) bad('Недопустимый конец кабеля');
      }
      if (r.end_a != null && r.end_a === r.end_b) bad('Выберите два разных узла');
      if (r.parent_id != null) {
        const p = row('tasks', r.parent_id);
        if (!p) bad('Этап не найден');
        if (p.project_id !== r.project_id) bad('Этап из другого проекта');
        if (r.id != null && (p.id === r.id || isAncestor(r, p))) bad('Задачу нельзя вложить саму в себя');
      }
    }
    if (table === 'links') {
      const a = row('tasks', r.from_id), b = row('tasks', r.to_id);
      if (!a || !b) bad('Задача для связи не найдена');
      if (a.project_id !== b.project_id) bad('Связь между разными проектами');
      if (isAncestor(a, b) || isAncestor(b, a)) bad('Нельзя связывать этап с его же задачей');
      const others = db.prepare('SELECT from_id, to_id FROM links WHERE id IS NOT ?').all(r.id ?? null);
      if (wouldCycle(others, r.from_id, r.to_id)) bad('Связь образует цикл');
    }
  }

  function insertRow(table, obj) {
    const r = { ...DEFAULTS[table], ...clean(table, obj, false) };
    if (table==='tasks' && !r.uid) r.uid=randomUUID();
    if (table === 'tasks' && !('sort' in obj)) {
      r.sort = (db.prepare('SELECT MAX(sort) AS m FROM tasks WHERE project_id = ?').get(r.project_id)?.m ?? 0) + 1;
    }
    check(table, r);
    const cols = Object.keys(FIELDS[table]);
    const info = db
      .prepare(`INSERT INTO ${table}(${cols.join(', ')}) VALUES(${cols.map(() => '?').join(', ')})`)
      .run(...cols.map((c) => r[c]));
    return Number(info.lastInsertRowid);
  }

  function updateRow(table, rid, obj) {
    const cur = row(table, rid);
    if (!cur) throw new HttpError(404, 'Запись не найдена');
    const patch = clean(table, obj, true);
    delete patch.uid;
    if (table === 'tasks') delete patch.project_id; // перенос между проектами не поддерживается
    const merged = { ...cur, ...patch };
    check(table, merged);
    const cols = Object.keys(FIELDS[table]);
    db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(
      ...cols.map((c) => merged[c]),
      rid,
    );
  }

  function capture(pid) {
    const tasks = all('tasks','sort, id').filter(t=>t.project_id===pid);
    const ids = new Set(tasks.map(t=>t.id));
    return projectFile(row('projects',pid) ?? bad('Проект не найден'), tasks,
      all('links').filter(l=>ids.has(l.from_id)),all('people','name, id'));
  }
  function saveSnapshot(pid, {label, source, stamp, file}) {
    if (file?.app!=='NET2PRJ-project' || !['tasks','people','links'].every(k=>Array.isArray(file[k]))) bad('Неверная версия проекта');
    db.prepare('INSERT INTO snapshots(project_id,stamp,label,source,file) VALUES(?,?,?,?,?)')
      .run(pid,text(40)(stamp)||new Date().toISOString(),text(250)(label),text(250)(source),JSON.stringify(file));
  }
  const archive = pid => db.prepare('SELECT project_id,stamp,label,source,file FROM snapshots WHERE project_id=? ORDER BY id')
    .all(pid).map(x=>({...x,file:JSON.parse(x.file)}));

  return {
    version,
    snapshot(id) {
      const snap = row('snapshots',id);
      if (!snap) bad('Версия не найдена');
      return JSON.parse(snap.file);
    },
    projectFile(pid) {
      return {...capture(pid),snapshots:archive(pid)};
    },
    isEmpty: () => !db.prepare('SELECT 1 FROM projects LIMIT 1').get() && !db.prepare('SELECT 1 FROM people LIMIT 1').get(),

    state() {
      return {
        version: version(),
        holidays: JSON.parse(getMeta('holidays') || '[]'),
        projects: all('projects'),
        snapshots: db.prepare('SELECT id,project_id,stamp,label,source FROM snapshots ORDER BY id').all(),
        people: all('people', 'name, id'),
        tasks: all('tasks', 'project_id, sort, id'),
        links: all('links'),
      };
    },

    insert: (table, obj) => tx(() => insertRow(table, obj)),
    update: (table, rid, obj) => tx(() => updateRow(table, rid, obj)),
    remove: (table, rid) =>
      tx(() => {
        if (!row(table, rid)) throw new HttpError(404, 'Запись не найдена');
        db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(rid);
        if (table==='projects' && getMeta('demo:'+rid)) {
          for (const p of JSON.parse(getMeta('demo:'+rid))) {
            if (JSON.stringify(row('people',p.id))===JSON.stringify(p)) {
              db.prepare('DELETE FROM people WHERE id=? AND NOT EXISTS (SELECT 1 FROM tasks WHERE assignee_id=?)').run(p.id,p.id);
            }
          }
          db.prepare('DELETE FROM meta WHERE key=?').run('demo:'+rid);
        }
      }),

    /** Несколько изменений задач одной транзакцией: [{id, ...поля}]. */
    batchTasks(list, expected, goal) {
      if (!Array.isArray(list)) bad('Ожидается список изменений');
      return tx(() => {
        if (expected!=null && version()!==expected) bad('План изменился. Обновите расчёт');
        if (goal) updateRow('projects',id('Проект')(goal.id),{goals:goal.goals});
        for (const item of list) updateRow('tasks', Number(item?.id), item);
      });
    },

    setSettings(obj) {
      const list = obj?.holidays;
      if (!Array.isArray(list)) bad('Ожидается список нерабочих дней');
      const clean = [...new Set(list.map(date('Нерабочий день')))].sort();
      tx(() => setMeta('holidays', JSON.stringify(clean)));
    },

    // Вставляем отдельный проект целиком. Внешние номера никогда не используются как ключи базы.
    addProject(data, demo = false, excel = null) {
      if (data?.app !== 'NET2PRJ-project' || data.format !== 1 ||
          !['tasks','links','people'].every(k => Array.isArray(data[k]) && data[k].every(x=>x && typeof x==='object'))) {
        bad('Выберите файл одного проекта NET2PRJ');
      }
      return tx(() => {
        const target = excel?.target;
        if (excel && (!data.tasks.length || !excel.source || data.tasks.some(t=>!t.uid))) bad('Нет данных Excel');
        let retired=[];
        if (target != null) {
          if (!Number.isSafeInteger(target) || version()!==excel.version) bad('Данные изменились. Откройте файл ещё раз');
          const previous = capture(target);
          if (!previous.tasks.some(t=>t.source) || previous.project.code==='DDS' || getMeta('demo:'+target)) bad('Выберите сеть из Excel');
          const year=plan=>Math.min(...plan.tasks.map(t=>+String(t.start).slice(0,4)));
          if (year(previous)!==year(data)) bad('Для другого года создайте новую сеть');
          const uids = new Set(previous.tasks.map(t=>t.uid));
          if (!data.tasks.some(t=>uids.has(t.uid))) bad('Нет совпадающих ID. Создайте отдельную сеть');
          const last = db.prepare('SELECT file FROM snapshots WHERE project_id=? ORDER BY id DESC LIMIT 1').get(target);
          if (JSON.stringify(previous)!==last?.file) saveSnapshot(target,{file:previous,label:'Перед корректировкой'});
          // Не переиспользуем номера задач, которые ещё открыты в других окнах.
          retired=previous.tasks.map(t=>t.id);
          db.prepare('UPDATE tasks SET uid=?||id WHERE project_id=?').run(randomUUID(),target);
        }
        const pid = target ?? insertRow('projects',data.project);
        const people = new Map(), tasks = new Map();
        const present = all('people');
        const lookup = (map,k) => k == null ? null : map.get(k) ?? bad('Неверная ссылка в файле проекта');
        for (const p of data.people) {
          if (!Number.isSafeInteger(p.id) || people.has(p.id)) bad('Неверные номера сотрудников');
          const match = !demo && present.find(x=>x.name===p.name && (excel || (x.role===p.role && x.color===p.color && x.capacity===p.capacity)) && ![...people.values()].includes(x.id));
          people.set(p.id,match ? match.id : insertRow('people',p));
        }
        const ordered = orderTree(data.tasks);
        if (ordered.length!==data.tasks.length) bad('Цикл или повтор в структуре проекта');
        for (const {task:t} of ordered) {
          if (!Number.isSafeInteger(t.id)) bad('Нет номера задачи');
          tasks.set(t.id,insertRow('tasks',{...t,project_id:pid,parent_id:lookup(tasks,t.parent_id),
            assignee_id:lookup(people,t.assignee_id),end_a:null,end_b:null}));
        }
        for (const t of data.tasks) if(t.end_a!=null || t.end_b!=null) {
          updateRow('tasks',tasks.get(t.id),{end_a:lookup(tasks,t.end_a),end_b:lookup(tasks,t.end_b)});
        }
        for (const l of data.links) insertRow('links',{...l,from_id:lookup(tasks,l.from_id),to_id:lookup(tasks,l.to_id)});
        if (retired.length) {
          const drop=db.prepare('DELETE FROM tasks WHERE id=? AND project_id=?');
          for (const id of retired) drop.run(id,pid);
        }
        if (demo) setMeta('demo:'+pid,JSON.stringify([...people.values()].map(id=>row('people',id))));
        if (excel) saveSnapshot(pid,{source:excel.source,label:excel.label,file:capture(pid)});
        else for (const snap of data.snapshots || []) saveSnapshot(pid,snap);
        return pid;
      });
    },

    exportAll() {
      const { version: _v, ...data } = this.state();
      return { app: 'NET2PRJ', format: 1, exported: new Date().toISOString(), ...data,
        snapshots:data.projects.flatMap(p=>archive(p.id)) };
    },

    importAll(data) {
      if (!data || data.app !== 'NET2PRJ') bad('Это не файл выгрузки NET2PRJ');
      for (const t of TABLES) if (!Array.isArray(data[t])) bad(`В файле нет раздела ${t}`);
      tx(() => {
        db.exec('PRAGMA defer_foreign_keys = ON');
        db.exec("DELETE FROM meta WHERE key LIKE 'demo:%'");
        for (const t of ['links', 'tasks', 'people', 'projects']) db.exec(`DELETE FROM ${t}`);
        for (const table of ['projects', 'people', 'tasks', 'links']) {
          const cols = Object.keys(FIELDS[table]);
          const stmt = db.prepare(`INSERT INTO ${table}(id, ${cols.join(', ')}) VALUES(?, ${cols.map(() => '?').join(', ')})`);
          for (const src of data[table]) {
            const r = { ...DEFAULTS[table], ...clean(table, src, false) };
            if (table==='tasks' && !r.uid) r.uid='local-'+src.id;
            if (table === 'tasks' && r.milestone) r.finish = r.start;
            stmt.run(id('id')(src.id), ...cols.map((c) => r[c]));
          }
        }
        for (const snap of data.snapshots || []) saveSnapshot(snap.project_id,snap);
        setMeta('holidays', JSON.stringify(Array.isArray(data.holidays) ? data.holidays.map(date('Нерабочий день')) : []));
      });
    },

    /** Копия базы через VACUUM INTO; хранит keep последних файлов. */
    backup(dir, keep = 14) {
      fs.mkdirSync(dir, { recursive: true });
      const name = `net2prj-${new Date().toISOString().slice(0, 10)}.db`;
      const target = path.join(dir, name);
      fs.rmSync(target, { force: true });
      db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
      const old = fs.readdirSync(dir).filter((f) => /^net2prj-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
      for (const f of old.slice(0, Math.max(0, old.length - keep))) fs.rmSync(path.join(dir, f), { force: true });
      return target;
    },

    close: () => db.close(),
  };
}
