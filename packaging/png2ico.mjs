// Собирает .ico из PNG-файлов (формат ICO допускает PNG внутри, Windows Vista+).
// node packaging/png2ico.mjs out.ico a.png b.png ...
import fs from 'node:fs';

const [out, ...files] = process.argv.slice(2);
const images = files.map((f) => {
  const data = fs.readFileSync(f);
  if (data.toString('latin1', 1, 4) !== 'PNG') throw new Error(`${f}: не PNG`);
  return { data, w: data.readUInt32BE(16), h: data.readUInt32BE(20) };
});
const head = Buffer.alloc(6 + 16 * images.length);
head.writeUInt16LE(0, 0);
head.writeUInt16LE(1, 2); // тип: иконка
head.writeUInt16LE(images.length, 4);
let offset = head.length;
images.forEach((img, i) => {
  const e = 6 + 16 * i;
  head.writeUInt8(img.w >= 256 ? 0 : img.w, e);
  head.writeUInt8(img.h >= 256 ? 0 : img.h, e + 1);
  head.writeUInt16LE(1, e + 4); // плоскости
  head.writeUInt16LE(32, e + 6); // бит на пиксель
  head.writeUInt32LE(img.data.length, e + 8);
  head.writeUInt32LE(offset, e + 12);
  offset += img.data.length;
});
fs.writeFileSync(out, Buffer.concat([head, ...images.map((i) => i.data)]));
