import * as M from './system.js';
import * as P from './plan.js';
import {pointType,trace} from './compare.js';
import {fitPercent} from './display.js';

export function tools({S,esc,fmt,store,api,toast,setState,switchView,openTaskDialog,openProjectDialog,chart}) {
  const $ = s=>document.querySelector(s);
  const dlg=$('#wizard');
  const btn=(act,text,cls='')=>`<button type="button" class="${cls}" data-op="${act}">${text}</button>`;
  const options=(pairs,v)=>pairs.map(([k,n])=>`<option value="${esc(k)}" ${String(k)===String(v)?'selected':''}>${esc(n)}</option>`).join('');
  const types=list=>list.map(x=>[x,x]);
  const count=d=>d.blocks.reduce((n,b)=>n+b.items.reduce((m,i)=>m+(+i.qty||0),0),0);
  const save=(data,name)=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    a.download=name.replace(/[^а-яёa-z0-9._ -]/gi,'_')+'.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  };
  let busy=false;
  async function create(data,demo=false) {
    if(busy) return;
    busy=true;
    try {
      const st=await api('POST',demo?'/api/demo':'/api/project-file',data);
      mode='graph';
      S.projectId=st.created;
      S.scroll={};
      S.checkFilter=S.checkSearch='';
      S.filter={person:'',status:'',problems:false,q:''};
      S.view=demo||data.tasks.some(t=>t.source)?'annual':'network';
      store.set('view',S.view);
      setState(st);
      dlg.close();
      toast('Создан проект «'+S.projects.get(S.projectId).name+'»');
    } finally {busy=false;}
  }
  dlg.oncancel=e=>{if(busy)e.preventDefault();};
  function wizard() {
    let {d,step}=store.get('systemDraft',{d:M.newSystem(),step:0});
    const names=['Стойка и блоки','Комплектация','Соединения','План работ'];
    const persist=()=>store.set('systemDraft',{d,step});
    let fields=[];
    function field(obj,key,label,config={}) {
      const {select,type='text',max=100,placeholder=''}=config;
      const i=fields.push({obj,key})-1;
      const attrs=`data-field="${i}" aria-label="${esc(label)}"`;
      const control=select ? `<select ${attrs}>${options(select,obj[key])}</select>` :
        `<input ${attrs} type="${type}" value="${esc(obj[key])}" placeholder="${esc(placeholder)}" maxlength="${max}" min="1" max="${max}" />`;
      return `<label>${esc(label)}${control}</label>`;
    }
    const num=(o,k,l,max=365)=>field(o,k,l,{type:'number',max});
    const sel=(o,k,l,select)=>field(o,k,l,{select});
    function first() {
      return `<div class="wizline">${field(d,'name','Название проекта',{placeholder:'Например, измерительный комплекс'})}
        ${field(d,'code','Шифр',{max:40})}${field(d,'start','Начало',{type:'date'})}</div>
        <div class="wizline">${field(d,'rack','Обозначение стойки')}${btn('block','+ Блок')}</div>
        <div class="rack">${d.blocks.map((b,i)=>`<div class="wizline"><b>${String(i+1).padStart(2,'0')}</b>
          ${field(b,'name','Блок')}${sel(b,'owner','Ответственный',[['','Назначить позже'],...S.data.people.map(p=>[p.id,p.name])])}
          ${btn('dropBlock:'+i,'Убрать')}</div>`).join('')}</div>
        <div class="wizline">${btn('example','Заполнить примером стойки') }${btn('blank','Начать заново')}</div>`;
    }
    const qty=o=>num(o,'qty','Кол-во',9999)+num(o,'days','Раб. дней');
    function items() {
      return d.blocks.map((b,i)=>`<article><h3>${esc(b.name)} ${btn('item:'+i,'+ Позиция')}</h3>
        ${b.items.map((t,j)=>`<div class="wizline item">${sel(t,'type','Тип',types(M.parts))}
          ${field(t,'name','Обозначение / модель') }${field(t,'revision','Ревизия',{max:60})}${qty(t)}
          ${btn('dropItem:'+i+':'+j,'Убрать')}</div>`).join('') || '<p>Пустой блок можно оставить для последующей детализации.</p>'}</article>`).join('');
    }
    function wires() {
      const ends=M.endpoints(d);
      return `<div class="wizline">${btn('wire','+ Соединение','primary')}<span>Выбирайте блоки или отдельные позиции внутри блока.</span></div>
        ${d.wires.map((w,i)=>`<article>
          <div class="wizline">${field(w,'name','Маркировка') }${sel(w,'type','Назначение',types(M.cables))}${qty(w)}${btn('dropWire:'+i,'Убрать')}</div>
          <div class="wizline">${sel(w,'from','Откуда',ends)}${field(w,'a','Разъём А',{placeholder:'X1'})}
          ${sel(w,'to','Куда',ends)}${field(w,'b','Разъём Б',{placeholder:'X2'})}</div></article>`).join('')}`;
    }
    function preview() {
      try {
        const f=M.buildSystem(d,S.cal,S.data.people);
        const plan=P.analyze(f.tasks,f.links,f.people,{today:S.today,cal:S.cal});
        const jobs=f.tasks.filter(t=>!plan.eff.get(t.id).summary);
        const isolated=d.blocks.filter(b=>!d.wires.some(w=>{
          const ids=[b.id,...b.items.map(t=>t.id)];
          return ids.includes(+w.from)!==ids.includes(+w.to);
        }));
        const missing=d.wires.filter(w=>!w.a.trim()||!w.b.trim()).length;
        return `<div class="wsummary"><b>${esc(d.name)}</b> · ${count(d)} шт. комплектующих · ${d.wires.length} линий
          <p>${jobs.length} работ и вех · ${f.links.length} зависимостей · сдача <b>${f.tasks.at(-1).finish.split('-').reverse().join('.')}</b></p>
          ${isolated.length?`<p>Без внешних соединений: ${isolated.map(b=>esc(b.name)).join(', ')}</p>`:''}
          ${missing?`<p>Уточните разъёмы у линий: ${missing}</p>`:''}
          ${plan.overload.length?'<p>Есть пересечения у исполнителей. Проверьте раздел «Загрузка».</p>':''}</div>
          <table class="grid"><thead><tr><th>Работа</th><th>Начало</th><th>Конец</th><th>После работ №</th></tr></thead><tbody>
          ${jobs.map(t=>`<tr><td>${t.id}. ${esc(t.name)}</td><td>${fmt(t.start)}</td><td>${fmt(t.finish)}</td>
            <td>${f.links.filter(l=>l.to_id===t.id).map(l=>l.from_id).join(', ')||'—'}</td></tr>`).join('')}</tbody></table>`;
      } catch(e) {return esc(e.message);}
    }
    function plan() {
      return `<div class="wizline">${['Согласование','Сборка блока','Проверка блока','Монтаж стойки','Испытания'].map((l,i)=>num(d.days,['design','build','test','integration','acceptance'][i],l)).join('')}</div>
        <div id="preview">${preview()}</div>`;
    }
    function draw(keep=false) {
      const pos=keep?$('#wizard .wizbody')?.scrollTop:0;
      fields=[];
      dlg.innerHTML=`<div class="wizhead"><strong>Новый комплекс</strong>${btn('close','Закрыть')}</div>
        <div class="wizsteps">${names.map((n,i)=>btn('step:'+i,(i+1)+' · '+n,step===i?'primary':'')).join('')}</div>
        <div class="wizbody"><h2>${['Из каких блоков состоит стойка?','Что входит в каждый блок?','Какие узлы соединены кабелями?','Сколько рабочих дней займут этапы?'][step]}</h2>
        <p>${['Задайте имена блоков. Для четвёртого нажмите «+ Блок».','Для готовых модулей укажите срок комплектования, для плат — срок подготовки всей партии.','Соединения описывают монтаж. Зависимости работ мастер построит отдельно.','Это начальные оценки. Работы разных блоков планируются параллельно. Проверьте праздники в настройках календаря. После создания сроки и связи можно менять в карточках работ.'][step]}</p>
        ${[first,items,wires,plan][step]()}</div>
        <div class="wizfoot">${step?btn('back','Назад'):''}<span id="wizmsg" role="status">Черновик сохраняется на этом устройстве</span>
        ${step===3?btn('save','Скачать план')+btn('finish','Создать проект','primary'):btn('next','Далее →','primary')}</div>`;
      $('#wizard .wizbody').scrollTop=pos||0;
    }
    function change(e) {
      const f=fields[e.target.dataset.field];
      if(!f) return;
      f.obj[f.key]=e.target.type==='number'?Number(e.target.value):e.target.value;
      persist();
      $('#wizmsg').textContent='Черновик сохранён';
      if(step===3) $('#preview').innerHTML=preview();
    }
    dlg.oninput=dlg.onchange=change;
    dlg.onclick=async e=>{
      const op=e.target.closest('[data-op]')?.dataset.op;
      if(!op||busy) return;
      const [action,i,j]=op.split(':');
      const b=d.blocks[i];
      try {
        switch(action) {
          case 'close': return dlg.close();
          case 'example': case 'blank':
            if((d.name||d.wires.length||count(d)||d.blocks.length!==3||d.blocks.some((b,i)=>b.name!=='Блок '+(i+1)||b.owner)) && !confirm('Заменить текущий черновик?')) return;
            d=action==='example'?M.example():M.newSystem(); break;
          case 'block': M.addBlock(d);break;
          case 'item': M.addItem(d,b);break;
          case 'wire': M.addWire(d,d.blocks[0].id,d.blocks[1]?.id??0);break;
          case 'dropBlock': case 'dropItem': {
            const ids=action==='dropBlock'?[b.id,...b.items.map(t=>t.id)]:[b.items[j].id];
            const rest=d.wires.filter(w=>!ids.includes(+w.from)&&!ids.includes(+w.to));
            if((rest.length<d.wires.length || (action==='dropBlock' && b.items.length)) && !confirm('Убрать позицию вместе с составом и связанными кабелями?')) return;
            d.wires=rest;
            if(action==='dropBlock') d.blocks.splice(+i,1);
            else b.items.splice(+j,1);
            break;
          }
          case 'dropWire': d.wires.splice(+i,1);break;
          case 'back': step--;break;
          case 'next': case 'step': {
            const target=action==='next'?step+1:+i;
            if(target>step) M.validate(d,target-1);
            step=target;break;
          }
          case 'save': return save(M.buildSystem(d,S.cal,S.data.people),d.name+'.net2prj');
          case 'finish':
            $('#wizmsg').textContent='Создаю проект…';
            await create(M.buildSystem(d,S.cal,S.data.people));
            store.set('systemDraft',null);
            return;
        }
        persist();
        draw(!['next','step','back'].includes(action));
        if(action==='wire'||action==='block') $('#wizard .wizbody').scrollTop=$('#wizard .wizbody').scrollHeight;
      } catch(err) {$('#wizmsg').textContent=err.message;}
    };
    draw();
    dlg.showModal();
  }


  function checkpoints() {
    const directives=S.ptasks.filter(t=>pointType(t)==='dt').sort((a,b)=>a.finish.localeCompare(b.finish));
    const controls=S.ptasks.filter(t=>pointType(t)==='kt');
    const paired=new Set();
    const node=t=>`<button data-node="${t.id}"><b>${fmt(t.finish)}</b> ${esc(t.name)}<small>${P.STATUS[t.status]} · ${t.progress}%</small></button>`;
    const rows=directives.map(d=>{
      const code=d.name.split(/\s/)[0];
      const group=controls.filter(k=>S.byId.get(k.parent_id)?.name.trim()===code);
      group.forEach(t=>paired.add(t));
      const days=group.length ? P.toDay(d.finish)-Math.max(...group.map(k=>P.toDay(k.finish))) : null;
      return `<div class="pairline"><div>${group.map(node).join('')||'Без КТ'}</div>
        <span class="${days<0?'hot':''}">${days==null?'—':days+' дн.'}</span>${node(d)}</div>`;
    }).join('');
    return `<p>КТ сгруппированы по коду ДТ в названии родительской группы. Интервал от последней КТ до ДТ показан в календарных днях. Отрицательный интервал означает выход за срок.</p>
      <div class="pointList"><div class="pairline"><b>Контрольные точки</b><b>Интервал</b><b>Директивная точка</b></div>${rows}
      ${controls.filter(t=>!paired.has(t)).map(t=>`<div class="pairline">${node(t)}<span>—</span>Без ДТ</div>`).join('')}</div>`;
  }

  function graph(tasks,links) {
    const touched=new Set(links.flatMap(l=>[l.from_id,l.to_id]));
    const jobs=tasks.filter(t=>touched.has(t.id));
    const loose=tasks.filter(t=>!S.an.eff.get(t.id).summary&&!touched.has(t.id));
    const independent=loose.length?`<details class="independent" ${!jobs.length?'open':''}>
      <summary>Без связей · ${loose.length}. Выберите работу, чтобы задать предшественников.</summary>
      <div>${loose.map(t=>`<button data-node="${t.id}"><small>${fmt(t.start)} – ${fmt(t.finish)} · ${esc(S.byId.get(t.parent_id)?.name)}</small>${esc(t.name)}</button>`).join('')}</div></details>`:'';
    if(!jobs.length) return independent||'<div class="blank">Добавьте первую задачу или создайте комплекс.</div>';
    const columns=M.layers(jobs,links);
    const pos=new Map(), gap=238, height=116, width=190;
    const h=Math.max(...columns.map(c=>c.length))*height+36;
    const w=columns.length*gap;
    columns.forEach((col,i)=>col.forEach((t,j)=>pos.set(t.id,{x:16+i*gap,y:(h-col.length*height)/2+j*height+12})));
    const paths=links.map(l=>{
      const a=pos.get(l.from_id), b=pos.get(l.to_id);
      const x=a.x+width,y=a.y+45,z=b.y+45;
      const path=b.x-a.x>gap ? `M${x} ${y} H${x+15} V9 H${b.x-15} V${z} H${b.x-3}` :
        `M${x} ${y} C${x+33} ${y} ${b.x-33} ${z} ${b.x-3} ${z}`;
      return `<path data-from="${l.from_id}" data-to="${l.to_id}" class="${S.an.linkIssues.has(l.id)?'bad':''}" d="${path}" marker-end="url(#arrow)"><title>${esc(S.byId.get(l.from_id).name)} → ${esc(S.byId.get(l.to_id).name)}</title></path>`;
    }).join('');
    return `<div class="net-scroll"><div class="netmap" style="width:${w}px;height:${h}px">
      <svg width="${w}" height="${h}"><defs><marker id="arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><polygon points="0,0 6,3 0,6" fill="#6c8cb8"/></marker></defs>${paths}</svg>
      ${jobs.map(t=>{
        const {x,y}=pos.get(t.id),eff=S.an.eff.get(t.id);
        const info=[M.cables.includes(t.kind)?t.kind:t.assembly||t.kind||S.byId.get(t.parent_id)?.name,t.milestone?'Веха':S.people.get(t.assignee_id)?.name].filter(Boolean).join(' · ');
        return `<button data-node="${t.id}" class="netnode ${eff.progress===100?'ready':S.an.overdue.has(t.id)?'late':t.milestone?'milestone':''}" style="top:${y}px;left:${x}px" title="${esc(t.name+' · '+info)}">
          <small>${esc(info||'Работа')}</small><b>${esc(t.name)}</b><span>${fmt(eff.start)} – ${fmt(eff.finish)} <strong>${eff.progress}%</strong></span></button>`;
      }).join('')}</div></div>${independent}`;
  }
  function list(wires) {
    const node=id=>{
      const t=S.byId.get(id);
      const parent=S.byId.get(t?.parent_id);
      return t?esc((parent?.kind==='Блок'?parent.name+' / ':'')+t.name):'<span class="hot">Не указан</span>';
    };
    const rows=S.tree.filter(({task:t})=>t.kind && M.cables.includes(t.kind)===wires);
    const heads=wires?['Кабель','Тип','Откуда','Разъём А','Куда','Разъём Б','Кол-во']:['Позиция','Тип','Ревизия','Кол-во','Состав'];
    return `<section class="matrix"><table><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>
      ${rows.map(({task:t,depth})=>`<tr><td style="padding-left:${12+(wires?0:depth*16)}px">${btn('edit:'+t.id,esc(t.name),'jump')}</td><td>${esc(t.kind)}</td>
        ${wires?`<td>${node(t.end_a)}</td><td>${esc(t.port_a)||'—'}</td><td>${node(t.end_b)}</td><td>${esc(t.port_b)||'—'}</td><td>${t.quantity}</td>`:
        `<td>${esc(t.revision)||'—'}</td><td>${t.quantity}</td><td>${btn('child:'+t.id,'+ Вложить')}</td>`}</tr>`).join('')}
      </tbody></table>${rows.length?'':'<p class="blank">Пока нет позиций. Добавьте их вручную или через мастер нового комплекса.</p>'}</section>`;
  }

  // Сводим разъёмы внутренних модулей к блоку для общей схемы стойки.
  function physical() {
    const units=S.ptasks.filter(t=>['Стойка','Блок'].includes(t.kind));
    if(!units.length) return '<div class="blank">Сначала добавьте стойку и блоки в состав.</div>';
    const unit=id=>{
      let t=S.byId.get(id);
      while(t && !units.includes(t)) t=S.byId.get(t.parent_id);
      return t;
    };
    const rows=S.ptasks.filter(t=>M.cables.includes(t.kind)).sort((a,b)=>a.name.localeCompare(b.name,'ru',{numeric:true}));
    const colors=['#236ad7','#0a8675','#d05a20','#8255c7','#52667d'];
    const y=t=>units.indexOf(t)*98+51;
    const w=390+rows.length*40;
    const h=units.length*98+12;
    const pins=new Map(units.map(t=>[t,[]]));
    for(const t of rows) for(const key of ['end_a','end_b']) pins.get(unit(t[key]))?.push([t,key]);
    function pin(t,key) {
      const parent=unit(t[key]), list=pins.get(parent);
      const n=list.findIndex(([c,k])=>c===t && k===key);
      return y(parent)-32+64*(n+1)/(list.length+1);
    }
    const labels=[];
    const paths=rows.map((t,i)=>{
      if(!unit(t.end_a)||!unit(t.end_b)) return '';
      const a=pin(t,'end_a'), b=pin(t,'end_b'),x=285+i*40, color=colors[M.cables.indexOf(t.kind)];
      labels.push(`<g data-op="edit:${t.id}" stroke="${color}">
        <rect x="${x-13}" y="${(a+b)/2-10}" width="26" height="20" rx="5" fill="white"/>
        <text x="${x}" y="${(a+b)/2+4}" text-anchor="middle" stroke="none" fill="${color}">${i+1}</text></g>`);
      return `<g data-op="edit:${t.id}" stroke="${color}"><title>${esc([t.name,t.kind,t.port_a,t.port_b].join(' · '))}</title>
        <path d="M248 ${a} H${x} V${b} H248" fill="none" stroke-width="2.5"/>
        <circle cx="248" cy="${a}" r="3" fill="${color}"/><circle cx="248" cy="${b}" r="3" fill="${color}"/>
        </g>`;
    }).join('');
    return `<div class="physical"><section class="rackView"><div class="rackMap" style="width:${w}px;height:${h}px;position:relative">
      <svg width="${w}" height="${h}">${paths}${labels.join('')}</svg>
      ${units.map(t=>`<button class="unit" style="top:${y(t)-38}px" data-op="edit:${t.id}"><small>${t.kind} · Подключения: ${pins.get(t).length}</small><b>${esc(t.name)}</b></button>`).join('')}</div></section>
      <section><h2>Линии связи</h2>${rows.map((t,i)=>`<button class="wirekey" data-op="edit:${t.id}" style="border-left-color:${colors[M.cables.indexOf(t.kind)]}">
        <b>${i+1} · ${esc(t.name)} · ${esc(t.kind)}</b><small>${esc(S.byId.get(t.end_a)?.name||'Не указан')} ${esc(t.port_a)} ↔ ${esc(S.byId.get(t.end_b)?.name||'Не указан')} ${esc(t.port_b)}</small></button>`).join('')||'<p class="blank">Добавьте кабель</p>'}</section></div>`;
  }

  let mode='graph',activeId;
  function network(main) {
    if(!S.projectId) return home(main);
    const points=S.ptasks.some(t=>pointType(t)==='dt');
    if(activeId!==S.projectId) {
      mode=points&&!S.plinks.length?'points':'graph';
      activeId=S.projectId;
    }
    if(mode==='points'&&!points) mode='graph';
    const container=$('.net-scroll,.rackView');
    const offset=[container?.scrollLeft||0,container?.scrollTop||0];
    main.innerHTML=`<div class="dash netview"><div class="toolbar">
      ${[...(points?[['points','КТ и ДТ']]:[]),['graph','Связи работ'],['physical','Схема стойки'],['parts','Состав стойки'],['wires','Кабельный журнал']].map(([k,n])=>btn(k,n,k===mode?'primary':'')).join('')}
      <span class="spacer"></span>${['points','graph'].includes(mode)?'':btn('add',mode!=='parts'?'+ Кабель':'+ Позиция')}
      </div>
      ${mode==='points'?checkpoints():mode==='graph'?`<p class="muted">Стрелка ведёт к следующей работе. Наведите на карточку, чтобы выделить цепочку. Нажмите для правки сроков и предшественников.</p>
      ${graph(S.ptasks,S.plinks)}`:mode==='physical'?physical():list(mode==='wires')}</div>`;
    const root=$('.netview');
    // Схема — картинка: карточки и подписи масштабируются вместе.
    const picture=$('.netmap,.rackMap'), box=picture?.parentElement;
    if(picture) {
      picture.style.zoom=chart.use(mode==='graph'?'network':'rack',()=>fitPercent(
        [box.clientWidth-(mode==='graph'?4:24),parseFloat(picture.style.width)],
        [Math.max(200,(mode==='graph'?box.clientHeight:root.getBoundingClientRect().bottom-box.getBoundingClientRect().top)-24),parseFloat(picture.style.height)]));
      box.scrollTo(...offset);
    } else chart.use();
    if($('.netmap')) {
      const net=$('.netmap');
      function highlight(id) {
        const before=trace(S.plinks,+id,true),after=trace(S.plinks,+id);
        for(const p of net.querySelectorAll('path')) p.classList.toggle('focus',before.has(+p.dataset.from)&&(before.has(+p.dataset.to)||p.dataset.to===id)||after.has(+p.dataset.to)&&(after.has(+p.dataset.from)||p.dataset.from===id));
        for(const n of net.querySelectorAll('[data-node]')) n.classList.toggle('dim',id!=null && n.dataset.node!==id&&!before.has(+n.dataset.node)&&!after.has(+n.dataset.node));
      }
      net.onmouseover=net.onfocusin=e=>highlight(e.target.closest('[data-node]')?.dataset.node);
      net.onmouseleave=net.onfocusout=()=>highlight(null);
    }
    root.onclick=e=>{
      const b=e.target.closest('[data-node],[data-op]');
      if(!b) return;
      if(b.dataset.node) return openTaskDialog(+b.dataset.node);
      const [op,n]=b.dataset.op.split(':');
      if(op==='edit') return openTaskDialog(+n);
      if(op==='child') return openTaskDialog(null,{parent_id:+n,kind:S.byId.get(+n).kind==='Стойка'?'Блок':M.parts[0]});
      if(op==='add') return openTaskDialog(null,{kind:mode!=='parts'?M.cables[0]:M.parts[0]});
      if(op==='save') return exportCurrent();
      if(['points','graph','parts','wires','physical'].includes(op)) mode=op;
      network(main);
    };
  }
  async function exportCurrent() {
    const p=S.projects.get(S.projectId);
    if(p) try { save(await api('GET','/api/project-file/'+p.id),p.name+'.net2prj'); }
    catch(e){ toast(e.message,'error'); }
  }
  function home(main) {
    main.innerHTML=`<div class="page dash"><section class="welcome"><h1>Годовой сетевой график</h1>
      <p>Выберите выгрузку Ганта с листом «Структура». Проверьте работы, контрольные точки и связи перед сохранением.</p>
      <div class="drop">${btn('excel','Выбрать Excel','primary')} или перетащите сюда .xlsm или .xlsx</div>
      ${btn('template','Скачать шаблон Excel')} ${btn('demo','Загрузить учебный DDS')} ${btn('wizard','Создать комплекс')} ${btn('empty','Пустой проект')} ${btn('open','Открыть файл')}</section></div>`;
    $('.drop').ondragover=e=>e.preventDefault();
    $('.drop').ondrop=e=>{e.preventDefault(); actions.excel(e.dataTransfer.files[0]);};
    $('.welcome').onclick=e=>actions[e.target.dataset.op]?.();
  }
  const actions={
    wizard, empty:()=>openProjectDialog(true), open:()=>$('#projectFile').click(),
    demo:async()=>{
      if(S.data.projects.some(p=>p.code==='DDS')&&!confirm('DDS уже есть. Загрузить ещё один учебный проект?')) return;
      mode='graph';
      try {await create(undefined,true);} catch(e){toast(e.message,'error');}
    }, save:exportCurrent
  };
  $('#projectFile').onchange=async e=>{
    const f=e.target.files[0];
    e.target.value='';
    if(!f) return;
    try {
      if(f.size>64*1024*1024) throw Error('Размер файла превышает 64 МБ');
      const data=JSON.parse(await f.text());
      if(data?.app!=='NET2PRJ-project'||!Array.isArray(data.tasks)) throw Error('Нужен файл отдельного проекта .net2prj.json');
      if(!confirm(`Добавить «${data.project.name}» как новый проект? Работ и этапов: ${data.tasks.length}. Другие проекты останутся без изменений.`)) return;
      mode='graph';
      await create(data);
    } catch(err) {toast('Не удалось открыть проект. '+err.message,'error');}
  };
  $('#projectTools').onclick=e=>{
    const op=e.target.closest('button')?.dataset.op;
    if (op) { $('#extras').open=false; actions[op]?.(); }
  };
  document.addEventListener('click',e=>{if(!e.target.closest('#extras')) $('#extras').open=false;});
  return {network,home,wizard,actions};
}
