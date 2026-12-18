// NET2PRJ — запуск настольной версии (macOS, Windows, Linux).
//
// 1. Если в config.json задан адрес сервера (NAS) — просто открыть его в окне приложения.
// 2. Иначе найти уже запущенный локальный сервер NET2PRJ или запустить новый
//    и открыть окно. Локальный сервер сам останавливается, когда несколько минут
//    нет открытых окон (если не включено keepRunning).
//
// Аргументы: --no-window  — только запустить сервер (автозапуск при входе в систему);
//            --embedded   — для родной оболочки macOS: не открывать браузер, а вывести
//                           в stdout строку NET2PRJ_URL=<адрес>.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = 'NET2PRJ';
const IDLE_EXIT_MS = 3 * 60 * 1000;

export const DEFAULT_CONFIG = {
  server: '',
  port: 8080,
  host: '127.0.0.1',
  keepRunning: false,
  browser: 'auto',
  startupProjectId: null,
};

const HELP = [
  'Настройки настольной версии NET2PRJ. После правки запустите NET2PRJ заново.',
  'server: адрес общего сервера, например "http://nas:8080" — тогда локальный сервер не запускается.',
  'port: порт локального сервера (если занят — берётся следующий).',
  'host: "127.0.0.1" — только этот компьютер; "0.0.0.0" — открыть план другим компьютерам сети.',
  'keepRunning: true — не останавливать локальный сервер, когда окна закрыты (нужно для режима сервера).',
  'startupProjectId: номер проекта для открытия на сетевом графике. null сохраняет обычный запуск.',
  'browser: "auto" — окно приложения через Edge/Chrome, "default" — браузер по умолчанию, или полный путь к браузеру.',
];

export function dataDirFor(platform = process.platform, env = process.env, home = os.homedir()) {
  if (env.NET2PRJ_DATA) return env.NET2PRJ_DATA;
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), APP);
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Application Support', APP);
  return path.posix.join(env.XDG_DATA_HOME || path.posix.join(home, '.local', 'share'), APP);
}

/** Читает config.json; при отсутствии или ошибке создаёт/использует значения по умолчанию. */
export function readConfig(dir) {
  const file = path.join(dir, 'config.json');
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') {
      fs.writeFileSync(file, JSON.stringify({ _help: HELP, ...DEFAULT_CONFIG }, null, 2) + '\n');
    } else {
      console.error(`config.json не прочитан (${e.message}) — используются значения по умолчанию`);
    }
  }
  const out = { ...DEFAULT_CONFIG, ...cfg };
  out.server = String(out.server || '').trim().replace(/\/+$/, '');
  if (out.server && !/^https?:\/\//i.test(out.server)) out.server = 'http://' + out.server;
  out.port = Number(out.port) || DEFAULT_CONFIG.port;
  delete out._help;
  return out;
}

function setupLog(dir) {
  const file = path.join(dir, 'net2prj.log');
  try {
    if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, file + '.old');
  } catch { /* файла ещё нет */ }
  const write = (level) => (...args) => {
    const line = args.map((a) => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    try {
      fs.appendFileSync(file, `${new Date().toISOString()} ${level} ${line}\n`);
    } catch { /* журнал недоступен — молча продолжаем */ }
  };
  console.log = console.info = write('INFO');
  console.warn = write('WARN');
  console.error = write('ERROR');
}

/** 'net2prj' — там уже наш сервер, 'free' — порт свободен, 'busy' — занят чем-то другим. */
export async function probe(base) {
  try {
    const r = await fetch(base + '/api/version', { signal: AbortSignal.timeout(1500) });
    const j = await r.json().catch(() => ({}));
    return j.app === APP ? 'net2prj' : 'busy';
  } catch (e) {
    const code = e.cause?.code || e.code;
    return code === 'ECONNREFUSED' ? 'free' : 'busy';
  }
}

const exists = (p) => { try { return fs.statSync(p).isFile() || fs.statSync(p).isDirectory(); } catch { return false; } };

function detached(cmd, args) {
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', (e) => console.error(`Не удалось запустить ${cmd}: ${e.message}`));
  child.unref();
}

// Отдельный постоянный профиль Chromium хранит границы окна и масштаб сайта
// локально, даже если NET2PRJ подключён к сетевому серверу.
export function windowsAppArgs(url, exe, env = process.env, home = os.homedir()) {
  const local = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local');
  const browser = path.win32.basename(exe, '.exe').toLowerCase();
  const profile = path.win32.join(local, APP, 'Browser', browser);
  const target = new URL(url);
  if (!target.hash) target.hash = 'net2prj-window';
  // NET2PRJ_BROWSER_ARGS — дополнительные ключи браузера для проверки сборки (packaging/smoke.mjs).
  const extra = (env.NET2PRJ_BROWSER_ARGS || '').split(/\s+/).filter(Boolean);
  return [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', ...extra, `--app=${target.href}`];
}

/** Открыть адрес как отдельное окно приложения (Edge/Chrome --app) или в браузере по умолчанию. */
export function openWindow(url, browser = 'auto') {
  console.log('Открываю окно:', url);
  const p = process.platform;
  const env = process.env;
  const custom = browser && browser !== 'auto' && browser !== 'default' ? browser : null;
  const useApp = browser !== 'default';

  if (p === 'win32') {
    const candidates = custom ? [custom] : [
      path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
      path.join(env.ProgramFiles || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
      path.join(env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    ];
    const exe = useApp && candidates.find(exists);
    if (exe) return detached(exe, /^(msedge|chrome|chromium)\.exe$/i.test(path.basename(exe))
      ? windowsAppArgs(url, exe) : [`--app=${url}`]);
    return detached('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
  }

  if (p === 'darwin') {
    const roots = ['/Applications', path.join(os.homedir(), 'Applications')];
    const names = ['Google Chrome.app', 'Microsoft Edge.app', 'Chromium.app', 'Brave Browser.app'];
    const candidates = custom ? [custom] : roots.flatMap((r) => names.map((n) => path.join(r, n)));
    const app = useApp && candidates.find(exists);
    if (app) return detached('open', ['-na', app, '--args', `--app=${url}`]);
    return detached('open', [url]);
  }

  if (custom) return detached(custom, [`--app=${url}`]);
  return detached('xdg-open', [url]);
}

// Явный выбор ярлыка имеет приоритет над настройкой в папке данных.
export function launchUrl(url, argv, cfg) {
  const arg = argv.find(value => /^--project-id=[1-9]\d*$/.test(value));
  const id = arg ? Number(arg.slice('--project-id='.length)) : cfg.startupProjectId;
  if (!Number.isSafeInteger(id) || id < 1) return url;
  const target = new URL(url);
  target.searchParams.set('project', String(id));
  return target.href;
}

export async function main(argv = process.argv.slice(2)) {
  const embedded = argv.includes('--embedded');
  const noWindow = argv.includes('--no-window');
  const dataDir = dataDirFor();
  fs.mkdirSync(dataDir, { recursive: true });
  if (!argv.includes('--console')) setupLog(dataDir);
  const cfg = readConfig(dataDir);
  console.log(`Запуск ${APP}; данные: ${dataDir}; настройки: ${JSON.stringify(cfg)}`);
  const show = (base) => {
    const url = launchUrl(base, argv, cfg);
    if (embedded) process.stdout.write(`NET2PRJ_URL=${url}\n`);
    else if (!noWindow) openWindow(url, cfg.browser);
  };

  if (cfg.server) {
    show(cfg.server);
    return;
  }

  for (let port = cfg.port; port < cfg.port + 10; port++) {
    const base = `http://127.0.0.1:${port}`;
    const st = await probe(base);
    if (st === 'net2prj') {
      console.log('Сервер уже работает на порту', port);
      show(`http://localhost:${port}`);
      return;
    }
    if (st !== 'free') {
      console.log(`Порт ${port} занят другой программой`);
      continue;
    }
    const { startServer } = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server.js')).href);
    try {
      await startServer({
        dataDir,
        port,
        host: cfg.host,
        idleExitMs: cfg.keepRunning || noWindow ? 0 : IDLE_EXIT_MS,
      });
    } catch (e) {
      if (e.code === 'EADDRINUSE') { console.log(`Порт ${port} уже занят`); continue; }
      throw e;
    }
    show(`http://localhost:${port}`);
    return;
  }
  throw new Error(`Нет свободного порта в диапазоне ${cfg.port}–${cfg.port + 9}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
