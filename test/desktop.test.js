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
