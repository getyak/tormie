import {activeTranslator} from './interface-language.mjs';
import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const copy=value=>JSON.parse(JSON.stringify(value));
const t=(key,args={})=>activeTranslator()(key,args);
const pad=n=>String(n).padStart(2,'0');
const localInput=iso=>{const date=new Date(iso);if(!Number.isFinite(date.getTime()))return '';
  return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate())+'T'+pad(date.getHours())+':'+pad(date.getMinutes());};
const formatWhen=iso=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(iso));
const suggestedAt=card=>{
  const when=card?.at?Date.parse(card.at):NaN;
  if(Number.isFinite(when)&&when>Date.now()+30000)return new Date(when).toISOString();
  const next=new Date(Date.now()+3600000);next.setSeconds(0,0);return next.toISOString();
};
export function renderReminderCard(card,{reminders,drafts,onOpen}={}){
  if(!reminders||!UUID.test(card?.id||'')||!card.source||!UUID.test(card.source.record_id||'')||
    !Number.isSafeInteger(card.source.version)||card.source.version<1)return null;
  const root=document.createElement('section');
  root.className='reminder-card';
  root.tabIndex=-1;
  const source={record_id:card.source.record_id,version:card.source.version,
    ...(card.source.coordinate?{coordinate:card.source.coordinate}:{}),
    ...(typeof card.source.quote==='string'?{quote:card.source.quote}:{})};
  const preview=typeof card.preview==='string'?card.preview:source.quote||'';
  const saved=()=>reminders.list?.().find(item=>item.id===card.id)||null;
  const initial=saved();
  let savedAt=initial?.at||null;
  let editing=!savedAt;
  let value=localInput(savedAt||suggestedAt(card));
  let dismissed=false,busy=false,note='',noteError=false,focusRequest='';
  const state=()=>!savedAt&&dismissed?'dismissed':savedAt?'scheduled':'pending';
  function draw(){
    root.dataset.reminderCardId=card.id;
    const status=state();
    root.dataset.reminderCardState=status;
    root.classList.toggle('is-busy',busy);
    if(status==='dismissed'){
      root.innerHTML='<div class="reminder-body reminder-dismissed">'+icon('bell',16)+'<span>'+esc(t('contact.dismissed'))+'</span></div>';
      return;
    }
    const head='<header class="reminder-head"><span class="reminder-icon" aria-hidden="true">'+icon('bell',18)+'</span><div class="reminder-heading"><small>'+esc(t('ios.reminderVersion',{version:source.version}))+'</small><strong>'+esc(t('ios.reminderTitle'))+'</strong></div></header>';
    const quote=onOpen
      ? '<button type="button" class="reminder-preview" data-reminder-action="open"'+(busy?' disabled':'')+'><span>'+esc(preview||t('places.untitledNote'))+'</span></button>'
      : '<div class="reminder-preview reminder-preview-static"><span>'+esc(preview||t('places.untitledNote'))+'</span></div>';
    let body,footer;
    if(status==='scheduled'&&!editing){
      body='<p class="reminder-when"><span class="reminder-dot" aria-hidden="true"></span><span>'+esc(t('ios.reminderScheduled'))+' · <strong>'+esc(formatWhen(savedAt))+'</strong></span></p>';
      footer='<button type="button" class="reminder-link" data-reminder-action="remove"'+(busy?' disabled':'')+'>'+esc(t('ios.reminderCancel'))+'</button><span class="reminder-spacer"></span><button type="button" data-reminder-action="change"'+(busy?' disabled':'')+'>'+esc(t('record.changeReminder'))+'</button>';
    }else{
      body='<form class="reminder-form" novalidate><label>'+esc(t('record.reminderTime'))+'<input type="datetime-local" data-reminder-field="at" value="'+esc(value)+'" required></label></form>';
      const left=savedAt
        ? '<button type="button" class="reminder-link" data-reminder-action="cancel"'+(busy?' disabled':'')+'>'+esc(t('ios.cancel'))+'</button>'
        : '<button type="button" class="reminder-link" data-reminder-action="dismiss"'+(busy?' disabled':'')+'>'+esc(t('contact.dismiss'))+'</button>';
      footer=left+'<span class="reminder-spacer"></span><button type="button" class="reminder-primary" data-reminder-action="save"'+(busy?' disabled':'')+'>'+esc(t('record.saveReminder'))+'</button>';
    }
    root.innerHTML='<div class="reminder-body">'+head+quote+body+
      '<p class="reminder-note" role="status" aria-live="polite"'+(note?' data-error="'+(noteError?'true':'false')+'"':'')+'>'+esc(note)+'</p>'+
      '<footer class="reminder-actions">'+footer+'</footer></div>';
    const form=root.querySelector('form');
    if(form){
      form.addEventListener('submit',event=>{event.preventDefault();root.querySelector('[data-reminder-action="save"]')?.click();});
      form.querySelector('[data-reminder-field="at"]')?.addEventListener('input',event=>{value=event.target.value;});
    }
    const focus=focusRequest?root.querySelector(focusRequest):null;focusRequest='';if(focus)focus.focus({preventScroll:true});
  }
  async function act(operation){
    if(busy)return;
    busy=true;note='';noteError=false;draw();
    try{await operation();}
    catch(error){note=error?.message||t('contact.error');noteError=true;}
    finally{busy=false;draw();}
  }
  function readTime(){
    const input=root.querySelector('[data-reminder-field="at"]');
    if(input)value=input.value;
    const date=new Date(value);
    if(!value||!Number.isFinite(date.getTime()))throw new Error(t('agenda.invalidTime'));
    if(date.getTime()<=Date.now())throw new Error(t('reminder.futureTime'));
    return date.toISOString();
  }
  root.addEventListener('click',event=>{
    const control=event.target.closest?.('[data-reminder-action]');
    if(!control||busy)return;
    const action=control.dataset.reminderAction;
    if(action==='open'){if(onOpen)onOpen(copy(source));return;}
    if(action==='change'){
      if(!savedAt)return;
      editing=true;value=localInput(savedAt)||value;note='';noteError=false;focusRequest='[data-reminder-field="at"]';draw();return;
    }
    if(action==='cancel'){
      if(!savedAt)return;
      editing=false;note='';noteError=false;focusRequest='[data-reminder-action="change"]';draw();return;
    }
    if(action==='dismiss'){
      void act(async()=>{
        if(drafts?.save)await drafts.save('reminder-card-dismissed:'+card.id,{dismissed:true});
        dismissed=true;editing=false;note='';noteError=false;
      });
      return;
    }
    if(action==='remove'){
      void act(async()=>{
        await reminders.remove(card.id);
        savedAt=null;editing=true;note=t('record.reminderCancelled');noteError=false;
        if(!(Date.parse(value)>Date.now()+30000))value=localInput(suggestedAt(card));
        focusRequest='[data-reminder-field="at"]';
      });
      return;
    }
    if(action==='save'){
      let at;
      try{at=readTime();}
      catch(error){
        note=error.message;noteError=true;
        const status=root.querySelector('.reminder-note');
        if(status){status.textContent=note;status.dataset.error='true';}
        return;
      }
      void act(async()=>{
        const item=await reminders.save({id:card.id,at,source:copy(source)});
        savedAt=item?.at||at;editing=false;note=t('record.savedReminder');noteError=false;
        focusRequest='[data-reminder-action="change"]';
      });
    }
  });
  root.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){
      if(!editing||!savedAt)return;
      event.preventDefault();event.stopPropagation();
      if(busy)return;
      editing=false;note='';noteError=false;focusRequest='[data-reminder-action="change"]';draw();
      return;
    }
    if(event.key!=='Enter'||!(event.metaKey||event.ctrlKey)||busy||!editing)return;
    const save=root.querySelector('[data-reminder-action="save"]');
    if(!save)return;
    event.preventDefault();event.stopPropagation();
    save.click();
  });
  const unsubscribe=reminders.subscribe?.(()=>{
    if(!root.isConnected){unsubscribe?.();return;}
    if(busy||dismissed||editing)return;
    const item=saved(),nextAt=item?.at||null;
    if(nextAt===savedAt)return;
    savedAt=nextAt;value=localInput(savedAt||suggestedAt(card));draw();
  });
  if(drafts?.read)void drafts.read('reminder-card-dismissed:'+card.id).then(record=>{
    if(record?.dismissed===true&&!savedAt&&!busy&&root.isConnected){dismissed=true;editing=false;draw();}
  }).catch(()=>{});
  draw();
  return root;
}
