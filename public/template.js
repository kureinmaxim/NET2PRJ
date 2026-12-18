import {headers,parseSchedule} from './excel.js';
import {toDay,fromDay} from './plan.js';

// Пример строится независимо от открытого проекта и его календаря.
export function trainingPlan(){
  const rows=[headers], links=[];
  const start='2027-01-11', finish='2027-12-27';
  function add(id,level,type,name,a=start,b=finish,extra={}){
    rows.push(Object.assign([id,level,type,name],{8:a,9:b,...extra}));
  }
  add('sample',0,'0_Модель','Учебная сеть 2027');
  add('order',1,'0_Заказ','10001');
  const stages=['Подготовка','Разработка','Сборка','Проверка','Передача'];
  const jobs=['Собрать требования','Уточнить объём','Составить перечень','Подготовить материалы',
    'Провести работы','Проверить результат','Внести изменения','Передать отчёт'];
  const day=n=>fromDay(toDay(start)+n*7);
  let total=0;
  for(let i=0;i<40;i++){
    const stage=Math.floor(i/8), k=i%8;
    if(i===0||i===8) add('group-'+i,2,'0_ГУ',i?'Основной цикл':'Подготовка',day(i),fromDay(toDay(day(i?39:7))+4));
    const id='job-'+(i+1), h=16+4*(i%6), person=i%4+1;
    total+=h;
    add(id,3,'0_Работа',stages[stage]+' · '+jobs[k],day(i),fromDay(toDay(day(i))+4),
      {4:'Координатор',5:'Специалист '+person,26:person===4?'Раб':'ИТР',27:k===7?'Отчёт':'Протокол',
       28:h,34:'S0'+person,35:'Руководитель группы'});
    if(i) links.push(['job-'+i,id,'FS',0]);
  }
  add('road',1,'5_Дорожная карта','Дорожная карта');
  for(const kind of ['ДТ','КТ']){
    const dt=kind==='ДТ';
    add(kind,2,'5_Раздел '+kind,dt?'Директивные точки':'Контрольные точки');
    add(kind+'-phase',3,dt?'5_Группа ДТ':'5_Этап КТ','Годовой цикл');
    for(let m=1;m<=12;m++){
      const number=String(m).padStart(2,'0'), id=kind+'1.'+number;
      let n=toDay('2027-'+number+(dt?'-27':'-22'));
      while([0,6].includes(new Date(n*86400000).getUTCDay())) n--;
      const date=fromDay(n);
      if(!dt) add('review-'+m,4,'5_Группа КТ','ДТ1.'+number,date,date);
      add(id,dt?4:5,'5_Веха '+kind,id+(dt?' Сдача':' Проверка'),date,date,{24:1});
      if(!dt) links.push([id,'ДТ1.'+number,'FS',0]);
    }
  }
  const {file}=parseSchedule(rows,links);
  file.project.goals=JSON.stringify({2027:total*100});
  return file;
}
