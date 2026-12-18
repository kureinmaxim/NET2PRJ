import test from 'node:test';
import assert from 'node:assert/strict';
import {planForm,planPages} from '../public/plan-form.js';
import {reportCsv} from '../public/reports.js';
import {makeCalendar,orderTree,effectiveDates} from '../public/plan.js';
import {cleanFileName,saveFile,FILE_TYPES} from '../public/save-file.js';

test('План проекта исключает вехи, суммирует только работы, выявляет повторы и расхождения',()=>{
  const base={start:'2027-01-11',finish:'2027-01-12',progress:0};
  const order={...base,id:1,name:'00120',source:JSON.stringify({'Тип объекта':'0_Заказ'})};
  const job={...base,parent_id:1,name:'Проверка <серии>',hours:'{"2027":1050}',
    source:JSON.stringify({'Категория исполнителя':'ИТР','Тип отчетного документа':'Акт','Номер в структуре':'1.5'})};
  const ptasks=[order,...Array.from({length:10},(_,n)=>({...job,id:n+2})),{...job,id:15,milestone:1}];
  const S={ptasks,people:new Map(),byId:new Map(ptasks.map(t=>[t.id,t])),projectId:1,projects:new Map([[1,{name:'План',goals:'{"2027":10000}'}]]),
    cal:makeCalendar(),today:'2027-01-12',tree:orderTree(ptasks),an:{eff:effectiveDates(ptasks)}};
  const report=planForm(S,2027);
  assert.equal(report.total,10500);
  assert.equal(report.jobs,10);
  assert.equal(report.rows[0].columns[9],105);
  assert.equal(report.rows.at(-1).columns[9],105);
  assert.equal(report.rows[1].columns[0],'00120.5');
  assert.equal(report.people.get('ИТР').plan,10500);
  assert.equal(report.issues.filter(x=>x.includes('Повтор')).length,9);
  assert.ok(report.issues.some(x=>x.includes('цели')));
  const pages=planPages(report,s=>s.length*8);
  assert.equal(pages.length,3);
  assert.match(pages[1],/&lt;серии&gt;/);
  assert.match(pages[2],/ИТОГО/);
  assert.equal(planForm(S,2028).jobs,0);
});

test('CSV сохраняет кавычки, запятую и нейтрализует формулы',()=>{
  const csv=reportCsv({layout:[['Имя'],['Часы']],rows:[{columns:['=A1;"X"',12.5]}]});
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes(`"'=A1;""X""";12,5`));
});

test('saveFile очищает имя, работает с диалогом «Сохранить как» и обрабатывает отмену',async()=>{
  assert.equal(cleanFileName('04435/27:02?.xlsx'),'04435_27_02_.xlsx');
  let written=null, pickedOpts=null, factoryCalls=0;
  const prevWin=globalThis.window;
  try {
    globalThis.window={
      showSaveFilePicker:async(opts)=>{
        pickedOpts=opts;
        return {createWritable:async()=>({write:async b=>{written=b;},close:async()=>{},abort:async()=>{}})};
      },
    };
    const ok=await saveFile('04435_27_02.net2prj.json',async()=>{factoryCalls++; return 'DATA';},FILE_TYPES.project);
    assert.equal(ok,true);
    assert.equal(pickedOpts.suggestedName,'04435_27_02.net2prj.json');
    assert.deepEqual(pickedOpts.types,FILE_TYPES.project);
    assert.equal(written,'DATA');
    assert.equal(factoryCalls,1);

    globalThis.window={
      showSaveFilePicker:async()=>{const e=new Error('cancel'); e.name='AbortError'; throw e;},
    };
    const cancelled=await saveFile('04435_27_02.xlsx',async()=>{factoryCalls++; return 'NO';},FILE_TYPES.xlsx);
    assert.equal(cancelled,false);
    assert.equal(factoryCalls,1);
  } finally {
    if (prevWin===undefined) delete globalThis.window;
    else globalThis.window=prevWin;
  }
});
