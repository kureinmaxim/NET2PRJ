// Демо-данные: проект DDS 48–52 МГц (ревизия F), разложенный на этапы
// от схемы и закупки до сборки и испытаний.
// Запуск вручную: node src/seed.js [путь к базе]  — только если база пустая.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEMO_HOLIDAYS = [
  '2026-12-31',
  '2027-01-01', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08',
  '2027-02-23', '2027-03-08',
];

export function seedDemo(repo) {
  repo.setSettings({ holidays: DEMO_HOLIDAYS });

  const P = {};
  for (const [key, name, role, color] of [
    ['sch', 'Схемотехник', 'Схема, выбор ЭКБ', '#4f7cff'],
    ['pcb', 'Конструктор', 'Посадочные места, трассировка, КД', '#14a37f'],
    ['sup', 'Снабжение', 'Закупка ЭКБ и плат', '#c77d12'],
    ['asm', 'Монтажник', 'Монтаж и отмывка', '#8b5cf6'],
    ['fw', 'Программист', 'Прошивка 1887ВЕ7Т', '#e0457b'],
    ['tst', 'Испытатель', 'Настройка и испытания', '#0ea5c6'],
  ]) P[key] = repo.insert('people', { name, role, color, capacity: 100 });

  const project_id = repo.insert('projects', {
    name: 'DDS 48–52 МГц, ревизия F',
    code: 'DDS',
    description:
      'Синтезатор 48–52 МГц с шагом 1 кГц на 1508ПЛ8Т и 1887ВЕ7Т. ' +
      'От ревизии F схемы до протокола испытаний.',
  });

  const T = {};
  const stage = (key, name) => (T[key] = repo.insert('tasks', { project_id, name, start: '2026-11-02', finish: '2026-11-02' }));
  const task = (key, parent, name, who, start, finish, extra = {}) =>
    (T[key] = repo.insert('tasks', {
      project_id,
      parent_id: T[parent],
      name,
      assignee_id: who ? P[who] : null,
      start,
      finish,
      ...extra,
    }));
  const ms = (key, parent, name, day) => task(key, parent, name, null, day, day, { milestone: 1 });
  const link = (a, b, lag = 0) => repo.insert('links', { from_id: T[a], to_id: T[b], lag });

  stage('s1', 'Схема');
  task('schF', 's1', 'Ревизия F схемы, ERC = 0', 'sch', '2026-11-02', '2026-11-06', { status: 'done', progress: 100 });
  task('l8', 's1', 'Выбор L8 по перечню Минпромторга', 'sch', '2026-11-09', '2026-11-20', { status: 'in_progress', progress: 60 });
  task('pkg', 's1', 'Сверка чертежей корпусов D1/D2 по ТУ', 'pcb', '2026-11-23', '2026-12-04', { status: 'in_progress', progress: 40 });

  stage('s2', 'Плата');
  task('fp', 's2', 'Посадочные места отечественных элементов', 'pcb', '2026-12-07', '2026-12-18', { status: 'in_progress', progress: 20 });
  task('route', 's2', 'Трассировка и DRC со сверкой со схемой', 'pcb', '2026-12-14', '2026-12-25', {
    assembly: 'Плата DDS', revision: 'F', criterion: 'DRC без ошибок, сверка с ревизией F',
  });
  task('kd', 's2', 'Выпуск КД: Gerber, BOM, перечень элементов', 'pcb', '2026-12-28', '2026-12-30');

  stage('s3', 'Закупка');
  task('rfq', 's3', 'Запрос КП: 1508ПЛ8Т, 1887ВЕ7Т, 1393ЕУ014', 'sup', '2026-11-30', '2026-12-11', { status: 'in_progress', progress: 50 });
  task('buy', 's3', 'Закупка ЭКБ (длинный срок поставки)', 'sup', '2026-12-14', '2027-02-05', { load: 30 });
  task('fab', 's3', 'Изготовление печатных плат', 'sup', '2027-01-11', '2027-01-29', { load: 20 });
  ms('got', 's3', 'ЭКБ и платы получены', '2027-02-05');

  stage('s4', 'Сборка');
  task('mount', 's4', 'Монтаж трёх плат', 'asm', '2027-02-08', '2027-02-12');
  task('power', 's4', 'Проверка питания +5 / +3,3 / +1,8 В, нагрев 1325ЕН1.8У', 'tst', '2027-02-15', '2027-02-17');

  stage('s5', 'Прошивка');
  task('fwfix', 's5', 'Доработка прошивки по замечаниям проверки', 'fw', '2026-12-07', '2027-01-29', { status: 'in_progress', progress: 15, load: 50 });
  task('flash', 's5', 'Первая прошивка, фьюзы, калибровка RC 8 МГц', 'fw', '2027-02-18', '2027-02-19');

  stage('s6', 'Испытания');
  task('freq', 's6', 'Диапазон 48–52 МГц, шаг 1 кГц, уровень −10 дБм', 'tst', '2027-02-22', '2027-02-26');
  task('dcdc', 's6', 'Устойчивость DC/DC 1393ЕУ014', 'tst', '2027-02-22', '2027-02-24');
  task('report', 's6', 'Протокол испытаний', 'tst', '2027-03-01', '2027-03-03');
  ms('ready', 's6', 'Готовность к выпуску в производство', '2027-03-03');

  for (const [a, b] of [
    ['schF', 'l8'], ['l8', 'fp'], ['pkg', 'fp'], ['fp', 'route'], ['route', 'kd'],
    ['kd', 'fab'], ['rfq', 'buy'], ['buy', 'got'], ['fab', 'got'], ['got', 'mount'],
    ['mount', 'power'], ['power', 'flash'], ['fwfix', 'flash'], ['flash', 'freq'],
    ['flash', 'dcdc'], ['freq', 'report'], ['dcdc', 'report'], ['report', 'ready'],
  ]) link(a, b);

  return project_id;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { openRepo } = await import('./repo.js');
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const file = process.argv[2] || path.join(root, 'data', 'net2prj.db');
  const repo = openRepo(file);
  if (!repo.isEmpty()) {
    console.error('База не пустая — демо-проект не загружен. Удалите файл базы или укажите другой путь.');
    process.exit(1);
  }
  seedDemo(repo);
  console.log('Демо-проект DDS загружен в', file);
}
