import {fields,headers} from './excel.js';
import {showHours,annualRows} from './effort.js';
import {fromDay} from './plan.js';

const labels=['Код в структуре Проекта','Уровень контроля','Содержание работы','Тип отчетного документа','Исполнитель','ФИО Исполнителя','Категория персонала','Начало','Оконч.','Плановый','Выполненный','Номера отчетных документов','Начальник структурного звена, принимающий результаты работы'];
const x=[42,121,186,406,470,531,613,679,734,790,845,900,1016,1098];
const date=d=>fromDay(d).split('-').reverse().join('.');
const sum=(items,key)=>items.reduce((n,t)=>n+t[key],0);
const amount=n=>showHours(n).replace(/\s/g,' ');
export function planForm(S,year) {
  const project=S.projects.get(S.projectId);
  const jobs=annualRows(S.ptasks,year,S.cal);
  const groups=new Map(), people=new Map(), codes=new Map();
  const tree=new Map(S.tree.map(r=>[r.task.id,r]));
  const issues=[];
  for(const {t,value} of jobs) {
    const src=fields(t),code=tree.get(t.id).wbs;
    const category=src[headers[26]]||'Без категории';
    const raw=src[headers[29]];
    const fact=Number((raw||'0').replace(',','.'));
    const crossYear=t.start.slice(0,4)!==t.finish.slice(0,4);
    if(!Number.isFinite(fact)||fact<0||crossYear&&fact) issues.push(code+' · Проверьте факт за выбранный год');
    const actual=crossYear||!Number.isFinite(fact)||fact<0?0:Math.round(fact*100);
    const missing=[value==null?'плановые часы':'',!src[headers[26]]?'категория':'',!src[headers[27]]?'тип документа':''].filter(Boolean);
    if(missing.length) issues.push(code+' · Не указаны '+missing.join(', '));
    if(codes.has(code)) issues.push('Повтор '+code+' · '+codes.get(code)+' / '+t.name);
    codes.set(code,t.name);
    const cat=people.get(category)||{plan:0,fact:0};
    cat.plan+=value||0;cat.fact+=actual;people.set(category,cat);
    for(let a=t;a;a=S.byId.get(a.parent_id)) {
      const record=groups.get(a.id)||{plan:0,fact:0,missing:false};
      record.plan+=value||0;record.fact+=actual;record.missing||=value==null;
      groups.set(a.id,record);
    }
  }
  const total=sum([...people.values()],'plan'),actual=sum([...people.values()],'fact');
  const goal=JSON.parse(project.goals||'{}')[year];
  if(goal!=null&&total!==goal) issues.push('Отклонение от годовой цели · '+amount(total-goal)+' ч');
  const rows=[];
  for(const {task:t,wbs,depth} of S.tree) {
    const rec=groups.get(t.id);
    if(!rec)continue;
    const s=fields(t),e=S.an.eff.get(t.id);
    const isOrder=s[headers[2]]==='0_Заказ';
    const order=S.byId.get(t.parent_id);
    const parent=order&&S.byId.get(order.parent_id);
    const top=parent||order;
    const root=top&&fields(top)[headers[2]]==='0_Заказ'?top.name:'';
    const code=isOrder?t.name:root?root+wbs.slice(wbs.indexOf('.')):wbs;
    const columns=[code,e.summary&&!isOrder?'ГУ':'',isOrder?'':t.name,s[headers[27]]||'',s[headers[34]]||'',
      S.people.get(t.assignee_id)?.name||'',s[headers[26]]||'',date(e.start),date(e.finish),
      rec.missing&&!e.summary?'':rec.plan/100,rec.fact/100,t.result||'',s[headers[35]]||''];
    rows.push({columns,depth,summary:e.summary,isOrder});
  }
  if(rows.length) rows.push({columns:['ИТОГО','','','','','','','','',total/100,actual/100,'',''],total:true});
  return {title:'План проекта',name:project.name,year,stamp:S.today.split('-').reverse().join('.'),layout:labels.map(l=>[l]),rows,people,total,actual,goal,issues,
    jobs:jobs.length,missing:jobs.filter(r=>r.value==null).length,unassigned:jobs.filter(r=>!r.t.assignee_id).length};
}

const xml=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function text(cx,y,value,size=8,bold=false,align='middle',color='black'){
  return '<text x="'+cx+'" y="'+y+'" font-size="'+size+'" fill="'+color+'" text-anchor="'+align+'" font-weight="'+(bold?700:400)+'">'+xml(value)+'</text>';
}
function box(a,y,b,h,fill='white'){
  return '<rect x="'+a+'" y="'+y+'" width="'+(b-a)+'" height="'+h+'" stroke="#333" stroke-width=".5" fill="'+fill+'"/>';
}
function cell(value,a,b,y,h,fill,bold,align,measure,header=false){
  const width=b-a-5;
  let size=header?6.8:8.2,lines=[];
  const content=typeof value==='number'?amount(Math.round(value*100)):value;
  do {
    lines=[''];
    for(const word of String(content).split(/\s+/)) {
      let part=word;
      const fits=s=>measure(s)*size/15<=width;
      if(lines.at(-1)&&!fits(lines.at(-1)+' '+word)) lines.push('');
      while(part.length>1&&!fits(part)){
        let n=1;while(n<part.length&&fits(part.slice(0,n+1))) n++;
        lines[lines.length-1]+=part.slice(0,n);lines.push('');part=part.slice(n);
      }
      lines[lines.length-1]+=(lines.at(-1)?' ':'')+part;
    }
    if(lines.length*size*1.2<=h-1)break;
    size*=.9;
  }while(size>1);
  const tx=align==='start'?a+2:align==='end'?b-2:(a+b)/2;
  return box(a,y,b,h,fill)+lines.map((line,j)=>text(tx,y+h/2+(j-(lines.length-1)/2)*size*1.2+size*.32,line,size,bold,align,fill==='#ababab'?'white':'black')).join('');
}

export function planPages(plan,measure) {
  if(!plan.rows.length)return [];
  const {year,name,people,total,actual,stamp}=plan;
  const detail=k=>Array.from(people,([key,n])=>key+' = '+amount(n[k])).join('    ');
  const svg=(s,n)=>'<svg xmlns="http://www.w3.org/2000/svg" width="1191" height="842" viewBox="0 0 1191 842" font-family="Arial, sans-serif">'+s+text(595,818,n,7)+'</svg>';
  const sign=(role,y)=>text(922,y,role,12,true)+text(922,y+34,'_______________________    ______________________',11)+text(922,y+57,'«____» __________________ 20___ г.',10);
  const cover=text(350,224,'ПЛАН ПРОЕКТА',24,true)+text(350,260,name,Math.min(18,800/name.length),true)+text(350,292,'на '+year+' год',16)+
    text(50,476,'Число плановых н/часов по проекту = '+amount(total),13,true,'start')+text(50,499,detail('plan'),12,false,'start')+
    text(50,536,'Число фактических н/часов по проекту = '+amount(actual),13,true,'start')+text(50,559,detail('fact'),12,false,'start')+
    (plan.goal!=null&&plan.goal!==total?text(50,583,'Цель '+amount(plan.goal)+' ч     Отклонение '+amount(total-plan.goal)+' ч',12,true,'start'):'')+
    (plan.missing?text(50,610,'Без плановых часов · '+plan.missing,12,true,'start'):'')+
    sign('УТВЕРЖДАЮ',85)+sign('СОГЛАСОВАНО',269)+sign('СОГЛАСОВАНО',441)+sign('Руководитель проекта',622);
  const pages=[svg(cover,1)];
  let head=text(43,52,'Дата выдачи '+stamp+'     Период 01.01.'+year+' – 31.12.'+year+'     '+name,7,false,'start');
  for(let i=0;i<labels.length;i++){
    const sub=i>=7&&i<=10;
    if(i===7||i===9) head+=cell(i===7?'Плановое':'Объем на работу (н/час)',x[i],x[i+2],54,12,'#d7d7d7',true,'middle',measure,true);
    head+=cell(labels[i],x[i],x[i+1],sub?66:54,sub?34:46,'#d7d7d7',true,'middle',measure,true);
  }
  for(let i=0;i<plan.rows.length;i+=10){
    let content=head;
    plan.rows.slice(i,i+10).forEach((row,j)=>{
      const fill=row.total?'#f1f1f1':row.isOrder?'#ababab':row.summary?'#d7d7d7':'white';
      row.columns.forEach((value,k)=>{
        content+=cell(value,x[k],x[k+1],100+j*69.6,69.6,fill,row.summary||row.total,k===9||k===10?'end':[0,2,5,11].includes(k)?'start':'middle',measure);
      });
    });
    pages.push(svg(content,pages.length+1));
  }
  return pages;
}
