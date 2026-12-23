import {featuredPlaces} from './featured-places.mjs';
import {icon} from './desktop-icons.mjs';
import {capturePlaceContext,capturePlaceSelection,noteLocation,PLACE_TEXT_LIMIT,placeSearchURL} from './note-location.mjs';
import {recentPlaces,createPlaceSearch,placeNode} from './place-search.mjs';
import {activeTranslator} from './interface-language.mjs';

export function createCapturePlace({tools,row,id,platform,openExternal,placeRecords=()=>[],searchPlaces,request,canChange,onChange}) {
 const tr=(key,args)=>activeTranslator()(key,args);
 const button=document.createElement('button');
 button.type='button';
 button.className='icon-button capture-location-tool';
 button.setAttribute('aria-controls',id);
 button.setAttribute('aria-expanded','false');
 button.innerHTML=icon('location',18);
 tools.append(button);

 row.innerHTML=`<button type="button" data-place-edit>${icon('location',14)}<span></span></button>
  <button type="button" class="icon-button" data-place-remove data-interface-label="desktop.removeLocation" aria-label="${tr('desktop.removeLocation')}" title="${tr('desktop.removeLocation')}">${icon('close',13)}</button>`;
 const edit=row.querySelector('[data-place-edit]');
 const label=edit.querySelector('span');
 const panel=document.createElement('section');
 panel.id=id;
 panel.className='capture-place-picker';
 panel.popover='manual';
 panel.setAttribute('role','dialog');
 panel.setAttribute('aria-label',tr('desktop.choosePlace'));
 panel.innerHTML=`<form class="capture-place-input">
  ${icon('location',16)}<input aria-label="${tr('desktop.placeNameAddress')}" placeholder="${tr('desktop.placeNameAddress')}" maxlength="${PLACE_TEXT_LIMIT}" autocomplete="off" dir="auto" autofocus>
  <button type="submit" disabled>${tr('desktop.addPlace')}</button></form>
  <div id="${id}-results" class="capture-place-results" role="listbox" aria-label="${tr('desktop.suggestedPlaces')}" hidden></div>
  <p role="status" data-place-search-status hidden></p>
  <div class="capture-place-options">
   <button type="button" data-use-current>${icon('currentLocation',15)}<span>${tr('desktop.useCurrentLocation')}</span></button>
   <button type="button" data-place-map hidden>${tr('desktop.lookUpInMaps')} ${icon('open',14)}</button>
  </div>
  <p role="status" data-place-feedback hidden></p>
  <p data-place-search-credit hidden>${tr('desktop.placeCredit')}</p>`;
 tools.after(panel);
 const form=panel.querySelector('form');
 const input=form.querySelector('input');
 const add=form.querySelector('button');
 const results=panel.querySelector('[role="listbox"]');
 const searchStatus=panel.querySelector('[data-place-search-status]');
 const searchCredit=panel.querySelector('[data-place-search-credit]');
 const locate=panel.querySelector('[data-use-current]');
 const feedback=panel.querySelector('[data-place-feedback]');
 const maps=panel.querySelector('[data-place-map]');
 const events=new AbortController();
 let selection=null,fixRequest=null;
 let recent=[],local=[],candidates=[],activeIndex=-1,composing=false,compositionEndedAt=-Infinity;
 let anchor=button;
 // When the pin moves into More, its disclosure stays visible behind the picker.
 const toolbarAnchor=()=>button.closest('.capture-more-tools[data-overflow]')?.querySelector('summary')||button;
 const visibleAnchor=()=>anchor===edit&&!row.hidden?edit:toolbarAnchor();

 const isOpen=()=>panel.matches(':popover-open');
 function searchMessage(message='') {
  searchStatus.textContent=message;
  searchStatus.hidden=!message;
  position();
 }
 const search=createPlaceSearch({
  request,
  isCurrent:()=>isOpen()&&canChange()&&searchPlaces(),
  onResult(result) {
   const highlighted=candidates[activeIndex]?.id;
   drawResults(result.places||[]);
   if(highlighted)highlight(candidates.findIndex(place=>place.id===highlighted));
   searchMessage(result.discovery_unavailable||result.discovery_available===false
    ? candidates.length?'':tr('desktop.onlineSearchUnavailable')
    : candidates.length?'':tr('desktop.noMatchingPlaces'));
  },
  onFailure() { searchMessage(candidates.length?'':tr('desktop.onlineSearchUnavailable')); },
 });

 function set(value) {
  selection=value;
  const location=noteLocation(value);
  row.hidden=!location;
  label.textContent=location?.label||'';
  edit.title=[location?.label,location?.detail].filter(Boolean).join(' · ');
  edit.setAttribute('aria-label',location?tr('desktop.changeLocation')+', '+location.label:tr('desktop.changeLocation'));
  button.title=location?tr('desktop.changeLocation'):tr('desktop.addLocation');
  button.setAttribute('aria-label',button.title);
  button.toggleAttribute('data-place-selected',!!location);
 }
 set(null);

 function notify(message='') {
  feedback.textContent=message;
  feedback.hidden=!message;
 }
 function position() {
  if (!isOpen()) return;
  const box=visibleAnchor().getBoundingClientRect();
  const view=window.visualViewport;
  const left=(view?.offsetLeft||0)+10, top=(view?.offsetTop||0)+10;
  const right=left+(view?.width||innerWidth)-20, bottom=top+(view?.height||innerHeight)-20;
  panel.style.maxWidth=Math.max(0,right-left)+'px';
  panel.style.maxHeight=Math.max(0,bottom-top)+'px';
  const width=panel.offsetWidth, height=panel.offsetHeight;
  panel.style.left=Math.max(left,Math.min(box.left-8,right-width))+'px';
  panel.style.top=Math.max(top,Math.min(box.bottom+7+height<=bottom?box.bottom+7:box.top-height-7,bottom-height))+'px';
 }
 function refreshInput() {
  const text=input.value.trim();
  const valid=!!placeSearchURL(text);
  add.disabled=!valid||composing;
  maps.hidden=!valid||!openExternal;
  position();
 }
 function highlight(index) {
  activeIndex=index;
  for(const [i,option] of Array.from(results.children).entries())option.setAttribute('aria-selected',String(i===index));
  const option=results.children[index];
  if(option){
   input.setAttribute('aria-activedescendant',option.id);
   option.scrollIntoView({block:'nearest'});
  }else input.removeAttribute('aria-activedescendant');
 }
 function drawResults(places=[]) {
  const seen=new Set(local.map(place=>place.id));
  candidates=[...local];
  for(const item of places){
   const place=capturePlaceSelection(item);
   if(!place||seen.has(place.id)||candidates.length>=5)continue;
   seen.add(place.id);
   candidates.push({...place,value:{selected_place:place}});
  }
  results.replaceChildren(...candidates.map((place,index)=>{
   const row=placeNode('button',undefined,'capture-place-result');
   row.type='button';
   row.tabIndex=-1;
   row.id=results.id+'-'+index;
   row.setAttribute('role','option');
   const name=placeNode('span',place.label);
   name.dir='auto';
   const sharedLabel=candidates.some(other=>other!==place&&other.label===place.label);
   const detail=[place.detail,(!place.detail||sharedLabel)&&place.category].filter(Boolean).join(' · ');
   row.append(name);
   if(detail){
    const context=placeNode('small',detail);
    context.dir='auto';
    row.append(context);
   }
   row.onclick=()=>{if(isOpen()&&candidates[index]===place)apply(place.value);};
   return row;
  }));
  results.hidden=!candidates.length;
  panel.toggleAttribute('data-has-results',candidates.length>0);
  if(candidates.length&&!input.hasAttribute('role')){
   input.setAttribute('role','combobox');
   input.setAttribute('aria-autocomplete','list');
   input.setAttribute('aria-controls',results.id);
  }
  if(input.hasAttribute('role'))input.setAttribute('aria-expanded',String(candidates.length>0));
  highlight(-1);
  position();
 }
 function queueSearch({lookup=true}={}) {
  search.cancel();
  const q=input.value.trim();
  recent=composing||!canChange()?[]:recentPlaces(placeRecords(),q);
  local=recent;
  if(!composing&&[...q].length>=2){
   const publicMatches=recentPlaces(featuredPlaces.map(selected_place=>({meta:{capture_context:{selected_place}}})),q);
   const ids=new Set(recent.map(place=>place.id));
   local=[...recent,...publicMatches.filter(place=>!ids.has(place.id))].slice(0,5);
  }
  drawResults();
  searchMessage();
  const length=[...q].length;
  if(!lookup||!searchPlaces()||composing||!placeSearchURL(q)||length<2||length>120)return;
  if(recent.some(place=>place.rank===0))return;
  if(!local.length)searchMessage(tr('desktop.searchingPlaces'));
  search.run(new URLSearchParams({q,discover:'1'}));
 }
 function retire() {
  fixRequest=null;
  locate.removeAttribute('aria-busy');
  locate.querySelector('span').textContent=tr('desktop.useCurrentLocation');
 }
 function close(restoreFocus=false) {
  if (!isOpen()) return;
  panel.hidePopover();
  if(restoreFocus)visibleAnchor().focus({preventScroll:true});
 }
 function open(trigger) {
  if(!canChange())return;
  if (isOpen()) {close(true);return;}
  anchor=trigger;
  composing=false;
  compositionEndedAt=-Infinity;
  input.value=selection?.selected_place?.label||selection?.place_text||'';
  const onlineSearch=searchPlaces();
  const hasRecent=recentPlaces(placeRecords(),'').length>0;
  const semantics={role:'combobox','aria-autocomplete':'list','aria-controls':results.id,'aria-expanded':'false'};
  for(const [key,value] of Object.entries(semantics)){
   if(onlineSearch||hasRecent)input.setAttribute(key,value);
   else input.removeAttribute(key);
  }
  searchCredit.hidden=!onlineSearch;
  add.textContent=onlineSearch?tr('desktop.addAsText'):selection?tr('desktop.updatePlace'):tr('desktop.addPlace');
  notify();
  panel.showPopover();
  queueSearch({lookup:false});
  refreshInput();
  input.focus({preventScroll:true});
  input.select();
 }
 function apply(value) {
  if(!canChange())return;
  set(value);
  onChange(value);
  close(true);
 }
 button.onclick=()=>open(button);
 edit.onclick=()=>open(edit);
 row.querySelector('[data-place-remove]').onclick=()=>{apply(null);toolbarAnchor().focus({preventScroll:true});};
 input.addEventListener('input',event=>{
  retire();
  notify();
  refreshInput();
  if(!composing&&!event.isComposing)queueSearch();
 });
 input.addEventListener('compositionstart',()=>{
  composing=true;
  retire();
  refreshInput();
  queueSearch();
 });
 input.addEventListener('compositionend',event=>{
  composing=false;
  compositionEndedAt=event.timeStamp;
  if(!isOpen())return;
  refreshInput();
  queueSearch();
 });
 input.addEventListener('keydown',event=>{
  if(composing||event.isComposing||event.keyCode===229)return;
  if(event.key==='Enter'){
   const sinceComposition=event.timeStamp-compositionEndedAt;
   if(sinceComposition>=0&&sinceComposition<50){event.preventDefault();return;}
   if(!candidates.length){
    if(selection?.selected_place?.label===input.value.trim()){event.preventDefault();close(true);}
    return;
   }
   event.preventDefault();
   if(activeIndex===-1)highlight(0);
   else results.children[activeIndex].click();
   return;
  }
  if(!candidates.length||!['ArrowUp','ArrowDown'].includes(event.key))return;
  event.preventDefault();
  const step=event.key==='ArrowDown'?1:-1;
  const start=activeIndex===-1&&step<0?0:activeIndex;
  highlight((start+step+candidates.length)%candidates.length);
 });
 form.onsubmit=event=>{
  event.preventDefault();
  if(composing)return;
  const value=capturePlaceContext({place_text:input.value});
  if(value)apply(value);
 };
 maps.onclick=async()=>{
  const url=placeSearchURL(input.value);
  if(!url)return;
  try { await openExternal(url); }
  catch {if(isOpen()){notify(tr('desktop.mapsCouldNotOpen'));position();}}
 };
 locate.hidden=!platform?.getLocation;
 locate.onclick=async()=>{
  if(fixRequest||composing||!canChange())return;
  const pending={};
  fixRequest=pending;
  const isCurrent=()=>fixRequest===pending&&isOpen()&&canChange();
  locate.setAttribute('aria-busy','true');
  locate.querySelector('span').textContent=tr('desktop.findingLocation');
  notify();
  try {
   const result=await platform.getLocation({isCurrent,resolvePlace:true});
   if(!isCurrent())return;
   const time=new Date(result?.timestamp);
   const value=capturePlaceContext({place:result?.place,location:{
    latitude:result?.latitude,longitude:result?.longitude,horizontal_accuracy_meters:result?.accuracy,
    captured_at:Number.isFinite(time.valueOf())?time.toISOString():null,precision:result?.precision,source:'device_one_shot',
   }});
   if(!value)throw Error('Unavailable');
   apply(value);
  } catch {
   if(!isCurrent())return;
   notify(tr('desktop.locationUnavailable'));
   position();
  } finally {
   if(fixRequest===pending)retire();
  }
 };
 panel.addEventListener('beforetoggle',event=>{
  const open=event.newState==='open';
  button.setAttribute('aria-expanded',String(open));
  if(!open){
   retire();
   search.cancel();
   recent=[];local=[];
   drawResults();
   searchMessage();
  }
 });
 panel.addEventListener('keydown',event=>{
  if(event.key!=='Escape')return;
  event.stopPropagation();
  if(event.isComposing||event.keyCode===229||composing)return;
  event.preventDefault();
  close(true);
 });
 document.addEventListener('pointerdown',event=>{
  if(!panel.contains(event.target)&&!button.contains(event.target)&&!row.contains(event.target))close();
 },{signal:events.signal});
 window.addEventListener('resize',position,{signal:events.signal});
 document.addEventListener('scroll',position,{capture:true,signal:events.signal});
 window.visualViewport?.addEventListener('resize',position,{signal:events.signal});
 window.visualViewport?.addEventListener('scroll',position,{signal:events.signal});
 return {set,close,dispose(){close();events.abort();panel.remove();}};
}
