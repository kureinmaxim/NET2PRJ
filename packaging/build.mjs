// Сборка настольных пакетов NET2PRJ со встроенным Node.js.
//
//   node packaging/build.mjs mac  [--arch universal|arm64|x64] [--system-node] [--no-dmg] [--browser-window] [--force]
//   node packaging/build.mjs win  [--arch x64|arm64] [--force]   (готовый ZIP той же версии без --force не заменяется)
//
// mac → dist/NET2PRJ.app и dist/NET2PRJ-<версия>-macos-<arch>.dmg   (только на macOS)
// win → dist/win-<arch>/NET2PRJ/ (для Inno Setup) и dist/NET2PRJ-<версия>-windows-<arch>-portable.zip
//
// Официальный Node скачивается с nodejs.org один раз в packaging/.cache и сверяется
// с SHASUMS256.txt. Версия — packaging/node-version.txt («24» = последняя 24.x)
// или переменная окружения NODE_VERSION.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { missingFiles } from './check-app.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = path.join(ROOT, 'packaging');
const CACHE = path.join(PKG, '.cache');
const DIST = path.join(ROOT, 'dist');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const APP_FILES = ['package.json', 'server.js', 'src', 'public', 'desktop'];

const args = process.argv.slice(2);
const target = args[0];
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);

// На Windows нужен системный bsdtar (умеет zip), а не GNU tar из Git.
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const run = (cmd, a, o = {}) => execFileSync(cmd, a, { stdio: 'inherit', ...o });
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const mkdir = (p) => fs.mkdirSync(p, { recursive: true });
const log = (...a) => console.log('›', ...a);

// ---------- Node.js ----------

async function resolveNodeVersion() {
  const want = (process.env.NODE_VERSION || fs.readFileSync(path.join(PKG, 'node-version.txt'), 'utf8')).trim().replace(/^v/, '');
  if (/^\d+\.\d+\.\d+$/.test(want)) return want;
  const r = await fetch('https://nodejs.org/dist/index.json');
  if (!r.ok) throw new Error(`nodejs.org: ${r.status}`);
  const list = await r.json();
  const hit = list.find((x) => x.version.startsWith(`v${want}.`));
  if (!hit) throw new Error(`Нет выпусков Node ${want}.x`);
  return hit.version.slice(1);
}

async function download(url, file) {
  if (fs.existsSync(file)) return file;
  log('Скачиваю', url);
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  fs.writeFileSync(file + '.part', Buffer.from(await r.arrayBuffer()));
  fs.renameSync(file + '.part', file);
  return file;
}

/** Скачивает архив Node для платформы и возвращает путь к исполняемому файлу. */
async function fetchNode(version, platform, arch) {
  mkdir(CACHE);
  const base = `https://nodejs.org/dist/v${version}`;
  const name = platform === 'win' ? `node-v${version}-win-${arch}.zip` : `node-v${version}-darwin-${arch}.tar.gz`;
  const sums = await download(`${base}/SHASUMS256.txt`, path.join(CACHE, `SHASUMS256-v${version}.txt`));
  const archive = await download(`${base}/${name}`, path.join(CACHE, name));
  const expected = fs.readFileSync(sums, 'utf8').split('\n').find((l) => l.endsWith(`  ${name}`))?.split(' ')[0];
  const actual = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
  if (!expected || expected !== actual) {
    rm(archive);
    throw new Error(`Контрольная сумма ${name} не совпала — файл удалён, запустите сборку снова`);
  }
  const out = path.join(CACHE, `node-v${version}-${platform}-${arch}`);
  const inner = platform === 'win' ? `node-v${version}-win-${arch}/node.exe` : `node-v${version}-darwin-${arch}/bin/node`;
  const exe = path.join(out, inner);
  if (!fs.existsSync(exe)) {
    mkdir(out);
    run(TAR, ['-xf', archive, '-C', out, inner]);
  }
  return exe;
}

// ---------- файлы приложения ----------

function stageApp(dest) {
  rm(dest);
  mkdir(dest);
  for (const f of APP_FILES) fs.cpSync(path.join(ROOT, f), path.join(dest, f), { recursive: true });
  const missing = missingFiles(dest);
  if (missing.length) throw new Error('В сборку не вошли файлы: ' + missing.join(', '));
  const manifest = path.join(dest, 'package.json');
  const packaged = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  packaged.buildDate = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(manifest, JSON.stringify(packaged, null, 2) + '\n');
}

// ---------- macOS ----------

const plist = (native) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>NET2PRJ</string>
  <key>CFBundleDisplayName</key><string>NET2PRJ</string>
  <key>CFBundleIdentifier</key><string>ru.net2prj.app</string>
  <key>CFBundleVersion</key><string>${VERSION}</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>NET2PRJ</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundleDevelopmentRegion</key><string>ru</string>
  <key>LSMinimumSystemVersion</key><string>${native ? '11.3' : '11.0'}</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict>
    <key>NSAllowsLocalNetworking</key><true/>
    <key>NSAllowsArbitraryLoadsInWebContent</key><true/>
  </dict>
  <key>NSHumanReadableCopyright</key><string>NET2PRJ — планирование производственных проектов</string>
</dict></plist>
`;

// Вариант без родной оболочки (--browser-window): запускает Node в фоне и сразу
// завершается; окно открывает Chrome/Edge в режиме приложения.
const macLauncher = `#!/bin/sh
HERE="$(cd "$(dirname "$0")/../Resources" && pwd)"
NODE="$HERE/node"
if [ ! -x "$NODE" ]; then
  PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
  NODE="$(command -v node || true)"
fi
if [ -z "$NODE" ]; then
  osascript -e 'display alert "NET2PRJ" message "Не найден Node.js. Установите пакет со встроенным Node или Node.js 22.13+."' >/dev/null 2>&1
  exit 1
fi
nohup "$NODE" "$HERE/app/desktop/launcher.mjs" "$@" </dev/null >/dev/null 2>&1 &
exit 0
`;

async function buildMac() {
  if (process.platform !== 'darwin') throw new Error('Пакет для macOS собирается только на macOS');
  const arch = opt('arch', 'universal');
  const systemNode = flag('system-node');
  const label = systemNode ? 'system-node' : arch;
  const dmg = path.join(DIST, `NET2PRJ-${VERSION}-macos-${label}.dmg`);
  if (!flag('no-dmg') && fs.existsSync(dmg) && !flag('force')) throw new Error(`${path.relative(ROOT, dmg)} уже есть. Поднимите версию или добавьте --force`);
  const app = path.join(DIST, 'NET2PRJ.app');
  rm(app);
  const C = path.join(app, 'Contents');
  mkdir(path.join(C, 'MacOS'));
  mkdir(path.join(C, 'Resources'));
  const native = !flag('browser-window');
  fs.writeFileSync(path.join(C, 'Info.plist'), plist(native));
  const exe = path.join(C, 'MacOS', 'NET2PRJ');
  if (native) {
    // Родная оболочка: окно WebKit со своим значком в Dock (packaging/macos/NET2PRJ.swift).
    const src = path.join(PKG, 'macos', 'NET2PRJ.swift');
    const targets = arch === 'universal' ? ['arm64', 'x86_64'] : [arch === 'x64' ? 'x86_64' : 'arm64'];
    const parts = targets.map((t) => {
      const out = path.join(DIST, `NET2PRJ-${t}`);
      log(`Компиляция оболочки (${t})`);
      run('xcrun', ['swiftc', '-O', '-swift-version', '5', '-target', `${t}-apple-macos11.3`, '-o', out, src]);
      return out;
    });
    if (parts.length > 1) run('lipo', ['-create', ...parts, '-output', exe]);
    else fs.copyFileSync(parts[0], exe);
    parts.forEach(rm);
    fs.chmodSync(exe, 0o755);
  } else {
    fs.writeFileSync(exe, macLauncher, { mode: 0o755 });
  }
  fs.copyFileSync(path.join(PKG, 'icons', 'icon.icns'), path.join(C, 'Resources', 'AppIcon.icns'));
  stageApp(path.join(C, 'Resources', 'app'));

  if (systemNode) {
    log('Без встроенного Node — будет использован Node.js, установленный в системе');
  } else {
    const version = await resolveNodeVersion();
    log(`Node ${version}, архитектура ${arch}`);
    const node = path.join(C, 'Resources', 'node');
    if (arch === 'universal') {
      const a = await fetchNode(version, 'darwin', 'arm64');
      const b = await fetchNode(version, 'darwin', 'x64');
      run('lipo', ['-create', a, b, '-output', node]);
    } else {
      fs.copyFileSync(await fetchNode(version, 'darwin', arch), node);
    }
    fs.chmodSync(node, 0o755);
    run('codesign', ['--force', '--sign', '-', node]);
  }
  run('codesign', ['--force', '--deep', '--sign', '-', app]);
  log('Готово:', path.relative(ROOT, app));

  if (flag('no-dmg')) return;
  const stage = path.join(DIST, 'dmg');
  rm(stage);
  mkdir(stage);
  run('cp', ['-R', app, stage]);
  fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
  rm(dmg);
  run('hdiutil', ['create', '-volname', 'NET2PRJ', '-srcfolder', stage, '-ov', '-format', 'UDZO', dmg]);
  rm(stage);
  log('Готово:', path.relative(ROOT, dmg));
}

// ---------- Windows ----------

/** Переводит node.exe в подсистему Windows GUI, чтобы не появлялось окно консоли. */
export function patchSubsystemGui(buf) {
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('Не PE-файл');
  const optional = pe + 24;
  const magic = buf.readUInt16LE(optional);
  if (magic !== 0x10b && magic !== 0x20b) throw new Error('Неизвестный формат PE');
  const at = optional + 68; // Subsystem: одинаковое смещение для PE32 и PE32+
  const cur = buf.readUInt16LE(at);
  if (cur !== 3 && cur !== 2) throw new Error(`Неожиданная подсистема ${cur}`);
  buf.writeUInt16LE(2, at);
  return buf;
}

const winReadme = (version) => `NET2PRJ ${version} — переносная версия для Windows
=================================================

Запуск: NET2PRJ.cmd (на мгновение мелькнёт консоль). Откроется окно приложения (через Microsoft Edge или Chrome).
Данные и настройки: %APPDATA%\\NET2PRJ (база net2prj.db, копии в backups,
журнал net2prj.log, настройки config.json).

Работа с общим сервером (NAS): в config.json укажите "server": "http://<адрес>:8080".
Открыть план другим компьютерам: "host": "0.0.0.0" и "keepRunning": true.
`;

async function buildWin() {
  const arch = opt('arch', 'x64');
  const zip = path.join(DIST, `NET2PRJ-${VERSION}-windows-${arch}-portable.zip`);
  if (fs.existsSync(zip) && !flag('force')) throw new Error(`${path.relative(ROOT, zip)} уже есть. Поднимите версию или добавьте --force`);
  const version = await resolveNodeVersion();
  log(`Node ${version}, Windows ${arch}`);
  const outDir = path.join(DIST, `win-${arch}`);
  const appDir = path.join(outDir, 'NET2PRJ');
  rm(outDir);
  stageApp(path.join(appDir, 'app'));
  const exe = patchSubsystemGui(fs.readFileSync(await fetchNode(version, 'win', arch)));
  // Сам NET2PRJ.exe — это Node без консоли; запускать его нужно с путём к launcher.mjs.
  // Установщик делает такие ярлыки, в переносной версии для этого есть NET2PRJ.cmd.
  mkdir(path.join(appDir, 'runtime'));
  fs.writeFileSync(path.join(appDir, 'runtime', 'NET2PRJ.exe'), exe);
  fs.writeFileSync(path.join(appDir, 'NET2PRJ.cmd'), '@start "" "%~dp0runtime\\NET2PRJ.exe" "%~dp0app\\desktop\\launcher.mjs" %*\r\n');
  fs.copyFileSync(path.join(PKG, 'icons', 'icon.ico'), path.join(appDir, 'NET2PRJ.ico'));
  fs.writeFileSync(path.join(appDir, 'README.txt'), winReadme(VERSION).replace(/\n/g, '\r\n'));
  fs.writeFileSync(path.join(outDir, 'build-info.json'), JSON.stringify({ version: VERSION, node: version, arch }, null, 2));

  rm(zip);
  run(TAR, ['-c', '--format', 'zip', '-f', zip, '-C', outDir, 'NET2PRJ']);
  log('Готово:', path.relative(ROOT, appDir), 'и', path.relative(ROOT, zip));
  log('Установщик: iscc /DAppVersion=' + VERSION + ` /DArch=${arch} packaging\\windows\\net2prj.iss`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const t = { mac: buildMac, win: buildWin }[target];
  if (!t) {
    console.error('Использование: node packaging/build.mjs mac|win [--arch …] [--system-node] [--no-dmg]');
    process.exit(2);
  }
  mkdir(DIST);
  t().catch((e) => {
    console.error('Ошибка сборки:', e.message);
    process.exit(1);
  });
}
