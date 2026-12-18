// Проверка готового приложения в настоящем окне браузера, с временной базой.
//
//   node packaging/smoke.mjs --app <папка установленного NET2PRJ> [--out <папка снимков>]   (Windows)
//   node packaging/smoke.mjs [--browser <путь к Chrome>] [--out <папка снимков>]            (из исходников)
//
// Рабочие данные не используются: база, настройки и профиль браузера создаются
// во временной папке. Проверяется то, что видит пользователь: список проектов,
// DDS, импорт учебной сети из Excel, оба масштаба, размер окна после перезапуска.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { windowsAppArgs } from '../desktop/launcher.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const opt = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
const installed = opt('app') && path.resolve(opt('app'));
const out = path.resolve(opt('out') || path.join(ROOT, 'dist', 'smoke'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'net2prj-smoke-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
async function until(fn, what, ms = 30000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await sleep(200);
  }
  throw new Error(`Не дождались: ${what}${last ? ` (${last.message})` : ''}`);
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? '✔' : '✖'} ${name}${detail !== '' ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}

fs.mkdirSync(out, { recursive: true });
const dataDir = path.join(temp, 'data');
fs.mkdirSync(dataDir);
const port = await freePort(), debugPort = await freePort();
fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ server: '', port, host: '127.0.0.1', keepRunning: false, browser: 'auto' }));
const env = { ...process.env, NET2PRJ_DATA: dataDir, LOCALAPPDATA: path.join(temp, 'local') };
fs.mkdirSync(env.LOCALAPPDATA);
const started = [];

function launch(extra = []) {
  const keys = [`--remote-debugging-port=${debugPort}`, ...extra];
  if (installed) {
    started.push(spawn(path.join(installed, 'runtime', 'NET2PRJ.exe'), [path.join(installed, 'app', 'desktop', 'launcher.mjs')],
      { env: { ...env, NET2PRJ_BROWSER_ARGS: keys.join(' ') }, cwd: installed, stdio: 'ignore' }));
    return;
  }
  // Вне Windows программа открывается иначе, поэтому ключи Windows-окна передаём браузеру сами.
  if (!started.length) started.push(spawn(process.execPath, [path.join(ROOT, 'desktop', 'launcher.mjs'), '--no-window'], { env, stdio: 'ignore' }));
  const exe = opt('browser') || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const args = windowsAppArgs(`http://localhost:${port}`, exe, { ...env, NET2PRJ_BROWSER_ARGS: keys.join(' ') });
  args[0] = `--user-data-dir=${path.join(temp, 'profile')}`;
  started.push(spawn(exe, args, { stdio: 'ignore' }));
}

async function connect() {
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json())
    .find((t) => t.type === 'page' && t.url.includes(`localhost:${port}`)), 'окно приложения', 60000);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('нет связи с браузером')); });
  let seq = 0;
  const waiting = new Map(), errors = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(`${m.params.entry.text} ${m.params.entry.url || ''}`);
    const w = m.id && waiting.get(m.id);
    if (w) { waiting.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result); }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.onclose = () => { for (const w of waiting.values()) w.reject(new Error('окно закрыто')); waiting.clear(); };
  for (const d of ['Runtime', 'Log', 'Page']) await send(`${d}.enable`);
  const run = async (fn, ...args) => {
    const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const { windowId } = await send('Browser.getWindowForTarget');
  const page = {
    run, send, errors,
    click: (sel) => run((s) => { const el = document.querySelector(s); if (!el) throw Error('Нет элемента ' + s); el.click(); }, sel),
    bounds: async (b) => { await send('Browser.setWindowBounds', { windowId, bounds: b }); await sleep(900); },
    state: async () => (await send('Browser.getWindowBounds', { windowId })).bounds,
    async shot(name) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(data, 'base64'));
    },
    async close() {
      await send('Page.close').catch(() => {});
      await sleep(700);
      try {
        const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
        const b = new WebSocket(webSocketDebuggerUrl);
        await new Promise((resolve) => { b.onopen = () => b.send('{"id":1,"method":"Browser.close"}'); b.onclose = b.onerror = resolve; });
      } catch { /* браузер уже закрылся вместе с окном */ }
      await until(() => fetch(`http://127.0.0.1:${debugPort}/json/version`).then(() => false, () => true), 'закрытие браузера');
      await sleep(700);
    },
  };
  await until(() => run(() => document.querySelector('#connection')?.textContent === 'Сервер доступен'), 'загрузка интерфейса');
  return page;
}

// ---------- что видно на странице ----------
const look = () => {
  const q = (s) => document.querySelector(s), box = (el) => el && el.getBoundingClientRect();
  const visible = (el) => { const r = box(el); return !!r && r.width > 0 && r.height > 0 && r.left >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; };
  return {
    version: q('.versionBadge').textContent,
    projects: [...document.querySelectorAll('#project option')].map((o) => o.textContent),
    selectVisible: visible(q('#project')),
    chart: q('#chartValue').textContent, font: q('#fontValue').textContent,
    chartShown: !q('#chartScale').hidden, barVisible: [...document.querySelectorAll('#scales button')].filter((b) => b.offsetParent).every(visible),
    text: parseFloat(getComputedStyle(document.documentElement).fontSize),
    calendar: Math.round(box(q('.yaxis'))?.width || 0), rows: document.querySelectorAll('.yrow.work').length,
    bars: document.querySelectorAll('g.bar').length, gantt: Math.round(box(q('svg.tl'))?.width || 0), row: box(q('.g-row'))?.height || 0,
    label: q('.bl') && parseFloat(getComputedStyle(q('.bl')).fontSize),
    nodes: document.querySelectorAll('.netnode').length,
    overflow: document.documentElement.scrollWidth - innerWidth,
    scrollX: (() => { const el = q('.g-scroll,.yearGrid,.net-scroll'); return el ? el.scrollWidth - el.clientWidth : null; })(),
  };
};
// Окно и экран — в CSS-пикселях: так же их видит само приложение при любом DPI.
const frame = () => ({ w: outerWidth, h: outerHeight, x: screenX, y: screenY, aw: screen.availWidth, ah: screen.availHeight,
  al: screen.availLeft, at: screen.availTop, dpr: devicePixelRatio, saved: localStorage.getItem('net2prj.windowSize') });
const onScreen = (f) => f.w <= f.aw + 1 && f.h <= f.ah + 1 && f.x >= f.al - 1 && f.y >= f.at - 1 && f.x + f.w <= f.al + f.aw + 1 && f.y + f.h <= f.at + f.ah + 1;
const near = (a, b, d = 2) => Math.abs(a - b) <= d;

// Учебная сеть проходит настоящий путь: книга .xlsx → выбор файла → подтверждение импорта.
const importTraining = async () => {
  const X = await import('/excel.js');
  const line = (uid, level, type, name, start, finish, extra = {}) => Object.assign([uid, level, type, name], { 8: start, 9: finish, ...extra });
  const rows = [X.headers, line('root', 0, '0_Модель', 'Учебная сеть 2027', '2027-01-11', '2027-12-24')];
  for (let g = 1; g <= 6; g++) {
    const m = String(g * 2 - 1).padStart(2, '0'), n = String(g * 2).padStart(2, '0');
    rows.push(line('g' + g, 1, '0_Заказ', 'Учебный этап ' + g, `2027-${m}-11`, `2027-${n}-24`));
    for (let i = 1; i <= 4; i++) rows.push(line(`w${g}.${i}`, 2, '0_Работа', `Учебная работа ${g}.${i}`, `2027-${m}-${10 + i * 2}`, `2027-${n}-${14 + i * 2}`, { 5: 'Исполнитель ' + i, 28: String(40 * i) }));
  }
  rows.push(line('dt', 1, '5_Веха ДТ', 'ДТ1.01 Сдача', '2027-12-24', '2027-12-24'));
  const { file } = X.parseSchedule(rows, [['w1.1', 'w2.1', 'FS', 0], ['w2.1', 'w3.1', 'FS', 0], ['w3.1', 'dt', 'FS', 0]]);
  // «Скачать Excel» создаёт книгу сам; перехватываем файл вместо сохранения на диск.
  const make = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
  let blob;
  URL.createObjectURL = (b) => { blob = b; return make.call(URL, b); };
  HTMLAnchorElement.prototype.click = function () { if (!this.download) click.call(this); };
  try { await X.downloadExcel(file); } finally { URL.createObjectURL = make; HTMLAnchorElement.prototype.click = click; }
  const input = document.querySelector('#excelFile'), dt = new DataTransfer();
  dt.items.add(new File([blob], 'training.xlsx'));
  input.files = dt.files;
  input.dispatchEvent(new Event('change'));
  return blob.size;
};

try {
  // 1. Первый запуск
  launch();
  let p = await connect();
  let v = await p.run(look);
  check('Версия в окне', v.version === 'v' + JSON.parse(fs.readFileSync(path.join(installed ? path.join(installed, 'app') : ROOT, 'package.json'), 'utf8')).version, v.version);
  check('Временная база пустая, показан стартовый экран', await p.run(() => !!document.querySelector('.welcome')), v.projects);
  let f = await p.run(frame);
  check('Окно целиком на экране', onScreen(f), f);

  // 2. Проекты
  await p.click('.welcome [data-op=demo]');
  await until(async () => (await p.run(look)).rows > 0, 'открытие DDS');
  check('DDS открыт', true, { rows: (await p.run(look)).rows });
  const size = await p.run(importTraining);
  await until(() => p.run(() => document.querySelector('#dlg').open && !document.querySelector('#commitExcel').disabled), 'окно импорта');
  await p.click('#commitExcel');
  await until(async () => (await p.run(look)).projects.length === 2, 'учебная сеть в списке');
  v = await p.run(look);
  check('Оба проекта видны в списке', v.selectVisible && v.projects.some((x) => x.includes('DDS')) && v.projects.some((x) => x.includes('Учебная сеть')), { ...v.projects, excelBytes: size });
  check('Учебная сеть открыта', v.rows === 31, { rows: v.rows });

  // 3. Независимые масштабы на годовом графике
  const base = v;
  await p.click('[data-scale="chart:plus"]'); await p.click('[data-scale="chart:plus"]');
  v = await p.run(look);
  check('График крупнее, шрифт прежний', v.chart === '125%' && near(v.calendar / base.calendar, 1.25, 0.01) && v.font === '100%' && v.text === base.text, { chart: v.chart, font: v.font, calendar: [base.calendar, v.calendar], text: v.text });
  await p.click('[data-scale="font:plus"]'); await p.click('[data-scale="font:plus"]');
  let w = await p.run(look);
  check('Шрифт крупнее, процент графика прежний', w.font === '110%' && near(w.text / base.text, 1.1, 0.01) && w.chart === '125%', { chart: w.chart, font: w.font, text: [base.text, w.text] });
  await p.shot('01-annual-chart125-font110');
  await p.click('[data-scale="chart:fit"]');
  w = await p.run(look);
  check('«Вписать»: годовой график помещается по ширине', w.scrollX <= 0 && w.font === '110%', { chart: w.chart, scrollX: w.scrollX });
  await p.click('[data-scale="font:reset"]'); await p.click('[data-scale="chart:plus"]'); await p.click('[data-scale="chart:reset"]');
  w = await p.run(look);
  check('Сброс возвращает 100%', w.chart === '100%' && w.font === '100%' && w.calendar === base.calendar, { chart: w.chart, font: w.font });

  // 4. Гант
  await p.click('[data-view=gantt]');
  const g0 = await p.run(look);
  await p.click('[data-scale="chart:minus"]'); await p.click('[data-scale="chart:minus"]');
  const g1 = await p.run(look);
  check('Гант: меняется ширина, подписи прежние', g0.bars > 0 && g1.chart === '75%' && near(g1.gantt / g0.gantt, 0.75, 0.01) && g1.label === g0.label, { width: [g0.gantt, g1.gantt], label: g1.label });
  await p.click('[data-scale="chart:fit"]');
  const g2 = await p.run(look);
  check('Гант: «Вписать» показывает весь период', g2.scrollX <= 0, { chart: g2.chart, scrollX: g2.scrollX, row: g2.row });
  await p.shot('02-gantt-fit');

  // 5. DDS: связи работ
  await p.run(() => { const s = document.querySelector('#project'); s.value = [...s.options].find((o) => o.textContent.includes('DDS')).value; s.dispatchEvent(new Event('change')); });
  await p.click('[data-view=network]');
  const n0 = await p.run(look);
  await p.click('[data-scale="chart:fit"]');
  const n1 = await p.run(look);
  check('Связи DDS: схема открыта и вписана', n0.nodes > 0 && n1.scrollX <= 0, { nodes: n0.nodes, chart: n1.chart });
  await p.shot('03-dds-network-fit');
  await p.click('#helpBtn');
  check('Справка открывается, есть тема о масштабе', await p.run(() => document.querySelector('#help').open && !!document.querySelector('[data-topic=view]')));
  await p.run(() => document.querySelector('[data-topic=view]').click());
  await p.shot('04-help');
  await p.click('#helpClose');

  // 6. Закрытие и запуск: масштабы и размер окна
  await p.click('[data-view=annual]');
  await p.click('[data-scale="chart:plus"]');
  await p.click('[data-scale="font:plus"]'); await p.click('[data-scale="font:plus"]'); await p.click('[data-scale="font:plus"]');
  f = await p.run(frame);
  const want = { width: Math.min(900, f.aw - 60), height: Math.min(640, f.ah - 60) };
  await p.bounds({ left: f.al + 20, top: f.at + 20, ...want });
  const set = await p.run(frame);
  await p.close();
  launch();
  p = await connect();
  await sleep(1200);
  v = await p.run(look); f = await p.run(frame);
  check('После перезапуска: проекты на месте', v.projects.length === 2 && v.rows > 0, v.projects);
  check('После перезапуска: оба масштаба сохранены', v.chart === '110%' && v.font === '115%', { chart: v.chart, font: v.font });
  check('После перезапуска: размер окна сохранён', near(f.w, set.w) && near(f.h, set.h), { было: [set.w, set.h], стало: [f.w, f.h] });

  // 7. Свёрнутое и развёрнутое окно
  await p.bounds({ windowState: 'minimized' });
  await p.close();
  launch();
  p = await connect();
  await sleep(1200);
  f = await p.run(frame);
  check('Закрыто свёрнутым: открывается обычный размер', near(f.w, set.w) && near(f.h, set.h) && (await p.state()).windowState === 'normal', { размер: [f.w, f.h], saved: f.saved });
  // При дробном DPI размеры после перезапуска округляются. Сравниваем сохранённую
  // геометрию непосредственно до и после разворачивания, по обеим координатам.
  const normalSaved = (await p.run(frame)).saved;
  await p.bounds({ windowState: 'maximized' });
  const maximizedSaved = (await p.run(frame)).saved;
  check('Развёрнутое окно не запоминается как обычное', !!normalSaved && normalSaved === maximizedSaved, maximizedSaved);
  await p.bounds({ windowState: 'normal' });

  // 8. Узкое окно
  const narrow = { width: 420, height: Math.min(680, f.ah - 40) };
  for (const view of ['annual', 'gantt', 'network', 'tasks', 'portfolio']) {
    await p.click(`[data-view=${view}]`);
    await p.bounds({ left: f.al + 10, top: f.at + 10, ...narrow });
    const s = await p.run(look);
    check(`Узкое окно, раздел ${view}: нет выхода за край, кнопки масштаба видны`, s.overflow <= 0 && s.barVisible, { overflow: s.overflow, width: await p.run(() => innerWidth) });
    if (view === 'annual' || view === 'gantt') {
      await p.click('[data-scale="chart:fit"]');
      const t = await p.run(look);
      check(`Узкое окно, раздел ${view}: «Вписать»`, t.scrollX <= 0, { chart: t.chart, scrollX: t.scrollX });
    }
    await p.shot(`05-narrow-${view}`);
  }

  // 9. Монитор стал меньше: записан размер больше экрана
  await p.run(() => { localStorage.setItem('net2prj.windowSize', '{"width":5000,"height":4000}'); addEventListener('pagehide', () => localStorage.setItem('net2prj.windowSize', '{"width":5000,"height":4000}')); });
  await p.close();
  launch();
  p = await connect();
  await sleep(1200);
  f = await p.run(frame);
  check('Размер больше экрана: окно остаётся в его пределах', onScreen(f), f);
  const before = f;
  await p.close();

  // 10. Другой DPI
  launch(['--force-device-scale-factor=1.5']);
  p = await connect();
  await sleep(1200);
  f = await p.run(frame);
  check('Масштаб экрана 150%: окно в пределах экрана', f.dpr === 1.5 && onScreen(f), { до: [before.w, before.h, before.dpr], после: f });
  v = await p.run(look);
  check('Масштаб экрана 150%: проекты и настройки на месте', v.projects.length === 2 && v.font === '115%', { font: v.font });
  await p.shot('06-dpi150');
  check('Ошибок в интерфейсе нет', p.errors.length === 0, p.errors);
  await p.close();
} catch (e) {
  check('Проверка дошла до конца', false, e.stack);
} finally {
  for (const c of started) c.kill();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(results, null, 2));
  await sleep(1500);
  const log = path.join(dataDir, 'net2prj.log');
  if (fs.existsSync(log)) fs.copyFileSync(log, path.join(out, 'net2prj.log'));
  try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 }); } catch { console.log('Временная папка осталась:', temp); }
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\nПроверок: ${results.length}, не прошло: ${failed}`);
process.exit(failed ? 1 : 0);
