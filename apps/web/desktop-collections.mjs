import { libraryHeader, toggleLibrarySearch } from './desktop-library-header.mjs';
import {escapeHTML as esc} from './api.mjs';
import {artworkPicker,covers,filmBar,filmCard,filmRow,filmDetail,poster,stars,statuses} from './desktop-films.mjs';
import {icon} from './desktop-icons.mjs';

const button=(label,action,extra='')=>`<button type="button" data-collection="${action}" ${extra}>${label}</button>`;
const primary='class="cl-primary"';
const options=(list,value)=>list.map(([k,v])=>`<option value="${esc(k)}" ${value===k?'selected':''}>${esc(v)}</option>`).join('');
const date=v=>new Date(v).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
const display=v=>v==null?'':typeof v==='object'?JSON.stringify(v):String(v);
const layouts=[['list','List'],['gallery','Gallery'],['timeline','Timeline']];
const kinds=[['text','Text'],['number','Number'],['boolean','Yes / no'],['date','Date'],['json','JSON']];
const hints={person:'Record a moment together, or add a preference you want to remember.',film:'Save a film you want to see or one you’ve watched.',book:'Keep a reading list and notes on what stayed with you.'};

// Copy formatting from inert markup. No source node, resource or script is mounted.
const tags=new Set('article header section div p br hr small time h2 h3 h4 span strong b i em u code pre mark blockquote ul ol li dl dt dd'.split(' '));
const styles=/^(color|background-color|font-weight|font-style|text-align|font-size|line-height|letter-spacing|border-radius|padding|margin|border-left)$/;
export function renderEntryTemplate(code,entry){
  const tpl=document.createElement('template');
  tpl.innerHTML=code;
  const values={title:entry.title,summary:entry.summary,date:date(entry.occurred_at),fields:entry.fields};
  const value=path=>display(path.split('.').reduce((v,k)=>v!=null&&Object.hasOwn(v,k)?v[k]:undefined,values));
  function copy(node,depth=0){
    if(depth>20)return '';
    if(node.nodeType===3)return node.data.replace(/\{\{\s*([\w.]+)\s*\}\}/g,(_,path)=>value(path));
    if(!tags.has(node.localName)||node.namespaceURI!=='http://www.w3.org/1999/xhtml')return '';
    const out=document.createElement(node.localName);
    for(const key of Array.from(node.style)){
      const v=node.style.getPropertyValue(key);
      if(styles.test(key)&&/^[#\w\s.,%()-]{1,90}$/.test(v)&&!/(url|var|env|attr|expression|image)\s*\(/i.test(v))out.style.setProperty(key,v);
    }
    for(const child of node.childNodes)out.append(copy(child,depth+1));
    return out;
  }
  const box=document.createElement('div');
  for(const node of tpl.content.childNodes)box.append(copy(node));
  return box.innerHTML;
}

export function mountCollections({root,call,current,cache,sections,onOriginal,onLegacy,onSettings,assetURL}){
  const ctrl=new AbortController(),{signal}=ctrl;
  const valid=()=>!signal.aborted&&current();
  const container=document.createElement('div');
  container.className='library-content';root.replaceChildren(container);
  const get=s=>container.querySelector(s);
  const request=(action,body={},idempotencyKey)=>call('/library/collections/'+action,{method:'POST',body,signal,idempotencyKey});
  let category='',title='',query='',offset=0,types=[],items=[],settings={},seq=0,editing=false,saving=false;
  let formType,entry,draftKey,dirty=false,previousOffset=0,previousScroll=0;
  let filmStatus='',filmSort='recent',filmView='',lastShelf;
  const selected=()=>types.find(t=>t.id===category);
  const status=message=>{if(valid()&&get('[role=status]'))get('[role=status]').textContent=message;};
  const draw=(html,heading='')=>{
    container.innerHTML=heading+'<div class="cl">'+html+'<p role="status" aria-live="polite"></p></div>';
  };
  const glyph=type=>icon(['person','book','film'].includes(type)?type:'library',18);
  const header=()=>libraryHeader({section:'collections',sections,query,film:category==='film',
    options:button(icon('settings',18),'preferences','class="library-icon" aria-label="Collection settings" title="Collection settings"')});
  const toggleSearch=()=>toggleLibrarySearch(container,query,()=>{query='';offset=0;return load();});
  function art(item){
    if(item.category==='film'&&item.film)return poster(item.title,item.film,assetURL);
    const src=item.image_id&&item.source&&assetURL?.({id:item.image_id},{id:item.source.record_id,version:item.source.version});
    if(src)return `<img class="cl-photo" alt="" loading="lazy" src="${esc(src)}">`;
    const letter=Array.from(item.title)[0]?.toUpperCase()||'';
    return `<span class="cl-symbol" data-kind="${esc(item.category)}" aria-hidden="true">${item.category==='person'?esc(letter):glyph(item.category)}</span>`;
  }
  function card(item,i,layout){
    const type=types.find(t=>t.id===item.category),code=item.template||type?.template;
    if(category==='film'&&!code){
      if(layout==='gallery')return filmCard(item,i,assetURL,date);
      if(layout==='list')return filmRow(item,i,assetURL,date);
    }
    const note=item.fields.observation||item.fields.status||item.summary;
    return `<button type="button" class="cl-card" data-collection="item" data-i="${i}" ${item.legacy_id?'aria-label="'+esc(item.title+' '+({film:'Film',book:'Book',person:'Person'})[item.category])+'"':''}>
      ${art(item)}<span class="cl-content"><small>${esc(type?.name||'')} · ${date(item.occurred_at)}</small>
      ${code?`<div class="cl-code">${renderEntryTemplate(code,item)||esc(item.title)}</div>`:
        `<strong>${esc(item.title)}</strong><span>${esc(display(note).slice(0,180))}</span>`}
      </span><small class="cl-count">${item.count} ${item.count===1?'entry':'entries'} ${icon('right',13)}</small></button>`;
  }
  function timeline(item,i){
    const custom=item.template||selected()?.template;
    const film=category==='film'&&!custom;
    const fields=Object.entries(item.fields).filter(([k,v])=>
      (!item.legacy_id||selected()?.fields?.some(field=>field.key===k)) &&
      !(film&&(k==='status'||k==='artwork'&&covers.includes(v)||k==='stars'&&stars(v)))&&
      k!=='observation'&&v!==item.summary&&v!==item.fields.event);
    const summary=item.fields.event||item.summary;
    return `<article class="cl-event"><div class="cl-meta">${date(item.occurred_at)} · ${({owner:'You',rule:'Past note rule',organizer:'Library organizer',agent:'Agent',api:'Connected app'})[item.actor]}</div>
      ${film?`<div class="film-note">${esc(item.fields.status||'')}${stars(item.fields.stars)}</div>`:''}
      ${item.image_id?art(item):''}
      ${custom?`<div class="cl-code">${renderEntryTemplate(custom,item)||esc(item.summary)}</div>`:
        `${film&&item.fields.status===summary?'':`<p>${esc(display(summary))}</p>`}${fields.length?`<dl>${fields.map(([k,v])=>`<dt>${esc(selected()?.fields?.find(f=>f.key===k)?.label||k)}</dt><dd>${esc(display(v))}</dd>`).join('')}</dl>`:''}`}
      <div class="cl-actions">${item.source?button('Open note '+icon('right',13),'source',`data-i="${i}"`):''}
        ${item.legacy_id?button('Review in Library','legacy',`data-i="${i}"`):button('Edit','edit-entry',`data-i="${i}"`)}
      </div></article>`;
  }
  function paint(data){
    items=data.items;
    if(data.categories)types=data.categories;
    settings=data.settings||settings;
    const active=selected(),films=category==='film',shelf=films&&!title;
    lastShelf=shelf?data:null;
    const layout=shelf&&filmView&&active?.layout!=='timeline'?filmView:(active?.layout||'list');
    const tabs=[{id:'',name:'All'},...types];
    const observations=title&&category==='person'?items.filter(row=>row.fields.observation):[];
    const traits=observations.length?`<section class="cl-traits"><h2>From your notes</h2>
      ${observations.map(item=>button(esc(display(item.fields.observation))+`<small>${date(item.occurred_at)}</small>`,item.source?'source':'edit-entry',`data-i="${items.indexOf(item)}"`)).join('')}</section>`:'';
    const detail=title&&category!=='film'?`${button(icon('left',16)+'Collections','back','class="library-back"')}
      <header class="cl-profile">${items.length?art(items[0]):''}<div><small>${esc(active?.name||'')} · ${data.total} ${data.total===1?'entry':'entries'}</small>
      <h1>${esc(title)}</h1></div>${button('Add entry','new-entry',primary)}</header>${traits}`:'';
    const tools=`<div class="cl-tools">
      <nav class="cl-tabs library-filters" aria-label="Categories">
        ${tabs.map(t=>button((t.id?glyph(t.id):'')+esc(t.name)+(t.count?`<small>${t.count}</small>`:''),'category',`data-key="${esc(t.id)}" aria-pressed="${category===t.id}"`)).join('')}
      </nav>
      <div class="cl-actions">
        ${active?button(icon('settings',15)+'Customize','customize'):button('Review sources','legacy')}
        ${button(icon('plus',16)+'New category','new-category')}
      </div></div>`;
    const noMatches=(query||shelf&&filmStatus)&&!title;
    const emptyIcon=noMatches?'search':Object.hasOwn(hints,category)?category:'library';
    const empty=`<div class="library-empty"><span>${icon(emptyIcon,24)}</span>
      <h2>${noMatches?'No matches':title?'No entries left':esc(active?.name||'Your collections')}</h2>
      <p>${noMatches?shelf&&filmStatus?'Try another viewing status.':'Try another title or phrase.':esc(hints[category]||'Add an entry for a person, film or book, or create your own category.')}</p></div>`;
    const entries=items.map(title?timeline:(item,i)=>card(item,i,layout)).join('')||empty;
    const content=films&&title?
      filmDetail(title,data,assetURL,entries,button(icon('left',16)+(container.dataset.previous==='film'?'Films':'Collections'),'back','class="library-back"')):
      (title?detail:tools)+(shelf?filmBar(data.film_counts,filmStatus,filmSort,layout):'')+
      `<div class="cl-items cl-${title?'detail':layout}${shelf?' film-shelf':''}">${entries}</div>`;
    draw(content+`<div class="cl-actions cl-pager">${offset?button('Previous','prev'):''}${data.next_offset!=null?button('Next','next',`data-offset="${data.next_offset}"`):''}</div>`,title?'':header());
  }
  const key=()=>!category&&!title&&!query&&!offset?'collections':'collection:'+JSON.stringify([category,title,query,offset,...(category==='film'&&!title?[filmStatus,filmSort]:[])]);
  const invalidate=()=>{for(const k of cache.keys())if(k.startsWith('collection'))cache.delete(k);};
  async function load({restore=0,quiet=false}={}){
    const active=++seq,k=key(),saved=cache.get(k);
    editing=false;dirty=false;
    if(!quiet){
      if(saved)paint(saved);
      else if(!types.length||get('.cl-form'))draw('',header());
      root.scrollTop=restore;
    }
    try{
      const data=category==='film'&&!title?
        await request('films',{sort:filmSort,...(filmStatus?{status:filmStatus}:{}),...(query?{query}:{}),offset}):
        await request(title?'read':'browse',{...(category?{category}:{}),...(title?{title}:query?{query}:{}),offset});
      if(!valid()||active!==seq||editing)return;
      if(cache.size>64)cache.delete(cache.keys().next().value);
      if((quiet||saved)&&get('[data-search] input')&&(get('[data-search] input').value!==query||get('[data-search] input')===document.activeElement))return;
      cache.set(k,data);
      if(saved&&JSON.stringify(data)===JSON.stringify(saved))return;
      const scroll=saved||quiet?root.scrollTop:restore;
      paint(data);root.scrollTop=scroll;
    }catch(error){
      if(!valid()||active!==seq)return;
      if([401,403,404].includes(error.status)){invalidate();draw('',header());}
      status(error.message);
    }
  }
  const mayLeave=()=>!saving&&(!dirty||confirm('Discard your unsaved changes?'));
  const back=()=>button(icon('left',16)+'Cancel','cancel','class="library-back"');
  function beginForm(){
    editing=true;dirty=false;seq++;draftKey=crypto.randomUUID();
  }
  function form(heading,content,action='Save'){
    beginForm();
    draw(back()+`<form class="cl-form"><h1>${esc(heading)}</h1>${content}<div class="cl-actions">
      <button class="cl-primary" type="submit">${action}</button>${button('Cancel','cancel')}</div></form>`);
    root.scrollTop=0;
  }
  const input=(label,name,value='',extra='')=>`<label>${esc(label)}<input name="${name}" value="${esc(String(value))}" ${extra}></label>`;
  const select=(label,name,list,value)=>`<label>${esc(label)}<select name="${name}">${options(list,value)}</select></label>`;
  function fieldRow(field={}){
    return `<div class="cl-field">${input('Field name','label',field.label||'','required maxlength="160"')}
      ${input('Key','key',field.key||'','required pattern="[a-zA-Z][a-zA-Z0-9_]{0,47}"')}
      ${select('Type','type',kinds,field.type||'text')}
      <label><input type="checkbox" name="required" ${field.required?'checked':''}>Required</label>
      ${button(icon('trash',15),'drop-field','aria-label="Remove field"')}</div>`;
  }
  const codeEditor=(value='',entryOnly=false)=>`<details class="cl-template" ${value?'open':''}>
    <summary>${entryOnly?'Entry template':icon('code',18)+'Custom template'+icon('right',16)}</summary>
    <p>Use HTML and inline styles with {{title}}, {{summary}}, {{date}} or {{fields.key}}.
    Scripts and external resources are disabled.</p>
    <textarea name="template" maxlength="6000" spellcheck="false" aria-label="HTML template" placeholder="&lt;strong&gt;{{title}}&lt;/strong&gt;&lt;p&gt;{{summary}}&lt;/p&gt;">${esc(value)}</textarea>
    <div class="cl-code" data-preview></div></details>`;
  function preview(){
    const code=get('[name=template]')?.value;
    const target=get('[data-preview]');
    if(!target)return;
    const fields=Object.fromEntries([...container.querySelectorAll('.cl-field')].map(row=>[row.querySelector('[name=key]').value,row.querySelector('[name=label]').value]));
    const log=mode==='log_film'?payload(get('form.cl-form')):null;
    target.innerHTML=code?renderEntryTemplate(code,{title:get('[name=title]')?.value||get('[name=name]')?.value||'Title',
      summary:get('[name=summary]')?.value||log?.impression||log?.status||'Example entry',
      fields:entry?.fields||log||fields,occurred_at:Date.now()}):'';
  }
  let mode,editCategory,formSeq=0;
  const spec=id=>request('schema',{category:id});
  // These diagrams are labels for a native radio group. Arrow keys change the
  // layout and the selection is carried by the form, including after a retry.
  function layoutChoices(selected){
    const diagrams={
      list:[4,22,40].map((y,i)=>`<g transform="translate(2 ${y})">
        <rect width="12" height="12" rx="3" opacity=".28"/>
        <rect x="19" y="1" width="${[44,57,36][i]}" height="4" rx="2" opacity=".8"/>
        <rect x="19" y="8" width="${[68,47,57][i]}" height="3" rx="1.5" opacity=".3"/></g>`).join(''),
      gallery:[0,32,64].map((x,i)=>`<g transform="translate(${x} 8)">
        <rect width="28" height="31" rx="4" opacity="${[.23,.38,.25][i]}"/>
        <path d="M3 26l7-9 5 5 4-5 6 9Z" opacity=".48"/><circle cx="17" cy="10" r="3" opacity=".64"/>
        <rect y="37" width="${[19,23,15][i]}" height="3.2" rx="1.6" opacity=".65"/></g>`).join(''),
      timeline:'<rect x="11" y="8" width="2" height="40" opacity=".32"/>'+
        [8,28,48].map((y,i)=>`<circle cx="12" cy="${y}" r="4" opacity="${i===0?1:.63}"/>
        <rect x="25" y="${y-2.5}" width="${[54,39,61][i]}" height="5" rx="2.5" opacity="${i===0 ? .82 : .47}"/>`).join('')
    };
    return `<fieldset class="cl-layout"><legend>Layout</legend>
      <div>${layouts.map(([key,name])=>`<label>
        <input type="radio" name="layout" value="${key}" ${key===selected?'checked':''}>
        <span class="cl-sample"><svg aria-hidden="true" viewBox="0 0 92 56" fill="currentColor">${diagrams[key]}</svg>
        <i>${icon('check',12)}</i></span>${name}</label>`).join('')}</div></fieldset>`;
  }
  function organization(type){
    return `<section class="cl-organization">
      <label class="cl-toggle"><span>${icon('sliders',18)}Let Tormie add entries</span>
        <input name="enabled" type="checkbox" role="switch" ${type.organize?'checked':''}></label>
      <div class="cl-guidance">
        <label>What belongs here?
          <textarea name="instructions" rows="3" maxlength="2000" placeholder="${esc(hints[type.id]||'Cafés I visited. Include the neighborhood and what I ordered.')}">${esc(type.instructions||'')}</textarea>
        </label>
        <p>${settings.organizing?'':'Turn on organization in Settings → Library to start. '}Tormie sends this category’s name, fields and guidance with new text notes to your AI provider.</p>
      </div></section>`;
  }
  async function design(id){
    const turn=++seq;
    const type=id?await spec(id):{name:'',fields:[],layout:'list',organize:false};
    if(!valid()||turn!==seq)return;
    mode='define';formType=type;entry=null;
    beginForm();
    draw(`<form class="cl-form cl-designer" aria-labelledby="cl-heading">
      <header class="cl-design-bar">
        ${button(icon('left',16)+'<span>Collections</span>','cancel','aria-label="Back to Collections"')}
        <h1 id="cl-heading">${id?'Customize category':'New category'}</h1>
        <button class="cl-primary" type="submit">${id?'Save':'Create'}</button>
      </header>
      <div class="cl-design-content">
        <label class="cl-name">
          <svg viewBox="0 0 36 32" width="36" height="32" fill="currentColor" aria-hidden="true">
            <path d="M2 7q0-4 4-4h8l4 4h12q4 0 4 4v14q0 4-4 4H6q-4 0-4-4Z" opacity=".82"/>
            <rect x="5" y="9" width="26" height="13" rx="2" fill="var(--paper,#fff)"/>
            <path d="M1 15q0-3 3-3h28q3 0 3 3l-1 11q0 3-4 3H6q-4 0-4-3Z"/>
          </svg>
          <input type="text" name="name" aria-label="Category name" autocomplete="off" required maxlength="160"
            value="${esc(type.name)}" placeholder="Category name">
        </label>
        ${layoutChoices(type.layout)}
        <div class="cl-options">
          ${organization(type)}
          <section class="cl-fields">
            <div class="cl-fields-title"><h2>${icon('sidebar',18)}Fields</h2>
              ${button(icon('plus',15)+'Add field','add-field','class="cl-field-add"')}</div>
            <div data-fields>${type.fields.map(fieldRow).join('')}</div>
            <p>Choose which details to keep for each entry.</p>
          </section>
          ${codeEditor(type.template)}
        </div>
      </div></form>`);
    root.scrollTop=0;
    preview();get('[name=name]').focus({preventScroll:true});
  }
  function fieldInputs(type,fields){
    return type.fields.map(f=>{
      const name='field-'+f.key,value=fields[f.key],required=f.required?'required':'';
      const label=f.label+(f.required?' *':'');
      if(type.id==='film'){
        if(f.key==='status'&&(!value||statuses.includes(value)))return select(label,name,['',...statuses].map(v=>[v,v||'—']),value);
        if(f.key==='artwork'&&f.type==='text'&&(!value||covers.includes(value)))return artworkPicker(name,value);
        if(f.key==='stars'&&f.type==='number'&&(value===undefined||stars(value)))return rating(name,value);
      }
      if(f.type==='json')return `<label>${esc(label)} · JSON<textarea name="${name}" ${required}>${esc(value===undefined?'':JSON.stringify(value,null,2))}</textarea></label>`;
      if(f.type==='boolean')return select(label,name,[['','—'],['true','Yes'],['false','No']],display(value));
      return input(label,name,value??'',`type="${f.type}" ${f.type==='number'?'step="any"':''} ${required}`);
    }).join('');
  }
  function rating(name,value){
    return select('Your rating',name,[['','Unrated'],...[1,2,3,4,5].map(n=>[String(n),'★'.repeat(n)])],String(value));
  }
  function logFilm(){
    mode='log_film';entry=null;
    form(title?'Log film':'Add film',`${input('Film title','title',title,'required maxlength="160"')}
      <div class="film-log">${select('Status','status',statuses.map(s=>[s,s]),title?'Watched':statuses[0])}${rating('stars')}</div>
      <label>Impression<textarea name="impression" maxlength="1000" placeholder="What stayed with you?"></textarea></label>
      ${artworkPicker('artwork')}
      <p>Auto keeps the current cover or uses an image from a linked note when available.</p>
      ${codeEditor('',true)}`);
    get(title?'[name=status]':'[name=title]').focus();
  }
  async function edit(item){
    const id=item?.category||category||types[0]?.id;
    if(!id)return;
    const turn=++seq,type=await spec(id);
    if(!valid()||turn!==seq)return;
    mode='put';formSeq++;entry=item;formType=type;editCategory=id;
    form(item?'Edit entry':'Add entry',`${item||title?`<p>${esc(type.name)}</p>`:select('Category','category',types.map(t=>[t.id,t.name]),id)}
      ${input('Title','title',item?.title||title,'required maxlength="160"')}
      <label>Entry<textarea name="summary" maxlength="1000" required>${esc(item?.summary||'')}</textarea></label>
      <div data-fields>${fieldInputs(type,item?.fields||{})}</div>
      ${item?.source?'<p>The original note and its saved version stay unchanged.</p>':''}
      ${codeEditor(item?.template,true)}
      ${item?button('Remove entry','remove','class="cl-danger"'):''}`);
    preview();get(title?'[name=summary]':'[name=title]').focus();
  }
  function preferences(){
    mode='settings';
    form('Collection settings',`<p>Library organization is ${settings.organizing?'on':'off'}. Choose which categories Tormie can add to in Customize.</p>
      ${button('Library AI and source settings','settings-link','class="cl-add"')}
      ${select('Tormie Agent access','mode',[['off','Off'],['read','Read'],['edit','Read and edit']],settings.mode)}
      <p>Chat access covers all categories and linked excerpts. Editing also allows removal and enables writes for external tools with Library write access.</p>`);
  }
  function payload(form){
    const data=new FormData(form);
    if(mode==='log_film'){
      const result=Object.fromEntries([...data].filter(([,v])=>v.trim()));
      if(result.stars)result.stars=Number(result.stars);
      return result;
    }
    if(mode==='settings')return {mode:data.get('mode')};
    if(mode==='define'){
      const fields=[...form.querySelectorAll('.cl-field')].map(el=>Object.fromEntries([...el.querySelectorAll('input,select')].map(n=>[n.name,n.type==='checkbox'?n.checked:n.value.trim()])));
      return {name:data.get('name'),layout:data.get('layout'),fields,template:data.get('template'),
        organize:data.has('enabled'),instructions:data.get('instructions'),
        ...(formType.id?{category:formType.id,expected_revision:formType.revision}:{})};
    }
    if(editCategory!==formType.id||data.has('category')&&data.get('category')!==formType.id)throw Error('Wait for the selected category to load.');
    const fields=Object.create(null);
    for(const f of formType.fields){
      const value=data.get('field-'+f.key);
      if(!value){if(f.required)throw Error('Enter a value for '+f.label+'.');continue;}
      try{fields[f.key]=['boolean','number','json'].includes(f.type)?JSON.parse(value):value;}
      catch{throw Error('Check the '+f.label+' value.');}
    }
    return {title:data.get('title'),category:editCategory,summary:data.get('summary'),fields_json:JSON.stringify(fields),template:data.get('template'),
      ...(entry?{id:entry.id,expected_revision:entry.revision}:{})};
  }
  async function save(action,body){
    if(saving)return;
    saving=true;
    const form=get('form.cl-form');
    for(const el of form.elements)el.disabled=true;
    status('Saving…');
    try{
      const result=await request(action,body,draftKey);
      if(!valid())return;
      invalidate();
      if(action==='define'){category=result.id;if(category==='film')filmView='';}
      if(action==='log_film'||action==='put'){
        category=result.category;
        if(category==='film'&&(!title||action==='log_film'&&filmStatus!==body.status))filmStatus='';
      }
      if((action==='put'||action==='log_film')&&title)title=body.title.trim();
      if(action==='remove')title='';
      query='';offset=0;dirty=false;editing=false;
      await load();
    }finally{
      saving=false;
      if(form.isConnected)for(const el of form.elements)el.disabled=false;
    }
  }
  function showError(error){if(valid())status(error.message||'Try again.');}
  function listen(type,fn){
    container.addEventListener(type,e=>{Promise.resolve(fn(e)).catch(showError);},{signal});
  }
  listen('keydown',e=>{
    if(e.key==='Escape'&&!e.isComposing&&get('form[data-search]:not([hidden])')){
      e.preventDefault();e.stopPropagation();return toggleSearch();
    }
    if(!editing||mode!=='define'||e.isComposing||saving)return;
    if(e.key==='Escape'&&!e.target.matches('select,textarea')){
      e.preventDefault();if(mayLeave())return load();
    }
    if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){
      e.preventDefault();get('form.cl-designer').requestSubmit();
    }
  });
  listen('change',e=>{
    if(e.target.name==='film-sort'){filmSort=e.target.value;offset=0;return load();}
  });
  listen('input',async e=>{
    if(!editing)return;
    dirty=true;draftKey=crypto.randomUUID();
    if(e.target.name==='category'){
      const turn=++formSeq;
      editCategory=e.target.value;
      const type=await spec(editCategory);
      if(!valid()||!editing||mode!=='put'||formSeq!==turn)return;
      formType=type;get('[data-fields]').innerHTML=fieldInputs(type,{});
    }
    preview();
  });
  listen('submit',async e=>{
    e.preventDefault();
    if(e.target.matches('[data-search]')){
      query=e.target.querySelector('input').value.trim();offset=0;return load();
    }
    await save(mode,payload(e.target));
  });
  listen('click',async e=>{
    const control=e.target.closest('[data-collection]');
    if(!control||saving)return;
    const {collection:action,i,key}=control.dataset;
    switch(action){
      case 'find':return toggleSearch();
      case 'new-category':return design();
      case 'customize':return design(category);
      case 'preferences':return preferences();
      case 'settings-link':if(mayLeave())onSettings();return;
      case 'add-field':
        get('[data-fields]').insertAdjacentHTML('beforeend',fieldRow());
        dirty=true;draftKey=crypto.randomUUID();get('.cl-field:last-child input').focus();return;
      case 'drop-field':control.closest('.cl-field').remove();dirty=true;draftKey=crypto.randomUUID();return preview();
      case 'film-view':
        if(lastShelf){
          filmView=control.dataset.layout;
          paint(lastShelf);
          get('[data-collection=film-view]')?.focus({preventScroll:true});
        }
        return;
      case 'film-status':filmStatus=control.dataset.status;offset=0;return load();
      case 'new-entry':{
        const standard={status:'text',impression:'text',artwork:'text',stars:'number'};
        return category==='film'&&selected()?.fields?.every(f=>standard[f.key]===f.type)?logFilm():edit();
      }
      case 'edit-entry':return edit(items[i]);
      case 'remove':
        if(confirm('Remove this entry from the collection? The original note stays in Notes.'))
          return save('remove',{id:entry.id,expected_revision:entry.revision});
        return;
      case 'cancel':if(mayLeave())return load();return;
      case 'category':category=key;query='';title='';offset=0;return load();
      case 'legacy':return onLegacy(items[i]);
      case 'item':{
        const item=items[i];
        if(item.category!=='film'&&item.legacy_id&&item.count===1&&!types.find(t=>t.id===item.category)?.template)return onLegacy(item);
        previousOffset=offset;previousScroll=root.scrollTop;
        container.dataset.previous=category;
        title=item.title;category=item.category;offset=0;formType=null;
        return load();
      }
      case 'source':return onOriginal(items[i].source);
      case 'back':title='';category=container.dataset.previous||'';offset=previousOffset;return load({restore:previousScroll});
      case 'next':offset=Number(control.dataset.offset);return load();
      case 'prev':offset=Math.max(0,offset-20);return load();
    }
  });
  void load();
  return {canLeave:mayLeave,dispose(){seq++;ctrl.abort();container.remove();},
    refresh(){if(!editing&&!saving&&!document.hidden&&!get('[data-search] input:focus'))void load({quiet:true});}};
}
