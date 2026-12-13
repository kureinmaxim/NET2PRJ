import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDirFor, readConfig, DEFAULT_CONFIG } from '../desktop/launcher.mjs';
import { patchSubsystemGui } from '../packaging/build.mjs';

test('папка данных по ОС', () => {
  assert.equal(dataDirFor('darwin', {}, '/Users/u'), '/Users/u/Library/Application Support/NET2PRJ');
  assert.equal(dataDirFor('win32', { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'C:\\Users\\u'), path.join('C:\\Users\\u\\AppData\\Roaming', 'NET2PRJ'));
  assert.equal(dataDirFor('linux', {}, '/home/u'), '/home/u/.local/share/NET2PRJ');
  assert.equal(dataDirFor('linux', { NET2PRJ_DATA: '/srv/n2p' }, '/home/u'), '/srv/n2p');
});

test('config.json: создаётся с подсказкой, адрес сервера нормализуется', () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'n2p-cfg-'));
  try {
    assert.deepEqual(readConfig(dir), DEFAULT_CONFIG);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
    assert.ok(Array.isArray(saved._help));
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ server: ' nas:8080/ ', port: '9000' }));
    const c = readConfig(dir);
    assert.equal(c.server, 'http://nas:8080');
    assert.equal(c.port, 9000);
    fs.writeFileSync(path.join(dir, 'config.json'), '{ сломан');
    assert.deepEqual(readConfig(dir), DEFAULT_CONFIG);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('node.exe переводится в подсистему GUI', () => {
  const buf = Buffer.alloc(0x200);
  buf.write('MZ', 0, 'latin1');
  buf.writeUInt32LE(0x80, 0x3c);
  buf.write('PE\0\0', 0x80, 'latin1');
  buf.writeUInt16LE(0x20b, 0x80 + 24); // PE32+
  buf.writeUInt16LE(3, 0x80 + 24 + 68); // консоль
  patchSubsystemGui(buf);
  assert.equal(buf.readUInt16LE(0x80 + 24 + 68), 2);
  assert.throws(() => patchSubsystemGui(Buffer.alloc(0x200)), /PE/);
});

import { windowsAppArgs } from '../desktop/launcher.mjs';
import { fontPercent, restoreWindow } from '../public/display.js';

test('Windows использует локальный профиль приложения независимо от адреса базы',()=>{
  const env = {LOCALAPPDATA:'C:\\User Files\\Local', APPDATA:'D:\\Roaming'};
  const args = windowsAppArgs('http://nas:8080', 'C:\\Edge\\msedge.exe', env);
  assert.equal(args[0],'--user-data-dir=C:\\User Files\\Local\\NET2PRJ\\Browser\\msedge');
  assert.equal(args.at(-1),'--app=http://nas:8080/#net2prj-window');
  assert.equal(windowsAppArgs('http://localhost:8080','msedge.exe',env)[0],args[0]);
  assert.notEqual(windowsAppArgs('http://nas:8080','chrome.exe',env)[0],args[0]);
});

test('нормальный размер восстанавливается после закрытия, обычная вкладка не меняется',()=>{
  const store=new Map();
  const events={};
  const calls=[];
  const win={
    location:{hash:'#net2prj-window'},screen:{availWidth:1600,availHeight:960},
    outerWidth:1150,outerHeight:740,document:{},
    resizeTo:(...args)=>calls.push(args),addEventListener:(k,fn)=>{events[k]=fn;}
  };
  win.top=win;
  restoreWindow(win,store);
  events.pagehide();
  win.outerWidth=1600; win.outerHeight=960;
  events.pagehide();
  restoreWindow(win,store);
  win.outerWidth=800; win.outerHeight=600;
  win.location.hash='';
  restoreWindow(win,store);
  win.location.hash='#net2prj-window';
  win.screen.availWidth=1024;
  restoreWindow(win,store);
  assert.deepEqual(calls,[]);
  win.screen.availWidth=1600;
  restoreWindow(win,store);
  assert.deepEqual(calls,[[1150,740]]);
});

test('выбор размера шрифта и восстановление после повреждённой настройки',()=>{
  for (const n of [85,100,115,140]) assert.equal(fontPercent(n),n);
  for (const n of [0,null,'125',151,Infinity,99]) assert.equal(fontPercent(n),100);
});
