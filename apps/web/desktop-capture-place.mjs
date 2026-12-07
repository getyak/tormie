import {icon} from './desktop-icons.mjs';
import {capturePlaceContext,noteLocation,PLACE_TEXT_LIMIT,placeSearchURL} from './note-location.mjs';

export function createCapturePlace({tools,row,id,platform,openExternal,canChange,onChange}) {
 const button=document.createElement('button');
 button.type='button';
 button.className='icon-button capture-location-tool';
 button.setAttribute('aria-controls',id);
 button.setAttribute('aria-expanded','false');
 button.innerHTML=icon('location',18);
 tools.append(button);

 row.innerHTML=`<button type="button" data-place-edit>${icon('location',14)}<span></span></button>
  <button type="button" class="icon-button" data-place-remove aria-label="Remove location" title="Remove location">${icon('close',13)}</button>`;
 const edit=row.querySelector('[data-place-edit]');
 const label=edit.querySelector('span');
 const panel=document.createElement('section');
 panel.id=id;
 panel.className='capture-place-picker';
 panel.popover='manual';
 panel.setAttribute('role','dialog');
 panel.setAttribute('aria-label','Choose a place');
 panel.innerHTML=`<form class="capture-place-input">
  ${icon('location',16)}<input aria-label="Place name or address" placeholder="Place name or address" maxlength="${PLACE_TEXT_LIMIT}" autocomplete="off" autofocus>
  <button type="submit" disabled>Add</button></form>
  <div class="capture-place-options">
   <button type="button" data-use-current>${icon('currentLocation',15)}<span>Use current location</span></button>
   <button type="button" data-place-map hidden>Look up in Maps ${icon('open',14)}</button>
  </div>
  <p role="status" data-place-feedback hidden></p>`;
 tools.after(panel);
 const form=panel.querySelector('form');
 const input=form.querySelector('input');
 const add=form.querySelector('button');
 const locate=panel.querySelector('[data-use-current]');
 const feedback=panel.querySelector('[data-place-feedback]');
 const maps=panel.querySelector('[data-place-map]');
 const events=new AbortController();
 let selection=null,request=null;
 let anchor=button;

 function set(value) {
  selection=value;
  const location=noteLocation(value);
  row.hidden=!location;
  label.textContent=location?.label||'';
  edit.title=location?.label||'';
  edit.setAttribute('aria-label',location?'Change location, '+location.label:'Change location');
  button.title=location?'Change location':'Add location';
  button.setAttribute('aria-label',button.title);
  button.toggleAttribute('data-place-selected',!!location);
 }
 set(null);

 function notify(message='') {
  feedback.textContent=message;
  feedback.hidden=!message;
 }
 function position() {
  if (!panel.matches(':popover-open')) return;
  const box=anchor.getBoundingClientRect();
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
  add.disabled=!valid;
  maps.hidden=!valid||!openExternal;
  position();
 }
 function retire() {
  request=null;
  locate.removeAttribute('aria-busy');
  locate.querySelector('span').textContent='Use current location';
 }
 function close(restoreFocus=false) {
  if (!panel.matches(':popover-open')) return;
  retire();
  panel.hidePopover();
  if(restoreFocus)button.focus({preventScroll:true});
 }
 function open(trigger) {
  if(!canChange())return;
  if (panel.matches(':popover-open')) {close(true);return;}
  anchor=trigger;
  input.value=selection?.place_text||'';
  add.textContent=selection?'Update':'Add';
  notify();
  panel.showPopover();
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
 row.querySelector('[data-place-remove]').onclick=()=>{apply(null);button.focus({preventScroll:true});};
 input.addEventListener('input',()=>{notify();refreshInput();});
 form.onsubmit=event=>{
  event.preventDefault();
  const value=capturePlaceContext({place_text:input.value});
  if(value)apply(value);
 };
 maps.onclick=async()=>{
  const url=placeSearchURL(input.value);
  if(!url)return;
  try { await openExternal(url); }
  catch {if(panel.matches(':popover-open')){notify('Maps couldn’t open.');position();}}
 };
 locate.hidden=!platform?.getLocation;
 locate.onclick=async()=>{
  if(request||!canChange())return;
  const pending={};
  request=pending;
  const isCurrent=()=>request===pending&&panel.matches(':popover-open')&&canChange();
  locate.setAttribute('aria-busy','true');
  locate.querySelector('span').textContent='Finding your location…';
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
   notify('Current location unavailable. Enter a place above.');
   position();
  } finally {
   if(request===pending)retire();
  }
 };
 panel.addEventListener('beforetoggle',event=>{
  const open=event.newState==='open';
  button.setAttribute('aria-expanded',String(open));
  if(!open)retire();
 });
 panel.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||event.isComposing)return;
  event.preventDefault();
  event.stopPropagation();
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
