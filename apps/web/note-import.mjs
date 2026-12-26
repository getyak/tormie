// Preview and selection stay in memory on the device. Only confirmed text rows
// cross the account transport. Never pass export contents to a Skill or chat.
import {escapeHTML as esc} from './api.mjs';
import {extractTags,mergeTags,normalizeTag} from './record-tags.mjs';

const bytes=new TextEncoder();
const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,'0')).join('');
const wireSize=value=>bytes.encode(JSON.stringify(value)).length;
const chunkLimit=2*1024*1024-1024; // Mac account bridge caps JSON at 2 MiB.
const dateOnly=/^(\d{4}-\d\d-\d\d)(?:$|[ ._])/;
function fileDate(file){
 const day=file.name.match(dateOnly)?.[1];
 if(day){
  const time=new Date(day+'T12:00:00');
  if(Number.isFinite(+time)&&time.getDate()===Number(day.slice(8)))return {time,date_source:'filename'};
 }
 return {time:new Date(file.lastModified),date_source:'modified'};
}
function decode(source,name,value,file){
 if(source==='markdown'){
  if(!/\.(md|markdown|txt)$/i.test(name))throw Error();
  return [{text:value,key:name,...fileDate(file)}];
 }
 const raw=JSON.parse(value);
 if(source==='day-one'){
  if(!Array.isArray(raw?.entries))throw Error();
  return raw.entries.map(entry=>entry && typeof entry.uuid==='string' && entry.uuid.trim() &&
    typeof entry.creationDate==='string' && !entry.isDeleted && !entry.deleted ?
    {text:entry.text,time:new Date(entry.creationDate),key:entry.uuid,tags:entry.tags}:null);
 }
 if(source!=='google-keep'||!Number.isSafeInteger(raw?.createdTimestampUsec)||raw.createdTimestampUsec<=0||raw.isTrashed)throw Error();
 const title=typeof raw.title==='string'?raw.title:'';
 const list=Array.isArray(raw.listContent)?raw.listContent.map(item=>{
  if(typeof item?.text!=='string')throw Error();
  return (item.isChecked?'- [x] ':'- [ ] ')+item.text;
 }).join('\n'):'';
 const body=typeof raw.textContent==='string'&&raw.textContent?raw.textContent:list;
 if(!body.trim())throw Error();
 return [{text:title?title+'\n\n'+body:body,key:raw.createdTimestampUsec,time:new Date(raw.createdTimestampUsec/1000),
  title,tags:raw.labels?.map(label=>label.name)}];
}

export async function previewNotes(files,source,active=()=>true){
 const rows=[],seen=new Set();
 let skipped=0;
 for(const file of files){
  if(!active())break;
  const name=file.name;
  if((file.webkitRelativePath||name).split('/').some(part=>part.startsWith('.')) ||
    !(source==='markdown'?/\.(md|markdown|txt)$/i:/\.json$/i).test(name)){skipped++;continue;}
  let items;
  try{
   const value=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
   items=decode(source,name,source==='markdown'?value:value.replace(/^\uFEFF/,''),file);
  }catch{skipped++;continue;}
  for(const item of items){
   if(!active())break;
   if(!item||typeof item.text!=='string'||!item.text.trim()||item.text.includes('\0')||
     !item.text.isWellFormed()||!Number.isFinite(+item.time)||bytes.encode(item.text).length>1024*1024){skipped++;continue;}
   const tags=Array.isArray(item.tags)?[...new Set(item.tags.map(normalizeTag).filter(Boolean))]:[];
   const all=mergeTags(tags,extractTags(item.text,tags));
   if(all.length>200){skipped++;continue;}
   const source_id=await digest([source,item.key,item.text]);
   if(seen.has(source_id)){skipped++;continue;}
   const record={text:item.text,kind:'text',tags,captured_at:item.time.toISOString(),
    meta:{source,source_id,date_source:item.date_source||'export',original_filename:name,
      ...(item.title?{original_title:item.title}:{})}};
   const size=wireSize(record)+1;
   if(size>chunkLimit||wireSize(record.meta)>1024*1024){skipped++;continue;}
   seen.add(source_id);
   rows.push({record,size,tags:all,selected:true});
  }
 }
 return {rows:rows.sort((a,b)=>a.record.captured_at.localeCompare(b.record.captured_at)),skipped};
}

// Show a repeated tag with dated excerpts, never an inferred theme.
export function revisit(rows){
 const tags=new Map();
 for(const row of rows)for(const tag of row.tags){
  if(!tags.has(tag))tags.set(tag,[]);
  tags.get(tag).push(row);
 }
 const [tag,hits]=[...tags].filter(([,items])=>items.length>1).sort((a,b)=>b[1].length-a[1].length)[0]||[null,rows];
 return {tag,count:hits.length,pair:hits.length<2?hits:[hits[0],hits.at(-1)]};
}

export function importBatches(rows){
 const batches=[];
 let size=0;
 for(const row of rows){
  if(!batches.length||batches.at(-1).records.length>=100||size+row.size>chunkLimit){
   batches.push({records:[],key:crypto.randomUUID()});
   size=0;
  }
  batches.at(-1).records.push(row.record);
  size+=row.size;
 }
 return batches;
}

export function mountNoteImport({root,t,lang,account,request,valid,onBack,onComplete,onRead,onHelp,onCompare}){
 let generation=0,paused=false;
 const current=token=>token===generation&&valid()&&root.isConnected;
 const label=key=>esc(t('bring.'+key));
 const time=new Intl.DateTimeFormat(lang,{year:'numeric',month:'short',day:'numeric'});
 const date=row=>time.format(new Date(row.record.captured_at));
 const dated=row=>{
  const basis=row.record.meta.date_source;
  return basis==='export'?date(row):t('bring.'+basis)+' · '+date(row);
 };
 const action=(key,title,primary=false)=>`<button type="button" data-import="${key}" class="${primary?'as-primary':''}">${esc(title)}</button>`;
 const find=key=>root.querySelector('[data-import="'+key+'"]');
 function show(title,body){
  root.innerHTML=`<div class="ni-head"><h2 tabindex="-1">${title}</h2>${action('back',t('auth.cancel'))}</div>${body}`;
  find('back').onclick=()=>{generation++;onBack();};
  root.querySelector('h2').focus({preventScroll:true});
 }
 function choose(error=false){
  const token=++generation;
  const sources=[['markdown',t('bring.markdown'),'dates'],['google-keep','Google Keep','keep'],['day-one','Day One','journal']];
  show(label('title'),`<p>${label('local')}</p>
   ${error?'<p role="alert">'+label('empty')+'</p>':''}
   ${onHelp?action('help',t('bring.help')):''}
   <div class="ni-sources">${sources.map(([id,name,hint])=>`<section><h3>${esc(name)}</h3><p>${label(hint)}</p>
    <button type="button" data-pick="${id}">${label('files')}</button>${id!=='day-one'&&'webkitdirectory' in document.createElement('input')?`<button type="button" data-folder data-pick="${id}">${label('folder')}</button>`:''}</section>`).join('')}</div>
   <input hidden type="file" multiple>`);
  if(onHelp)find('help').onclick=onHelp;
  for(const button of root.querySelectorAll('[data-pick]'))button.onclick=()=>{
   const picker=root.querySelector('input'),source=button.dataset.pick;
   picker.accept=source==='markdown'?'.md,.markdown,.txt':'.json';
   picker.toggleAttribute('webkitdirectory',button.hasAttribute('data-folder'));
   picker.onchange=async()=>{
    if(!current(token)||!picker.files.length)return;
    const files=Array.from(picker.files);
    show(label('preview'),'<p role="status">'+label('reading')+'</p>');
    try{
     const preview=await previewNotes(files,source,()=>current(token));
     if(current(token))preview.rows.length?review(preview):choose(true);
    }catch{if(current(token))choose(true);}
   };
   picker.click();
  };
 }
 function excerpts(rows){
  const {tag,count,pair}=revisit(rows);
  return `${tag?'<h3>'+esc(t('bring.repeat',{tag,count}))+'</h3>':''}<div class="ni-pair">${pair.map(row=>{
   return `<blockquote><small>${esc(dated(row))}</small><p>${esc(row.record.text.slice(0,240))}</p></blockquote>`;
  }).join('')}</div>`;
 }
 function review({rows,skipped}){
  show(label('preview'),`<div data-excerpts></div>
    ${action('pair',t('bring.pair'))}
    <details><summary>${esc(t('bring.select',{count:rows.length}))}</summary>
    <label><input type="checkbox" data-all checked> ${label('all')}</label>
    <div class="ni-list">${rows.map(({record},i)=>`<label><input type="checkbox" checked data-index="${i}"><span>${esc(record.text.trim().slice(0,95))}</span><small>${esc(date(rows[i]))}</small></label>`).join('')}</div></details>
    ${skipped?'<p>'+esc(t('bring.skipped',{count:skipped}))+'</p>':''}
    <p>${esc(t('bring.target',{account}))}</p>${action('save',t('bring.save',{count:rows.length}),true)}`);
  const all=root.querySelector('[data-all]'),save=find('save'),pair=find('pair');
  const select=test=>{
   for(const field of root.querySelectorAll('[data-index]')){
    const row=rows[field.dataset.index];
    field.checked=row.selected=test(row);
   }
   refresh();
  };
  function refresh(){
   const selected=rows.filter(row=>row.selected);
   all.checked=selected.length===rows.length;all.indeterminate=!!selected.length&&!all.checked;
   root.querySelector('[data-excerpts]').innerHTML=excerpts(selected);
   pair.hidden=selected.length<=2;
   pair.onclick=()=>{
    const shown=revisit(selected).pair;
    select(row=>shown.includes(row));
    save.focus();
   };
   save.textContent=t('bring.save',{count:selected.length});save.disabled=!selected.length;
  }
  root.querySelector('details').onchange=({target})=>{
   if(target===all)return select(()=>all.checked);
   rows[target.dataset.index].selected=target.checked;
   refresh();
  };
  save.onclick=()=>{if(valid())void submit(rows.filter(row=>row.selected));};
  refresh();
 }
 async function submit(rows){
  const token=++generation,batches=importBatches(rows);
  let offset=0,imported=0,duplicates=0,first;
  const created=new Map();
  const status=()=>esc(t('bring.progress',{done:imported+duplicates,count:rows.length}));
  async function resume(){
   if(!current(token))return;
   paused=false;
   show(label('title'),`<p role="status">${status()}</p>${action('pause',t('bring.pause'))}`);
   find('back').hidden=true;
   find('pause').onclick=()=>{paused=true;find('pause').disabled=true;};
   while(offset<batches.length&&!paused&&current(token)){
    const {records,key}=batches[offset];
    try{
     const result=await request('/records/import',{method:'POST',body:{records},idempotencyKey:key});
     if(!current(token))return;
     if(result.record_ids?.length!==records.length||result.imported+result.duplicates!==records.length)throw Error();
     imported+=result.imported;duplicates+=result.duplicates;
     first??=result.first_imported_id;
     if(!result.duplicates)records.forEach((record,i)=>created.set(record,result.record_ids[i]));
     offset++;
     root.querySelector('[role=status]').textContent=t('bring.progress',{done:imported+duplicates,count:rows.length});
    }catch{
     if(!current(token))return;
     show(label('title'),`<p>${status()}</p><p role="alert">${label('failure')}</p>${action('retry',t('auth.retry'),true)}`);
     find('retry').onclick=resume;return;
    }
   }
   if(!current(token))return;
   if(offset<batches.length){
    show(label('title'),`<p>${status()}</p>${action('resume',t('bring.resume'),true)}`);
    find('resume').onclick=resume;return;
   }
   const acknowledged=await onComplete(first);
   if(!current(token))return;
   show(esc(t('bring.saved',{count:imported,duplicates})),`${first?excerpts(rows)+action('read',t('ios.noteOpen'),true):''}${acknowledged?'':'<p role="status">'+label('guideError')+'</p>'}`);
   find('back').textContent=t('ios.done');
   if(first){
    find('read').onclick=()=>onRead(first);
    const {pair}=revisit(rows);
    if(onCompare&&pair.length===2&&pair.every(row=>created.has(row.record))){
     find('read').insertAdjacentHTML('afterend',action('compare',t('bring.compare')));
     find('compare').onclick=()=>onCompare({dates:pair.map(dated),refs:pair.map(({record})=>({
      record_id:created.get(record),version:1,coordinate:'original_text',captured_at:record.captured_at,
      quote:record.text.slice(0,240).replace(/[\uD800-\uDBFF]$/,'')
     }))});
    }
   }
  }
  await resume();
 }
 choose();
}
