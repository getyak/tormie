import {mountNoteImport} from './note-import.mjs';
import {presentation,activeTranslator} from './interface-language.mjs';
const say=(key,args)=>activeTranslator()(key,args);
import { escapeHTML as esc } from './api.mjs';
import { identityKey, workspaceIdentity } from './workspace-drafts.mjs';

// Only a confirmed record receipt advances the guide. Chat never saves a record.
export async function acknowledgeFirstRecord({request,drafts,getIdentity}, receipt, item) {
  const identity=workspaceIdentity(getIdentity());
  if(!identity||item?.kind!=='record'||!receipt?.record?.id)return;
  const storage=drafts.forIdentity?.(identity)||drafts;
  const options={identity,expectedUserID:identity.userId,expectedOrigin:identity.origin,expectedGeneration:identity.generation};
  const {onboarding}=await request('/onboarding',options);
  if(identityKey(identity)!==identityKey(workspaceIdentity(getIdentity()))||onboarding.status!=='active'||onboarding.step!=='record'||onboarding.first_record_id)return;
  const key='account-guide-first-record',previous=await storage.read(key);
  const body={expected_version:onboarding.version,first_record_id:receipt.record.id,step:'connections'};
  const mutation=previous?.body?.expected_version===body.expected_version?previous:{body,key:crypto.randomUUID()};
  await storage.save(key,mutation);
  await request('/onboarding',{...options,method:'PUT',body:mutation.body,idempotencyKey:mutation.key});
  await storage.remove(key);
}

export function createAccountOnboarding({root,request,getIdentity,drafts,accountEmail,capabilities,onSaved,onNavigate=()=>{}}) {
  let identity=null,storage=drafts,progress=null,disposed=false,revision=0,busy=false,message='';
  const valid=(token=revision)=>!disposed&&token===revision&&identityKey(identity)===identityKey(workspaceIdentity(getIdentity()));
  const options=()=>({identity,expectedUserID:identity.userId,expectedOrigin:identity.origin,expectedGeneration:identity.generation});
  const supported=()=>typeof capabilities==='function'?capabilities():capabilities;
  function openImport(fromSettings=false){
    const token=revision,owner=options();
    const {t,lang}=presentation(identity);
    root.className='account-settings account-guide note-import';
    const active=()=>valid(token);
    mountNoteImport({root,t,lang,valid:active,account:accountEmail?.()||identity.userId,
      request:(path,opts)=>request(path,{...opts,...owner}),
      onBack:()=>{if(active())fromSettings?onNavigate('settings',{section:'account'}):render();},
      onHelp:progress?.status==='active'?()=>{if(active())onNavigate('conversation',{daily:true,agentID:'tormie',importGuide:true});}:null,
      onCompare:importGuide=>{if(active())onNavigate('conversation',{daily:true,agentID:'tormie',importGuide});},
      onRead:id=>{if(active())onNavigate('records',{source:{record_id:id,version:1}});},
      async onComplete(id){
        if(!active()||!id)return true;
        onSaved?.({imported:true},{kind:'import'});
        if(progress?.status!=='active'||progress.first_record_id)return true;
        try{await update({step:'connections',first_record_id:id},token);return true;}
        catch{return false;}
      }});
  }
  function render(){
    if(!valid())return;
    const {t}=presentation(identity);
    root.className='account-settings account-guide';
    root.innerHTML='<h2>'+esc(t('prefs.gettingStarted'))+'</h2>'+(progress?progress.status!=='active'?'<p>Your guide is finished. You can restart it in Account.</p><button data-guide="settings">Open account</button>':progress.first_record_id?'<p>Your first note is saved. Its original is available in Records.</p><button data-guide="connections">Connect a service</button><button data-guide="records">See your records</button><button data-guide="finish">Keep chatting</button>':'<p>'+esc(t('mode.opening'))+'</p><button class="as-primary" data-guide="capture">'+esc(t('mode.write'))+'</button>':'<p>Opening your guide…</p>')+(progress?.status==='active'?'<button data-guide="skip">'+esc(t('ios.guideSkip'))+'</button>':'')+'<p role="status">'+esc(message)+'</p>';
    if(progress?.status==='active'&&!progress.first_record_id&&supported()?.note_import){
      root.querySelector('h2+p').textContent=t('bring.opening');
      const capture=root.querySelector('[data-guide=capture]');
      capture.insertAdjacentHTML('beforebegin','<button class="as-primary" data-guide="import">'+esc(t('bring.title'))+'</button>');
      capture.classList.remove('as-primary');
      if(supported().unified_capabilities)capture.insertAdjacentHTML('afterend',
        '<div class="guide-live"><button data-guide="notion">'+esc(t('bring.notion'))+'</button><span>'+esc(t('bring.live'))+'</span></div>');
    }
    if(progress?.status==='active'&&progress.proactive){
      root.querySelector('[data-guide=skip]')?.insertAdjacentHTML('beforebegin',proactiveMarkup(progress,presentation(identity).t,{busy}));
      root.querySelectorAll('[data-mode]').forEach(field=>field.onchange=()=>{
        void act('mode',modeChange(progress.proactive,field));
      });
    }
    root.querySelectorAll('button').forEach(button=>{button.disabled=busy;button.addEventListener('click',()=>act(button.dataset.guide));});
  }
  async function update(input,token){
    const body={expected_version:progress.version,...input},signature=JSON.stringify(body),key='account-guide-progress';
    let mutation=await storage.read(key);
    if(mutation?.signature!==signature){mutation={signature,body,key:crypto.randomUUID()};await storage.save(key,mutation);}
    if(!valid(token))return;
    const result=await request('/onboarding',{...options(),method:'PUT',body:mutation.body,idempotencyKey:mutation.key});
    if(!valid(token))return;
    progress=result.onboarding;await storage.remove(key);
  }
  async function act(action,input){
    if(busy||!valid())return;
    if(action==='import')return openImport();
    if(action==='notion')return onNavigate('plugins',{section:'apps',presetId:'notion'});
    const token=revision;busy=true;message='';render();
    try{
      if(action==='mode')await update(input,token);
      else if(action==='capture'){await update({step:'record'},token);if(valid(token))onNavigate('capture');}
      else if(action==='connections'){await update({step:'connections'},token);if(valid(token))onNavigate('agent',{tab:'connections'});}
      else if(action==='settings')onNavigate('settings');
      else{await update({status:action==='skip'?'skipped':'completed',step:'finish'},token);if(valid(token))onNavigate(action==='records'?'records':'conversation',action==='records'?{record:progress.first_record_id}:{});}
    }catch(error){if(valid(token)){message=error.status===409?say('onboarding.guideChangedProgress'):error.message;try{const result=await request('/onboarding',options());if(valid(token))progress=result.onboarding;}catch{}}}
    finally{if(valid(token)){busy=false;render();}}
  }
  return {async open({importNotes=false}={}){identity=workspaceIdentity(getIdentity());storage=drafts.forIdentity?.(identity)||drafts;const token=++revision;progress=null;message='';render();try{const result=await request('/onboarding',options());if(valid(token)){
      progress=result.onboarding;
      if(importNotes&&supported()?.note_import)return openImport(true);
      render();
      if(progress.status==='active'&&progress.proactive?.enabled&&!progress.proactive.configured)
        await act('mode',modeChange(progress.proactive));
    }}catch(error){if(valid(token)){message=error.message;render();}}},dispose(){disposed=true;revision++;root.replaceChildren();}};
}

export function proactiveMarkup(progress,t,{busy=false}={}){
  const mode=progress?.proactive;
  if(!mode)return '';
  return `<section class="as-group proactive-mode">
    <label><span>${esc(t('mode.title'))}</span><input type="checkbox" role="switch" data-mode="enabled" ${mode.enabled?'checked':''} ${busy?'disabled':''}></label>
    <p class="as-note">${esc(t(mode.enabled?'mode.description':'mode.off'))}</p></section>`;
}

export function modeChange(mode,field){
  const {start,end,cards}=mode;
  const timezone=mode.configured?mode.timezone:Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {proactive:{enabled:field?.checked??mode.enabled,start,end,timezone,cards}};
}
