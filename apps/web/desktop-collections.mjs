import {renderContact} from './contact-card.mjs';
import { libraryHeader, toggleLibrarySearch } from './desktop-library-header.mjs';
import {escapeHTML as esc} from './api.mjs';
import {artworkPicker,covers,filmBar,filmCard,filmRow,filmDetail,poster,stars,statuses,statusLabel} from './desktop-films.mjs';
import {icon} from './desktop-icons.mjs';
import {activeTranslator} from './interface-language.mjs';
const tr=(key,args={})=>activeTranslator()(key,args);

const button=(label,action,extra='')=>`<button type="button" data-collection="${action}" ${extra}>${label}</button>`;
const primary='class="cl-primary"';
const options=(list,value)=>list.map(([k,v])=>`<option value="${esc(k)}" ${value===k?'selected':''}>${esc(v)}</option>`).join('');
const date=v=>new Date(v).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
const dateTime=v=>new Date(v).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
const display=v=>v==null?'':typeof v==='object'?JSON.stringify(v):String(v);
const layouts=()=>[['list',tr('capture.list')],['gallery',tr('collections.gallery')],['timeline',tr('library.timeline')]];
const kinds=()=>[['text',tr('library.formatText')],['number',tr('collections.number')],['boolean',tr('collections.yesNo')],['date',tr('collections.date')],['json','JSON']];
const hintKeys={person:'collections.hintPerson',film:'collections.hintFilm',book:'collections.hintBook'};
const hint=category=>hintKeys[category]?tr(hintKeys[category]):'';
const categoryName=type=>!type?'':type.id==='person'?tr('library.personPlural'):type.id==='film'?tr('library.filmPlural'):type.id==='book'?tr('library.bookPlural'):type.name;
const fieldLabelKeys={
  person:{observation:'library.observation',event:'collections.fieldTogether'},
  film:{status:'ios.taskStatus',impression:'collections.impression',stars:'collections.fieldRating',artwork:'film.coverIllustration'},
  book:{status:'ios.taskStatus',impression:'collections.fieldBookImpression'}
};
const fieldLabel=(type,field)=>{const key=field?fieldLabelKeys[type?.id]?.[field.key]:null;return key?tr(key):(field?.label||field?.key||'');};

// An owner's correction supersedes the organizer's earlier interpretation.
// Keep quoted evidence separate, even when it happens to match the summary.
export function personDetails(item) {
  const summary = item.summary?.trim();
  const observation = display(item.fields?.observation).trim();
  const event = display(item.fields?.event).trim();
  const first = item.corrected_at ? summary : observation || summary;
  const lines = [first];
  if (!item.corrected_at && event && !first?.includes(event)) lines.push(event);
  if (summary && summary !== item.source?.quote?.trim() && !lines.includes(summary) &&
      !lines.some(line => line && summary.includes(line))) lines.push(summary);
  return lines.filter(Boolean);
}

export function personSource(item, attributes, shown = personDetails(item)) {
  const source = item.source;
  if (!source?.record_id || !Number.isSafeInteger(source.version) || source.version < 1) return '';
  const label = tr('library.openOriginalVersion',{version:source.version});
  const quote = source.quote?.trim();
  const excerpt = quote && !shown.includes(quote) ? '<span class="person-quote">'+esc(quote)+'</span>' : '';
  return `<button type="button" class="person-source" ${attributes}>
    <span class="person-origin">${icon('records',16)}${esc(label)}${icon('right',14)}</span>${excerpt}
  </button>`;
}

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

export function mountCollections({root,call,current,cache,sections,onOriginal,onLegacy,onSettings,assetURL,initial}){
  const ctrl=new AbortController(),{signal}=ctrl;
  const valid=()=>!signal.aborted&&current();
  const container=document.createElement('div');
  container.className='library-content';root.replaceChildren(container);
  const get=s=>container.querySelector(s);
  const request=(action,body={},idempotencyKey)=>call('/library/collections/'+action,{method:'POST',body,signal,idempotencyKey});
  let category='',title='',query='',offset=0,types=[],items=[],settings={},mentions=null,profileHistory=[],seq=0,editing=false,saving=false;
  let formType,entry,draftKey,dirty=false,previousOffset=0,previousScroll=0;
  let filmStatus='',filmSort='recent',filmView='',lastShelf;
  if(initial){
    if(typeof initial.category==='string')category=initial.category;
    if(typeof initial.title==='string')title=initial.title;
    if(typeof initial.query==='string')query=initial.query;
    if(typeof initial.filmStatus==='string')filmStatus=initial.filmStatus;
    if(typeof initial.filmSort==='string')filmSort=initial.filmSort;
    if(typeof initial.filmView==='string')filmView=initial.filmView;
    if(Number.isSafeInteger(initial.offset)&&initial.offset>0)offset=initial.offset;
    if(title)container.dataset.previous=typeof initial.previousCategory==='string'?initial.previousCategory:category;
    if(Number.isSafeInteger(initial.previousOffset)&&initial.previousOffset>=0)previousOffset=initial.previousOffset;
    if(Number.isSafeInteger(initial.previousScroll)&&initial.previousScroll>=0)previousScroll=initial.previousScroll;
  }
  const selected=()=>types.find(t=>t.id===category);
  const status=message=>{if(valid()&&get('[role=status]'))get('[role=status]').textContent=message;};
  const draw=(html,heading='')=>{
    container.innerHTML=heading+'<div class="cl">'+html+'<p role="status" aria-live="polite"></p></div>';
  };
  const glyph=type=>icon(['person','book','film'].includes(type)?type:'library',18);
  const header=()=>libraryHeader({section:'collections',sections,query,film:category==='film',
    options:button(icon('settings',18),'preferences','class="library-icon" aria-label="'+esc(tr('collections.settings'))+'" title="'+esc(tr('collections.settings'))+'"')});
  const toggleSearch=()=>toggleLibrarySearch(container,query,()=>{query='';offset=0;return load();});
  function art(item){
    if(item.category==='film'&&item.film)return poster(item.title,item.film,assetURL);
    const src=item.image_id&&item.source&&assetURL?.({id:item.image_id},{id:item.source.record_id,version:item.source.version});
    if(src)return `<img class="cl-photo" alt="" loading="lazy" src="${esc(src)}">`;
    const letter=Array.from(item.title)[0]?.toUpperCase()||'';
    return `<span class="cl-symbol" data-kind="${esc(item.category)}" aria-hidden="true">${item.category==='person'?esc(letter):glyph(item.category)}</span>`;
  }
  function personCard(item,i,type){
    const observation=item.latest_observation||item;
    const profile=item.contact?[item.contact.relationship,item.contact.company,item.contact.alias].filter(Boolean).join(' · '):'';
    const lines=observation.contact?(item.contact.notes||'').slice(0,180):personDetails(observation).join('\n');
    const evidence=observation.evidence_kind==='self_report'?tr('library.selfReport'):categoryName(type);
    const count=tr(item.count===1?'collections.entryOne':'collections.entryMany',{count:item.count});
    return `<article class="person-observation">
      <button type="button" class="cl-card" data-collection="item" data-i="${i}">
        ${art(item)}<span class="cl-content"><strong>${esc(item.title)}</strong>
          <small>${esc(profile||evidence)} · ${date(observation.occurred_at)}</small></span>
        <span class="cl-count">${esc(count)} ${icon('right',14)}</span>
        ${lines?`<span class="person-lines">${esc(lines)}</span>`:''}
      </button>
      ${personSource(observation,`data-collection="source" data-i="${i}"`)}
    </article>`;
  }
  function card(item,i,layout){
    const type=types.find(t=>t.id===item.category),code=item.template||type?.template;
    if(item.category==='person'&&!code)return personCard(item,i,type);
    if(category==='film'&&!code){
      if(layout==='gallery')return filmCard(item,i,assetURL,date);
      if(layout==='list')return filmRow(item,i,assetURL,date);
    }
    const note=item.fields.observation||item.fields.status||item.summary;
    return `<button type="button" class="cl-card" data-collection="item" data-i="${i}" ${item.legacy_id?'aria-label="'+esc(item.title+' '+({film:tr('library.filmSingular'),book:tr('share.styleBook'),person:tr('library.personSingular')})[item.category])+'"':''}>
      ${art(item)}<span class="cl-content"><small>${esc(categoryName(type))} · ${date(item.occurred_at)}</small>
      ${code?`<div class="cl-code">${renderEntryTemplate(code,item)||esc(item.title)}</div>`:
        `<strong>${esc(item.title)}</strong><span>${esc(display(note).slice(0,180))}</span>`}
      </span><small class="cl-count">${esc(item.count===1?tr('collections.entryOne',{count:item.count}):tr('collections.entryMany',{count:item.count}))} ${icon('right',13)}</small></button>`;
  }
  function timeline(item,i){
    if(item.contact)return '<div data-profile="'+i+'"></div>';
    const custom=item.template||selected()?.template;
    const film=category==='film'&&!custom,person=category==='person'&&!custom;
    const fields=Object.entries(item.fields).filter(([k,v])=>
      (!item.legacy_id||selected()?.fields?.some(field=>field.key===k)) &&
      !(film&&(k==='status'||k==='artwork'&&covers.includes(v)||k==='stars'&&stars(v)))&&
      k!=='observation'&&v!==item.summary&&v!==item.fields.event);
    const summary=person?personDetails(item).join('\n'):item.fields.event||item.summary;
    const source=person?personSource(item,`data-collection="source" data-i="${i}"`):'';
    return `<article class="cl-event${person?' person-observation':''}"><div class="cl-meta">${date(item.occurred_at)} · ${({owner:tr('ios.researchYou'),rule:tr('collections.actorRule'),organizer:tr('collections.actorOrganizer'),agent:tr('ios.capabilityAgentFallback'),api:tr('collections.actorApi')})[item.actor]}</div>
      ${film?`<div class="film-note">${esc(item.fields.status||'')}${stars(item.fields.stars)}</div>`:''}
      ${item.image_id?art(item):''}
      ${custom?`<div class="cl-code">${renderEntryTemplate(custom,item)||esc(item.summary)}</div>`:
        `${film&&item.fields.status===summary?'':`<p>${esc(display(summary))}</p>`}${fields.length?`<dl>${fields.map(([k,v])=>`<dt>${esc(fieldLabel(selected(),selected()?.fields?.find(f=>f.key===k))||k)}</dt><dd>${esc(display(v))}</dd>`).join('')}</dl>`:''}`}
      ${source}
      <div class="cl-actions">${!person&&item.source?button(esc(tr('collections.openNote'))+' '+icon('right',13),'source',`data-i="${i}"`):''}
        ${item.legacy_id?button(esc(tr('collections.reviewInLibrary')),'legacy',`data-i="${i}"`):button(esc(tr('library.edit')),'edit-entry',`data-i="${i}"`)}
      </div></article>`;
  }
  function paint(data){
    items=data.items;
    mentions=title&&category==='person'?data.mentions||null:null;
    profileHistory=title&&category==='person'&&Array.isArray(mentions?.history)?mentions.history:[];
    if(data.categories)types=data.categories;
    settings=data.settings||settings;
    const active=selected(),films=category==='film',shelf=films&&!title;
    lastShelf=shelf?data:null;
    const layout=shelf&&filmView&&active?.layout!=='timeline'?filmView:(active?.layout||'list');
    const tabs=[{id:'',name:tr('ios.appsCatAll')},...types.map(t=>({...t,name:categoryName(t)}))];
    const mentionItems=title&&category==='person'&&Array.isArray(mentions?.items)?mentions.items:[];
    const mentionSection=mentionItems.length?`<section class="cl-mentions"><h2>${esc(tr('collections.moreMentions',{name:title}))}</h2>
      <p>${esc(tr('collections.moreMentionsHint'))}</p>
      ${mentionItems.map((item,index)=>`<article class="cl-mention">
        <button type="button" class="cl-mention-open" data-collection="mention" data-i="${index}">
          <small>${date(item.captured_at)}</small><span>${esc(item.preview)}</span>
        </button>
        ${item.ref.coordinate==='original_text'?`<button type="button" class="cl-mention-add" data-collection="add-mention" data-i="${index}">${esc(tr('collections.addToTimeline'))}</button>`:''}
      </article>`).join('')}</section>`:'';
    const relatedPeople=title&&category==='person'&&Array.isArray(mentions?.related)?mentions.related:[];
    const relatedSection=relatedPeople.length?`<section class="cl-mentions cl-related"><h2>${esc(tr('collections.mentionedTogether'))}</h2>
      <p>${esc(tr('collections.mentionedTogetherHint',{name:title}))}</p>
      ${relatedPeople.map((item,index)=>`<article class="cl-mention cl-related-person">
        <button type="button" class="cl-mention-open" data-collection="person-link" data-title="${esc(item.title)}">
          <span><strong>${esc(item.title)}</strong></span>
          <small>${esc(tr('collections.sharedNotes',{count:item.count}))}${item.latest?.captured_at?' · '+esc(date(item.latest.captured_at)):''}</small>
          ${item.latest?.preview?`<span>${esc(item.latest.preview)}</span>`:''}
        </button>
        ${item.latest?.ref?`<button type="button" class="cl-mention-add" data-collection="related-note" data-i="${index}" aria-label="${esc(tr('collections.openNote'))} · ${esc(item.title)}">${esc(tr('collections.openNote'))}</button>`:''}
      </article>`).join('')}</section>`:'';
    const detail=title&&category!=='film'?`${button(icon('left',16)+esc(tr('library.collections')),'back','class="library-back"')}
      <header class="cl-profile">${items.length?art(items[0]):''}<div><small>${esc(categoryName(active))} · ${esc(data.total===1?tr('collections.entryOne',{count:data.total}):tr('collections.entryMany',{count:data.total}))}</small>
      <h1>${esc(title)}</h1></div>${button(esc(tr('library.addEntry')),'new-entry',primary)}</header>
      ${category==='person'&&settings.contact_cards&&!offset&&items.length&&!items[0].contact?button(esc(tr('contact.create')),'contact','data-i="0"'):''}`:'';
    const tools=`<div class="cl-tools">
      <nav class="cl-tabs library-filters" aria-label="${esc(tr('collections.categories'))}">
        ${tabs.map(t=>button((t.id?glyph(t.id):'')+esc(t.name)+(t.count?`<small>${t.count}</small>`:''),'category',`data-key="${esc(t.id)}" aria-pressed="${category===t.id}"`)).join('')}
      </nav>
      <div class="cl-actions">
        ${category==='person'&&settings.contact_cards?button(icon('plus',16)+esc(tr('contact.create')),'contact',primary):''}
        ${active?button(icon('settings',15)+esc(tr('share.customize')),'customize'):button(esc(tr('agent.reviewSources')),'legacy')}
        ${button(icon('plus',16)+esc(tr('collections.newCategory')),'new-category')}
      </div></div>`;
    const noMatches=(query||shelf&&filmStatus)&&!title;
    const emptyIcon=noMatches?'search':Object.hasOwn(hintKeys,category)?category:'library';
    const empty=`<div class="library-empty"><span>${icon(emptyIcon,24)}</span>
      <h2>${noMatches?esc(tr('collections.noMatches')):title?esc(tr('collections.noEntriesLeft')):esc(active?categoryName(active):tr('collections.yourCollections'))}</h2>
      <p>${noMatches?esc(shelf&&filmStatus?tr('collections.tryViewingStatus'):tr('collections.tryTitlePhrase')):esc(hint(category)||tr('collections.hintFallback'))}</p></div>`;
    const entries=items.map(title?timeline:(item,i)=>card(item,i,layout)).join('')||empty;
    const content=films&&title?
      filmDetail(title,data,assetURL,entries,button(icon('left',16)+esc(container.dataset.previous==='film'?tr('library.filmPlural'):tr('library.collections')),'back','class="library-back"')):
      (title?detail:tools)+(shelf?filmBar(data.film_counts,filmStatus,filmSort,layout):'')+
      `<div class="cl-items cl-${title?'detail':layout}${shelf?' film-shelf':''}">${entries}</div>${relatedSection}${mentionSection}`;
    draw(content+`<div class="cl-actions cl-pager">${offset?button(esc(tr('share.previous')),'prev'):''}${data.next_offset!=null?button(esc(tr('share.next')),'next',`data-offset="${data.next_offset}"`):''}</div>`,title?'':header());
    const profileSummary=profile=>[profile?.relationship,profile?.company,profile?.alias,profile?.phone,profile?.email,...(profile?.tags||[])].filter(Boolean).join(' · ');
    for(const el of container.querySelectorAll('[data-profile]')){
      const item=items[el.dataset.profile];
      el.append(renderContact({profile:item.contact,state:'saved'},call));
      const previous=profileHistory.filter(entry=>Number(entry.revision)<Number(item?.revision??Infinity));
      if(previous.length){
        el.insertAdjacentHTML('beforeend',`<details class="cl-history"><summary>${esc(tr('contact.history',{count:previous.length}))}</summary>${previous.map(entry=>{
          const label=entry.saved_at?`${dateTime(entry.saved_at)} · ${tr(entry.source==='chat'?'contact.savedChat':'contact.savedPeople')}`:tr('contact.earlier');
          const extra=profileSummary(entry.profile);
          return `<div class="cl-history-entry"><small>${esc(label)}</small><p>${esc(display(entry.profile?.notes)||'—')}</p>${extra?`<small>${esc(extra)}</small>`:''}<button type="button" class="cl-history-restore" data-collection="restore-contact" data-i="${el.dataset.profile}" data-revision="${entry.revision}">${esc(tr('contact.restore'))}</button></div>`;
        }).join('')}</details>`);
      }
      el.insertAdjacentHTML('beforeend','<div class="cl-actions">'+button(esc(tr('contact.edit')),'contact','data-i="'+el.dataset.profile+'"')+
        button(esc(tr('collections.removeEntry')),'remove-contact','data-i="'+el.dataset.profile+'"')+'</div>');
    }
  }
  function contactEditor(item){
    beginForm();mode='contact';
    const target=item?{id:item.id,title:item.title,revision:item.revision}:null;
    const card=renderContact({state:'pending',profile:item?.contact||{name:item?.title||""},target},async(path,options)=>{
      saving=true;
      try{return await call(path,{...options,signal});}finally{saving=false;}
    },{editing:true,cancel:()=>{if(mayLeave())void load();},saved:result=>{
      if(!valid())return;
      invalidate();editing=false;dirty=false;title=result.profile.name;query='';offset=0;
      container.dataset.previous='person';void load();
    }});
    draw('');get('.cl').prepend(card);root.scrollTop=0;card.querySelector('input').focus();
  }
  const key=()=>!category&&!title&&!query&&!offset?'collections':'collection:'+JSON.stringify([category,title,query,offset,...(category==='film'&&!title?[filmStatus,filmSort]:[])]);
  const invalidate=()=>{for(const k of cache.keys())if(k.startsWith('collection'))cache.delete(k);};
  async function load({restore=0,quiet=false}={}){
    const active=++seq,k=key(),saved=cache.get(k);
    editing=false;dirty=false;
    if(!quiet){
      if(saved)paint(saved);
      else if(mentions||title&&category==='person'){
        // Never leave another person's actionable mentions under the new title.
        mentions=null;
        draw(title?button(icon('left',16)+esc(tr('library.collections')),'back','class="library-back"'):'',title?'':header());
        status(tr('library.loading'));
      }else if(!types.length||get('.cl-form'))draw('',header());
      root.scrollTop=restore;
    }
    try{
      const mentionPromise=title&&category==='person'
        ?call('/library/contacts/notes',{method:'POST',body:{title},signal}).catch(()=>null)
        :Promise.resolve(null);
      const categoryPromise=(title||category)&&!types.length?request('browse',{}).catch(()=>null):Promise.resolve(null);
      let data=category==='film'&&!title?
        await request('films',{sort:filmSort,...(filmStatus?{status:filmStatus}:{}),...(query?{query}:{}),offset}):
        await request(title?'read':'browse',{...(category?{category}:{}),...(title?{title}:query?{query}:{}),offset});
      const categoryData=await categoryPromise;
      if(categoryData&&!data.categories&&Array.isArray(categoryData.categories)){
        data={...data,categories:categoryData.categories,...(categoryData.settings?{settings:{...categoryData.settings,...(data.settings||{})}}:{})};
      }
      const personMentions=await mentionPromise;
      if(!valid()||active!==seq||editing)return;
      if(personMentions)data.mentions=personMentions;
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
  const mayLeave=()=>!saving&&(!dirty||confirm(tr('collections.discardChanges')));
  const back=()=>button(icon('left',16)+esc(tr('ios.cancel')),'cancel','class="library-back"');
  function beginForm(){
    editing=true;dirty=false;seq++;draftKey=crypto.randomUUID();
  }
  function form(heading,content,action=tr('ios.noteAccessSave')){
    beginForm();
    draw(back()+`<form class="cl-form"><h1>${esc(heading)}</h1>${content}<div class="cl-actions">
      <button class="cl-primary" type="submit">${esc(action)}</button>${button(esc(tr('ios.cancel')),'cancel')}</div></form>`);
    root.scrollTop=0;
  }
  const input=(label,name,value='',extra='')=>`<label>${esc(label)}<input name="${name}" value="${esc(String(value))}" ${extra}></label>`;
  const select=(label,name,list,value)=>`<label>${esc(label)}<select name="${name}">${options(list,value)}</select></label>`;
  function fieldRow(field={}){
    return `<div class="cl-field">${input(tr('collections.fieldName'),'label',field.label||'','required maxlength="160"')}
      ${input(tr('collections.fieldKey'),'key',field.key||'','required pattern="[a-zA-Z][a-zA-Z0-9_]{0,47}"')}
      ${select(tr('ios.filterType'),'type',kinds(),field.type||'text')}
      <label><input type="checkbox" name="required" ${field.required?'checked':''}>${esc(tr('collections.required'))}</label>
      ${button(icon('trash',15),'drop-field','aria-label="'+esc(tr('collections.removeField'))+'"')}</div>`;
  }
  const codeEditor=(value='',entryOnly=false)=>`<details class="cl-template" ${value?'open':''}>
    <summary>${entryOnly?esc(tr('collections.entryTemplate')):icon('code',18)+esc(tr('collections.customTemplate'))+icon('right',16)}</summary>
    <p>${esc(tr('collections.templateHelp',{syntax:'{{title}}, {{summary}}, {{date}} or {{fields.key}}'}))}</p>
    <textarea name="template" maxlength="6000" spellcheck="false" aria-label="${esc(tr('collections.htmlTemplate'))}" placeholder="&lt;strong&gt;{{title}}&lt;/strong&gt;&lt;p&gt;{{summary}}&lt;/p&gt;">${esc(value)}</textarea>
    <div class="cl-code" data-preview></div></details>`;
  function preview(){
    const code=get('[name=template]')?.value;
    const target=get('[data-preview]');
    if(!target)return;
    const fields=Object.fromEntries([...container.querySelectorAll('.cl-field')].map(row=>[row.querySelector('[name=key]').value,row.querySelector('[name=label]').value]));
    const log=mode==='log_film'?payload(get('form.cl-form')):null;
    target.innerHTML=code?renderEntryTemplate(code,{title:get('[name=title]')?.value||get('[name=name]')?.value||tr('ios.editorTitle'),
      summary:get('[name=summary]')?.value||log?.impression||log?.status||tr('collections.previewEntry'),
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
    return `<fieldset class="cl-layout"><legend>${esc(tr('collections.layout'))}</legend>
      <div>${layouts().map(([key,name])=>`<label>
        <input type="radio" name="layout" value="${key}" ${key===selected?'checked':''}>
        <span class="cl-sample"><svg aria-hidden="true" viewBox="0 0 92 56" fill="currentColor">${diagrams[key]}</svg>
        <i>${icon('check',12)}</i></span>${name}</label>`).join('')}</div></fieldset>`;
  }
  function organization(type){
    return `<section class="cl-organization">
      <label class="cl-toggle"><span>${icon('sliders',18)}${esc(tr('collections.organizationToggle'))}</span>
        <input name="enabled" type="checkbox" role="switch" ${type.organize?'checked':''}></label>
      <div class="cl-guidance">
        <label>${esc(tr('collections.whatBelongs'))}
          <textarea name="instructions" rows="3" maxlength="2000" placeholder="${esc(hint(type.id)||tr('collections.hintPlaceholder'))}">${esc(type.instructions||'')}</textarea>
        </label>
        <p>${settings.organizing?'':esc(tr('collections.organizationOff'))+' '}${esc(tr('collections.organizationNote'))}</p>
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
        ${button(icon('left',16)+'<span>'+esc(tr('library.collections'))+'</span>','cancel','aria-label="'+esc(tr('collections.backToCollections'))+'"')}
        <h1 id="cl-heading">${id?esc(tr('collections.customizeCategory')):esc(tr('collections.newCategory'))}</h1>
        <button class="cl-primary" type="submit">${id?esc(tr('ios.noteAccessSave')):esc(tr('agent.mdOpCreate'))}</button>
      </header>
      <div class="cl-design-content">
        <label class="cl-name">
          <svg viewBox="0 0 36 32" width="36" height="32" fill="currentColor" aria-hidden="true">
            <path d="M2 7q0-4 4-4h8l4 4h12q4 0 4 4v14q0 4-4 4H6q-4 0-4-4Z" opacity=".82"/>
            <rect x="5" y="9" width="26" height="13" rx="2" fill="var(--paper,#fff)"/>
            <path d="M1 15q0-3 3-3h28q3 0 3 3l-1 11q0 3-4 3H6q-4 0-4-3Z"/>
          </svg>
          <input type="text" name="name" aria-label="${esc(tr('collections.categoryName'))}" autocomplete="off" required maxlength="160"
            value="${esc(type.name)}" placeholder="${esc(tr('collections.categoryName'))}">
        </label>
        ${layoutChoices(type.layout)}
        <div class="cl-options">
          ${organization(type)}
          <section class="cl-fields">
            <div class="cl-fields-title"><h2>${icon('sidebar',18)}${esc(tr('collections.fields'))}</h2>
              ${button(icon('plus',15)+esc(tr('collections.addField')),'add-field','class="cl-field-add"')}</div>
            <div data-fields>${type.fields.map(fieldRow).join('')}</div>
            <p>${esc(tr('collections.fieldsHint'))}</p>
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
      const label=fieldLabel(type,f)+(f.required?' *':'');
      if(type.id==='film'){
        if(f.key==='status'&&(!value||statuses.includes(value)))return select(label,name,['',...statuses].map(v=>[v,v?statusLabel(v):'—']),value);
        if(f.key==='artwork'&&f.type==='text'&&(!value||covers.includes(value)))return artworkPicker(name,value);
        if(f.key==='stars'&&f.type==='number'&&(value===undefined||stars(value)))return rating(name,value);
      }
      if(f.type==='json')return `<label>${esc(label)} · JSON<textarea name="${name}" ${required}>${esc(value===undefined?'':JSON.stringify(value,null,2))}</textarea></label>`;
      if(f.type==='boolean')return select(label,name,[['','—'],['true',tr('collections.yes')],['false',tr('collections.no')]],display(value));
      return input(label,name,value??'',`type="${f.type}" ${f.type==='number'?'step="any"':''} ${required}`);
    }).join('');
  }
  function rating(name,value){
    return select(tr('collections.yourRating'),name,[['',tr('collections.unrated')],...[1,2,3,4,5].map(n=>[String(n),'★'.repeat(n)])],String(value));
  }
  function logFilm(){
    mode='log_film';entry=null;
    form(title?tr('film.logFilm'):tr('library.addFilm'),`${input(tr('collections.filmTitle'),'title',title,'required maxlength="160"')}
      <div class="film-log">${select(tr('ios.taskStatus'),'status',statuses.map(s=>[s,statusLabel(s)]),title?'Watched':statuses[0])}${rating('stars')}</div>
      <label>${esc(tr('collections.impression'))}<textarea name="impression" maxlength="1000" placeholder="${esc(tr('collections.impressionPlaceholder'))}"></textarea></label>
      ${artworkPicker('artwork')}
      <p>${esc(tr('collections.coverAutoHint'))}</p>
      ${codeEditor('',true)}`);
    get(title?'[name=status]':'[name=title]').focus();
  }
  async function edit(item){
    const id=item?.category||category||types[0]?.id;
    if(!id)return;
    const turn=++seq,type=await spec(id);
    if(!valid()||turn!==seq)return;
    mode='put';formSeq++;entry=item;formType=type;editCategory=id;
    form(item?tr('collections.editEntry'):tr('library.addEntry'),`${item||title?`<p>${esc(categoryName(type))}</p>`:select(tr('collections.categoryLabel'),'category',types.map(t=>[t.id,categoryName(t)]),id)}
      ${input(tr('ios.editorTitle'),'title',item?.title||title,'required maxlength="160"')}
      <label>${esc(tr('collections.entryLabel'))}<textarea name="summary" maxlength="1000" required>${esc(item?.summary||'')}</textarea></label>
      <div data-fields>${fieldInputs(type,item?.fields||{})}</div>
      ${item?.source?`<p>${esc(tr('collections.originalsUnchanged'))}</p>`:''}
      ${codeEditor(item?.template,true)}
      ${item?button(esc(tr('collections.removeEntry')),'remove','class="cl-danger"'):''}`);
    preview();get(title?'[name=summary]':'[name=title]').focus();
  }
  function preferences(){
    mode='settings';
    form(tr('collections.settings'),`<p>${esc(settings.organizing?tr('collections.settingsOn'):tr('collections.settingsOff'))}</p>
      ${button(esc(tr('collections.librarySettings')),'settings-link','class="cl-add"')}
      ${select(tr('collections.agentAccess'),'mode',[['off',tr('agent.off')],['read',tr('agent.mdRead')],['edit',tr('collections.readEdit')]],settings.mode)}
      <p>${esc(tr('collections.accessNote'))}</p>`);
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
    if(editCategory!==formType.id||data.has('category')&&data.get('category')!==formType.id)throw Error(tr('collections.categoryLoading'));
    const fields=Object.create(null);
    for(const f of formType.fields){
      const value=data.get('field-'+f.key);
      const label=fieldLabel(formType,f);
      if(!value){if(f.required)throw Error(tr('collections.enterValue',{label}));continue;}
      try{fields[f.key]=['boolean','number','json'].includes(f.type)?JSON.parse(value):value;}
      catch{throw Error(tr('collections.checkValue',{label}));}
    }
    return {title:data.get('title'),category:editCategory,summary:data.get('summary'),fields_json:JSON.stringify(fields),template:data.get('template'),
      ...(entry?{id:entry.id,expected_revision:entry.revision}:{})};
  }
  async function save(action,body){
    if(saving)return;
    saving=true;
    const form=get('form.cl-form');
    for(const el of form.elements)el.disabled=true;
    status(tr('ios.spaceSaving'));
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
  function showError(error){if(valid())status(error.message||tr('collections.tryAgain'));}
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
    if(mode==='contact')return;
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
      case 'contact':return contactEditor(items[i]);
      case 'restore-contact':{
        const item=items[Number(i)],entry=profileHistory.find(value=>value.revision===Number(control.dataset.revision));
        if(!item?.contact||!entry||!confirm(tr('contact.restoreConfirm')))return;
        control.disabled=true;
        try{
          await call('/library/contacts/save',{method:'POST',body:{target:{id:item.id,revision:item.revision,title:item.title},profile:entry.profile},idempotencyKey:crypto.randomUUID(),signal});
          if(!valid())return;
          invalidate();
          if(title===item.title&&category==='person'&&!editing)await load();
        }catch(error){
          if(valid()&&control.isConnected){control.disabled=false;showError(error);}
        }
        return;
      }
      case 'remove-contact':
        if(confirm(tr('collections.removeConfirm'))){
          await request('remove',{id:items[i].id,expected_revision:items[i].revision},crypto.randomUUID());
          if(valid()){invalidate();title='';offset=0;return load();}
        }
        return;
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
        if(confirm(tr('collections.removeConfirm')))
          return save('remove',{id:entry.id,expected_revision:entry.revision});
        return;
      case 'cancel':if(mayLeave())return load();return;
      case 'category':category=key;query='';title='';offset=0;return load();
      case 'legacy':return onLegacy(items[i]);
      case 'item':{
        const item=items[i];
        // A legacy qualifier and name are individually allowed up to 160
        // characters. Use the original Library route if read can't take both.
        if(item.category==='person'&&item.legacy_id&&item.title.length>160)return onLegacy(item);
        if(item.category==='book'&&item.legacy_id&&item.count===1&&!types.find(t=>t.id===item.category)?.template)return onLegacy(item);
        previousOffset=offset;previousScroll=root.scrollTop;
        container.dataset.previous=category;
        title=item.title;category=item.category;offset=0;formType=null;
        return load();
      }
      case 'source':return onOriginal((items[i].latest_observation||items[i]).source);
      case 'person-link':{
        title=control.dataset.title;category='person';offset=0;formType=null;
        return load();
      }
      case 'related-note':{
        const item=mentions?.related?.[Number(control.dataset.i)]?.latest;
        if(item?.ref)return onOriginal({...item.ref,quote:item.preview});
        return;
      }
      case 'mention':{
        const item=mentions?.items?.[Number(i)];
        if(item)return onOriginal({...item.ref,quote:item.preview});
        return;
      }
      case 'add-mention':{
        const item=mentions?.items?.[Number(i)],selectedTitle=title;
        if(!item||!selectedTitle||category!=='person')return;
        control.disabled=true;
        try{
          await call('/library/contacts/notes/add',{method:'POST',body:{title,record_id:item.ref.record_id,
            version:item.ref.version,quote:item.preview},idempotencyKey:crypto.randomUUID(),signal});
          if(!valid())return;
          invalidate();
          if(title===selectedTitle&&category==='person'&&!editing)await load();
        }catch(error){
          if(valid()&&control.isConnected){control.disabled=false;showError(error);}
        }
        return;
      }
      case 'back':title='';category=container.dataset.previous||'';offset=previousOffset;return load({restore:previousScroll});
      case 'next':offset=Number(control.dataset.offset);return load();
      case 'prev':offset=Math.max(0,offset-20);return load();
    }
  });
  void load({restore:Number.isSafeInteger(initial?.scroll)&&initial.scroll>0?initial.scroll:0});
  return {canLeave:mayLeave,snapshot(){return {category,title,query,offset,filmStatus,filmSort,filmView,previousCategory:container.dataset.previous||'',previousOffset,previousScroll};},dispose(){seq++;ctrl.abort();container.remove();},
    refresh(){if(!editing&&!saving&&!document.hidden&&!get('[data-search] input:focus'))void load({quiet:true});}};
}
