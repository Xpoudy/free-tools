import {InputError,MAX_FILE_SIZE} from './common.js';

const settings=document.querySelector('#tool-config');
const form=document.querySelector('#tool-form');
const output=document.querySelector('#tool-output');
const alertBox=document.querySelector('#tool-error');
const activity=document.querySelector('#tool-activity');
const submit=form.querySelector('button[type=submit]');
const config=JSON.parse(settings.textContent);
const formFields=Array.from(form.querySelectorAll('[data-field]'));
const uploadFields=Array.from(form.querySelectorAll('[data-read-into]'));

const modules={
  "dns":()=>import('./dns.js'),
  "message":()=>import('./message.js'),
  "toolbox-auth":()=>import('./toolbox-auth.js'),
  "toolbox-campaign":()=>import('./toolbox-campaign.js'),
  "toolbox-compose":()=>import('./toolbox-compose.js'),
  "toolbox-domain":()=>import('./toolbox-domain.js'),
  "toolbox-files":()=>import('./toolbox-files.js'),
  "toolbox-leads":()=>import('./toolbox-leads.js'),
  "toolbox-measure":()=>import('./toolbox-measure.js')
};
let modulePromise;
let working=false;
let revision=0;
let fileReads=0;
const pendingReads=new WeakMap();

function element(name,content,className){
  const node=document.createElement(name);
  if(className) node.className=className;
  if(content!==undefined) node.textContent=String(content);
  return node;
}
function syncMode(){
  const mode=form.elements.namedItem('mode')?.value;
  for(const wrap of formFields){
    if(!wrap.dataset.when) continue;
    wrap.hidden=wrap.dataset.when!==mode;
    for(const input of wrap.querySelectorAll('input,textarea,select')) input.disabled=wrap.hidden;
  }
}
function showError(message,focus=false){
  alertBox.textContent=message;
  alertBox.hidden=!message;
  if(message&&focus) alertBox.focus();
}
function controlsLocked(){
  submit.disabled=working||fileReads>0;
}
async function fileText(file){
  if(file.size>MAX_FILE_SIZE) throw new InputError('Open files no larger than 4 MB.');
  try {
    return new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
  } catch {
    throw new InputError('This file could not be read as UTF-8. Save it as UTF-8 text or CSV and try again.');
  }
}
for(const fileInput of uploadFields){
  fileInput.addEventListener('change',async()=>{
    const file=fileInput.files[0];
    if(!file) return;
    const token=revision;
    const operation=Symbol();
    pendingReads.set(fileInput,operation);
    fileReads++;
    controlsLocked();
    showError('');
    activity.textContent='Opening '+file.name+' locally…';
    try{
      const text=await fileText(file);
      if(token!==revision||pendingReads.get(fileInput)!==operation) return;
      form.elements.namedItem(fileInput.dataset.readInto).value=text;
      activity.textContent='Opened '+file.name+' locally.';
    }catch(error){
      if(token===revision&&pendingReads.get(fileInput)===operation){
        activity.textContent='';
        showError(error instanceof InputError?error.message:'This file could not be opened.',true);
      }
    }finally{
      if(pendingReads.get(fileInput)===operation) fileInput.value='';
      fileReads--;
      controlsLocked();
    }
  });
}
form.addEventListener('change',event=>{if(event.target.name==='mode') syncMode();});
function inputs(){
  const values={}, files={};
  for(const wrap of formFields){
    const control=form.elements.namedItem(wrap.dataset.field);
    if(control.disabled) continue;
    if(control.type==='file') files[control.name]=Array.from(control.files);
    else values[control.name]=control.value;
  }
  return {values,files};
}
function makeButton(label,handler){
  const node=element('button',label,'secondary');
  node.type='button';
  node.addEventListener('click',handler);
  return node;
}
async function copyText(text){
  if(navigator.clipboard?.writeText){
    try{await navigator.clipboard.writeText(text);activity.textContent='Copied.';return;}catch{}
  }
  const previous=document.activeElement;
  const field=element('textarea',undefined,'clipboard-fallback');
  field.value=text;
  field.setAttribute('aria-label','Text to copy');
  document.body.append(field);
  field.select();
  const copied=document.execCommand('copy');
  field.remove();
  if(previous instanceof HTMLElement) previous.focus();
  activity.textContent=copied?'Copied.':'Copy is unavailable here. Select and copy the displayed result.';
}
function downloadFile(file){
  const data=new Blob([file.text],{type:file.type});
  const url=URL.createObjectURL(data);
  const link=element('a');
  link.href=url;
  link.download=file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function tableCell(value){
  const text=String(value??'—');
  return text.length>4000 ? text.slice(0,3999)+'…' : text;
}
function accessibleTable(table){
  const scroll=element('div',undefined,'table-scroll');
  scroll.setAttribute('aria-label','Detailed results');
  scroll.setAttribute('role','region');
  scroll.tabIndex=0;
  const out=element('table');
  const head=element('thead');
  const headerRow=element('tr');
  for(const name of table.columns){
    const cell=element('th',tableCell(name));
    cell.scope='col';
    headerRow.append(cell);
  }
  head.append(headerRow);
  const body=element('tbody');
  for(const row of table.rows){
    const tr=element('tr');
    for(const value of row) tr.append(element('td',tableCell(value)));
    body.append(tr);
  }
  out.append(head,body);
  scroll.append(out);
  return scroll;
}
function present(result){
  const fragment=document.createDocumentFragment();
  const heading=element('h2','Results');
  heading.tabIndex=-1;
  heading.id='result-heading';
  fragment.append(heading);
  const metrics=element('dl',undefined,'metrics');
  for(const [label,value] of result.metrics){
    const metric=element('div');
    metric.append(element('dt',label),element('dd',value));
    metrics.append(metric);
  }
  if(result.metrics.length) fragment.append(metrics);
  if(result.text!==undefined){
    fragment.append(element('pre',result.text,'record-output'),makeButton('Copy result',()=>copyText(result.text)));
  }
  if(result.table?.rows.length){
    fragment.append(accessibleTable(result.table));
    if(result.table.rows.some(row=>row.some(value=>String(value??'').length>4000))){
      fragment.append(element('p','Long values are shortened in this preview.','note'));
    }
    if(result.table.total>result.table.rows.length){
      fragment.append(element('p','Showing '+result.table.rows.length+' of '+result.table.total+' rows.','note'));
    }
  }else if(result.table) fragment.append(element('p','No detail rows to show.','note'));
  if(result.blocks?.length){
    const previews=element('div',undefined,'previews');
    for(const [title,body] of result.blocks){
      const detail=element('details');
      detail.open=previews.childElementCount===0;
      detail.append(element('summary',title),element('pre',body,'record-output'),
        makeButton('Copy text',()=>copyText(body)));
      previews.append(detail);
    }
    fragment.append(previews);
  }
  if(result.downloads?.length){
    const area=element('div',undefined,'downloads');
    for(const file of result.downloads) area.append(makeButton('Download '+file.name,()=>downloadFile(file)));
    fragment.append(area);
  }
  if(result.inboxes?.length){
    for(const inbox of result.inboxes){
      const card=element('div',undefined,'toolbox-inbox'+(inbox.kind.startsWith('Narrow')?' toolbox-inbox-narrow':''));
      card.append(element('p',inbox.kind),element('strong',inbox.sender),element('div',inbox.subject,'toolbox-inbox-subject'),element('p',inbox.pre));
      fragment.append(card);
    }
  }
  if(result.preview){
    const {html,width,theme}=result.preview;
    const frame=element('iframe',undefined,'toolbox-preview');
    frame.setAttribute('sandbox','');
    frame.title='Email preview';
    frame.width=String(width);
    const dark=theme==='dark';
    frame.srcdoc=`<!doctype html><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"><style>body{background:${dark?'#101519':'#ffffff'};color:${dark?'#ffffff':'#162233'};font:16px system-ui;overflow-wrap:anywhere;padding:16px}</style>${html}`;
    fragment.append(frame);
  }
  if(result.image?.startsWith('data:image/png;base64,')){
    const preview=element('img',undefined,'toolbox-qr');
    preview.alt='Generated campaign QR code';
    preview.src=result.image;
    fragment.append(preview);
  }

  if(result.notes?.length){
    const notes=element('ul',undefined,'result-notes');
    for(const text of result.notes) notes.append(element('li',text));
    fragment.append(notes);
  }
  output.replaceChildren(fragment);
  output.dataset.state='done';
  heading.focus({preventScroll:true});
  if(window.matchMedia('(max-width: 760px)').matches) output.scrollIntoView({block:'start',behavior:'instant'});
}
async function run(example=false){
  if(working||fileReads) return;
  working=true;
  const submitted=revision;
  controlsLocked();
  showError('');
  activity.textContent='Working…';
  output.dataset.state='working';
  output.setAttribute('aria-busy','true');
  const {values,files}=inputs();
  try{
    modulePromise??=modules[config.module]().catch(error=>{modulePromise=undefined;throw error;});
    const mod=await modulePromise;
    const result=await mod[config.action](values,{files,example});
    if(submitted!==revision) return;
    present(result);
    activity.textContent='Results ready.';
  }catch(error){
    if(submitted!==revision) return;
    const message=error instanceof InputError?error.message:'The tool could not complete that input. Check the file format or try the example.';
    output.dataset.state='error';
    output.replaceChildren(element('h2','Results'),element('p','Review the message beside the form and run the tool again.','note'));
    activity.textContent='';
    showError(message,true);
  }finally{
    output.setAttribute('aria-busy','false');
    working=false;
    controlsLocked();
  }
}
form.addEventListener('submit',event=>{event.preventDefault();void run();});
document.querySelector('#load-example').addEventListener('click',()=>{
  if(working||fileReads) return;
  revision++;
  form.reset();
  for(const [name,value] of Object.entries(config.example)){
    const field=form.elements.namedItem(name);
    if(field&&field.type!=='file') field.value=String(value);
  }
  syncMode();
  void run(true);
});
form.addEventListener('reset',()=>{
  revision++;
  showError('');
  activity.textContent='';
  output.dataset.state='idle';
  output.replaceChildren(element('h2','Results'),element('p',config.exampleLine));
  setTimeout(syncMode,0);
});
syncMode();

