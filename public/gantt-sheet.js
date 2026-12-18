import {toDay,fromDay,weekday} from './plan.js';

const excelDate=s=>toDay(s)+25569;
const palette=['173C58','DCEAF5','168579','3275BE','D88716','8699A9'];
const fill=color=>`<patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill>`;

export function styles(ns){
  const fonts=['<sz val="11"/><color rgb="FF183B56"/>','<b/><sz val="11"/><color rgb="FFFFFFFF"/>',
    '<b/><sz val="11"/><color rgb="FF153C5F"/>','<b/><sz val="15"/><color rgb="FFFFFFFF"/>'];
  const formats=[[0,0],[1,2],[0,0,164],[2,3],[3,2],[1,2,165],[2,3,164],[0,0],[2,3]];
  return `<styleSheet xmlns="${ns}">
    <numFmts count="2"><numFmt numFmtId="164" formatCode="dd.mm.yyyy"/><numFmt numFmtId="165" formatCode="dd"/></numFmts>
    <fonts count="4">${fonts.map(f=>'<font>'+f+'<name val="Calibri"/></font>').join('')}</fonts>
    <fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
      ${palette.slice(0,2).map(c=>'<fill>'+fill(c)+'</fill>').join('')}</fills>
    <borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="${formats.length}">${formats.map(([font,bg,num=0],i)=>
      `<xf numFmtId="${num}" fontId="${font}" fillId="${bg}" borderId="0" xfId="0" applyFill="1" applyFont="1" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center" ${i>=7?'shrinkToFit="1"':''} ${[1,5].includes(i)?'horizontal="center"':''}/></xf>`).join('')}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    <dxfs count="5">${[palette[4],palette[0],palette[2],palette[5],palette[3]].map(c=>
      `<dxf><fill><patternFill><bgColor rgb="FF${c}"/></patternFill></fill></dxf>`).join('')}</dxfs></styleSheet>`;
}

// Видимая шкала ограничена 60 интервалами даже для многолетней сети.
export function ganttSheet([,model,...tasks],ns,col,escape){
  const a=tasks.reduce((v,t)=>Math.min(v,toDay(t[8])),toDay(model[8]));
  const b=tasks.reduce((v,t)=>Math.max(v,toDay(t[9])),toDay(model[9]));
  const first=a-(weekday(a)+6)%7, step=7*Math.ceil((b-first+1)/420);
  const year=fromDay(a).slice(0,4);
  const annual=year===fromDay(b).slice(0,4);
  // Три декады на месяц. Последняя заканчивается в последний день месяца.
  const count=annual?36:Math.ceil((b-first+1)/step);
  const tick=i=>annual?toDay(year+'-'+String(1+Math.floor(i/3)).padStart(2,'0')+'-'+['01','11','21'][i%3]):first+i*step;
  const until=annual?'IF(DAY(G$4)=21,DATE(YEAR(G$4),MONTH(G$4)+1,1),G$4+10)':'G$4+'+step;
  const last=col(5+count), end=tasks.length+4;
  const text=(ref,x,s=0)=>`<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${escape(x)}</t></is></c>`;
  const formula=(ref,f,v,s=0)=>`<c r="${ref}" s="${s}"${typeof v==='string'?' t="str"':''}><f>${escape(f)}</f><v>${escape(v)}</v></c>`;
  const row=(i,cells,h=14)=>`<row r="${i}" ht="${h}" customHeight="1">${cells}</row>`;
  const merges=['A1:'+last+'1','A2:'+last+'2','A3:F3'];
  const months=['Янв','Фев','Мар','Апр','Май','Июн','Июл','Авг','Сен','Окт','Ноя','Дек'];
  let headings=text('A3',(annual?year+'  /  декады':'Шаг '+step+' дн.')+'    •    Синий — план, зелёный — готово, серый — пауза, оранжевый — веха',3);
  let labels=['Код','Работы и вехи','Начало','Окончание','Часы','Готово, %'].map((x,i)=>text(col(i)+'4',x,1)).join('');
  for(let i=0;i<count;){
    const start=i,date=fromDay(tick(i));
    do{
      labels+='<c r="'+col(i+6)+'4" s="5"><v>'+(tick(i)+25569)+'</v></c>';
      i++;
    }while(i<count&&fromDay(tick(i)).slice(0,7)===date.slice(0,7));
    if(i-start>1) merges.push(col(start+6)+'3:'+col(i+5)+'3');
    headings+=text(col(start+6)+'3',months[+date.slice(5,7)-1]+(!annual&&i-start>2?' '+date.slice(0,4):''),3);
  }
  const body=tasks.map((t,i)=>{
    const r=i+5,source=c=>"'Структура'!"+c+(i+3);
    const group=tasks[i+1]?.[1]>t[1], s=group?3:0, d=group?6:2;
    const cells=formula('A'+r,source('X')+'&""',t[23],s)
      +formula('B'+r,'REPT("  ",MAX(0,'+source('B')+'-1))&'+source('D'),'  '.repeat(t[1]-1)+t[3],group?8:7)
      +formula('C'+r,source('I'),excelDate(t[8]),d)+formula('D'+r,source('J'),excelDate(t[9]),d)
      +formula('E'+r,'IF('+source('AC')+'="","",'+source('AC')+')',t[28],s)
      +formula('F'+r,source('O'),t[14],s)
      +formula(col(6+count)+r,source('M'),t[12])
      +formula(col(7+count)+r,source('C'),t[2]);
    return row(r,cells);
  }).join('');
  const status='$'+col(6+count)+'5',type='$'+col(7+count)+'5';
  const rules=['ISNUMBER(SEARCH("Веха",'+type+'))','ISNUMBER(SEARCH("Работа",'+type+'))=FALSE',
    'OR($F5=100,'+status+'="Выполнена")',status+'="Приостановлена"','TRUE'].map((condition,i)=>
    `<cfRule type="expression" dxfId="${i}" priority="${i+1}" stopIfTrue="1"><formula>${escape('AND(G$4<=$D5,'+until+'>$C5,'+condition+')')}</formula></cfRule>`).join('');
  return `<worksheet xmlns="${ns}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
    <sheetViews><sheetView workbookViewId="0" zoomScale="${annual?62:55}" zoomScaleNormal="${annual?62:55}"><pane xSplit="2" ySplit="4" topLeftCell="C5" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>
    <cols>${[12,81,13,13,9,12].map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}
    <col min="7" max="${6+count}" width="${annual?4:Math.max(4,32/count)}" customWidth="1"/><col min="${7+count}" max="${8+count}" hidden="1"/></cols>
    <sheetData>${row(1,formula('A1','"NET2PRJ   /   "&\'Структура\'!D2','NET2PRJ   /   '+model[3],4),32)}
    ${row(2,text('A2','Изменяйте даты и часы на листе «Структура». Для новых строк или другого периода загрузите книгу в NET2PRJ и скачайте Excel снова.'),24)}
    ${row(3,headings,23)}${row(4,labels,22)}${body}</sheetData>
    <mergeCells count="${merges.length}">${merges.map(m=>'<mergeCell ref="'+m+'"/>').join('')}</mergeCells>
    <conditionalFormatting sqref="G5:${last}${end}">${rules}</conditionalFormatting>
    <printOptions horizontalCentered="1" verticalCentered="1" gridLines="1"/>
    <pageMargins left="0.25" right="0.25" top="0.3" bottom="0.3" header="0.1" footer="0.1"/>
    <pageSetup paperSize="8" orientation="landscape" fitToWidth="1" fitToHeight="1"/></worksheet>`;
}
