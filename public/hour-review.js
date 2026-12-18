import {showHours} from './effort.js';

export function hourReview(result,esc,update){
  const {review,conflicts,oldTotal,newTotal}=result;
  const amount=v=>v==null?'—':showHours(v);
  const rows=review.map((r,i)=>{
    const years=new Set([r.before,r.incoming,r.after].flatMap(map=>Object.keys(map||{})));
    const cell=(n,map)=>`<td>${amount(n)}${years.size>1?Object.entries(map||{}).map(([y,v])=>`<small>${esc(y)} · ${amount(v)}</small>`).join(''):''}</td>`;
    const decision=r.kind==='choice'?`<select data-hour="${i}" aria-label="Часы · ${esc(r.name)}">
      <option value="keep" ${r.keep?'selected':''}>Текущие</option>
      <option value="excel" ${!r.keep?'selected':''}>Из Excel</option></select>`:
      r.kind==='removed'?(update?'Удаление':'Нет в копии'):r.kind==='added'?'Новая работа':'Сохраняются';
    return `<tr class="${r.kind==='removed'||r.oldTotal!==r.applied?'hourChange':''}">
      <td>${esc(r.name)}${r.locked?' · закреплено':''}
        ${r.previousName&&r.previousName!==r.name?'<small>Было · '+esc(r.previousName)+'</small>':''}
        <small>ID · ${esc(r.uid)}</small></td>
      ${cell(r.oldTotal,r.before)}${cell(r.excelTotal,r.incoming)}${cell(r.applied,r.after)}
      <td>${decision}</td></tr>`;
  }).join('');
  return `<section class="hourReview">
    <b>План работ · ${amount(oldTotal)} → ${amount(newTotal)} ч</b>
    ${rows?`<p>Проверьте часы до сохранения. Пустая ячейка сохраняет прежний план. Ноль в Excel — отдельное значение.</p>
    ${conflicts.length?`<div class="hourButtons"><button type="button" data-all="keep">Везде оставить текущие</button>
      <button type="button" data-all="excel">Везде взять из Excel</button></div>`:''}
    <div class="hourGrid"><table><thead><tr><th>Работа</th><th>Сейчас</th><th>Excel</th><th>Будет</th><th>Выбор</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`:''}</section>`;
}
