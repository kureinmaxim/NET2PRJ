import * as P from './plan.js';

export const parts = ['ВЧ-модуль','НЧ-модуль','Плата','Отладочная плата','Соединитель','Источник питания','Прочее'];
export const cables = ['ВЧ-кабель','НЧ-кабель','Кабель питания','Кабель управления','Кабель данных'];
export const kinds = ['Стойка','Блок',...parts,...cables];

export function newSystem(n=3) {
  const d = { name:'', code:'', rack:'Стойка 1', start:P.todayIso(), blocks:[], wires:[],
    days:{design:2, build:3, test:2, integration:2, acceptance:3}, serial:0 };
  for (let i=0;i<n;i++) addBlock(d);
  return d;
}
export function addBlock(d) {
  const b = { id:++d.serial, name:'Блок '+(d.blocks.length+1), owner:'', items:[] };
  d.blocks.push(b);
  return b;
}
export function addItem(d,b,type=parts[0],name='') {
  b.items.push({id:++d.serial, type, name, qty:1, days:1, revision:''});
}
export function addWire(d,from,to,type=cables[0]) {
  d.wires.push({id:++d.serial, name:'К'+(d.wires.length+1), type, from, to, a:'', b:'', days:1, qty:1});
}
export function example() {
  const d = newSystem();
  d.name = 'Измерительный комплекс';
  d.code = 'ИК-01';
  const [rf,lf,ctrl] = d.blocks;
  rf.name='Б1 · ВЧ-тракт';
  lf.name='Б2 · Обработка сигналов';
  ctrl.name='Б3 · Управление и питание';
  addItem(d,rf,parts[0],'Модуль ВЧ');
  addItem(d,rf,parts[4],'Разъём панели');
  addItem(d,lf,parts[1],'Модуль НЧ');
  addItem(d,lf,parts[2],'Плата сопряжения');
  addItem(d,ctrl,parts[3],'Плата контроллера');
  addItem(d,ctrl,parts[5],'Модуль питания');
  addWire(d,rf.id,lf.id,cables[0]);
  for (const b of [rf,lf]) {
    addWire(d,ctrl.id,b.id,cables[3]);
    addWire(d,ctrl.id,b.id,cables[2]);
  }
  addWire(d,lf.items[0].id,lf.items[1].id,cables[1]);
  d.wires.forEach((w,i)=>{ w.a='X'+(2*i+1); w.b='X'+(2*i+2); });
  return d;
}

export function endpoints(d) {
  return [[0,d.rack],...d.blocks.flatMap(b=>[[b.id,b.name],...b.items.map(t=>[t.id,b.name+' / '+t.name])])];
}

export function validate(d,step=3) {
  const check=(ok,msg)=>{ if(!ok) throw Error(msg); };
  const duration=x=>Number.isInteger(+x) && x>=1 && x<=365;
  check(d.name.trim() && d.rack.trim() && /^\d{4}-\d\d-\d\d$/.test(d.start) && P.fromDay(P.toDay(d.start))===d.start,'Укажите проект, стойку и дату начала');
  check(d.blocks.length && d.blocks.every(b=>b.name.trim()) && new Set(d.blocks.map(b=>b.name.trim())).size===d.blocks.length,'Дайте каждому блоку своё название');
  if(step<1) return;
  for (const b of d.blocks) for (const t of b.items) {
    check(t.name.trim() && duration(t.days) && Number.isInteger(+t.qty) && +t.qty>0 && +t.qty<=9999,'Проверьте название, количество и срок в блоке «'+b.name+'»');
  }
  if(step<2) return;
  const nodes = new Map(endpoints(d));
  for (const w of d.wires) {
    check(nodes.has(+w.from) && nodes.has(+w.to) && +w.from!==+w.to,'Выберите два разных узла для '+w.name);
    check(w.name.trim() && duration(w.days) && Number.isInteger(+w.qty) && w.qty>=1 && w.qty<=9999,'Проверьте обозначение, количество и срок кабеля');
  }
  if(step===3) check(Object.values(d.days).every(duration),'Укажите длительность от 1 до 365 рабочих дней');
}

export function buildSystem(d,cal,people) {
  validate(d);
  const tasks=[], links=[], endpoints=new Map(), ready=new Map();
  const start = P.nextWorkday(P.toDay(d.start),cal);
  function work(name,parent,days,preds=[],extra={}) {
    days=Number(days);
    const first = Math.max(start,...preds.map(t=>P.earliestStart(P.toDay(t.finish),0,days===0,cal)));
    const task = { id:tasks.length+1, name, parent_id:parent?.id??null,
      start:P.fromDay(first),finish:P.fromDay(P.finishFor(first,days,cal)),milestone:days===0?1:0,...extra };
    tasks.push(task);
    for(const p of new Set(preds)) links.push({from_id:p.id,to_id:task.id});
    return task;
  }
  const rack = work(d.rack,null,1,[],{kind:'Стойка'});
  const design = work('Согласовать состав и интерфейсы',rack,d.days.design);
  endpoints.set(0,rack);
  ready.set(0,design);
  const blocks=[];
  for(const b of d.blocks) {
    const group=work(b.name,rack,1,[],{kind:'Блок'});
    endpoints.set(b.id,group);
    const attrs={assembly:b.name,assignee_id:people.some(p=>p.id===+b.owner)?+b.owner:null};
    const items=b.items.map(i=>{
      const t=work(i.name,group,+i.days,[design],{...attrs,kind:i.type,quantity:+i.qty,revision:i.revision});
      endpoints.set(i.id,t);
      ready.set(i.id,t);
      return t;
    });
    const internal=d.wires.filter(w=>b.items.some(i=>i.id===+w.from || i.id===+w.to) &&
      [+w.from,+w.to].every(id=>id===b.id || b.items.some(i=>i.id===id)));
    const local=internal.map(w=>wire(w,group,attrs));
    const build=work('Сборка · '+b.name,group,+d.days.build,items.length?[...items,...local]:[design],attrs);
    const test=work('Проверка · '+b.name,group,+d.days.test,[build],{...attrs,criterion:'Соответствие требованиям блока, протокол проверки'});
    ready.set(b.id,test);
    blocks.push({test,internal});
  }
  function wire(w,parent,attrs) {
    const a=+w.from, b=+w.to;
    return work(w.name,parent,+w.days,[ready.get(a)||design,ready.get(b)||design],{
      ...attrs,kind:w.type,quantity:+w.qty,end_a:endpoints.get(a).id,end_b:endpoints.get(b).id,port_a:w.a,port_b:w.b
    });
  }
  // Межблочные линии требуют готовности обоих блоков, даже если выбраны разъёмы их модулей.
  for (const b of d.blocks) for (const item of b.items) ready.set(item.id,ready.get(b.id));
  const external=d.wires.filter(w=>!blocks.some(b=>b.internal.includes(w)));
  const cables=external.map(w=>wire(w,rack,{assembly:d.rack}));
  const mount=work('Монтаж и коммутация стойки',rack,+d.days.integration,[...blocks.map(b=>b.test),...cables]);
  const test=work('Комплексные испытания',rack,+d.days.acceptance,[mount],{criterion:'Выполнена программа испытаний, оформлен протокол'});
  work('Сдача комплекса',rack,0,[test]);
  return projectFile({name:d.name,code:d.code},tasks,links,people);
}

export function projectFile(project,tasks,links,people) {
  const used=new Set(tasks.map(t=>t.assignee_id));
  return {app:'NET2PRJ-project',format:1,project,tasks,links,people:people.filter(p=>used.has(p.id))};
}

// Слои сетевого графика по наиболее длинной цепочке зависимостей.
export function layers(tasks,links) {
  const depth=new Map(tasks.map(t=>[t.id,0])), incoming=new Map(), next=new Map();
  for (const {from_id:a,to_id:b} of links) {
    if(!depth.has(a)||!depth.has(b)) continue;
    if(!next.has(a)) next.set(a,[]);
    next.get(a).push(b);
    incoming.set(b,(incoming.get(b)||0)+1);
  }
  const queue=tasks.filter(t=>!incoming.has(t.id)).map(t=>t.id);
  for (const a of queue) for(const b of next.get(a)||[]) {
    depth.set(b,Math.max(depth.get(b),depth.get(a)+1));
    incoming.set(b,incoming.get(b)-1);
    if(!incoming.get(b)) queue.push(b);
  }
  if(queue.length!==tasks.length) throw Error('Цикл в зависимостях');
  const cols=[];
  for(const t of tasks) (cols[depth.get(t.id)]??=[]).push(t);
  return cols;
}
