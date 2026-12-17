// Проверка состава приложения: каждый файл, на который ссылаются index.html,
// модули и стили, должен существовать. Один пропавший модуль останавливает весь
// интерфейс, хотя /api/version продолжает отвечать.
import fs from 'node:fs';
import path from 'node:path';

/** Пути отсутствующих файлов относительно dir (каталог с server.js, public, src, desktop). */
export function missingFiles(dir) {
  const missing = new Set(), seen = new Set();
  const pub = path.join(dir, 'public');
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!fs.existsSync(file)) return missing.add(path.relative(dir, file).split(path.sep).join('/'));
    const resolve = (ref) => (ref.startsWith('/') ? path.join(pub, ref) : path.resolve(path.dirname(file), ref));
    const ext = path.extname(file);
    if (!['.js', '.mjs', '.css', '.html'].includes(ext) || file.includes(`${path.sep}vendor${path.sep}`)) return;
    const text = fs.readFileSync(file, 'utf8');
    const refs = ext === '.html' ? [...text.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)="(\/[^"]+)"/g)]
      : ext === '.css' ? [...text.matchAll(/url\(["']?(\.{0,2}\/[^"')]+)/g)]
      : [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g)];
    for (const [, ref] of refs) visit(resolve(ref.split(/[?#]/)[0]));
  };
  for (const f of ['public/index.html', 'server.js', 'desktop/launcher.mjs']) visit(path.join(dir, f));
  return [...missing].sort();
}
