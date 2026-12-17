import { fromDay, STATUS, toDay } from './plan.js';
import { annualRows, showHours, totalHours } from './effort.js';
import { pointType } from './compare.js';

export const reportNames = {
  schedule:'Сетевой график', list:'Реестр работ', effort:'Трудоёмкость', points:'Контрольные точки'
};
const date = day => fromDay(day).split('-').reverse().join('.');
const kinds = { dt:'Директивная', kt:'Контрольная', other:'Веха' };

export function reportData(S, problemsOf, type, year, selected) {
  const project=S.projects.get(S.projectId);
  const effort=type==='effort', chart=type==='schedule', points=type==='points';
  const plan=effort ? new Map(annualRows(S.ptasks,year,S.cal).map(r=>[r.t.id,r])) : null;
  const rows=[];
  for (const {task:t,wbs,depth} of S.tree) {
    if (selected && !selected.has(t.id)) continue;
    const e=S.an.eff.get(t.id), labor=plan?.get(t.id);
    if (points && !t.milestone || effort && !labor) continue;
    const person=S.people.get(t.assignee_id)?.name||'';
    const status=e.summary?'Этап':STATUS[t.status];
    const problems=problemsOf(t).map(p=>p.text).join(' · ');
    const hrs=effort?labor.value:(!t.milestone && !e.summary && t.hours ? totalHours(t):undefined);
    const columns=[wbs,t.name];
    if (chart) columns.push(date(e.start),date(e.finish),e.progress+'%');
    else if (points) columns.push(kinds[pointType(t)],date(e.finish),person,status,problems);
    else if (effort) columns.push(person,labor.days,hrs==null?'':hrs/100,labor.locked?'Да':'Нет');
    else columns.push(date(e.start),date(e.finish),person,status,e.progress+'%',hrs==null?'':hrs/100,problems);
    rows.push({columns,depth,hrs,problems,person,status,milestone:t.milestone,...e});
  }
  if(points) rows.sort((a,b)=>a.finish-b.finish);
  const layout=chart ? [['Код',88],['Структура работ',410],['Начало',108],['Окончание',108],['Готово',76]] :
    effort ? [['Код',100],['Работа',594],['Исполнитель',240],['Раб. дней',120],['План, ч',140],['Закреплено',126]] :
    points ? [['Код',98],['Веха',420],['Тип',140],['Срок',112],['Исполнитель',180],['Статус',154],['Проблемы',216]] :
    [['Код',90],['Работа',312],['Начало',106],['Окончание',106],['Исполнитель',154],['Статус',145],['Готово',79],['Часы',94],['Проблемы',234]];
  const total=rows.reduce((sum,r)=>sum+(r.hrs||0),0);
  const target=JSON.parse(project.goals||'{}')[year];
  const goal=target==null?'не задана':showHours(target)+' ч';
  const info=effort ? [year+' год','План '+showHours(total)+' ч','Без часов '+rows.filter(r=>r.hrs==null).length,
    ...(!selected?['Цель '+goal]:[])] : ['Строк '+rows.length,'Вех '+rows.filter(r=>r.milestone).length,
    'С замечаниями '+rows.filter(r=>r.problems&&!r.summary).length];
  if(selected) info.push('По отбору');
  return {title:reportNames[type],name:project.name,chart,layout,rows,info:info.join('    ·    '),stamp:date(toDay(S.today))};
}

// CSV для русской локали Excel. Текст из книги не должен исполняться как формула.
export function reportCsv({layout,rows,chart}) {
  const quote=v=>{
    if(typeof v==='number') return String(v).replace('.',',');
    const s=String(v??'');
    return '"'+(/^\s*[=+\-@]|^[\t\r\n]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
  };
  const heads=layout.map(c=>c[0]);
  if(chart) heads.push('Исполнитель','Статус','Проблемы');
  const values=rows.map(r=>chart?[...r.columns,r.person,r.status,r.problems]:r.columns);
  return '\uFEFF'+[heads,...values].map(r=>r.map(quote).join(';')).join('\r\n')+'\r\n';
}

const ink='#17364d', blue='#377dc1', sea='#007867', red='#bd3c32', muted='#49657a';
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const rect=(x,y,w,h,c)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+c+'"/>';
const text=(x,y,s,size=15,c=ink,bold=false,anchor='start')=>
  '<text x="'+x+'" y="'+y+'" font-size="'+size+'" fill="'+c+'" font-weight="'+(bold?700:400)+'" text-anchor="'+anchor+'">'+escape(s)+'</text>';

function wrap(value,width,measure) {
  let line='';
  const lines=[];
  for (let word of String(value).trim().split(/\s+/)) {
    if(line && measure(line+' '+word)>width) { lines.push(line); line=''; }
    while(measure(word)>width && word.length>1) {
      let n=1;
      while(n<word.length && measure(word.slice(0,n+1))<=width) n++;
      lines.push(word.slice(0,n));
      word=word.slice(n);
    }
    line+=(line?' ':'')+word;
  }
  return [...lines,line];
}

function timeScale(rows,x,width) {
  const first=new Date(Math.min(...rows.map(r=>r.start))*86400000);
  const last=new Date(Math.max(...rows.map(r=>r.finish))*86400000);
  const y=first.getUTCFullYear(),lastY=last.getUTCFullYear();
  const start=Date.UTC(y,0,1)/86400000,end=Date.UTC(lastY+1,0,1)/86400000;
  const pos=d=>x+(d-start)/(end-start)*width;
  const ticks=[];
  const months=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];
  const step=lastY===y?1:lastY-y<=2?3:Math.ceil((lastY-y+1)/8)*12;
  for (let m=0;m<(lastY-y+1)*12;m+=step) {
    const year=y+Math.floor(m/12);
    const label=step===1?months[m]:step===3?(m%12/3+1)+' кв. '+String(year).slice(-2):String(year);
    ticks.push({x:pos(Date.UTC(y,m,1)/86400000),label});
  }
  const header=ticks.map((t,i)=>text((t.x+(ticks[i+1]?.x??x+width))/2,117,t.label,13,'white',true,'middle')).join('');
  const draw=(r,cy,h)=>{
    const a=pos(r.start),b=pos(r.finish+1),w=Math.max(b-a,2);
    const grid=ticks.map(t=>rect(t.x,cy-h/2,1,h,'#d7e4eb')).join('');
    const color=r.problems?red:r.progress===100?sea:r.summary?ink:blue;
    if(r.milestone) return grid+'<path d="M'+Math.min(x+width-7,Math.max(x+7,a))+' '+(cy-7)+'l7 7 -7 7 -7 -7Z" fill="'+color+'"/>';
    const bar=r.summary?6:12;
    return grid+rect(a,cy-bar/2,w,bar,color)+(r.progress>0 && r.progress<100?rect(a,cy-bar/2,w*r.progress/100,bar,sea):'');
  };
  return {header,draw};
}

export const PAGE_WIDTH=1400, PAGE_HEIGHT=940;
export function renderPages(report,measure) {
  const {layout,rows,chart,name,title,info,stamp}=report;
  if(!rows.length) return [];
  let edge=40;
  const cols=layout.map(([label,w])=>{const x=edge;edge+=w;return {x,w,label};});
  const scale=chart?timeScale(rows,edge,1360-edge):null;
  const pages=[];
  let y=130,body='';
  for (const r of rows) {
    const indent=chart?Math.min(45,r.depth*10):0;
    const lines=r.columns.map((v,i)=>wrap(typeof v==='number'?String(v).replace('.',','):v||'—',
      cols[i].w-16-(i===1?indent:0),measure));
    const n=Math.max(...lines.map(l=>l.length));
    for(let offset=0;offset<n;offset+=38) {
      const height=Math.max(34,Math.min(38,n-offset)*18+12);
      if(y+height>878) {pages.push(body);body='';y=130;}
      if(r.summary) body+=rect(40,y,1320,height,'#e7f0f6');
      if(r.problems) body+=rect(40,y,4,height,red);
      lines.forEach((list,i)=>{
        const x=cols[i].x+8+(i===1?indent:0);
        const part=list.slice(offset,offset+38);
        if(offset && !i) part.push('прод.');
        part.forEach((line,j)=>{body+=text(x,y+(height-part.length*18)/2+14+18*j,line,15,
          !i?muted:cols[i].label==='Проблемы'&&r.problems?red:ink,r.summary);});
      });
      if(chart) body+=scale.draw(r,y+height/2,height);
      y+=height;
      body+=rect(40,y-1,1320,1,'#dce5ec');
    }
  }
  pages.push(body);
  const head=rect(0,0,PAGE_WIDTH,PAGE_HEIGHT,'white')+rect(40,30,6,47,sea)+text(60,51,title,25,ink,true)+
    text(60,77,info,16,muted)+text(1360,51,wrap(name,552,measure)[0],19,ink,true,'end')+
    text(1360,77,'На '+stamp,15,muted,false,'end')+rect(40,94,1320,36,ink)+
    cols.map(c=>text(c.x+8,117,c.label,15,'white',true)).join('')+(scale?.header||'');
  const foot=rect(40,891,1320,1,'#d2dfe8')+text(40,916,'NET2PRJ',15,muted,true)+
    (chart?[[blue,'План'],[sea,'Выполнено'],[red,'Замечание'],[ink,'Этап']].map(([c,s],i)=>
      rect(210+i*160,906,18,8,c)+text(237+i*160,916,s,14,muted)).join(''):'');
  return pages.map((content,i)=>'<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="940" viewBox="0 0 1400 940" font-family="Arial, sans-serif">'+
    head+content+foot+text(1360,916,'Лист '+(i+1)+' из '+pages.length,15,muted,false,'end')+'</svg>');
}
