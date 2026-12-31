import {activeTranslator} from './interface-language.mjs';
import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const copy=value=>JSON.parse(JSON.stringify(value));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const t=(key,args={})=>activeTranslator()(key,args);
const localInput=iso=>{const date=iso?new Date(iso):null;if(!date||!Number.isFinite(date.getTime()))return '';
  const pad=n=>String(n).padStart(2,'0');
  return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate())+'T'+pad(date.getHours())+':'+pad(date.getMinutes());};
export function renderMemoryCard(card,{request,onUpdate}={}){
  if(!UUID.test(card?.id||'')||!card.profile)return null;
  const root=document.createElement('section');
  root.className='memory-card';
  root.tabIndex=-1;
  let current=copy(card);
  let editing=current.state==='pending';
  let busy=false,note='',noteError=false,queued=null,focusRequest='';
  const active=()=>current.state!=='dismissed';
  const profileOf=target=>({value:target.value||'',section:target.section==='now'?'now':'ongoing',
    ...(target.scope?{scope:target.scope}:{}),...(target.until?{until:target.until}:{})});
  let draft=profileOf(current.profile);
  async function post(action,payload){
    if(current.state==='saved'&&current.target)payload.expected_revision=current.target.revision;
    const result=await request('/personal-memory/cards/'+action,{method:'POST',body:payload,idempotencyKey:crypto.randomUUID()});
    if(!result?.id)throw new Error(t('contact.error'));
    current=copy(result);onUpdate?.(copy(current));return current;
  }
  function draw(){
    root.dataset.memoryCardId=current.id;
    root.dataset.memoryCardState=current.state;
    root.classList.toggle('is-busy',busy);
    if(!active()){
      root.innerHTML='<div class="memory-body memory-dismissed">'+icon('note',16)+'<span>'+esc(t('personal.title'))+'</span></div>';
      return;
    }
    const p=current.profile;
    const section=editing?(root.querySelector('[data-memory-field="section"]')?.value||draft.section):p.section;
    const untilValue=editing?(root.querySelector('[data-memory-field="until"]')?.value??localInput(p.until)):localInput(p.until);
    const footer=editing
      ? `<button type="button" class="memory-link" data-memory-action="${current.state==='pending'?'dismiss':'cancel'}"${busy?' disabled':''}>${esc(t(current.state==='pending'?'contact.dismiss':'ios.cancel'))}</button><span class="memory-spacer"></span><button type="button" class="memory-primary" data-memory-action="save"${busy?' disabled':''}>${esc(t('personal.save'))}</button>`
      : `${current.previous?'<button type="button" data-memory-action="undo"'+(!busy?'':' disabled')+'>'+esc(t('trash.undo'))+'</button>':'<span class="memory-spacer" aria-hidden="true"></span>'}<button type="button" data-memory-action="edit"${busy?' disabled':''}>${esc(t('personal.edit'))}</button>`;
    const content=editing
      ? `<form class="memory-form" novalidate>
          <label>${esc(t('personal.value'))}<textarea data-memory-field="value" rows="3" maxlength="500" required>${esc(draft.value)}</textarea></label>
          <div class="memory-row">
            <label>${esc(t('personal.title'))}<select data-memory-field="section"><option value="ongoing" ${draft.section==='ongoing'?'selected':''}>${esc(t('personal.ongoing'))}</option><option value="now" ${draft.section==='now'?'selected':''}>${esc(t('personal.now'))}</option></select></label>
            <label data-memory-until ${draft.section==='now'?'':'hidden'}>${esc(t('personal.until'))}<input type="datetime-local" data-memory-field="until" value="${esc(untilValue)}"></label>
          </div>
        </form>`
      : `<p class="memory-value">${esc(p.value)}</p><p class="memory-meta">${esc(t(p.section==='now'?'personal.now':'personal.ongoing'))}${p.until?' · '+esc(t('personal.until'))+' '+esc(new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(p.until))):''}</p>`;
    root.innerHTML=`<div class="memory-body">
      <header class="memory-head"><span class="memory-icon" aria-hidden="true">${icon('note',18)}</span><strong>${esc(t('personal.title'))}</strong></header>
      ${content}
      <p class="memory-note" role="status" aria-live="polite"${note?' data-error="'+(noteError?'true':'false')+'"':''}>${esc(note)}</p>
      <footer class="memory-actions">${footer}</footer>
    </div>`;
    const form=root.querySelector('form');
    if(form){
      form.addEventListener('submit',event=>{event.preventDefault();root.querySelector('[data-memory-action="save"]')?.click();});
      form.querySelector('[data-memory-field="section"]')?.addEventListener('change',event=>{
        const until=form.querySelector('[data-memory-until]');if(until)until.hidden=event.target.value!=='now';
      });
      form.querySelectorAll('[data-memory-field]').forEach(input=>input.addEventListener('input',()=>{draft.value=form.querySelector('[data-memory-field="value"]').value;draft.section=form.querySelector('[data-memory-field="section"]').value;draft.until=form.querySelector('[data-memory-field="until"]')?.value?localIso(form.querySelector('[data-memory-field="until"]').value):undefined;}));
    }
    const focus=focusRequest?root.querySelector(focusRequest):null;focusRequest='';if(focus)focus.focus({preventScroll:true});
  }
  function localIso(value){const date=new Date(value);return Number.isFinite(date.getTime())?date.toISOString():'';}
  function readForm(form){
    const value=form.querySelector('[data-memory-field="value"]').value.trim();
    if(!value)throw new Error(t('personal.value'));
    const section=form.querySelector('[data-memory-field="section"]').value;
    const untilInput=form.querySelector('[data-memory-field="until"]');
    const until=section==='now'&&untilInput?.value?localIso(untilInput.value):undefined;
    if(section==='now'&&(!until||Date.parse(until)<=Date.now()))throw new Error(t('personal.until'));
    return {value,section,...(current.profile.scope?{scope:current.profile.scope}:{}),...(until?{until}:{})};
  }
  async function act(operation){
    if(busy)return;busy=true;note='';noteError=false;draw();
    try{await operation();}
    catch(error){note=error?.status===409?t('desktop.savedVersionChanged'):error?.message||t('contact.error');noteError=true;}
    finally{busy=false;draw();}
  }
  function cancelEdit(){editing=false;draft=profileOf(current.profile);note='';noteError=false;focusRequest='[data-memory-action="edit"]';draw();}
  root.addEventListener('click',event=>{
    const control=event.target.closest?.('[data-memory-action]');if(!control||busy)return;
    const action=control.dataset.memoryAction;
    if(action==='edit'&&active()){editing=true;draft=profileOf(current.profile);note='';noteError=false;focusRequest='[data-memory-field="value"]';draw();return;}
    if(action==='cancel'){cancelEdit();return;}
    if(action==='dismiss'&&current.state==='pending'){void act(async()=>{await post('dismiss',{card_id:current.id});});return;}
    if(action==='undo'&&current.previous){void act(async()=>{await post('undo',{card_id:current.id});editing=false;draft=profileOf(current.profile);note=t('prefs.saved');focusRequest='[data-memory-action="edit"]';});return;}
    if(action==='save'){
      const form=root.querySelector('form.memory-form');if(!form)return;
      let profile;try{profile=readForm(form);}catch(error){note=error.message;noteError=true;const status=root.querySelector('.memory-note');if(status){status.textContent=note;status.dataset.error='true';}return;}
      void act(async()=>{await post('save',{card_id:current.id,profile});editing=false;draft=profileOf(current.profile);queued=null;note=t('prefs.saved');focusRequest='[data-memory-action="edit"]';});
    }
  });
  root.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){
      if(current.state!=='saved'||!editing)return;
      event.preventDefault();event.stopPropagation();
      if(busy)return;
      cancelEdit();
      return;
    }
    if(event.key!=='Enter'||!(event.metaKey||event.ctrlKey)||busy||!editing)return;
    const save=root.querySelector('[data-memory-action="save"]');
    if(!save)return;
    event.preventDefault();event.stopPropagation();
    save.click();
  });
  root.updateCard=next=>{
    if(!next||next.id!==current.id)return;
    if(busy||editing){if(!queued||Number(next.target?.revision||0)>=Number(queued.target?.revision||0))queued=copy(next);return;}
    if(same(current,next))return;
    current=copy(next);draft=profileOf(current.profile);note='';noteError=false;draw();
  };
  draw();
  return root;
}
