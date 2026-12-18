import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import '../public/vendor/jszip.min.js';
import {trainingPlan} from '../public/template.js';
import {excelBook,sheetRows,parseSchedule,nextYear} from '../public/excel.js';
import {scheduleIssues} from '../public/compare.js';

test('Шаблон GitHub содержит только книгу, созданную из учебных данных',async()=>{
  const book=await JSZip.loadAsync(await fs.readFile(new URL('../examples/NET2PRJ-template-2027.xlsx',import.meta.url)));
  const generated=excelBook(trainingPlan());
  assert.deepEqual(Object.keys(book.files).sort(),Object.keys(generated.files).sort());
  for(const name of Object.keys(book.files)){
    if(book.files[name].dir) continue;
    assert.equal(await book.file(name).async('string'),await generated.file(name).async('string'),name);
  }
});

test('Обмен Excel сохраняет цели, связи и вехи при переносе учебной сети',()=>{
  const plan=trainingPlan();
  plan.project.description='Инструкция';
  plan.project.goals='{"2027":102400,"2028":125}';
  const [rows,links]=sheetRows(plan);
  const {file,warnings}=parseSchedule(rows,links);
  assert.deepEqual(warnings,[]);
  assert.equal(file.tasks.length,84);
  assert.equal(file.tasks.filter(t=>t.milestone).length,24);
  assert.equal(file.links.length,51);
  assert.equal(scheduleIssues(file.tasks).size,0);
  assert.equal(file.project.description,'Инструкция');
  assert.deepEqual(JSON.parse(nextYear(file,2028).project.goals),{2028:102400,2029:125});
  rows[1][36]='2027=-1';
  assert.throws(()=>parseSchedule(rows,links),/цели/);
});

test('Гант ссылается только на свои листы, названия остаются текстом',async()=>{
  const plan=trainingPlan();
  plan.tasks[2].name='=1+2 <тест>';
  const book=excelBook(plan);
  const sheet=await book.file('xl/worksheets/sheet3.xml').async('string');
  assert.match(sheet,/&amp;'Структура'!D5/);
  assert.match(sheet,/conditionalFormatting sqref="G5:AP88"/);
  assert.match(sheet,/=1\+2 &lt;тест&gt;/);
  assert.match(sheet,/paperSize="8" orientation="landscape" fitToWidth="1" fitToHeight="1"/);
  assert.match(sheet,/zoomScale="62"/);
  assert.match(sheet,/Янв.*Дек/);
  assert.match(sheet,/DAY\(G\$4\)=21/);
  assert.doesNotMatch(sheet,/<f>1\+2/);
});
