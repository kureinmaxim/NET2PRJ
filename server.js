// NET2PRJ — сервер: API на встроенном node:http + статика из public/.
// Запуск: node server.js   (PORT, HOST, DATA_DIR, SEED=1 — переменные окружения)
import http from 'node:http';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openRepo, HttpError } from './src/repo.js';
import { seedDemo } from './src/seed.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
const MAX_BODY = 64 * 1024 * 1024;
const manifest = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
export const APP_VERSION = manifest.version;

function send(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, 'Слишком большой запрос');
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
  } catch {
    throw new HttpError(400, 'Неверный JSON');
  }
}

async function api(repo, req, res, url) {
  const p = url.pathname;
  const m = req.method;
  const ok = (extra = {}) => send(res, 200, { ...repo.state(), appVersion: APP_VERSION, buildDate: manifest.buildDate ?? null, ...extra });

  if (p === '/api/state' && m === 'GET') return ok();
  if (p === '/api/version' && m === 'GET') return send(res, 200, { app: 'NET2PRJ', appVersion: APP_VERSION, version: repo.version() });
  if (p === '/api/settings' && m === 'PUT') return repo.setSettings(await readJson(req)), ok();
  if (p === '/api/tasks/batch' && m === 'PUT') {
    const body=await readJson(req);
    repo.batchTasks(Array.isArray(body)?body:body?.tasks,body?.version,body?.goal);
    return ok();
  }
  if (p === '/api/project-file' && m === 'POST') return ok({ created: repo.addProject(await readJson(req)) });
  if (p === '/api/excel' && m === 'POST') {
    const body = await readJson(req);
    return ok({created:repo.addProject(body?.file,false,body)});
  }
  if (m==='GET' && /^\/api\/snapshots\/\d+$/.test(p)) return send(res,200,repo.snapshot(Number(p.split('/').pop())));
  if (m==='GET' && /^\/api\/project-file\/\d+$/.test(p)) return send(res,200,repo.projectFile(Number(p.split('/').pop())));
  if (p === '/api/demo' && m === 'POST') {
    const temp = openRepo(':memory:');
    try {
      seedDemo(temp);
      const {projects,people,tasks,links} = temp.state();
      const project = {...projects[0],name:'Учебный пример · '+projects[0].name};
      return ok({created:repo.addProject({app:'NET2PRJ-project',format:1,project,people,tasks,links},true)});
    } finally { temp.close(); }
  }
  if (p === '/api/import' && m === 'POST') return repo.importAll(await readJson(req)), ok();
  if (p === '/api/export' && m === 'GET') {
    const name = `net2prj-${new Date().toISOString().slice(0, 10)}.json`;
    return send(res, 200, repo.exportAll(), { 'Content-Disposition': `attachment; filename="${name}"` });
  }

  const r = p.match(/^\/api\/(projects|people|tasks|links)(?:\/(\d+))?$/);
  if (r) {
    const table = r[1];
    const id = r[2] ? Number(r[2]) : null;
    if (m === 'POST' && id == null) return ok({ created: repo.insert(table, await readJson(req)) });
    if (m === 'PUT' && id != null) return repo.update(table, id, await readJson(req)), ok();
    if (m === 'DELETE' && id != null) return repo.remove(table, id), ok();
  }
  throw new HttpError(404, 'Нет такого адреса API');
}

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Метод не поддерживается');
  const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) throw new HttpError(403, 'Запрещено');
  let data;
  try {
    data = await fs.readFile(file);
  } catch {
    throw new HttpError(404, 'Не найдено');
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(req.method === 'HEAD' ? undefined : data);
}

export function createServer(repo) {
  const server = http.createServer(async (req, res) => {
    server.lastRequest = Date.now();
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) await api(repo, req, res, url);
      else await serveStatic(req, res, url);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'Внутренняя ошибка сервера' : e.message });
      else res.end();
    }
  });
  server.lastRequest = Date.now();
  return server;
}

/**
 * Открыть базу, загрузить демо в пустую, включить ежедневные копии и запустить сервер.
 * idleExitMs — остановиться, если столько времени не было запросов (режим настольного приложения).
 * Возвращает {server, repo, url, port}.
 */
export async function startServer({ dataDir, port = 8080, host = '0.0.0.0', seed = false, idleExitMs = 0, onExit } = {}) {
  const repo = openRepo(path.join(dataDir, 'net2prj.db'));
  if (repo.isEmpty() && seed) {
    seedDemo(repo);
    console.log('База пустая — загружен демо-проект DDS.');
  }
  const backup = () => {
    try {
      console.log('Резервная копия:', repo.backup(path.join(dataDir, 'backups')));
    } catch (e) {
      console.error('Резервная копия не сделана:', e.message);
    }
  };
  backup();
  setInterval(backup, 24 * 3600 * 1000).unref();

  const server = createServer(repo);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const actual = server.address().port;
  const url = `http://${host === '0.0.0.0' || host === '::' ? 'localhost' : host}:${actual}`;
  console.log(`NET2PRJ ${APP_VERSION} запущен: ${url}  (данные: ${dataDir})`);

  const stop = (why) => {
    console.log('Остановка:', why);
    server.close();
    repo.close();
    onExit ? onExit(why) : process.exit(0);
  };
  if (idleExitMs > 0) {
    setInterval(() => {
      if (Date.now() - server.lastRequest > idleExitMs) stop('нет открытых окон');
    }, 15000).unref();
  }
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => stop(sig));
  return { server, repo, url, port: actual };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await startServer({
    dataDir: path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data')),
    port: Number(process.env.PORT || 8080),
    host: process.env.HOST || '0.0.0.0',
    seed: process.env.SEED === '1',
  });
}
