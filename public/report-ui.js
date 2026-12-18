import {reportNames,reportData,reportCsv,renderPages} from './reports.js';
import {planForm,planPages} from './plan-form.js';
import {showHours} from './effort.js';

function download(blob,name) {
  const a=document.createElement('a');
  a.download=name.replace(/[\\/:*?"<>|]/g,'_');
  a.href=URL.createObjectURL(blob);
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
async function png(pages){
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d');
  let y=0;
  for(const svg of pages){
    const image=new Image();
    image.src=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
    try{
      await image.decode();
      if(!y){
        canvas.width=image.width*2;
        canvas.height=image.height*2*pages.length;
        ctx.fillStyle='white';
        ctx.fillRect(0,0,canvas.width,canvas.height);
      }
      ctx.drawImage(image,0,y,canvas.width,image.height*2);
      y+=image.height*2;
    } finally {URL.revokeObjectURL(image.src);}
  }
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Не удалось сохранить изображение'))));
}

export function setupExport({S,problemsOf,actions}) {
  const $=id=>document.getElementById(id);
  const dialog=$('exportDialog'), type=$('reportType'), year=$('reportYear'), visible=$('reportVisible');
  const preview=dialog.querySelector('.exportPreview'), note=$('reportNote');
  const measureCtx=document.createElement('canvas').getContext('2d');
  measureCtx.font='bold 15px Arial';
  const measure=s=>measureCtx.measureText(s).width;
  for(const [k,v] of Object.entries({plan:'План проекта',...reportNames})) type.add(new Option(v,k));
  let pages=[],report,filename;
  function render(){
    const form=type.value==='plan';
    $('reportYearField').hidden=!form&&type.value!=='effort';
    $('reportSelection').hidden=form||S.view!=='annual';
    const ids=!$('reportSelection').hidden&&visible.checked ?
      new Set([...document.querySelectorAll('.workName')].map(b=>+b.dataset.edit)):null;
    report=form?planForm(S,+year.value):reportData(S,problemsOf,type.value,+year.value,ids);
    pages=form?planPages(report,measure):renderPages(report,measure);
    filename=report.name+' — '+report.title+($('reportYearField').hidden?'':' '+year.value);
    $('reportStats').textContent=pages.length?(form?'А3':'А4')+' · альбомный · листов '+pages.length:'Нет строк для печати';
    preview.innerHTML=pages.join('');
    preview.scrollTop=0;
    $('reportPaper').innerHTML=pages.join('');
    $('reportPaper').className=form?'a3':'a4';
    for(const id of ['reportPrint','reportCsv','reportPng']) $(id).disabled=!pages.length;
    note.textContent=pages.length>7?'PNG по листам в ZIP.':'';
    const audit=$('templateAudit');
    audit.hidden=!form;
    if(form){
      const groups=report.rows.filter(r=>r.summary&&!r.isOrder);
      const lines=['Работ '+report.jobs+' · '+showHours(report.total)+' ч',
        'Цель '+(report.goal==null?'не задана':showHours(report.goal)+' ч'),
        ...Array.from(report.people,([name,v])=>name+' · '+showHours(v.plan)+' ч'),
        ...groups.map(r=>r.columns[0]+' · '+r.columns[9]+' ч'),
        'Без исполнителя · '+report.unassigned,
        'Связей работ · '+S.plinks.length,...report.issues];
      audit.textContent=lines.join('\n');
      audit.classList.toggle('attention',!!report.issues.length);
    }
  }
  function open(kind){
    if(!S.projectId||dialog.open)return;
    const project=S.projects.get(S.projectId);
    $('exportProject').textContent=project.name;
    type.value=kind||({tasks:'list',effort:'effort',network:'points'}[S.view]||'plan');
    const years=new Set();
    for(const t of S.ptasks) for(let y=+t.start.slice(0,4);y<=+t.finish.slice(0,4);y++)years.add(y);
    year.replaceChildren(...[...years].sort().map(y=>new Option(y,y)));
    if($('laborYear'))year.value=$('laborYear').value;
    visible.checked=false;
    render();
    dialog.showModal();
  }
  $('exportBtn').onclick=()=>open();
  $('templateCheck').onclick=()=>open('plan');
  $('exportClose').onclick=()=>dialog.close();
  dialog.onclose=()=>{preview.replaceChildren();$('reportPaper').replaceChildren();pages=[];};
  type.onchange=year.onchange=visible.onchange=render;
  $('reportExcel').onclick=()=>actions.xlsx();
  $('reportJson').onclick=()=>actions.save();
  $('reportCsv').onclick=()=>download(new Blob([reportCsv(report)],{type:'text/csv;charset=utf-8'}),filename+'.csv');
  $('reportPng').onclick=async()=>{
    const batch=pages,name=filename;
    $('reportPng').disabled=true;
    try {
      if(batch.length<=7)download(await png(batch),name+'.png');
      else {
        const zip=new JSZip();
        for(const [i,svg] of batch.entries())zip.file('page-'+(i+1)+'.png',await png([svg]));
        download(await zip.generateAsync({type:'blob'}),name+'.zip');
      }
    } catch(e){note.textContent=e.message;}
    finally{$('reportPng').disabled=!pages.length;}
  };
  $('reportPrint').onclick=()=>{
    const title=document.title;
    document.title=filename;
    try {window.print();} finally {document.title=title;}
  };
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.code==='KeyP'&&S.projectId){
      if(document.querySelector('dialog[open]:not(#exportDialog)'))return;
      e.preventDefault();
      if(dialog.open)$('reportPrint').click();else open();
    }
  });
}
