// Листы выгрузки Ганта. Читаем только значения XML, без VBA и внешних источников.
import {orderTree, effectiveDates, fromDay, toDay, STATUS, makeCalendar, countWorkdays} from './plan.js';
import {splitHours,cents,totalHours,hours} from './effort.js';
import {ganttSheet,styles} from './gantt-sheet.js';
import {projectFile} from './system.js';
import {saveFile,FILE_TYPES} from './save-file.js';

export const headers = ['ID объекта','Уровень','Тип объекта','Название задачи','Руководитель','Исполнитель',
  'Утвержденная дата начала','Утвержденная дата завершения','Планируемая дата начала','Планируемая дата завершения',
  'Фактическая дата начала','Фактическая дата завершения','Статус','Приоритет','% выполнения','Подтип проекта',
  'Цель\\Описание','Индекс','Цель проекта','Результат','Пл. стоимость','Факт. оплачено','ВидЗадачи',
  'Номер в структуре','Контрольная точка','Продолжительность','Категория исполнителя','Тип отчетного документа',
  'Трудоемкость (план)','Трудоемкость (факт)','Загрузка, %','Причина изменения','Закрепить часы','Часы по годам',
  'Код исполнителя','Начальник структурного звена','Цели по годам (год=часы)','Код проекта'];
const norm = s=>String(s??'').trim().toLowerCase().replaceAll('ё','е').replace(/\s+/g,' ');
export const fields = t=>t.source ? JSON.parse(t.source) : {};
const elements = (node,name)=>Array.from(node.getElementsByTagNameNS('*',name));
const contents = node=>elements(node,'t').map(t=>t.textContent).join('');

async function xml(zip,path) {
  const entry=zip.file(path);
  if (!entry) throw Error('В книге отсутствует '+path);
  const bytes=await new Promise((resolve,reject)=>{
    let size=0;
    const chunks=[], stream=entry.internalStream('uint8array');
    stream.on('data',chunk=>{
      if ((size+=chunk.length)>24*1024*1024) {
        stream.pause();
        reject(Error('Слишком большой лист Excel'));
      } else chunks.push(chunk);
    }).on('error',reject).on('end',()=>resolve(new Blob(chunks))).resume();
  });
  const raw=await bytes.text();
  if (/<!DOCTYPE/i.test(raw)) throw Error('Недопустимая разметка Excel');
  const doc=new DOMParser().parseFromString(raw,'application/xml');
  if (elements(doc,'parsererror').length) throw Error('Не удалось прочитать '+path);
  return doc;
}

export async function readExcel(file,cal) {
  if (!/\.xls[mx]$/i.test(file.name) || file.size>20*1024*1024) throw Error('Выберите XLSX или XLSM до 20 МБ');
  const zip=await JSZip.loadAsync(await file.arrayBuffer()).catch(()=>{throw Error('Не удалось открыть Excel. Проверьте формат и защиту паролем')});
  const book=await xml(zip,'xl/workbook.xml');
  const rels=elements(await xml(zip,'xl/_rels/workbook.xml.rels'),'Relationship');
  const strings=zip.file('xl/sharedStrings.xml') ? elements(await xml(zip,'xl/sharedStrings.xml'),'si').map(contents) : [];
  async function sheet(name) {
    const tab=elements(book,'sheet').find(t=>norm(t.getAttribute('name'))===norm(name));
    if (!tab) return [];
    const id=tab.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id');
    const target=rels.find(r=>r.getAttribute('Id')===id)?.getAttribute('Target')||'';
    const path=target.startsWith('/') ? target.slice(1) : 'xl/'+target;
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(path)) throw Error('Неизвестный путь к листу '+name);
    return elements(await xml(zip,path),'row').map(row=>{
      const result=[];
      result.line=Number(row.getAttribute('r'));
      for (const c of elements(row,'c')) {
        const letters=c.getAttribute('r')?.match(/^[A-Z]{1,3}/)?.[0];
        if (!letters) continue;
        const n=[...letters].reduce((v,x)=>v*26+x.charCodeAt(0)-64,0)-1;
        const v=elements(c,'v')[0]?.textContent||'', type=c.getAttribute('t');
        if (type==='e') throw Error(name+' '+c.getAttribute('r')+' — ошибка Excel '+v);
        if (!v && elements(c,'f').length) throw Error(name+' '+c.getAttribute('r')+' — пересчитайте формулы в Excel и сохраните книгу');
        const value=type==='s' && v ? strings[Number(v)] : type==='inlineStr' ? contents(c) : v;
        if (value?.trim()) result[n]=value.trim();
      }
      return result;
    }).filter(r=>r.length);
  }
  const mac=/^(1|true)$/.test(elements(book,'workbookPr')[0]?.getAttribute('date1904'));
  return parseSchedule(await sheet('Структура'),await sheet('Связи'),mac,cal);
}

function dateValue(v,mac) {
  if (/^\d+(\.\d+)?$/.test(v) && +v<150000) return fromDay(Math.floor(+v)-(mac?24107:25569));
  const parts=v.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\s|$)/);
  const s=parts ? [parts[3],parts[2].padStart(2,'0'),parts[1].padStart(2,'0')].join('-') : v.split(/[ T]/)[0];
  if (/^\d{4}-\d\d-\d\d$/.test(s) && fromDay(toDay(s))===s) return s;
  return '';
}

export function parseSchedule(rows,edges=[],mac=false,cal=makeCalendar()) {
  const pos=rows.findIndex(r=>r.some(c=>norm(c)==='id объекта'));
  if (pos<0) throw Error('Нужен лист «Структура» с заголовком «ID объекта»');
  const cols=rows[pos].map(norm);
  const ix=headers.map(h=>cols.indexOf(norm(h)));
  if(ix[28]<0) ix[28]=cols.findIndex(h=>/^(трплан|трудоемкость.*план|план.*трудоемкость)/.test(h));
  for (const i of [0,1,2,3,8,9]) if (ix[i]<0) throw Error('Нет столбца «'+headers[i]+'»');
  const tasks=[], people=[], links=[], warnings=[], stack=[], ids=new Map();
  const codes=new Map();
  let project;
  for (const [j,row] of rows.slice(pos+1).entries()) {
    const line=row.line||pos+j+2;
    const fail=s=>{throw Error('Структура, строка '+line+' — '+s)};
    const f=headers.map((_,i)=>String(row[ix[i]]??'').trim());
    if (!f.some(Boolean)) continue;
    const uid=norm(f[0]), level=Number(f[1]), name=f[3];
    if (!uid || uid.length>150 || ids.has(uid)) fail('пустой, слишком длинный или повторный ID объекта');
    if (!name || name.length>2000) fail('проверьте название');
    if (!f[1] || !Number.isInteger(level) || level<0 || level>50 || level>stack.length) fail('нарушена вложенность');
    for (let i=6;i<=11;i++) if (f[i]) {
      f[i]=dateValue(f[i],mac);
      if (!f[i]) fail('проверьте поле «'+headers[i]+'»');
    }
    const start=f[8]||f[6], finish=f[9]||f[7];
    if (!start || !finish || start>finish || toDay(finish)-toDay(start)>36525) fail('проверьте плановые даты');
    stack.length=level;
    if (!level) {
      if (project) fail('в книге несколько моделей');
      project={name,description:f[16],code:f[37]};
      if(f[36]){
        const goals={};
        for(const item of f[36].split('|')){
          const pair=item.trim().match(/^(\d{4})\s*=\s*([\d.,]+)$/);
          if(!pair||Object.hasOwn(goals,pair[1])) fail('ожидаются цели вида 2027=1200|2028=1500');
          try {goals[pair[1]]=cents(pair[2]);} catch {fail('проверьте годовую цель');}
        }
        project.goals=JSON.stringify(goals);
      }
      ids.set(uid,0);
      stack.push(null);
      continue;
    }
    if (stack.at(-1)?.milestone) fail('родительская строка отмечена как веха');
    let progress=Number(f[14].replace(',','.').replace('%',''));
    if (progress>0 && progress<1 && !f[14].includes('%')) progress*=100;
    if (!Number.isFinite(progress) || progress<0 || progress>100) fail('проверьте процент выполнения');
    const state=norm(f[12]);
    let status='planned';
    if (progress===100 || f[11] || /^(заверш|выполн|закры|готов)/.test(state)) status='done';
    else if (/приост|пауз|отлож|останов/.test(state)) status='paused';
    else if (progress>0 || f[10] || /в работ|выполня|начат$|исполнен/.test(state) && !state.startsWith('не ')) status='in_progress';
    else if (state && !/не нач|план/.test(state)) warnings.push('Строка '+line+' — статус «'+f[12]+'» принят как план');
    let person=people.find(p=>p.name===f[5]);
    if (f[5] && !person) {
      person={id:people.length+1,name:f[5]};
      people.push(person);
    }
    // В выгрузке есть работы с нулевой длительностью и трудоёмкостью. Не смешиваем их с ДТ и КТ.
    const milestone=Number(!/^(?:0_)?работа$/i.test(f[2]) && (/^(1|true|да)$/i.test(f[24]) || /веха/i.test(f[2])));
    if (milestone && start!==finish) fail('у вехи разные даты');
    if(f[23]){
      if(codes.has(f[23])) warnings.push('Строки '+codes.get(f[23])+' и '+line+' — повтор номера '+f[23]+'. Проверьте «Номер в структуре» в Excel.');
      else codes.set(f[23],line);
    }
    const source=Object.fromEntries(headers.map((h,i)=>[h,f[i]]).filter(([,v])=>v));
    const task={id:tasks.length+1,uid,name,parent_id:stack.at(-1)?.id??null,sort:tasks.length,
      start,finish,milestone,progress:status==='done'?100:Math.round(progress),status,
      notes:f[16],result:f[19],assignee_id:person?.id??null,load:f[30]?Number(f[30]):100,source:JSON.stringify(source)};
    task.locked=Number(/^(1|да|true)$/i.test(f[32]));
    if (f[28]) {
      try {
        const total=cents(f[28].replace(/\s/g,''));
        task.hours=splitHours(task,total,cal);
        if (f[33]) {
          const years=Object.fromEntries(f[33].split('|').map(s=>{
            const [y,n]=s.split('=');
            return [y,cents(n)];
          }));
          if(Object.values(years).reduce((a,b)=>a+b,0)===total && Object.keys(years).every(y=>Object.hasOwn(hours(task),y)))
            task.hours=JSON.stringify(years);
        }
      } catch { fail('проверьте трудоёмкость в часах'); }
    }
    ids.set(uid,task.id);
    stack.push(task);
    tasks.push(task);
  }
  if (!project || !tasks.length) throw Error('В «Структуре» нужны модель уровня 0 и вложенные работы');
  for (const [j,r] of edges.entries()) {
    if (!j && !ids.has(norm(r[0])) && /предшеств|^id\b|откуда/i.test(r[0])) continue;
    const from_id=ids.get(norm(r[0])),to_id=ids.get(norm(r[1])),lag=Number(r[3]||0);
    const line='Связи, строка '+(r.line||j+1)+' — ';
    if (!from_id || !to_id) warnings.push(line+'ID не найден в структуре. Связь пропущена');
    else if (norm(r[2])!=='fs' || !Number.isInteger(lag) || lag<0 || lag>365) warnings.push(line+'поддерживается FS с задержкой 0–365 рабочих дней. Связь пропущена');
    else links.push({from_id,to_id,lag});
  }
  return {file:projectFile(project,tasks,links,people),warnings};
}

export const firstYear=file=>Math.min(...file.tasks.map(t=>Number(t.start.slice(0,4))));
export function nextYear(file,year) {
  const old=firstYear(file);
  if (!Number.isInteger(year)||year<1900||year>2200) throw Error('Укажите год от 1900 до 2200');
  const shift=s=>{
    const date=(Number(s.slice(0,4))+year-old)+s.slice(4);
    return fromDay(toDay(date))===date ? date : date.slice(0,8)+'28';
  };
  const name=file.project.name.replace(new RegExp('(?<!\\d)'+old+'(?!\\d)'),String(year)).replace('_'+String(old).slice(2)+'_','_'+String(year).slice(2)+'_');
  const project={...file.project,name:name===file.project.name?name+' · '+year:name};
  if(project.goals) project.goals=JSON.stringify(Object.fromEntries(
    Object.entries(JSON.parse(project.goals)).map(([y,n])=>[+y+year-old,n])));
  const tasks=file.tasks.map(t=>{
    const src=fields(t);
    for (const i of [6,7,10,11,19,21,25,29,31]) delete src[headers[i]];
    const start=shift(t.start),finish=shift(t.finish);
    Object.assign(src,{[headers[8]]:start,[headers[9]]:finish,[headers[12]]:'Не начат',[headers[14]]:'0'});
    const shifted=Object.fromEntries(Object.entries(hours(t)).map(([y,n])=>[+y+year-old,n]));
    return {...t,start,finish,progress:0,status:'planned',result:'',hours:t.hours?JSON.stringify(shifted):'',source:JSON.stringify(src)};
  });
  return {...file,project,tasks};
}

export function sheetRows(file,cal=makeCalendar()) {
  const {project,tasks,links,people}=file;
  const eff=effectiveDates(tasks);
  const vals=[...eff.values()];
  const byId=new Map(tasks.map(t=>[t.id,t.uid]));
  let model='model-'+(project.id||1);
  const taken=new Set(tasks.map(t=>norm(t.uid)));
  while(taken.has(model)) model+='-';
  const root=[model,0,'0_Модель',project.name,'','','','',
    fromDay(Math.min(...vals.map(e=>e.start))),fromDay(Math.max(...vals.map(e=>e.finish)))];
  root[16]=project.description||'';
  root[36]=Object.entries(JSON.parse(project.goals||'{}')).map(([y,n])=>y+'='+n/100).join('|');
  root[37]=project.code||'';
  const rows=orderTree(tasks).map(({task:t,depth,wbs})=>{
    const e=eff.get(t.id), saved=fields(t);
    const row=headers.map(h=>saved[h]||'');
    const start=e.summary && t.source?t.start:fromDay(e.start),finish=e.summary && t.source?t.finish:fromDay(e.finish);
    const unchanged=start===row[8] && finish===row[9];
    const originalPoint=row[24]==='1' && /работа/i.test(row[2]) && start===finish;
    const type=e.summary?'0_ГУ':t.milestone?'Веха':'0_Работа';
    const keepType=!!t.milestone===/веха/i.test(row[2]);
    Object.assign(row,{0:t.uid,1:depth+1,2:keepType&&row[2]||type,3:t.name,5:people.find(p=>p.id===t.assignee_id)?.name||'',
      8:start,9:finish,12:STATUS[t.status],14:t.progress,16:t.notes,19:t.result,23:row[23]||wbs,24:originalPoint?1:+t.milestone,
      25:unchanged&&row[25]||(t.milestone?0:countWorkdays(e.start,e.finish,cal))+' дн',28:t.hours?totalHours(t)/100:'',
      30:t.load,32:t.locked||0,33:Object.entries(hours(t)).map(([y,n])=>y+'='+n/100).join('|')});
    return row;
  });
  return [[headers,root,...rows],[['Предшественник','Последователь','Тип','Задержка'],
    ...links.map(l=>[byId.get(l.from_id),byId.get(l.to_id),'FS',l.lag])]];
}

// Новая книга только с данными сети. Строки записываются как текст, в том числе ведущие нули и "=".
const safeXml=x=>String(x??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const col=i=>(i>=26?col(Math.floor(i/26)-1):'')+String.fromCharCode(65+i%26);
const ns='http://schemas.openxmlformats.org/';
const mainNS=ns+'spreadsheetml/2006/main', relNS=ns+'officeDocument/2006/relationships';
function worksheet(rows) {
  const widths=rows[0].map((h,i)=>i===3?62:i===0||i===1&&rows[0].length===4?40:Math.min(34,Math.max(17,h.length+4)));
  const cell=(x,i,r)=>{
    const ref=' r="'+col(i)+(r+1)+'"';
    if (r && i>=6 && i<=11 && /^\d{4}-\d\d-\d\d$/.test(x))
      return '<c'+ref+' s="2"><v>'+(toDay(x)+25569)+'</v></c>';
    return typeof x==='number'?'<c'+ref+'><v>'+x+'</v></c>':'<c'+ref+' t="inlineStr" s="'+(r?0:1)+'"><is><t xml:space="preserve">'+safeXml(x)+'</t></is></c>';
  };
  return `<worksheet xmlns="${mainNS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews>
    <cols>${widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols>
    <sheetData>${rows.map((row,r)=>`<row r="${r+1}">${row.map((x,i)=>cell(x,i,r)).join('')}</row>`).join('')}</sheetData>
    <autoFilter ref="A1:${col(widths.length-1)}${rows.length}"/></worksheet>`;
}

export function excelBook(file,cal) {
  if (!file.tasks.length) throw Error('В проекте нет работ');
  const zip=new JSZip();
  const rels=items=>`<Relationships xmlns="${ns}package/2006/relationships">${items.map(([type,path],i)=>`<Relationship Id="rId${i+1}" Type="${relNS}/${type}" Target="${path}"/>`).join('')}</Relationships>`;
  const paths=['worksheets/sheet1.xml','worksheets/sheet2.xml','worksheets/sheet3.xml','styles.xml','workbook.xml'];
  const types=['worksheet','worksheet','worksheet','styles','sheet.main'];
  zip.file('[Content_Types].xml',`<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${paths.map((p,i)=>`<Override PartName="/xl/${p}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${types[i]}+xml"/>`).join('')}</Types>`);
  zip.file('_rels/.rels',rels([['officeDocument','xl/workbook.xml']]));
  zip.file('xl/_rels/workbook.xml.rels',rels(paths.slice(0,4).map((p,i)=>[types[i],p])));
  zip.file('xl/workbook.xml',`<workbook xmlns="${mainNS}" xmlns:r="${relNS}"><bookViews><workbookView activeTab="2"/></bookViews><sheets><sheet name="Структура" sheetId="1" r:id="rId1"/><sheet name="Связи" sheetId="2" r:id="rId2"/><sheet name="Гант" sheetId="3" r:id="rId3"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  zip.file('xl/styles.xml',styles(mainNS));
  const sheets=sheetRows(file,cal);
  sheets.forEach((rows,i)=>zip.file('xl/'+paths[i],worksheet(rows)));
  zip.file('xl/'+paths[2],ganttSheet(sheets[0],mainNS,col,safeXml));
  return zip;
}

export async function downloadExcel(fileOrLoader,cal,suggestedBase) {
  const isFn=typeof fileOrLoader==='function';
  const baseName=suggestedBase||(!isFn&&fileOrLoader?.project?.name)||'net2prj';
  return saveFile(
    baseName+'.xlsx',
    async ()=>{
      const file=isFn?await fileOrLoader():fileOrLoader;
      return excelBook(file,cal).generateAsync({type:'blob',compression:'DEFLATE'});
    },
    FILE_TYPES.xlsx,
  );
}
