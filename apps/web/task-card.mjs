import {activeTranslator} from './interface-language.mjs';
import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';
import {ruleParts,scheduleDate,readRule} from './task-schedule.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const choices=[
  ['RRULE:FREQ=DAILY;COUNT=1','agent.once'],
  ['RRULE:FREQ=HOURLY','agent.hourly'],
  ['RRULE:FREQ=DAILY','agent.daily'],
  ['RRULE:FREQ=WEEKLY','agent.weekly'],
  ['RRULE:FREQ=MONTHLY','agent.monthly']
];
const stateLabel=state=>({draft:'chat.scheduleDraft',active:'chat.scheduleActive',paused:'chat.schedulePaused',ended:'chat.scheduleEnded'})[state]||'chat.scheduleTask';
const stateOf=task=>({title:task.title,timezone:task.timezone,rrule:task.rrule,version:task.version,
  scheduled_at:task.next_run_at??task.scheduled_at,
  state:task.archived?'ended':task.ended?'ended':task.enabled?'active':task.pending_review?'draft':'paused'});
const isConflict=error=>error?.status===409||/conflict|changed|unavailable/i.test(error?.code||'');
function fieldsFrom(task){
  const parts=ruleParts(task.rrule);
  return {title:task.title||'',prompt:task.prompt||'',start:(parts.date||'').slice(0,16),
    zone:parts.zone||task.timezone||'UTC',repeat:parts.rule||'RRULE:FREQ=DAILY;COUNT=1'};
}

// A single schedule card that reads, prefills and edits the owner's task.
// Everything destructive stays in Tasks; this card only saves, enables and pauses.
export function renderTaskCard(card,{request,onOpen,onUpdate}={}){
  if(!UUID.test(card?.id||'')||!card.rrule)return null;
  const t=(key,args={})=>activeTranslator()(key,args);
  const root=document.createElement('section');
  root.className='task-card';
  root.tabIndex=-1;
  let current={...card};
  let detail=null;
  let mode='summary';
  let draft=null;
  let conflict=null;
  let busy=false;
  let note='';
  let noteError=false;
  let unavailable=false;
  let queued=null;
  let focusRequest='';

  const publicCard=()=>({id:current.id,title:current.title,timezone:current.timezone,rrule:current.rrule,
    version:current.version,state:current.state,scheduled_at:current.scheduled_at});
  function sync(task,{announce=true}={}){
    current={...current,...stateOf(task)};
    if(announce)onUpdate?.(publicCard());
  }
  async function getTask(){
    const result=await request('/agents/tormie/tasks/'+encodeURIComponent(current.id));
    if(!result?.task?.rrule)throw Object.assign(new Error(t('agent.taskUnavailable')),{code:'task_unavailable',status:404});
    return result.task;
  }
  async function ensureDetail(){
    if(detail&&detail.version===current.version)return detail;
    const expected=current.version;
    const fetched=await getTask();
    if(fetched.version!==expected||current.version!==expected)throw Object.assign(new Error(t('agent.taskChangedElsewhere')),{status:409});
    detail=fetched;
    return detail;
  }
  function promptOptions(fields){
    const list=choices.map(([value,key])=>[value,t(key)]);
    if(!list.some(([value])=>value===fields.repeat))
      list.unshift([fields.repeat,t('agent.scheduleKeepRule',{rule:ruleParts(current.rrule).repeat})]);
    return list.map(([value,label])=>`<option value="${esc(value)}" ${value===fields.repeat?'selected':''}>${esc(label)}</option>`).join('');
  }
  function summaryMarkup(){
    const parts=ruleParts(current.rrule),when=current.state==='ended'?'':scheduleDate(current.scheduled_at);
    const timing=current.state==='draft'&&when?t('agent.scheduledFor',{date:when}):
      when?t('agent.nextRun',{date:when}):'';
    const meta=[parts.repeat,timing].filter(Boolean).join(' · ');
    const busyAttr=busy?' disabled':'';
    const actions=current.state==='ended'?[]:[
      '<button type="button" data-task-action="edit"'+busyAttr+'>'+esc(t('agent.editTask'))+'</button>',
      current.state==='active'
        ?'<button type="button" class="task-card-primary" data-task-action="pause"'+busyAttr+'>'+esc(t('agent.pauseTask'))+'</button>'
        :'<button type="button" class="task-card-primary" data-task-action="enable"'+busyAttr+'>'+esc(t(current.state==='draft'?'agent.enableScheduledTask':'agent.enableTask'))+'</button>'
    ].join('');
    const open=onOpen&&!unavailable?'<button type="button" class="task-card-link" data-task-action="open">'+esc(t('agent.viewTasks'))+'</button>':'';
    const prompt=detail?`<p data-task-prompt>${esc(detail.prompt)}</p>`:'<p data-task-prompt></p>';
    return `<header class="task-card-head">
      <span class="task-card-icon" aria-hidden="true">${icon('clock',18)}</span>
      <div><small>${esc(t(stateLabel(current.state)))}</small><strong>${esc(current.title)}</strong></div>
    </header>
    <p class="task-card-meta">${esc(meta)}</p>
    <details class="task-card-instructions" ${detail?'data-loaded="1"':''}><summary>${esc(t('agent.instructions'))}</summary>${prompt}</details>
    ${conflictMarkup()}
    <footer class="task-card-actions">${open}<span class="task-card-spacer"></span>${actions}</footer>`;
  }
  function conflictMarkup(){
    if(!conflict)return '';
    return `<div class="task-card-conflict" role="alert">
      <strong>${esc(t('agent.taskChangedElsewhere'))}</strong>
      <p>${esc(t('agent.latestTaskVersion',{title:conflict.title,version:conflict.version}))}</p>
      <div><button type="button" data-task-action="use-latest"${busy?' disabled':''}>${esc(t('agent.useLatestTask'))}</button>
      ${mode==='edit'?'<button type="button" data-task-action="keep-draft"'+(!busy?'':' disabled')+'>'+esc(t('agent.keepMyTaskDraft'))+'</button>':''}</div>
    </div>`;
  }
  function editorMarkup(){
    const fields=draft||fieldsFrom(detail||{...current,prompt:''});
    return `<form class="task-card-editor" novalidate>
      <label>${esc(t('agent.taskTitle'))}<input name="title" required maxlength="100" autocomplete="off" value="${esc(fields.title)}"></label>
      <label>${esc(t('agent.taskPrompt'))}<textarea name="prompt" rows="4" maxlength="8000" required>${esc(fields.prompt)}</textarea></label>
      <div class="task-card-grid">
        <label>${esc(t('agent.scheduleStarts'))}<input type="datetime-local" name="rule_start" required step="60" value="${esc(fields.start)}"></label>
        <label>${esc(t('agent.timezone'))}<input name="rule_zone" required maxlength="80" autocomplete="off" spellcheck="false" value="${esc(fields.zone)}"></label>
        <label>${esc(t('agent.scheduleRepeat'))}<select name="rule_repeat">${promptOptions(fields)}</select></label>
      </div>
      <p class="task-card-hint">${esc(t('agent.scheduleNote'))}</p>
      ${conflictMarkup()}
      <footer class="task-card-actions">
        <button type="button" class="task-card-link" data-task-action="cancel"${busy?' disabled':''}>${esc(t('ios.cancel'))}</button>
        <span class="task-card-spacer"></span>
        <button type="button" class="task-card-primary" data-task-action="save"${busy?' disabled':''}>${esc(t('agent.saveTask'))}</button>
      </footer>
    </form>`;
  }
  function draw(){
    root.dataset.taskState=current.state;root.dataset.taskMode=mode;
    root.classList.toggle('is-busy',busy);
    root.setAttribute('aria-label',t(stateLabel(current.state)));
    root.innerHTML=`<div class="task-card-body">${mode==='edit'?editorMarkup():summaryMarkup()}
      <p class="task-card-status" role="status" aria-live="polite"${note?' data-error="'+(noteError?'true':'false')+'"':''}>${esc(note)}</p>
    </div>`;
    const details=root.querySelector('details.task-card-instructions');
    details?.addEventListener('toggle',()=>{
      if(!details.open||details.dataset.loaded||busy)return;
      details.dataset.loaded='1';
      void ensureDetail().then(task=>{
        const target=details.querySelector('[data-task-prompt]');
        if(target)target.textContent=task.prompt;
      }).catch(async error=>{
        if(!root.contains(details))return;
        if(isConflict(error)){await handleError(error);draw();return;}
        details.removeAttribute('data-loaded');
        details.open=false;
        note=errorMessage(error);noteError=true;
        const status=root.querySelector('.task-card-status');if(status){status.textContent=note;status.dataset.error='true';}
      });
    });
    const focus=focusRequest?root.querySelector(focusRequest):null;
    focusRequest='';
    if(focus)focus.focus({preventScroll:true});
  }
  function errorMessage(error){
    if(error?.status===404||error?.code==='task_unavailable')return t('agent.taskUnavailable');
    return error?.message||t('agent.actionFailed');
  }
  function readForm(form){
    return {title:form.elements.title.value.trim(),prompt:form.elements.prompt.value.trim(),
      start:form.elements.rule_start.value,zone:form.elements.rule_zone.value.trim(),
      repeat:form.elements.rule_repeat.value};
  }
  function ruleFrom(fields){
    return readRule({rule_start:{value:fields.start},rule_zone:{value:fields.zone},rule_repeat:{value:fields.repeat}});
  }
  async function saveRemote(task,changes){
    const body={id:current.id,agent_id:'tormie',
      title:changes.title??task.title,prompt:changes.prompt??task.prompt,rrule:changes.rrule??task.rrule,
      expected_version:task.version,enabled:changes.enabled??task.enabled===true};
    const result=await request('/agents/tormie/tasks/'+encodeURIComponent(current.id),
      {method:'PUT',body,idempotencyKey:crypto.randomUUID()});
    if(!result?.task)throw Object.assign(new Error(t('agent.taskUnavailable')),{code:'task_unavailable',status:404});
    return result.task;
  }
  async function handleError(error,{editing=false}={}){
    if(isConflict(error)){
      try{
        const latest=await getTask();
        detail=latest;conflict=latest;sync(latest);
        note=t('agent.taskChangedElsewhere');noteError=true;
        if(!editing){mode='summary';draft=null;}
        return;
      }catch{/* fall through to the original error */ }
    }
    if(error?.status===404||error?.code==='task_unavailable')unavailable=true;
    note=errorMessage(error);noteError=true;
  }
  async function act(operation){
    if(busy||unavailable)return;
    busy=true;note='';noteError=false;draw();
    try{await operation();}
    catch(error){await handleError(error,{editing:mode==='edit'});}
    finally{busy=false;draw();}
  }
  function cancelEdit(){
    if(queued){current={...current,...queued};detail=null;queued=null;}
    mode='summary';draft=null;conflict=null;note='';noteError=false;focusRequest='[data-task-action="edit"]';draw();
  }
  root.addEventListener('click',event=>{
    const control=event.target.closest?.('[data-task-action]');
    if(!control||busy||unavailable)return;
    const action=control.dataset.taskAction;
    if(action==='open'){onOpen?.({agentID:'tormie',tab:'tasks',taskID:current.id});return;}
    if(action==='edit'){
      void act(async()=>{
        const task=await ensureDetail();
        draft=fieldsFrom(task);conflict=null;mode='edit';focusRequest='input[name="title"]';
      });return;
    }
    if(action==='cancel'){cancelEdit();return;}
    if(action==='enable'||action==='pause'){
      const expected=current.version;
      void act(async()=>{
        const task=await ensureDetail();
        if(task.version!==expected)throw Object.assign(new Error(t('agent.taskChangedElsewhere')),{status:409});
        const saved=await saveRemote(task,{enabled:action==='enable'});
        detail=saved;queued=null;sync(saved);note=t('agent.taskSaved');focusRequest='[data-task-action="edit"]';
      });return;
    }
    if(action==='save'){
      const form=control.closest('form');
      if(!form)return;
      if(typeof form.reportValidity==='function'&&!form.reportValidity())return;
      draft=readForm(form);
      void act(async()=>{
        const task=detail||await ensureDetail();
        let rrule;
        try{rrule=ruleFrom(draft);}catch{throw new Error(t('agent.actionFailed'));}
        const saved=await saveRemote(task,{title:draft.title,prompt:draft.prompt,rrule,enabled:task.enabled===true});
        detail=saved;queued=null;mode='summary';draft=null;conflict=null;sync(saved);note=t('agent.taskSaved');focusRequest='[data-task-action="edit"]';
      });return;
    }
    if(action==='use-latest'&&conflict){
      detail=conflict;queued=null;sync(conflict);conflict=null;
      if(mode==='edit')draft=fieldsFrom(detail);
      note='';noteError=false;focusRequest=mode==='edit'?'input[name="title"]':'[data-task-action="edit"]';draw();return;
    }
    if(action==='keep-draft'&&conflict){
      detail=conflict;queued=null;sync(conflict);conflict=null;note='';noteError=false;focusRequest='[data-task-action="save"]';draw();return;
    }
  });
  // The conversation reuses this element when a background read rebuilds a row.
  // Keep an open editor and its conflict choice; apply newer card data on exit.
  root.updateCard=next=>{
    if(!next||next.id!==current.id||!next.rrule)return;
    if(busy||mode==='edit'||conflict){
      if(!queued||Number(next.version)>=Number(queued.version))queued={...next};
      return;
    }
    if(Number(next.version)<Number(current.version))return;
    const same=current.version===next.version&&current.state===next.state&&current.title===next.title&&
      current.rrule===next.rrule&&current.scheduled_at===next.scheduled_at&&current.timezone===next.timezone;
    if(same)return;
    current={...current,...next};
    detail=null;note='';noteError=false;
    draw();
  };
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
    const save=root.querySelector('[data-task-action="save"]');
    if(!save)return;
    event.preventDefault();event.stopPropagation();
    save.click();
  });
  root.addEventListener('submit',event=>{
    if(event.target.matches?.('.task-card-editor')){
      event.preventDefault();
      root.querySelector('[data-task-action="save"]')?.click();
    }
  });
  draw();
  return root;
}
export function applyTaskCard(card,task){
  if(!task?.id||task.id!==card?.id)return card;
  if(task.archived)return null;
  const next={...card,...stateOf(task)};
  return next;
}
