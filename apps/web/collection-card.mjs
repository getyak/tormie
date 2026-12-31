import {activeTranslator} from './interface-language.mjs';
import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';
import {covers,statusLabel,statuses} from './desktop-films.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const copy=value=>JSON.parse(JSON.stringify(value));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const dateText=value=>{const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):'';};
const iconFor=category=>category?.id==='film'?'film':category?.id==='book'?'book':'library';
const t=(key,args={})=>activeTranslator()(key,args);
function fieldLabel(category,field){
  if(category?.id==='film'){
    if(field.key==='status')return t('film.viewingStatus');
    if(field.key==='impression')return t('collections.impression');
    if(field.key==='stars')return t('collections.yourRating');
    if(field.key==='artwork')return t('film.coverIllustration');
  }else if(category?.id==='book'){
    if(field.key==='impression')return t('collections.impression');
    if(field.key==='status')return t('collections.categoryLabel');
  }
  return field.label||field.key;
}
function formatValue(field,value){
  if(field.type==='boolean')return value?t('collections.yes'):t('collections.no');
  if(field.type==='json')return JSON.stringify(value);
  return String(value??'');
}
function safeJson(value){try{return JSON.parse(JSON.stringify(value));}catch{return null;}}

// A saved Library entry returned with the Agent's reply. Film and book values
// use their own controls; custom categories follow the saved field schema.
export function renderCollectionCard(card,{request,onSource,onUpdate}={}){
  if(!UUID.test(card?.id||'')||(card.state!=='dismissed'&&(!card.profile||!card.category)))return null;
  const root=document.createElement('section');
  root.className='collection-card';
  root.tabIndex=-1;
  let current=copy(card);
  let mode='summary';
  let draft=null;
  let busy=false;
  let note='';
  let noteError=false;
  let conflict=false;
  let queued=null;
  let focusRequest='';

  const active=()=>current.state!=='dismissed';
  const isFilm=()=>current.category?.id==='film';
  const isBook=()=>current.category?.id==='book';
  const draftFrom=()=>({title:current.profile.title,summary:current.profile.summary,fields:copy(current.profile.fields||{})});

  async function post(action,payload){
    if(current.state==='saved'&&current.target)payload.expected_revision=current.target.revision;
    const result=await request('/library/collections/cards/'+action,
      {method:'POST',body:payload,idempotencyKey:crypto.randomUUID()});
    if(!result?.id)throw new Error(t('contact.error'));
    current=copy(result);
    onUpdate?.(copy(current));
    return current;
  }
  function errorMessage(error){
    if(error?.status===409||error?.code==='collection_changed')return t('desktop.savedVersionChanged');
    return error?.message||t('contact.error');
  }
  function handleError(error,{forceConflict=false}={}){
    conflict=forceConflict||error?.status===409||error?.code==='collection_changed';
    note=errorMessage(error);noteError=true;
  }
  async function act(operation){
    if(busy)return;
    busy=true;note='';noteError=false;draw();
    try{await operation();}
    catch(error){handleError(error);}
    finally{busy=false;draw();}
  }

  function summaryMarkup(){
    const profile=current.profile,fields=profile.fields||{},schema=current.schema||[],category=current.category||{};
    const hidden=new Set(isFilm()?['status','impression','stars','artwork']:isBook()?['status','impression']:[]);
    const extras=schema.filter(field=>!hidden.has(field.key)&&fields[field.key]!==undefined&&fields[field.key]!==null&&fields[field.key]!=='');
    const content=[];
    if(isFilm()){
      const status=typeof fields.status==='string'?fields.status:'';
      const stars=Number.isInteger(fields.stars)?fields.stars:0;
      content.push(`<div class="collection-quick" role="group" aria-label="${esc(t('film.viewingStatus'))}">${statuses.map(value=>`<button type="button" data-collection-quick="status" data-value="${esc(value)}" aria-pressed="${status===value}"${busy?' disabled':''}>${esc(statusLabel(value))}</button>`).join('')}</div>`);
      content.push(`<div class="collection-stars" role="group" aria-label="${esc(t('collections.yourRating'))}">${[1,2,3,4,5].map(value=>`<button type="button" data-collection-quick="stars" data-value="${value}" aria-label="${esc(t('film.outOfFive',{value}))}" aria-pressed="${stars>=value}"${busy?' disabled':''}><span aria-hidden="true">★</span></button>`).join('')}${stars?'':'<small>'+esc(t('collections.unrated'))+'</small>'}</div>`);
    }else{
      const status=typeof fields.status==='string'?fields.status.trim():'';
      if(status)content.push(`<p class="collection-status"><span>${esc(statusLabel(status))}</span></p>`);
    }
    const impression=typeof fields.impression==='string'?fields.impression.trim():'';
    if(impression)content.push(`<p class="collection-impression">${esc(impression)}</p>`);
    else if(profile.summary&&profile.summary!==profile.title)content.push(`<p class="collection-impression">${esc(profile.summary)}</p>`);
    if(extras.length)content.push('<dl class="collection-fields">'+extras.map(field=>`<div><dt>${esc(fieldLabel(category,field))}</dt><dd>${esc(formatValue(field,fields[field.key]))}</dd></div>`).join('')+'</dl>');
    if(conflict)content.push(conflictMarkup());
    const source=onScreenSource();
    return `<header class="collection-head">
      <span class="collection-icon" aria-hidden="true">${icon(iconFor(category),18)}</span>
      <div><small>${esc(category.name||'')}${current.occurred_at?' · '+esc(dateText(current.occurred_at)):''}</small><strong>${esc(profile.title)}</strong></div>
    </header>
    ${content.join('')}
    <footer class="collection-actions">
      <div class="collection-links">
        ${source?'<button type="button" class="collection-link" data-collection-action="source">'+esc(t('collections.openNote'))+'</button>':''}
        <button type="button" class="collection-link" data-collection-action="dismiss"${busy?' disabled':''}>${esc(t('contact.dismiss'))}</button>
      </div>
      <span class="collection-spacer"></span>
      ${current.previous?'<button type="button" data-collection-action="undo"'+(busy?' disabled':'')+'>'+esc(t('trash.undo'))+'</button>':''}
      <button type="button" data-collection-action="edit"${busy?' disabled':''}>${esc(t('collections.editEntry'))}</button>
    </footer>`;
  }
  function onScreenSource(){return current.source&&typeof onSource==='function'?current.source:null;}
  function conflictMarkup(){
    return `<div class="collection-conflict" role="alert">
      <p>${esc(t('desktop.savedVersionChanged'))}</p>
      <button type="button" data-collection-action="refresh"${busy?' disabled':''}>${esc(t('prefs.refresh'))}</button>
    </div>`;
  }
  function editorMarkup(){
    const profile=draft||draftFrom(),fields=profile.fields||{},category=current.category||{},schema=current.schema||[];
    const film=isFilm(),book=isBook(),special=new Set(film?['status','impression','stars','artwork']:book?['status','impression']:[]);
    const controls=[];
    const field=(key)=>schema.find(item=>item.key===key);
    const titleLabel=film?t('collections.filmTitle'):t('collections.entryLabel');
    controls.push(`<label class="collection-wide">${esc(titleLabel)}<input name="title" required maxlength="160" autocomplete="off" value="${esc(profile.title)}"></label>`);
    if(film||book){
      const statusField=field('status');
      if(statusField){
        const status=typeof fields.status==='string'?fields.status:'';
        const choices=film?[...statuses]:[...new Set(['Want to read','Reading','Read',status].filter(Boolean))];
        controls.push(`<label>${esc(fieldLabel(category,statusField))}<select data-field="status">${!film&&!status?'<option value=""></option>':''}${choices.map(value=>`<option value="${esc(value)}" ${status===value?'selected':''}>${esc(film?statusLabel(value):value)}</option>`).join('')}</select></label>`);
      }
      if(film&&field('stars')){
        const stars=Number.isInteger(fields.stars)?fields.stars:0;
        controls.push(`<label>${esc(fieldLabel(category,field('stars')))}<select data-field="stars"><option value="">${esc(t('collections.unrated'))}</option>${[1,2,3,4,5].map(value=>`<option value="${value}" ${stars===value?'selected':''}>${value} ★</option>`).join('')}</select></label>`);
      }
      if(field('impression'))controls.push(`<label class="collection-wide">${esc(fieldLabel(category,field('impression')))}<textarea data-field="impression" rows="3" maxlength="1000" placeholder="${esc(t('collections.impressionPlaceholder'))}">${esc(fields.impression||'')}</textarea></label>`);
      if(film&&field('artwork')){
        const artwork=typeof fields.artwork==='string'?fields.artwork:'';
        controls.push(`<label>${esc(fieldLabel(category,field('artwork')))}<select data-field="artwork"><option value="">${esc(t('film.auto'))}</option>${covers.map(value=>`<option value="${esc(value)}" ${artwork===value?'selected':''}>${esc(value)}</option>`).join('')}</select></label><p class="collection-hint">${esc(t('collections.coverAutoHint'))}</p>`);
      }
    }
    for(const item of schema){
      if(special.has(item.key))continue;
      const label=esc(fieldLabel(category,item))+(item.required?' *':'');
      const value=fields[item.key];
      if(item.type==='boolean')
        controls.push(`<label class="collection-check"><input type="checkbox" data-field="${esc(item.key)}" ${value===true?'checked':''}>${label}</label>`);
      else if(item.type==='json')
        controls.push(`<label class="collection-wide">${label}<textarea data-field="${esc(item.key)}" rows="3" spellcheck="false">${esc(value===undefined?'':JSON.stringify(value,null,2))}</textarea></label>`);
      else{
        const type=item.type==='number'?'number':item.type==='date'?'date':'text';
        const text=value===undefined||value===null?'':String(value);
        controls.push(`<label>${label}<input type="${type}" data-field="${esc(item.key)}" ${type==='number'?'step="any"':''} ${type==='text'?'maxlength="1000"':''} value="${esc(text)}"${item.required?' required':''}></label>`);
      }
    }
    return `<form class="collection-editor" novalidate>
      <div class="collection-grid">${controls.join('')}</div>
      ${conflict?conflictMarkup():''}
      <footer class="collection-actions">
        <button type="button" class="collection-link" data-collection-action="cancel"${busy?' disabled':''}>${esc(t('ios.cancel'))}</button>
        <span class="collection-spacer"></span>
        <button type="button" class="collection-primary" data-collection-action="save"${busy?' disabled':''}>${esc(t('ios.save'))}</button>
      </footer>
    </form>`;
  }
  function readForm(form){
    const title=form.querySelector('[name="title"]').value.trim();
    if(!title)throw new Error(t('collections.enterValue',{label:isFilm()?t('collections.filmTitle'):t('collections.entryLabel')}));
    const schema=current.schema||[],category=current.category||{},fields={};
    for(const item of schema){
      const control=form.querySelector('[data-field="'+CSS.escape(item.key)+'"]');
      if(!control)continue;
      const label=fieldLabel(category,item);
      if(item.type==='boolean'){fields[item.key]=control.checked;continue;}
      const raw=String(control.value??'').trim();
      if(!raw){
        if(item.required)throw new Error(t('collections.enterValue',{label}));
        continue;
      }
      if(item.type==='number'){
        const value=Number(raw);
        if(!Number.isFinite(value))throw new Error(t('collections.checkValue',{label}));
        if(isFilm()&&item.key==='stars'&&(!Number.isInteger(value)||value<1||value>5))throw new Error(t('collections.checkValue',{label}));
        fields[item.key]=value;
      }else if(item.type==='json'){
        try{fields[item.key]=JSON.parse(raw);}catch{throw new Error(t('collections.checkValue',{label}));}
      }else fields[item.key]=raw;
    }
    return {title,summary:current.profile.summary||title,fields};
  }
  async function quickSave(field,value){
    if(busy||!active())return;
    const profile=copy(current.profile);
    profile.fields=copy(profile.fields||{});
    if(field==='status')profile.fields.status=value;
    if(field==='stars'){
      const n=Number(value);
      if(profile.fields.stars===n)delete profile.fields.stars;else profile.fields.stars=n;
    }
    void act(async()=>{
      conflict=false;
      await post('save',{card_id:current.id,profile});
      note=t('prefs.saved');
    });
  }
  function draw(){
    root.dataset.collectionCardId=current.id;
    root.dataset.collectionCardState=current.state;
    root.dataset.collectionCardMode=mode;
    root.classList.toggle('is-busy',busy);
    if(!active()){
      root.innerHTML=`<div class="collection-body collection-dismissed">${icon(iconFor(current.category),16)}<span>${esc(current.category?.name||'')}</span><strong>${esc(current.profile?.title||current.title||'')}</strong></div>`;
    }else{
      root.innerHTML=`<div class="collection-body">${mode==='edit'?editorMarkup():summaryMarkup()}
        <p class="collection-note" role="status" aria-live="polite"${note?' data-error="'+(noteError?'true':'false')+'"':''}>${esc(note)}</p>
      </div>`;
    }
    const focus=focusRequest?root.querySelector(focusRequest):null;
    focusRequest='';
    if(focus)focus.focus({preventScroll:true});
  }
  function cancelEdit(){
    if(queued){current=copy(queued);queued=null;}
    draft=null;mode='summary';conflict=false;note='';noteError=false;focusRequest='[data-collection-action="edit"]';draw();
  }
  root.addEventListener('click',event=>{
    const quick=event.target.closest?.('[data-collection-quick]');
    if(quick&&!busy&&active()){
      void quickSave(quick.dataset.collectionQuick,quick.dataset.value);return;
    }
    const control=event.target.closest?.('[data-collection-action]');
    if(!control||busy)return;
    const action=control.dataset.collectionAction;
    if(action==='source'){
      const source=onScreenSource();
      if(source&&onSource)onSource(copy(source));
      return;
    }
    if(action==='edit'&&active()){
      draft=draftFrom();mode='edit';conflict=false;note='';noteError=false;focusRequest='[name="title"]';draw();return;
    }
    if(action==='cancel'){cancelEdit();return;}
    if(action==='dismiss'&&active()){
      void act(async()=>{conflict=false;await post('dismiss',{card_id:current.id});note='';});
      return;
    }
    if(action==='undo'&&current.previous){
      void act(async()=>{conflict=false;await post('undo',{card_id:current.id});note=t('prefs.saved');focusRequest='[data-collection-action="edit"]';});
      return;
    }
    if(action==='refresh'){
      void act(async()=>{
        await post('refresh',{card_id:current.id});queued=null;conflict=false;note='';noteError=false;
        if(mode==='edit')draft=draftFrom();
        focusRequest=mode==='edit'?'[name="title"]':'[data-collection-action="edit"]';
      });return;
    }
    if(action==='save'){
      const form=control.closest('form');
      if(!form)return;
      let profile;
      try{profile=readForm(form);}catch(error){note=error.message;noteError=true;const status=root.querySelector('.collection-note');if(status){status.textContent=note;status.dataset.error='true';}return;}
      draft=profile;
      void act(async()=>{
        conflict=false;
        await post('save',{card_id:current.id,profile});
        mode='summary';draft=null;queued=null;conflict=false;note=t('prefs.saved');noteError=false;
        focusRequest='[data-collection-action="edit"]';
      });return;
    }
  });
  root.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){
      if(mode!=='edit')return;
      event.preventDefault();event.stopPropagation();
      if(busy)return;
      cancelEdit();
      return;
    }
    if(event.key!=='Enter'||!(event.metaKey||event.ctrlKey)||busy||mode!=='edit')return;
    const save=root.querySelector('[data-collection-action="save"]');
    if(!save)return;
    event.preventDefault();event.stopPropagation();
    save.click();
  });
  root.addEventListener('submit',event=>{
    if(event.target.matches?.('.collection-editor')){
      event.preventDefault();
      root.querySelector('[data-collection-action="save"]')?.click();
    }
  });
  // Keep local editing alive across background message refreshes.
  root.updateCard=next=>{
    if(!next||next.id!==current.id)return;
    if(busy||mode==='edit'||conflict){
      if(!queued||Number(next.target?.revision||0)>=Number(queued.target?.revision||0))queued=copy(next);
      return;
    }
    if(same(current,next))return;
    current=copy(next);draft=null;note='';noteError=false;
    draw();
  };
  draw();
  return root;
}
