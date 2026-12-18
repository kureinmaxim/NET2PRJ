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

import { windowsAppArgs, launchUrl } from '../desktop/launcher.mjs';
import { fontPercent, restoreWindow, chartPercent, stepChart, fitPercent } from '../public/display.js';
import { missingFiles } from '../packaging/check-app.mjs';

test('Windows использует локальный профиль приложения независимо от адреса базы',()=>{
  const env = {LOCALAPPDATA:'C:\\User Files\\Local', APPDATA:'D:\\Roaming'};
  const args = windowsAppArgs('http://nas:8080', 'C:\\Edge\\msedge.exe', env);
  assert.equal(args[0],'--user-data-dir=C:\\User Files\\Local\\NET2PRJ\\Browser\\msedge');
  assert.equal(args.at(-1),'--app=http://nas:8080/#net2prj-window');
  assert.equal(windowsAppArgs('http://localhost:8080','msedge.exe',env)[0],args[0]);
  assert.notEqual(windowsAppArgs('http://nas:8080','chrome.exe',env)[0],args[0]);
});

test('Выбор сети в ярлыке, запасное значение в настройках и обычный запуск',()=>{
  const url='http://localhost:8080/plan?lang=ru#net2prj-window';
  const cfg={startupProjectId:12};
  assert.equal(launchUrl(url,[],cfg),'http://localhost:8080/plan?lang=ru&project=12#net2prj-window');
  assert.equal(launchUrl(url,['--project-id=42'],cfg),'http://localhost:8080/plan?lang=ru&project=42#net2prj-window');
  assert.equal(launchUrl(url,['--project-id=oops'],{}),url);
  assert.equal(launchUrl(url,[],{startupProjectId:-1}),url);
  assert.equal(launchUrl(url,[],DEFAULT_CONFIG),url);
});

function fakeWindow(over={}) {
  const win={
    location:{hash:'#net2prj-window'},screen:{availWidth:1600,availHeight:960,availLeft:0,availTop:0},
    outerWidth:1150,outerHeight:740,screenX:20,screenY:20,
    document:{visibilityState:'visible',fullscreenElement:null},calls:[],events:{},
    resizeTo(w,h){win.calls.push(['size',w,h]);win.outerWidth=w;win.outerHeight=h;},
    moveTo(x,y){win.calls.push(['move',x,y]);win.screenX=x;win.screenY=y;},
    addEventListener(k,fn){win.events[k]=fn;},...over
  };
  win.top=win;
  return win;
}

test('запоминается только обычный размер окна, обычная вкладка не меняется',()=>{
  const store=new Map(), win=fakeWindow();
  restoreWindow(win,store);
  assert.deepEqual(win.calls,[]);
  win.events.pagehide();
  const normal={width:1150,height:740};
  assert.deepEqual(store.get('windowSize'),normal);
  Object.assign(win,{outerWidth:1616,outerHeight:976}); // развёрнуто
  win.events.pagehide();
  Object.assign(win,{outerWidth:160,outerHeight:28}); // свёрнуто в Windows
  win.events.pagehide();
  Object.assign(win,{outerWidth:900,outerHeight:600});
  win.document.visibilityState='hidden'; // свёрнуто, браузер сообщает другой размер
  win.events.pagehide();
  assert.deepEqual(store.get('windowSize'),normal);

  const next=fakeWindow({outerWidth:800,outerHeight:600});
  restoreWindow(next,store);
  assert.deepEqual(next.calls,[['size',1150,740]]);
  const tab=fakeWindow({outerWidth:800,outerHeight:600,location:{hash:''}});
  restoreWindow(tab,store);
  assert.deepEqual(tab.calls,[]);
  assert.deepEqual(tab.events,{});
});

test('после смены монитора или DPI окно остаётся в пределах экрана',()=>{
  const store=new Map([['windowSize',{width:1500,height:900}]]);
  const small=fakeWindow({screen:{availWidth:1280,availHeight:680,availLeft:0,availTop:0},outerWidth:800,outerHeight:600,screenX:400,screenY:300});
  restoreWindow(small,store);
  assert.deepEqual(small.calls,[['size',1280,680],['move',0,0]]);
  // второй монитор слева от основного и окно, оставшееся за его краем
  const left=fakeWindow({screen:{availWidth:1600,availHeight:900,availLeft:-1600,availTop:0},outerWidth:1500,outerHeight:900,screenX:-2500,screenY:-400});
  restoreWindow(left,store);
  assert.deepEqual(left.calls,[['move',-1600,0]]);
  // развёрнутое окно не уменьшается, повреждённая запись не мешает
  const max=fakeWindow({outerWidth:1616,outerHeight:976,screenX:-8,screenY:-8});
  restoreWindow(max,store);
  assert.deepEqual(max.calls,[]);
  const broken=fakeWindow();
  restoreWindow(broken,new Map([['windowSize',{width:'x',height:-5}]]));
  assert.deepEqual(broken.calls,[]);
});

test('масштаб графика: ступени, границы и «Вписать»',()=>{
  for (const v of [null,'120',9,301,99.5,NaN]) assert.equal(chartPercent(v),100);
  assert.equal(chartPercent(37),37);
  assert.equal(stepChart(100,1),110);
  assert.equal(stepChart(100,-1),90);
  assert.equal(stepChart(37,1),50);
  assert.equal(stepChart(37,-1),33);
  assert.equal(stepChart(300,1),300);
  assert.equal(stepChart(10,-1),10);
  assert.equal(fitPercent([500,1000]),50);
  assert.equal(fitPercent([500,1000],[100,400]),25);
  assert.equal(fitPercent([2000,1000]),100);
  assert.equal(fitPercent([10,100000]),10);
});

test('все файлы интерфейса на месте, пропажа обнаруживается до сборки',()=>{
  const root=path.resolve(import.meta.dirname,'..');
  assert.deepEqual(missingFiles(root),[]);
  const dir=fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(),'n2p-app-'));
  try {
    for (const f of ['public','src','desktop','server.js','package.json']) fs.cpSync(path.join(root,f),path.join(dir,f),{recursive:true});
    fs.appendFileSync(path.join(dir,'public/app.js'),"\nimport { setupExport } from './export.js';\n");
    assert.deepEqual(missingFiles(dir),['public/export.js']);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('темы справки ссылаются на существующие темы',()=>{
  const text=fs.readFileSync(path.resolve(import.meta.dirname,'../public/help.js'),'utf8');
  const ids=new Set([...text.matchAll(/^  (\w+): \{$/gm)].map(m=>m[1]));
  assert.ok(ids.has('view'));
  for (const [,list] of text.matchAll(/related:\[([^\]]*)\]/g))
    for (const [,id] of list.matchAll(/'(\w+)'/g)) assert.ok(ids.has(id),id);
});

test('выбор размера шрифта и восстановление после повреждённой настройки',()=>{
  for (const n of [85,100,115,140]) assert.equal(fontPercent(n),n);
  for (const n of [0,null,'125',151,Infinity,99]) assert.equal(fontPercent(n),100);
});
