import {scheduleDate,ruleParts,initialRule,ruleEditor,readRule,taskGroups} from './task-schedule.mjs';
import {modeChange,proactiveMarkup} from './account-onboarding.mjs';
import {presentation} from './interface-language.mjs';
import {icon} from './desktop-icons.mjs';
import {createChatModelControl,fixedRuntime} from './agent-runtime.mjs';
import {agentPortrait} from './agent-identity.mjs';
import {createCapabilitySettings} from './capability-settings.mjs';
import {createAgentMarkdownPanel} from './agent-markdown-panel.mjs';
import {createCardCitations} from './card-citations.mjs';
// Shared account configuration. Local execution remains on its registered host.
const copy = value => structuredClone(value);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stamp = value => value ? JSON.stringify([value.origin,value.userId,value.generation]) : '';
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const uuid = () => crypto.randomUUID();
function safeLink(value) {
 try { const url=new URL(value);const forbidden=/^(token|access_token|api_key|secret|password|authorization)$/i;
 return url.protocol==='https:'&&!url.username&&!url.password&&url.href.length<=2000&&![...url.searchParams.keys(),...new URLSearchParams(url.hash.slice(1).replaceAll('?','&')).keys()].some(key=>forbidden.test(key)); } catch{return false;}
}
export function createAgentWorkspace({root,onAutomations,onTaskChange,openCalendar,request,getIdentity,drafts,sharing,onConversation=()=>{},onManageLocalAgents,getSelectedAgent=()=>null,onPreviousConversation=()=>{},capabilities={},macSettings=false,discussionInspector=false,webInspector=false,onPlugins,onOriginal=()=>{},openExternal=url=>window.open(url,'_blank','noopener,noreferrer')}) {
 let disposed=false,revision=0,owner='',agentID='tormie',tab='overview',baseline=null,document=null,incoming=null,runtime=null,agents=[],tasks=[],taskDraft=null,taskIncoming=null,history=[],spaceHistory=null,connections=[],presets=[],message='',busy=false,keys={},writeQueue=Promise.resolve(),readRevision=0;
 let rosterRead=0,rosterError=false,spaceError=false,taskRead=0,taskStatus='idle',pendingTaskSource=null,draftReadError='';
 let tasksSuspended=false,historyTask='';
 let pendingUpdate=null,cardGrant=null,cardDefinitions=[],policyDraft=null,policyConflict=false;
 const volatileKeys=new Map();
 let modelControl=null;
 let writing=null;
 let progress=null,modeBusy=false,modeError='';
 const isTormie=()=>agentID==='tormie'&&!remote();
 const tr=(key,args={})=>presentation(getIdentity()).t(key,args);
 function modePanel(){
  if(!isTormie()||!runtime?.proactive_mode)return '';
  const {t}=presentation(getIdentity());
  if(modeError)return `<div class="aw-note" role="alert">${esc(modeError)} <button type="button" data-mode-retry>${esc(t('auth.retry'))}</button></div>`;
  const companion=macSettings&&writing&&progress?.proactive?`<section class="proactive-mode writing-setting">
    <label><span>${esc(t('writing.name'))}</span><input type="checkbox" role="switch" data-writing-enabled ${writing.enabled?'checked':''} ${modeBusy||!writing.enabled&&!writing.ready?'disabled':''}></label>
    <p class="as-note">${esc(t(writing.ready?'writing.scope':'writing.requires'))}</p></section>`:'';
  return proactiveMarkup(progress,t,{busy:modeBusy})+companion+(progress?.proactive&&capability('agent_markdown_workspace')
   ? `<button type="button" class="quiet-button" data-mode-guide>${icon('edit',13)} ${esc(t('mode.guide'))}</button>`:'');
 }
 async function syncMode(field){
  if(!valid()||!isTormie()||modeBusy||!runtime?.proactive_mode)return;
  const token=revision;
  modeBusy=true;
  if(field)field.disabled=true;
  try{
   if(field?.hasAttribute('data-writing-enabled')){
    const enabled=field.checked;
    if(!enabled)window.dispatchEvent(new Event('writing-stop'));
    const next=await request('/writing-companion',{method:'PUT',body:{epoch:writing.epoch,enabled}});
    window.dispatchEvent(new Event('writing-settings'));
    if(!valid(token))return;
    writing=next;modeError='';
    return;
   }
   const options=field?{method:'PUT',idempotencyKey:uuid(),body:{expected_version:progress.version,...modeChange(progress.proactive,field)}}:{};
   const result=await request('/onboarding',options);
   if(!valid(token))return;
   const firstChoice=field&&!progress.proactive.configured;
   progress=result.onboarding;modeError='';
   if(macSettings&&capability('writing_companion')){
    if(field)window.dispatchEvent(new Event('writing-settings'));
    const next=await request('/writing-companion');
    if(!valid(token))return;
    writing=next;
   }
   if(progress?.proactive?.configured){
    tasksSuspended=!progress.proactive.enabled;
    const info=root.querySelector('[data-open-schedules] small');
    if(info)info.textContent=taskOverview().info;
   }
   if(firstChoice)await refresh({poll:true});
  }catch(error){
   if(!valid(token))return;
   modeError=error.message||tr('agent.proactiveConfirmFailed');
  }finally{
   if(valid(token)){
    modeBusy=false;
    const panel=root.querySelector('[data-mode-panel]');
    if(panel){
     panel.innerHTML=modePanel();
     if(field)panel.querySelector(field.hasAttribute('data-writing-enabled')?'[data-writing-enabled]':'input,button')?.focus({preventScroll:true});
    }
   }
  }
 }
 const newTask=source=>({
  id:uuid(),version:0,title:'',prompt:'',timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',
  hour:9,minute:0,weekdays:[1,2,3,4,5],enabled:false,
  ...(source?{source_mode:'watch',sources:[{record_id:source.record_id,version:source.version,coordinate:source.coordinate}]}:{})
 });
 function taskSources(){
  const labels=taskDraft.sources?.map(source=>`<li>${esc(source.coordinate==='derived_transcript'?tr('library.transcript'):tr('agent.original'))}${esc(tr('agent.versionSuffix',{version:source.version}))}</li>`).join('');
  if(!labels)return '';
  return `<fieldset><legend>${esc(tr('agent.selectedVersions'))}</legend><ul>${labels}</ul><label>${esc(tr('agent.whenToRun'))}
   <select name="source_mode"><option value="watch" ${taskDraft.source_mode==='watch'?'selected':''}>${esc(tr('agent.sourceModeWatch'))}</option>
   <option value="exact" ${taskDraft.source_mode!=='watch'?'selected':''}>${esc(tr('agent.sourceModeExact'))}</option></select></label></fieldset>`;
 }
 let unifiedSettings;
 const markdownPanel=createAgentMarkdownPanel({request,onExport:sharing?.exportFile,onOriginal,isCurrent:id=>agentID===id&&valid(),
  macSeed:()=>document&&(remote()||selected()?.location==='mac')?{prompt:document.prompt,soul:document.soul}:null,
  availableRunners:()=>agents.filter(agent=>agent.location!=='mac')});
 const capability=name=>(typeof capabilities==='function'?capabilities():capabilities)?.[name];
 const remote=()=>runtime?.location==='mac';
 const selected=()=>agents.find(a=>a.id===agentID);
 const availability=a=>a?.status||(a?.location==='mac'?'unknown':a?.id===agentID&&runtime?(runtime.configured?'available':'unavailable'):capability('ai')===true?'available':capability('ai')===false?'unavailable':'unknown');
 const availabilityLabel=a=>({available:tr('agent.available'),online:tr('agent.online'),busy:tr('agent.busy'),paused:tr('agent.paused'),unavailable:tr('agent.unavailable'),offline:tr('agent.offline'),unknown:tr('agent.unknownState')})[availability(a)]||tr('agent.unknownState');
 const responderState=()=>selected()||{id:agentID,location:runtime?.location};
 const canContinue=()=>!!baseline&&!!document&&!!runtime&&['available','online'].includes(availability(responderState()));
 const pendingMessage=()=>({queued:tr('agent.waitingAck'),applying:tr('agent.applyingMac'),applied:tr('agent.savedMac'),conflict:tr('agent.conflictMac'),failed:tr('agent.failedMac'),uncertain:tr('agent.uncertainMac')})[pendingUpdate?.status]||'';
 function roster(items){const incoming=new Map(items.map(a=>[a.id,a]));agents=[...agents.filter(a=>incoming.has(a.id)).map(a=>incoming.get(a.id)),...items.filter(a=>!agents.some(old=>old.id===a.id))];}
 const sourceAttempts=new WeakMap();
 const path=()=>'/agents/'+encodeURIComponent(agentID);
 const draftKey=()=>`agent-space:${agentID}`;
 function valid(token=revision) {const ok=!disposed&&token===revision&&owner&&stamp(getIdentity())===owner;if(!ok&&!disposed&&token===revision){revision++;unifiedSettings?.dispose();root.replaceChildren();root.textContent=tr('agent.accountChangedReopen');}return ok;}
 const sourcePreviews=createCardCitations({
  root,
  getOwner:()=>!disposed&&owner&&stamp(getIdentity())===owner ? owner+':'+revision : null,
  onOpenSource:async source=>{try{if(valid())await onOriginal(copy(source));}catch(error){if(valid())status(error.message||tr('agent.originalOpenFailed'));}},
 });
 function status(text){
  const draft=root.querySelector('[data-space-bar]:not([hidden]) span');
  if(draft&&[tr('agent.keepingDraft'),tr('agent.draftSaved')].includes(text)){
   draft.textContent=text===tr('agent.keepingDraft')?tr('agent.savingDraft'):tr('agent.draftOnDevice');
   text='';
  }
  message=text;const node=root.querySelector('[data-space-status]');if(node)node.textContent=text;}
 function persist() {
  const token=revision,key=draftKey(),value=copy({baseline,document,taskDraft,keys,policyDraft});
  // A malformed link can include a pasted credential. Never retain it on disk.
  if(value.document)value.document.links=value.document.links.map(item=>safeLink(item.url)?item:{...item,url:''});
  writeQueue=writeQueue.catch(()=>{}).then(async()=>{if(!valid(token))return;await drafts.save(key,value);if(valid(token))status(tr('agent.draftSaved'));});
  return writeQueue.catch(error=>{if(valid(token))status(error.message||tr('agent.draftSaveFailed'));throw error;});
 }
 function updateEditor(){
  const bar=root.querySelector('[data-space-bar]');
  if(!bar)return;
  bar.querySelector('span').textContent=tr('agent.unsavedEdits');
  bar.hidden=same(document,baseline);
  for(const name of ['profile','instructions','memory','skills','links']){
   const row=root.querySelector('[data-profile-disclosure="'+name+'"]');
   if(!row)continue;
   row.querySelector('small').textContent=summary(name);
   row.classList.toggle('aw-edited',!same(section(document,name),section(baseline,name)));
  }
 }
 function changed(){updateEditor();status(tr('agent.keepingDraft'));persist().catch(()=>{});}
 function bind(selector,type,handler){root.querySelectorAll(selector).forEach(node=>node.addEventListener(type,event=>{if(!valid())return;try{Promise.resolve(handler(event,node)).catch(error=>{if(valid())status(error.message||tr('agent.actionFailed'));});}catch(error){if(valid())status(error.message||tr('agent.actionFailed'));}}));}
 const field=(label,name,value,{area=false,type='text',extra=''}={})=>`<label>${label}${area?`<textarea aria-label="${esc(label)}" name="${name}" rows="4" ${extra}>${esc(value)}</textarea>`:`<input aria-label="${esc(label)}" name="${name}" type="${type}" value="${esc(value)}" ${extra}>`}</label>`;
 const check=(label,name,value)=>`<label class="aw-check"><input type="checkbox" name="${name}" ${value?'checked':''}>${label}</label>`;
 function sourceFields(item,index){
  const full=item.sources.length>=4;
  const manual=`<div data-source-editor="${index}">${field(tr('agent.originalRecordId'),'record_id','')}${field(tr('agent.exactVersion'),'version',1,{type:'number',extra:'min="1" step="1"'})}${field(tr('agent.exactExcerpt'),'quote','',{area:true})}<button type="button" data-add-source="${index}" ${full?'disabled':''}>${esc(tr('agent.linkExactOriginal'))}</button></div>`;
  const lookup=full?'<p class="aw-note">'+esc(tr('agent.removeBeforeAnother'))+'</p>':`
   <div class="aw-find-source" data-find-source="${index}">
    <div><input type="search" placeholder="${esc(tr('agent.findNote'))}" aria-label="${esc(tr('agent.findNote'))}"><button type="button">${esc(tr('library.search'))}</button></div>
    <div data-note-results></div>
   </div><details><summary>${esc(tr('agent.linkById'))}</summary>${manual}</details>`;
  return `<details data-profile-disclosure="sources-${esc(item.id)}">
   <summary>${esc(tr('agent.originalSources',{count:item.sources.length}))}</summary>
   ${item.sources.map((_,i)=>`<div class="aw-source"><span data-memory-preview="${index}:${i}"></span><button type="button" data-remove-source="${index}:${i}">${esc(tr('agent.removeSource'))}</button></div>`).join('')}
   ${lookup}</details>`;
 }
 function wireSourceSearch(container){
  const item=document.memory[Number(container.dataset.findSource)],token=revision;
  const query=container.querySelector('input'),results=container.querySelector('[data-note-results]');
  let sequence=0;
  const live=number=>valid(token)&&root.contains(container)&&number===sequence;
  async function search(cursor){
   if(!live(sequence))return;
   const number=++sequence;
   const params=new URLSearchParams({q:query.value.trim(),limit:'10'});
   if(params.get('q')){params.set('match','keywords');params.set('timezone',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');}
   if(cursor)params.set('cursor',cursor);
   if(!cursor)results.replaceChildren();
   const loading=documentNode('p',tr('agent.searching'));loading.setAttribute('role','status');results.append(loading);
   try{
    const {records,next_cursor}=await request('/records?'+params);
    if(!live(number))return;
    loading.remove();
    for(const note of records){
     const linked=item.sources.some(ref=>ref.record_id===note.id&&ref.version===note.version);
     const button=documentNode('button',note.text?.slice(0,130)||tr('agent.originalAttachment'));
     button.type='button';button.disabled=linked;
     const date=note.captured_at?new Date(note.captured_at).toLocaleDateString():'';
     button.append(documentNode('small',[date,tr('agent.version',{version:note.version}),linked?tr('agent.linked'):tr('agent.linkThisVersion')].filter(Boolean).join(' · ')));
     button.onclick=()=>{
      if(!valid(token)||!root.contains(button)||item.sources.length>=4||item.sources.some(ref=>ref.record_id===note.id&&ref.version===note.version))return;
      sourceAttempts.delete(item);
      item.sources.push({record_id:note.id,version:note.version,quote:''});
      changed();render();
      root.querySelector('[data-memory-preview="'+container.dataset.findSource+':'+(item.sources.length-1)+'"] button')?.focus();
     };
     results.append(button);
    }
    if(next_cursor){
     const more=documentNode('button',tr('agent.moreNotes'));more.type='button';
     more.onclick=()=>{more.remove();void search(next_cursor);};results.append(more);
    }else if(!results.children.length)results.append(documentNode('p',tr('agent.noMatchingNotes')));
   }catch{if(live(number))loading.textContent=tr('agent.loadNotesFailed');}
  }
  container.querySelector('button').onclick=()=>search();
  query.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();void search();}};
  query.oninput=event=>{event.stopPropagation();sequence++;results.replaceChildren();};
 }
 function section(value,key){
  if(key==='profile')return [value.profile.name,value.profile.tagline,value.profile.pose];
  if(key==='instructions')return [value.profile.role,value.soul,value.prompt];
  return value[key];
 }
 function summary(key){
  const {profile,memory,skills,links}=document;
  if(key==='profile')return profile.tagline||profile.name;
  if(key==='instructions')return profile.role||tr('agent.roleSummary');
  if(key==='memory')return memory.length?tr('agent.inUse',{count:memory.filter(m=>m.enabled&&m.source_available!==false).length,total:memory.length}):tr('agent.addMemorySummary');
  if(key==='skills')return skills.length?tr('agent.enabledOf',{count:skills.filter(s=>s.enabled).length,total:skills.length}):tr('agent.addSkillSummary');
  if(key==='links')return links.length?links.map(link=>link.label||tr('agent.untitled')).join(', '):tr('agent.addLinkSummary');
 }
 function editorRow(key,title,symbol,body){
  return `<details data-profile-disclosure="${key}" class="aw-editor">
   <summary>${icon(symbol,17)}<strong>${title}</strong><small>${esc(summary(key))}</small>${icon('right',15)}</summary>
   <div class="aw-fields">${body}</div></details>`;
 }
 function overview(){
  const {profile}=document;
  if(remote()){
   const fields=runtime.editable_fields;
   const waiting=['queued','applying'].includes(pendingUpdate?.status);
   const host=selected()?.host_name||'Mac';
   return `<form data-remote-space>
    <h2>${macSettings?esc(tr('agent.profileAndInstructions')):esc(profile.name)}</h2>
    ${macSettings?'':`<p class="aw-note">${esc(availabilityLabel(selected()))} · ${esc(host)}${runtime.last_seen_at?' · '+esc(tr('agent.lastSeen',{date:new Date(runtime.last_seen_at).toLocaleString()})):''}</p>`}
    ${field(tr('agent.name'),'name',profile.name,{extra:fields?.includes('profile.name')?'maxlength="120" required':'readonly'})}
    ${field(tr('ios.spacePrompt'),'prompt',document.prompt,{area:true,extra:fields?.includes('prompt')?'':'readonly'})}
    <p class="aw-note">${macSettings?esc(tr('agent.manageOnHost',{host})):esc(tr('agent.otherSettingsOnMac'))}</p>
    <div class="aw-actions"><button type="submit" ${busy||incoming||!fields?.length||waiting?'disabled':''}>${esc(tr('agent.saveSpace'))}</button>
    <span>${esc(tr('agent.confirmedVersion',{version:baseline.version}))}</span></div>
   </form>`;
  }
  const poses=['idle','wave','rest','thinking'];
  const poseLabel=key=>tr('agent.pose'+key[0].toUpperCase()+key.slice(1));
  const pose=macSettings&&isTormie()?`<fieldset class="aw-poses"><legend>${esc(tr('agent.portrait'))}</legend>
    ${poses.map(key=>`<label><input type="radio" name="pose" value="${key}" ${(profile.pose||'idle')===key?'checked':''}>
     <img width="42" height="42" alt="" src="/design/assets/tormie/${key}.png">${esc(poseLabel(key))}</label>`).join('')}
   </fieldset>`:`
   <label>${esc(tr('agent.pose'))}<select name="pose">${poses.map(pose=>`<option value="${pose}" ${profile.pose===pose?'selected':''}>${esc(poseLabel(pose))}</option>`).join('')}</select></label>`;
  const instructions=macSettings?`
   ${field(tr('agent.role'),'role',profile.role,{area:true,extra:`maxlength="4000" placeholder="${esc(tr('agent.whatShouldHelp'))}"`})}
   ${field(tr('agent.soulLabel'),'soul',document.soul,{area:true,extra:`maxlength="12000" placeholder="${esc(tr('agent.howShouldSound'))}"`})}
   ${field(tr('agent.instructionsLabel'),'prompt',document.prompt,{area:true,extra:`maxlength="12000" placeholder="${esc(tr('agent.whatDoOrAvoid'))}"`})}`
   :`${field(tr('agent.role'),'role',profile.role,{area:true})}${pose}${field(tr('ios.spaceSoul'),'soul',document.soul,{area:true})}${field(tr('ios.spacePrompt'),'prompt',document.prompt,{area:true})}`;
  function itemEditor(group,item,title,fields){
   if(!macSettings&&!webInspector)return fields;
   const state=item.source_available===false?tr('agent.reviewSources'):group==='links'?'':item.enabled?tr('agent.on'):tr('agent.off');
   return `<details class="aw-item" data-profile-disclosure="${group}-${esc(item.id)}">
    <summary><strong>${esc(title)}</strong><small>${state}</small>${icon('right',14)}</summary>${fields}</details>`;
  }
  const memory=`<p class="aw-note">${esc(tr('agent.editMemoryHint'))}</p>
   ${document.memory.map((item,i)=>itemEditor('memory',item,item.title||tr('agent.newMemory'),`<fieldset data-memory="${i}"><legend>${esc(item.title||tr('agent.newMemory'))}</legend>
    ${field(tr('agent.memoryTitle'),'title',item.title)}
    ${field(tr('agent.memoryText'),'text',item.text,{area:true})}
    ${check(tr('agent.useMemory'),'enabled',item.enabled)}
    ${item.source_available===false?'<p>'+esc(tr('agent.originalUnavailable'))+'</p>':''}
    ${sourceFields(item,i)}<button type="button" data-remove="memory:${i}">${esc(tr('agent.removeMemory'))}</button>
   </fieldset>`)).join('')}<button type="button" data-add="memory">${esc(tr('agent.addMemory'))}</button>`;
  const skills=`<p class="aw-note">${esc(tr('agent.skillsHint'))}</p>
   ${document.skills.map((item,i)=>itemEditor('skills',item,item.name||tr('agent.newSkill'),`<fieldset data-skills="${i}"><legend>${esc(item.name||tr('agent.newSkill'))}</legend>
    ${field(tr('agent.skillName'),'name',item.name)}${field(tr('agent.instructions'),'instructions',item.instructions,{area:true})}
    ${check(tr('agent.enableSkill'),'enabled',item.enabled)}
    <button type="button" data-remove="skills:${i}">${esc(tr('agent.removeSkill'))}</button>
   </fieldset>`)).join('')}<button type="button" data-add="skills">${esc(tr('agent.addSkill'))}</button>`;
  const links=`${document.links.map((item,i)=>itemEditor('links',item,item.label||tr('agent.newLink'),`<fieldset data-links="${i}"><legend>${esc(item.label||tr('agent.newLink'))}</legend>
    ${field(tr('agent.linkLabel'),'label',item.label)}${field(tr('agent.httpsLink'),'url',item.url,{type:'url'})}
    <button type="button" data-open-link="${i}">${esc(tr('agent.openLink'))}</button><button type="button" data-remove="links:${i}">${esc(tr('agent.removeLink'))}</button>
   </fieldset>`)).join('')}<button type="button" data-add="links">${esc(tr('agent.addLink'))}</button>`;
  const identity=`<div class="aw-grid">${field(tr('agent.name'),'name',profile.name,{extra:'required maxlength="120"'})}${field(tr('agent.tagline'),'tagline',profile.tagline)}</div>`;
  const personalization=`<h2>${esc(tr('agent.personalization'))}</h2><div class="aw-group">
    ${editorRow('profile',esc(tr('agent.profile')),'person',identity+pose)}
    ${editorRow('instructions',esc(tr('agent.instructions')),'annotation',instructions)}
    ${editorRow('memory',esc(tr('ios.spaceMemory')),'book',memory)}
    ${editorRow('skills',esc(tr('ios.spaceSkills')),'sliders',skills)}
    ${editorRow('links',esc(tr('agent.links')),'link',links)}
   </div>`;
  if(macSettings)return `<form data-space>
   ${personalization}
   <div class="aw-actions" data-space-bar hidden><span>${esc(tr('agent.unsavedEdits'))}</span>
    <button type="button" data-reset-space ${busy||incoming?'disabled':''}>${esc(tr('agent.discardEdits'))}</button>
    <button type="submit" ${busy||incoming?'disabled':''}>${esc(tr('agent.saveChanges'))}</button></div>
  </form>`;
  if(webInspector)return `<form data-space>
   ${personalization}
   <div class="aw-actions"><button type="submit" ${busy||incoming?'disabled':''}>${esc(tr('agent.saveSpace'))}</button><span>${esc(tr('agent.version',{version:baseline.version}))}</span></div>
  </form>`;
  return `<form data-space><h2>${esc(tr('agent.identity'))}</h2>${identity}${instructions}
   <h2>${esc(tr('agent.curatedMemory'))}</h2>${memory}<h2>${esc(tr('agent.instructionSkills'))}</h2>${skills}<h2>${esc(tr('agent.links'))}</h2>${links}
   <div class="aw-actions"><button type="submit" ${busy||incoming?'disabled':''}>${esc(tr('agent.saveSpace'))}</button><span>${esc(tr('agent.version',{version:baseline.version}))}</span></div>
  </form>`;
 }
 function comparison(){return incoming?`<section class="aw-conflict" aria-label="${esc(tr('agent.conflictSpace'))}"><h2>${esc(tr('agent.spaceChangedElsewhere'))}</h2><div class="aw-grid"><div><h3>${esc(tr('agent.yourDraft'))}</h3><pre>${esc(JSON.stringify(document,null,2))}</pre></div><div><h3>${esc(tr('agent.latestVersion',{version:incoming.version}))}</h3><pre>${esc(JSON.stringify(incoming,null,2))}</pre></div></div><button type="button" data-latest>${esc(tr('agent.useLatest'))}</button><button type="button" data-keep>${esc(tr('agent.keepMyDraft'))}</button></section>`:'';}
 const weekdays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
 const weekdayShort=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
 const taskTypes=()=>({
  'note.created':{label:tr('agent.afterNewNote'),title:tr('agent.followUp'),prompt:tr('agent.followUpPrompt')},
  'digest.daily':{label:tr('agent.dailyDigest'),title:tr('agent.dailyReview'),prompt:tr('agent.dailyPrompt')},
  'digest.weekly':{label:tr('agent.weeklyDigest'),title:tr('agent.weeklyReview'),prompt:tr('agent.weeklyPrompt')}
 });
 const supportsTriggers=()=>runtime?.agent_task_triggers===true||capability('agent_task_triggers')===true;
 function chooseTrigger(trigger){
  const types=taskTypes(),before=types[taskDraft.trigger],next=types[trigger];
  for(const key of ['title','prompt'])if(!taskDraft[key]||taskDraft[key]===before?.[key])taskDraft[key]=next?.[key]||'';
  if(trigger==='rule'){
   delete taskDraft.trigger;
   taskDraft.timezone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
   taskDraft.rrule=initialRule(taskDraft.timezone);
   return;
  }
  delete taskDraft.rrule;
  if(trigger)taskDraft.trigger=trigger;else delete taskDraft.trigger;
  taskDraft.weekdays=trigger==='digest.weekly'?[7]:trigger?[1,2,3,4,5,6,7]:[1,2,3,4,5];
 }
 function triggerEditor(task){
  const rules=isTormie()&&runtime?.schedule_rules;
  if(task.sources?.length||(!supportsTriggers()&&!rules))return '';
  if(task.version)return task.trigger?`<p>${esc(taskTypes()[task.trigger]?.label)}</p>`:'';
  return `<label>${esc(tr('agent.whenToRun'))}<select name="trigger"><option value="">${esc(tr('agent.onSelectedWeekdays'))}</option>${rules?`<option value="rule" ${task.rrule?'selected':''}>${esc(tr('agent.onceOrRepeating'))}</option>`:''}${Object.entries(supportsTriggers()?taskTypes():{}).map(([value,type])=>
   `<option value="${value}" ${task.trigger===value?'selected':''}>${esc(type.label)}</option>`).join('')}</select></label>`;
 }
 function scheduleEditor(task){
  if(task.rrule)return ruleEditor(task,field,esc);
  if(task.trigger==='note.created')return '';
  const days=task.trigger==='space.monthly'?field(tr('agent.dayOfMonth'),'month_day',task.month_day,{type:'number',extra:'min="1" max="31" required'}):task.trigger==='digest.daily'?'':task.trigger==='digest.weekly'
   ?`<label>${esc(tr('agent.dayOfWeek'))}<select name="weeklyDay">${weekdays.map((day,i)=>`<option value="${i+1}" ${task.weekdays.includes(i+1)?'selected':''}>${esc(tr('agent.'+day.toLowerCase()))}</option>`).join('')}</select></label>`
   :`<fieldset><legend>${esc(tr('agent.weekdays'))}</legend>${weekdays.map((d,i)=>check(esc(tr('agent.'+d.toLowerCase())),'day'+(i+1),task.weekdays.includes(i+1))).join('')}</fieldset>`;
  return days+field(tr('agent.timezone'),'timezone',task.timezone,{extra:'required'})+`<div class="aw-grid">${field(tr('agent.hour'),'hour',task.hour,{type:'number',extra:'min="0" max="23" required'})}${field(tr('agent.minute'),'minute',task.minute,{type:'number',extra:'min="0" max="59" required'})}</div>`;
 }
 function taskScope(task){
  if(task.trigger==='space.monthly')return `<p class="aw-note">${esc(tr('agent.monthlyScope',{page:task.page_title}))}</p>`;
  if(!task.trigger)return '';
  return `<p class="aw-note">${esc((task.trigger==='note.created'?tr('agent.taskWatchChecks'):tr('agent.taskWatchReviews'))+' '+tr('agent.taskSharesNotes'))}</p>`;
 }
 function taskEditor(){
  if(!taskDraft)return '';
  const task=taskDraft;
  return `<form data-task><h2>${esc(task.version?tr('agent.editTask'):tr('agent.newPausedTask'))}</h2>
   ${triggerEditor(task)}${taskScope(task)}
   ${field(tr('agent.taskTitle'),'title',task.title,{extra:'required maxlength="100"'})}
   ${field(tr('agent.taskPrompt'),'prompt',task.prompt,{area:true,extra:'required'})}
   ${taskSources()}${scheduleEditor(task)}
   ${task.version?check(tr(task.trigger?'agent.enableTask':'agent.enableScheduledTask'),'enabled',task.enabled):'<p>'+esc(tr('agent.newTasksPaused'))+'</p>'}
   ${taskIncoming?`<section class="aw-conflict"><h3>${esc(tr('agent.taskChangedElsewhere'))}</h3><p>${esc(tr('agent.latestTaskVersion',{title:taskIncoming.title,version:taskIncoming.version}))}</p><pre>${esc(JSON.stringify(taskIncoming,null,2))}</pre><button type="button" data-task-latest>${esc(tr('agent.useLatestTask'))}</button><button type="button" data-task-keep>${esc(tr('agent.keepMyTaskDraft'))}</button></section>`:''}
   <div class="aw-actions"><button type="submit" ${busy||taskIncoming?'disabled':''}>${esc(tr('agent.saveTask'))}</button><button type="button" data-task-close>${esc(tr('agent.closeTaskEditor'))}</button></div></form>`;
 }
 function taskSummary(item){
  if(item.rrule)return ruleParts(item.rrule).repeat+' · '+item.timezone;
  const label=taskTypes()[item.trigger]?.label;
  if(item.trigger==='note.created')return label;
  const time=String(item.hour).padStart(2,'0')+':'+String(item.minute).padStart(2,'0');
  const days=item.trigger==='space.monthly'?tr('agent.monthlyOnDay',{day:item.month_day}):item.trigger==='digest.daily'?'':item.weekdays.map(day=>weekdayShort[day-1]?tr('agent.weekday'+weekdayShort[day-1]):'').join(', ');
  return [label,days,time,item.timezone].filter(Boolean).join(' · ');
 }
 function taskOverview(){
  const summary=taskStatus==='ready'?{
   total:tasks.filter(t=>!t.ended).length,paused:tasks.filter(t=>!t.enabled&&!t.ended).length,
   next:tasks.filter(t=>t.enabled&&t.next_run_at).map(t=>t.next_run_at).sort()[0]
  }:runtime.task_summary;
  const info=[tasksSuspended&&summary.total?tr('agent.onHold'):summary.next&&tr('agent.nextRun',{date:scheduleDate(summary.next)}),summary.paused&&tr('agent.pausedCount',{count:summary.paused})].filter(Boolean).join(' · ');
  return {total:summary.total,info:info||tr('agent.viewTasks')};
 }
 function taskShortcut(){
  if(onAutomations){
   const {t}=presentation(getIdentity());
   const info=isTormie()&&runtime?.task_summary?taskOverview().info:'';
   return `<button type="button" data-automations class="aw-schedule-link">${icon('clock',18)}<span>${esc(t('settings.capture'))}</span><small>${esc(info)}</small>›</button>`;
  }
  if(!isTormie()||!runtime?.task_summary)return '';
  const {total,info}=taskOverview();
  return `<button type="button" data-open-schedules class="aw-schedule-link">${icon('clock',18)}<span>${esc(total?tr(total===1?'agent.scheduledTaskOne':'agent.scheduledTaskMany',{count:total}):tr('agent.scheduledTasks'))}</span><small>${esc(info)}</small>›</button>`;
 }
 function taskCard(item,i){
  const blocked=!runtime?.configured||item.trigger&&!supportsTriggers();
  const last=item.last_run?.run;
  const when=item.enabled&&!tasksSuspended?scheduleDate(item.next_run_at):'';
  const late=!item.enabled&&!item.ended&&item.rrule&&Date.parse(item.scheduled_at)<=Date.now();
  const head=`<span class="aw-time-icon">${icon(item.trigger==='note.created'?'file':item.rrule&&ruleParts(item.rrule).once?'clock':'calendar',19)}</span>
    <span class="aw-task-label"><strong role="heading" aria-level="4">${esc(item.title)}</strong>
     <small>${esc(taskSummary(item))}</small></span>
    <span class="aw-task-date">${esc(when||(item.ended?tr('agent.ended'):!item.enabled?tr('agent.paused'):tasksSuspended?tr('agent.onHold'):item.trigger==='note.created'?tr('agent.onSave'):tr('agent.enabled')))}</span>`;
  const outcome=last?.error?.message||({quiet:tr('agent.noUpdateNeeded'),sent:tr('agent.sentToChat')})[last?.delivery]||last?.status;
  const controls=`<div class="aw-actions"><button type="button" data-edit-task="${i}">${esc(tr('agent.editTask'))}</button>
    ${item.ended?'':`<button type="button" data-toggle-task="${i}" ${!item.enabled&&blocked?'disabled':''}>${esc(item.enabled?tr('agent.pauseTask'):tr('agent.enableTask'))}</button>`}
    ${item.trigger?'':`<button type="button" data-run-task="${i}" ${blocked?'disabled':''}>${esc(tr('agent.runNow'))}</button>`}
    <button type="button" data-task-history="${i}">${esc(tr('agent.runHistory'))}</button><button type="button" data-delete-task="${i}">${esc(tr('agent.removeTask'))}</button></div>`;
  const detail=`${!item.enabled?taskScope(item):''}
    ${item.rrule||item.trigger==='space.monthly'&&!item.enabled?'<p class="aw-instruction">'+esc(item.prompt)+'</p>':''}
    ${item.rrule?`<p class="aw-note">${esc(tr('agent.mainChatNoTools'))}${!item.enabled&&!item.ended?' · '+esc(late?tr('agent.reviewStartDate'):tr('agent.scheduledFor',{date:scheduleDate(item.scheduled_at)})):''}</p>
    <details><summary>${esc(tr('agent.scheduleRule'))}</summary><pre>${esc(item.rrule)}</pre></details>`:''}
    ${last?`<p class="aw-note">${esc(tr('agent.lastRun',{date:scheduleDate(item.last_run.created_at),outcome:outcome||''}))}</p>`:''}${controls}`;
  return item.rrule?`<details class="aw-scheduled" data-schedule="${esc(item.id)}"><summary>${head}</summary><div>${detail}</div></details>`:
   `<article class="aw-scheduled" data-task-target="${esc(item.id)}" tabindex="-1"><div class="aw-task-head">${head}</div>${detail}</article>`;
 }
 function tasksView(){
  if(spaceError||runtime?.scheduled_tasks===false)return '<h2>'+esc(tr('agent.scheduledTasks'))+'</h2><p>'+esc(tr('agent.tasksUnavailable'))+'</p>';
  const warning=taskStatus==='error'?'<p role="alert">'+esc(tr('agent.loadTasksFailed'))+'</p><button type="button" data-retry-tasks>'+esc(tr('agent.retryTasks'))+'</button>':'';
  if(taskStatus!=='ready'&&!tasks.length&&(!taskDraft||!warning))return '<h2>'+esc(tr('agent.scheduledTasks'))+'</h2>'+(warning||'<p role="status">'+esc(tr('agent.loadingTasks'))+'</p>');
  const groups=taskGroups(tasks);
  const groupKeys={'Needs review':'agent.groupsNeedsReview','Upcoming':'agent.groupsUpcoming','On new notes':'agent.groupsOnNewNotes','Paused':'agent.groupsPaused','Ended':'agent.groupsEnded'};
  return `<div class="aw-schedule-title"><h2>${esc(tr('agent.scheduledTasks'))}</h2><button type="button" data-new-task ${taskDraft?'hidden':''}>${esc(tr('agent.newTask'))}</button></div>
   ${warning}${taskStatus==='error'&&tasks.length?'<p class="aw-note">'+esc(tr('agent.lastSavedList'))+'</p>':''}${tasksSuspended?'<p role="status">'+esc(tr('agent.proactiveOffHold'))+'</p>':''}
   ${runtime?.schedule_rules&&groups.length?'<p class="aw-note">'+esc(tr('agent.nextRunsLocal'))+'</p>':''}
   ${!runtime?.configured?'<p>'+esc(tr('agent.runtimeUnavailablePaused'))+'</p>':''}
   ${isTormie()&&capability('agenda')?`<button type="button" data-agenda>${esc(presentation(getIdentity()).t('agenda.title'))}</button>`:''}
   ${taskEditor()}
   ${groups.length?groups.map(([name,rows])=>`<section class="aw-schedule-group"><h3>${esc(tr(groupKeys[name]||name))} <small>${rows.length}</small></h3>${rows.map(({item,index})=>taskCard(item,index)).join('')}</section>`).join(''):
    !taskDraft?`<p class="aw-note">${esc(runtime?.schedule_rules&&capability('dsh_interactions')?tr('agent.askInMain'):tr('agent.noScheduledTasks'))}</p>`:''}
   ${historyTask?`<h3 data-history-title tabindex="-1">${esc(tr('agent.runHistoryTitle',{title:tasks.find(t=>t.id===historyTask)?.title||''}))}</h3>${!history.length?'<p>'+esc(tr('agent.noRunsYet'))+'</p>':''}`:''}
   <section aria-label="${esc(tr('agent.runHistory'))}">${history.map((item,index)=>`<article><h3>${esc(item.run.status)}</h3><p>${esc(item.created_at)}</p>
    <pre>${esc(item.run.delivery==='quiet'?tr('agent.nothingSent'):item.run.partial_text||item.run.output?.text||(item.run.output?JSON.stringify(item.run.output,null,2):item.run.error?.message||''))}</pre>
    <div data-run-sources="${index}"></div>${['pending','running'].includes(item.run.status)?`<button type="button" data-cancel-run="${esc(item.run.id)}">${esc(tr('agent.cancelActiveRun'))}</button>`:''}</article>`).join('')}</section>`;
 }
 function connectionsView(){return `<h2>${esc(tr('agent.sharedConnections'))}</h2><p>${esc(tr('agent.connectionsHint'))}</p><button type="button" data-connections-refresh>${esc(tr('agent.refreshConnections'))}</button><div data-authorization></div>${presets.map((p,i)=>`<article><h3>${esc(p.name)}</h3><p>${esc(p.description||p.reason||'')}</p>${p.available?`<form data-preset="${i}">${p.auth_type==='bearer'?field(tr('agent.accessToken'),'token','',{type:'password',extra:'required autocomplete="off"'}):''}<button>${esc(tr('agent.connectNamed',{name:p.name}))}</button></form>`:'<p>'+esc(tr('agent.unavailable'))+'</p>'}</article>`).join('')}${connections.map((c,i)=>`<article><h3>${esc(c.name)}</h3><p>${esc(c.status)}${c.enabled===false?' · '+esc(tr('agent.disabledInChat')):''}</p><p>${esc(safeLink(c.url)?c.url:tr('agent.remoteService'))}</p><button type="button" data-reconnect="${i}">${esc(tr('agent.reconnect'))}</button><button type="button" data-disconnect="${i}">${esc(tr('agent.disconnect'))}</button>${c.status==='connected'?`<details><summary>${esc(tr('agent.toolPermissions'))}</summary><form data-policy="${i}">${check(tr('agent.enableInChat'),'enabled',c.enabled!==false)}<p>${esc(tr('agent.selectedToolsHint'))}</p>${(c.tools||[]).map((tool,j)=>check(esc(tr('agent.allowTool',{name:tool.name})),'tool'+j,(c.auto_approved_tools||[]).includes(tool.name))).join('')}<button>${esc(tr('agent.savePermissions'))}</button></form></details>`:''}</article>`).join('')}<details><summary>${esc(tr('agent.addRemoteMcp'))}</summary><form data-connect>${field(tr('agent.serviceName'),'name','',{extra:'required'})}${field(tr('agent.remoteEndpoint'),'url','',{type:'url',extra:'required autocomplete="off"'})}<label>${esc(tr('agent.authorization'))}<select name="auth"><option value="none">${esc(tr('agent.noCredentials'))}</option><option value="bearer">${esc(tr('agent.accessToken'))}</option><option value="oauth">${esc(tr('agent.authorizeInBrowser'))}</option></select></label>${field(tr('agent.serviceAccessToken'),'token','',{type:'password',extra:'autocomplete="off"'})}<button>${esc(tr('agent.connectService'))}</button></form></details>`;}
 function noteToolsView(){
  if(!cardGrant||!policyDraft)return '<p>'+esc(tr('agent.loadingNotePermissions'))+'</p>';
  const grant=policyDraft;
  return `<form data-note-policy><h2>${esc(tr('agent.notesAndCalculations'))}</h2><p class="aw-note">${esc(tr('agent.notePermissionsHint'))}</p>${check(tr('agent.enableNoteTools'),'enabled',grant.enabled)}<label>${esc(tr('agent.noteAccess'))}<select name="scope"><option value="selected" ${grant.scope.kind==='selected'?'selected':''}>${esc(tr('agent.sourcesSelectedEachTurn'))}</option><option value="library" ${grant.scope.kind==='library'?'selected':''}>${esc(tr('agent.allMyNotes'))}</option></select></label><p class="aw-note">${esc(tr('agent.allMyNotesHint'))}</p>${cardDefinitions.map((tool,i)=>`<div class="aw-note-tool">${check(esc(tool.name),'noteTool'+i,grant.tools.includes(tool.name))}<p class="aw-note">${esc(tool.description||'')}</p></div>`).join('')}${check(tr('agent.allowReviewedProposals'),'allow_collection_save',grant.allow_collection_save)}${policyConflict?'<p role="alert">'+esc(tr('agent.policyConflict'))+'</p><button type="button" data-policy-latest>'+esc(tr('agent.loadSavedPermissions'))+'</button>':''}<button type="submit" ${busy||policyConflict?'disabled':''}>${esc(tr('agent.saveNotePermissions'))}</button></form>`;
 }
 async function loadNoteTools({replace=false}={}){
  const token=revision;const result=await request(path()+'/card-tools');if(!valid(token))return;
  if(!result.grant||!Array.isArray(result.tools))throw new Error(tr('agent.notePermissionsUnavailable'));
  cardGrant=copy(result.grant);cardDefinitions=copy(result.tools);if(replace||!policyDraft){policyDraft=copy(cardGrant);policyConflict=false;}else if(policyDraft.generation!==cardGrant.generation)policyConflict=true;
  render();
 }
 async function saveNoteTools(){await action(async token=>{
  if(!policyDraft||policyConflict)return;
  const value=copy(policyDraft),body={expected_generation:value.generation,enabled:value.enabled,tools:value.tools,scope:value.scope,allow_collection_save:value.allow_collection_save};
  try{const result=await mutation(path()+'/card-tools','PATCH',body);if(!valid(token))return;cardGrant=copy(result.grant);if(same(policyDraft,value))policyDraft=copy(result.grant);policyConflict=false;await persist();render();status(tr('agent.notePermissionsSaved'));}
  catch(error){if(valid(token)&&(error.status===409||error.code==='version_conflict')){policyConflict=true;render();}throw error;}
 });}
 function selectAgent(id){
  if(id&&id!==agentID)return open({agentID:id,tab:'overview'});
 }
 function renderRoster(){
  const list=root.querySelector('.aw-roster');
  if(!list)return;
  const focused=root.ownerDocument.activeElement?.dataset.inspectAgent,scrollLeft=list.scrollLeft,scrollTop=list.scrollTop;
  const ordered=macSettings?[...agents.filter(a=>a.location!=='mac'),...agents.filter(a=>a.location==='mac')]:agents;
  list.innerHTML=ordered.map((agent,index)=>{
   const name=esc(agent.name),label=esc(availabilityLabel(agent)),state=esc(availability(agent));
   const group=agent.location==='mac'?tr('agent.macAgents'):tr('agent.account');
   const heading=macSettings&&(!index||agent.location==='mac'&&ordered[index-1].location!=='mac')?
    `<h3>${group}</h3>`:'';
   return heading+`<button type="button" data-inspect-agent="${esc(agent.id)}" aria-pressed="${agent.id===agentID}" aria-label="${esc(tr('agent.inspectNamed',{name:agent.name,state:availabilityLabel(agent)}))}" title="${esc(tr('agent.inspectNamed',{name:agent.name,state:availabilityLabel(agent)}))}" data-availability="${state}"><span class="aw-agent-mark" aria-hidden="true">${agentPortrait(agent,24)}</span><strong>${name}</strong>${macSettings&&agent.location==='mac'?`<small>${esc(agent.host_name||'Mac')}</small>`:''}<span class="aw-agent-state" aria-hidden="true"></span></button>`;
  }).join('')+(rosterError?'<button type="button" data-retry-roster>'+esc(tr('agent.retryRoster'))+'</button>':'');
  list.hidden=!list.children.length;
  list.scrollLeft=scrollLeft;list.scrollTop=scrollTop;
  bind('[data-inspect-agent]','click',(_,node)=>selectAgent(node.dataset.inspectAgent));
  bind('[data-retry-roster]','click',refreshRoster);
  if(focused)[...list.querySelectorAll('[data-inspect-agent]')].find(button=>button.dataset.inspectAgent===focused)?.focus({preventScroll:true});
  if(macSettings){
   const picker=root.querySelector('[data-compact-agent]');
   picker.innerHTML=agents.map(agent=>`<option value="${esc(agent.id)}">${esc(agent.name)} · ${esc(availabilityLabel(agent))}</option>`).join('');
   picker.value=agentID;
   picker.closest('label').hidden=!agents.length;
   const heading=root.querySelector('.aw-settings-title');
   const identity=settingsIdentity();
   if(heading.dataset.identity!==identity){
    const focused=heading.contains(root.ownerDocument.activeElement);
    heading.innerHTML=identity;heading.dataset.identity=identity;
    if(focused)heading.querySelector('h1')?.focus({preventScroll:true});
   }
  }
  updateConversationAction();
 }
 function updateConversationAction(){
  const button=root.querySelector('[data-chat]');
  if(!button)return;
  const current=getSelectedAgent()?.id===agentID,contact=selected(),name=contact?.name||document?.profile.name||'Agent';
  if(macSettings)button.hidden=current;
  button.disabled=!current&&!canContinue();
  button.textContent=macSettings?(current?tr('agent.backToChat'):tr('agent.openChat')):current?tr('agent.backToConversation'):!runtime?(spaceError?tr('agent.conversationUnavailable'):tr('agent.loadingAgent')):canContinue()?tr('agent.continueWith',{name}):tr('agent.isState',{name,state:availabilityLabel(responderState()).toLowerCase()});
 }
 function runtimeSummary(mode){
  if(!runtime)return '';
  const host=remote()?selected()?.host_name||'Mac':tr('agent.tormieService');
  const row=(title,value)=>`<div class="aw-route"><div><strong>${esc(title)}</strong></div><span>${esc(value)}</span></div>`;
  const context=webInspector&&!macSettings?`${modelControl?row(tr('agent.runsOn'),host):''}${row(tr('agent.availability'),availabilityLabel(selected()||responderState()))}`:'';
  const routes=modelControl?`<div data-chat-routes>${modelControl.markup(runtime)}</div>`:fixedRuntime(runtime,host);
  return `<section class="aw-runtime" aria-label="${esc(tr('agent.runtime'))}"><h2>${modelControl&&!webInspector?esc(presentation(getIdentity()).t('agent.models')):esc(tr('agent.runtime'))}</h2>
   <div class="aw-group">${context}${routes}</div></section>${mode}`;
 }
 function settingsIdentity(){
  const contact=selected()||{id:agentID,name:document?.profile.name||(agentID==='tormie'?'Tormie':'Agent'),location:runtime?.location};
  const name=baseline?.profile.name||contact.name;
  const pose=baseline?.profile.pose;
  const portrait=isTormie()&&['wave','rest','thinking'].includes(pose)
   ? `<img alt="" src="/design/assets/tormie/${pose}.png">` : agentPortrait(contact,44);
  return `<span class="aw-settings-mark" aria-hidden="true">${portrait}</span>
   <div><h1 tabindex="-1">${esc(name)}</h1><p><span class="aw-agent-state" data-state="${esc(availability(contact))}" aria-hidden="true"></span>${esc(availabilityLabel(contact))} <span aria-hidden="true">·</span> ${esc(contact.location==='mac'?contact.host_name||tr('agent.macAgent'):tr('agent.tormieService'))}</p></div>`;
 }
 function macMarkup(tabs,content,statusText){
  const {t}=presentation(getIdentity());
  const tabKeys={overview:'agent.overview',workspace:'prefs.workspace',tools:'agent.tools',tasks:'agent.tasks',connections:'agent.connections',activity:'chat.activity'};
  const manage=onManageLocalAgents?`<button type="button" data-manage-local-agents>${icon('laptop',16)} ${esc(t('agent.configureMac'))}</button>`:'';
  const create=`<details data-profile-disclosure="create"><summary>${icon('plus',16)} ${esc(t('agent.newShared'))}</summary><form data-create-agent>${field(tr('agent.name'),'name','',{extra:'required maxlength="120"'})}<button type="submit">${esc(tr('agent.createAgent'))}</button></form></details>`;
  const nav=tabs.map(([id,label])=>`<button type="button" data-tab="${id}" aria-pressed="${tab===id}"><span>${esc(tabKeys[id]?t(tabKeys[id]):label)}</span></button>`).join('');
  const directory=`<aside class="aw-sidebar" aria-label="${esc(tr('agent.directory'))}">
   <h2>${esc(tr('nav.agent'))}</h2><label class="aw-compact-agent" hidden><span>${esc(tr('auto.filter'))}</span><select data-compact-agent aria-label="${esc(tr('chat.chooseAgent'))}"></select></label><div class="aw-roster" role="group" aria-label="${esc(tr('nav.agent'))}" hidden></div>
   <div class="aw-directory-actions">${create}${manage}</div>
  </aside>`;
  const directoryMenu=discussionInspector?`<details class="aw-discussion-directory" data-profile-disclosure="directory">
   <summary>${icon('down',14)}${esc(t('chat.manageAgents'))}</summary>${directory}</details>`:directory;
  return `${directoryMenu}<div class="aw-settings-pane">
   <header class="aw-settings-header">
    <div class="aw-settings-title"></div>
    <div class="aw-settings-actions">${onPlugins&&capability('unified_capabilities')?`<button type="button" data-agent-plugins aria-label="${esc(tr('nav.plugins'))}" title="${esc(tr('nav.plugins'))}">${icon('plugins',15)} ${esc(tr('nav.plugins'))}</button>`:''}<button type="button" data-chat>${esc(tr('agent.openChat'))}</button><button type="button" data-refresh aria-label="${esc(tr('agent.refreshSettings'))}" title="${esc(tr('agent.refreshSettings'))}">${icon('refresh',16)}</button></div>
   </header>
   <nav class="aw-section-nav" aria-label="${esc(tr('agent.settingsSections'))}">${nav}</nav>
   <div class="aw-settings-scroll"><div class="aw-settings-body" data-section="${tab}">
    <p role="status" aria-live="polite" data-space-status>${esc(statusText)}</p>
    <div class="aw-content">${content}</div>
    ${tab==='overview'?`<footer><button type="button" data-previous-conversation>${icon('history',15)} ${esc(t('agent.previous'))}</button></footer>`:''}
   </div></div>
  </div>`;
 }
 function versionView(){
  const header=`<h2>${esc(tr('agent.spaceHistory'))}</h2><p>${esc(tr('agent.currentSavedVersion',{version:baseline.version}))}</p>
   <form data-version>${field(tr('agent.spaceVersion'),'version',spaceHistory?.version??baseline.version,{type:'number',extra:`min="0" max="${baseline.version}" required`})}<button>${esc(tr('agent.inspectSpaceVersion'))}</button></form>`;
  if(!spaceHistory)return header;
  const raw=`<pre>${esc(JSON.stringify(spaceHistory,null,2))}</pre>`;
  const {profile,soul,prompt,memory=[],skills=[],links=[],version,updated_at}=spaceHistory;
  const rows=[[tr('agent.name'),profile.name],[tr('agent.tagline'),profile.tagline],[tr('agent.role'),profile.role],[tr('agent.personality'),soul],[tr('agent.instructions'),prompt],
   [tr('ios.spaceMemory'),memory.map(m=>m.title||tr('agent.untitled')).join(', ')],[tr('ios.spaceSkills'),skills.map(s=>s.name||tr('agent.untitled')).join(', ')],[tr('agent.links'),links.map(l=>l.label||tr('agent.untitled')).join(', ')]];
  return header+`<section class="aw-group aw-snapshot"><h3>${esc(tr('agent.version',{version}))}</h3>
   ${updated_at?`<p class="aw-note">${esc(new Date(updated_at).toLocaleString())}</p>`:''}
   <dl>${rows.filter(([,value])=>value).map(([title,value])=>`<dt>${title}</dt><dd>${esc(value)}</dd>`).join('')}</dl>
   <details><summary>${esc(tr('agent.fullVersionData'))}</summary>${raw}</details></section>`;
 }
 function render({resetScroll=false}={}){
  if(!valid())return;
  const active=root.ownerDocument.activeElement,focused=active?.dataset?.inspectAgent,activeTab=active?.dataset.tab,scroll=root.querySelector('.aw-roster')?.scrollLeft||0;
  const inputFocus=!resetScroll&&root.contains(active)&&active?.name?{name:active.name,start:active.selectionStart,end:active.selectionEnd}:null;
  const scrollTop=root.querySelector('.aw-settings-scroll')?.scrollTop||0;
  const rosterTop=root.querySelector('.aw-roster')?.scrollTop||0;
  const openSchedules=resetScroll?[]:[...root.querySelectorAll('[data-schedule][open]')].map(n=>n.dataset.schedule);
  const disclosures=resetScroll?[]:[...root.querySelectorAll('[data-profile-disclosure][open]')].map(node=>node.dataset.profileDisclosure);
  sourcePreviews.reset();
  root.classList.add('agent-workspace');
  root.classList.toggle('mac-agent-settings',macSettings);
  root.classList.toggle('web-agent-inspector',webInspector&&!macSettings);
  const statusText=pendingMessage()||message;
  let tabs=remote()?[['overview',tr('agent.overview')],['tools',tr('agent.tools')],['activity',tr('chat.activity')]]:[['overview',tr('agent.overview')],['tools',tr('agent.tools')],['tasks',tr('agent.tasks')],['connections',tr('agent.connections')],['activity',tr('chat.activity')]];
  if(macSettings&&onPlugins&&capability('unified_capabilities'))tabs=tabs.filter(([id])=>!['tools','connections'].includes(id));
  if(capability('agent_markdown_workspace'))tabs.splice(1,0,['workspace',tr('prefs.workspace')]);
  const mode=tab==='overview'&&isTormie()&&runtime?.proactive_mode?`<div data-mode-panel>${modePanel()}</div>`:'';
  function contentView(){
   if(tab==='workspace'&&capability('agent_markdown_workspace'))return '<div data-markdown-workspace></div>';
   if(!document)return spaceError?'':'<p>'+esc(tr('agent.loadingSpace'))+'</p>';
   if(tab==='overview')return taskShortcut()+overview();
   if(tab==='tools')return noteToolsView();
   if(remote())return `<h2>${esc(tr('agent.macActivity'))}</h2><p>${esc(pendingMessage()||tr('agent.noPendingChange'))}</p><p>${esc(tr('agent.confirmedVersion',{version:baseline.version}))}</p>`;
   if(tab==='tasks')return tasksView();
   if(tab==='connections')return connectionsView();
   return versionView();
  }
  const content=(document&&tab!=='workspace'?comparison():'')+contentView();
  const body=macSettings||webInspector?(tab==='overview'?runtimeSummary(mode)+content:content):mode+content;
  if(macSettings){
   root.innerHTML=macMarkup(tabs,body,statusText);
   for(const node of root.querySelectorAll('[data-profile-disclosure]')){
    if(disclosures.includes(node.dataset.profileDisclosure))node.open=true;
   }
  }else{
   root.innerHTML=`<header><h1>${esc(tr('agent.title'))}</h1><div class="aw-roster" role="group" aria-label="${esc(tr('nav.agent'))}" hidden></div><div class="aw-actions aw-header-actions"><button type="button" data-chat></button>${onManageLocalAgents?'<button type="button" data-manage-local-agents>'+esc(tr('agent.configureMac'))+'</button>':''}<button type="button" data-previous-conversation>${esc(tr('agent.previous'))}</button><button type="button" data-refresh aria-label="${esc(tr('agent.refreshSpace'))}">${esc(tr('prefs.refresh'))}</button></div>${!remote()?`<details><summary>${esc(tr('agent.createShared'))}</summary><form data-create-agent>${field(tr('agent.newAgentName'),'name','',{extra:'required maxlength="120"'})}<button>${esc(tr('agent.createAgent'))}</button></form></details>`:''}<nav aria-label="${esc(tr('agent.sections'))}">${tabs.map(([id,label])=>`<button type="button" data-tab="${id}" aria-pressed="${tab===id}">${esc(label)}</button>`).join('')}</nav></header><p role="status" aria-live="polite" data-space-status>${esc(statusText)}</p><div class="aw-content">${body}</div>`;
   for(const node of root.querySelectorAll('[data-profile-disclosure]')){
    if(disclosures.includes(node.dataset.profileDisclosure))node.open=true;
   }
  }
  wire();updateEditor();modelControl?.bind();
  for(const node of root.querySelectorAll('[data-schedule]'))node.open=openSchedules.includes(node.dataset.schedule);
  const workspaceMount=root.querySelector('[data-markdown-workspace]');
  if(workspaceMount)markdownPanel.mount(workspaceMount,agentID);else markdownPanel.unmount();
  renderRoster();
  root.querySelector('.aw-roster').scrollLeft=scroll;
  if(macSettings){
   root.querySelector('.aw-roster').scrollTop=rosterTop;
   root.querySelector('.aw-settings-scroll').scrollTop=resetScroll?0:scrollTop;
  }
  if(inputFocus){
   const field=[...root.querySelectorAll('input,textarea,select')].find(node=>node.name===inputFocus.name);
   field?.focus({preventScroll:true});
   if(field?.setSelectionRange&&inputFocus.start!==null)field.setSelectionRange(inputFocus.start,inputFocus.end);
  }
  if(focused)[...root.querySelectorAll('[data-inspect-agent]')].find(button=>button.dataset.inspectAgent===focused)?.focus({preventScroll:true});
  if(active?.matches('[data-compact-agent]'))root.querySelector('[data-compact-agent]')?.focus({preventScroll:true});
  if(activeTab)root.querySelector('[data-tab="'+activeTab+'"]')?.focus({preventScroll:true});
 }
 async function action(operation){if(busy||!valid())return;const token=revision;busy=true;try{await operation(token);}catch(error){if(valid(token))status(error.message||tr('agent.actionFailed'));}finally{if(valid(token)){busy=false;root.querySelector('[data-reset-space]')?.toggleAttribute('disabled',!!incoming);root.querySelector('[data-space] button[type=submit]')?.toggleAttribute('disabled',!!incoming);root.querySelector('[data-task] button[type=submit]')?.toggleAttribute('disabled',!!taskIncoming);root.querySelector('[data-note-policy] button[type=submit]')?.toggleAttribute('disabled',policyConflict);root.querySelector('[data-remote-space] button[type=submit]')?.toggleAttribute('disabled',!!incoming||!runtime?.editable_fields?.length||['queued','applying'].includes(pendingUpdate?.status));}}}
 async function mutation(url,method,body,{durable=true}={}) {
  if(!valid())throw new Error(tr('agent.accountChanged'));const token=revision;
  // Retry an uncertain payload with its original key, including after relaunch.
  const rawSignature=JSON.stringify([url,method,body]);const signature=durable?rawSignature:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(rawSignature))),byte=>byte.toString(16).padStart(2,'0')).join('');
  const keyStore=durable?keys:null;if(durable)keyStore[signature] ||= uuid();else if(!volatileKeys.has(signature))volatileKeys.set(signature,uuid());const idempotencyKey=durable?keyStore[signature]:volatileKeys.get(signature);
  if(durable)await persist();if(!valid(token))throw new Error(tr('agent.accountChanged'));
  const result=await request(url,{method,body,idempotencyKey});if(!valid(token))throw new Error(tr('agent.accountChanged'));if(durable)delete keys[signature];else volatileKeys.delete(signature);return result;
 }
 async function saveSpace(){
  await action(async token=>{
   if(incoming)return;
   for(const [i,item] of document.links.entries()){
    if(safeLink(item.url))continue;
    const field=root.querySelector('[data-links="'+i+'"] input[name=url]');
    field?.closest('.aw-editor')?.setAttribute('open','');
    field?.closest('.aw-item')?.setAttribute('open','');
    field?.focus();
    throw new Error(tr('agent.httpsLinksOnly'));
   }
   const value=copy(document);
   for(const button of root.querySelectorAll('[data-space-bar] button'))button.disabled=true;
   try{
    const result=await mutation(path()+'/space','PUT',{...value,expected_version:baseline.version});
    if(!valid(token))return;
    runtime=result.runtime||runtime;
    pendingUpdate=result.pending_update||null;
    if(!remote()||!pendingUpdate||pendingUpdate.status==='applied'){
     baseline=copy(result.space);
     if(same(document,value))document=copy(result.space);
     else document.version=baseline.version;
     if(selected())selected().name=baseline.profile.name;
    }
    incoming=null;
    await persist();
    if(!valid(token))return;
    render();
    status(pendingMessage()||(same(document,baseline)?tr('agent.spaceSaved'):tr('agent.savedNewerDraft')));
   }catch(error){
    if(valid(token)&&(error.status===409||error.code==='version_conflict')){
     const result=await request(path()+'/space');
     if(!valid(token))return;
     incoming=result.space;
     render();
    }
    throw error;
   }
  });
 }
 async function saveTask(value){await action(async token=>{const snapshot=copy(value),existed=!!value.version;try{if(snapshot.trigger&&!supportsTriggers())throw new Error(tr('agent.reconnectTrigger'));if(snapshot.enabled&&!runtime?.configured)throw new Error(tr('agent.saveTaskPaused'));const result=await mutation(path()+'/tasks'+(existed?'/'+value.id:''),existed?'PUT':'POST',{...snapshot,...(snapshot.trigger==='space.monthly'?{review_space_update:true}:{}),agent_id:agentID,expected_version:value.version||0,enabled:existed&&value.enabled===true});if(!valid(token))return;taskRead++;taskStatus='ready';tasks=tasks.filter(x=>x.id!==result.task.id);tasks.unshift(result.task);if(result.task.rrule)onTaskChange?.(result.task);if(same(taskDraft,snapshot))taskDraft=null;taskIncoming=null;await persist();render();status(tr('agent.taskSaved'));}catch(error){if(valid(token)&&(error.status===409||error.code==='version_conflict')){taskDraft=copy(value);const result=await request(path()+'/tasks/'+value.id);if(!valid(token))return;taskIncoming=result.task;await persist();render();}throw error;}});}
 async function loadConnections(){const token=revision;const results=await Promise.all([request(path()+'/connections'),request(path()+'/connection-presets')]);if(!valid(token))return;connections=results[0].connections||[];presets=results[1].presets||[];render();}
 function authorization(value){if(!value)return;let url;try{url=new URL(value,getIdentity().origin);if(url.origin!==new URL(getIdentity().origin).origin||url.pathname!=='/api/v1/connections/oauth/start'||url.username||url.password||url.hash)throw new Error();}catch{throw new Error(tr('agent.authLinkRejected'));}const target=root.querySelector('[data-authorization]');if(!target)return;const button=documentNode('button',tr('agent.continueAuthorization'));button.type='button';button.onclick=()=>{if(valid())openExternal(url.href);};target.replaceChildren(button);}
 function documentNode(tag,text){const node=root.ownerDocument.createElement(tag);node.textContent=text;return node;}
 async function connect(payload){const token=revision;try{const result=await mutation(path()+'/connections','POST',payload,{durable:false});if(!valid(token))return;await loadConnections();if(valid(token))authorization(result.authorization_url);}finally{payload=null;}}
 function confirmEdit(anchor,title,actionLabel,apply){
  const token=revision;
  const dialog=root.ownerDocument.createElement('dialog');
  dialog.className='aw-confirm';
  dialog.setAttribute('aria-label',title);
  dialog.innerHTML=`<p>${esc(title)}</p><div class="aw-actions"><button type="button" autofocus>${esc(tr('auth.cancel'))}</button><button type="button" data-accept>${esc(actionLabel)}</button></div>`;
  dialog.onkeydown=event=>{if(event.key==='Escape')event.stopPropagation();};
  dialog.onclick=event=>{
   if(!event.target.matches('button'))return;
   dialog.close(event.target.hasAttribute('data-accept')?'accept':'cancel');
  };
  dialog.onclose=async()=>{
   dialog.remove();
   if(!valid(token)||!root.contains(anchor))return;
   anchor.focus({preventScroll:true});
   if(dialog.returnValue==='accept'){
    try{await apply();}catch(error){if(valid(token))status(error.message||tr('agent.changeNotSaved'));}
   }
  };
  root.append(dialog);dialog.showModal();
 }
 function wire(){
  const panel=root.querySelector('[data-mode-panel]');
  if(panel){
   panel.onchange=event=>{if(event.target.matches('[data-mode=enabled],[data-writing-enabled]'))void syncMode(event.target)};
   panel.onclick=event=>{
    if(event.target.closest('[data-mode-retry]'))void syncMode();
    if(event.target.closest('[data-mode-guide]')&&isTormie()){
     tab='workspace';render({resetScroll:true});void markdownPanel.openGuide();
    }
   };
  }
  bind('[data-automations]','click',()=>onAutomations({id:agentID,name:document.profile.name,location:runtime?.location}));
  bind('[data-open-schedules]','click',()=>root.querySelector('[data-tab="tasks"]')?.click());
  bind('[data-agenda]','click',async()=>{
   const token=revision;
   const {openAgenda}=await import('./agenda.mjs');
   if(valid(token)&&isTormie())await openAgenda({request,getIdentity,openCalendar});
  });
  bind('[data-tab]','click',async(_,node)=>{
   if(!macSettings&&capability('unified_capabilities')&&['tools','connections'].includes(node.dataset.tab)){
    await persist();
    unifiedSettings||=createCapabilitySettings({request,getIdentity,openExternal});
    await unifiedSettings.open({agentId:agentID});return;
   }
   if(tab===node.dataset.tab)return;
   const fromWorkspace=tab==='workspace';
   tab=node.dataset.tab;render({resetScroll:true});
   if(tab==='overview'&&fromWorkspace)return refresh();
   if(tab==='overview')await Promise.all([syncMode(),modelControl?.load()]);await loadSection();
  });
  if(onPlugins)bind('[data-agent-plugins]','click',()=>onPlugins({agentId:agentID,section:'connections'}));
  bind('[data-compact-agent]','change',(_,node)=>selectAgent(node.value));
  bind('[data-refresh]','click',()=>tab==='workspace'?markdownPanel.refresh():refresh());
  bind('[data-retry-tasks]','click',()=>loadTasks());
  if(onManageLocalAgents)bind('[data-manage-local-agents]','click',()=>onManageLocalAgents());
  bind('[data-previous-conversation]','click',()=>onPreviousConversation(copy(selected()||{id:agentID,name:document?.profile.name||'Agent'})));
  bind('[data-chat]','click',()=>{
   if(getSelectedAgent()?.id===agentID)return onConversation(agentID);
   if(canContinue())return onConversation(agentID,copy(selected()||{id:agentID,name:document.profile.name,location:runtime.location}));
  });
  bind('[data-policy-latest]','click',async()=>{await loadNoteTools({replace:true});await persist();});
  bind('[data-note-policy]','input',(_,form)=>{policyDraft.enabled=form.elements.enabled.checked;policyDraft.tools=cardDefinitions.filter((_,i)=>form.elements['noteTool'+i].checked).map(tool=>tool.name);policyDraft.scope=form.elements.scope.value==='library'?{kind:'library'}:policyDraft.scope.kind==='selected'?policyDraft.scope:{kind:'selected',refs:[]};policyDraft.allow_collection_save=form.elements.allow_collection_save.checked;changed();});
  bind('[data-note-policy]','submit',event=>{event.preventDefault();return saveNoteTools();});
  bind('[data-remote-space]','input',(_,form)=>{document.profile.name=form.elements.name.value;document.prompt=form.elements.prompt.value;changed();});
  bind('[data-remote-space]','submit',event=>{event.preventDefault();return saveSpace();});
  bind('[data-create-agent]','submit',async(event,form)=>{event.preventDefault();const data=new FormData(form);await action(async token=>{const name=data.get('name'),key='create-agent-id:'+name;keys[key] ||= uuid();const result=await mutation('/agents','POST',{id:keys[key],name});if(valid(token)){delete keys[key];await persist();await open({agentID:result.agent.id});}});});
  bind('[data-reset-space]','click',(_,node)=>{
   if(busy||incoming||!baseline)return;
   confirmEdit(node,tr('agent.discardEditsConfirm'),tr('agent.discardEdits'),async()=>{
    if(busy||incoming)return;
    const token=revision;document=copy(baseline);render();await persist();if(valid(token))status(tr('agent.editsDiscarded'));
   });
  });
  bind('.aw-editor','toggle',(_,node)=>{
   if(!node.open||!root.contains(node))return;
   for(const other of root.querySelectorAll('.aw-editor[open]'))if(other!==node)other.open=false;
   node.querySelector('summary').scrollIntoView({block:'nearest'});
  });
  bind('[data-space]','input',event=>{
   const input=event.target;
   const row=input.closest('[data-memory],[data-skills],[data-links]');
   if(row){
    const group=['memory','skills','links'].find(key=>row.hasAttribute('data-'+key));
    const item=document[group][Number(row.dataset[group])];
    if(!item)return;
    if(group==='memory')sourceAttempts.delete(item);
    // Search text and manually entered source IDs are never part of a saved draft.
    if(!input.matches('label > input,label > textarea')||input.parentElement.parentElement!==row)return;
    item[input.name]=input.type==='checkbox'?input.checked:input.value;
    const editor=row.closest('.aw-item');
    if(editor){
     if(['title','name','label'].includes(input.name))editor.querySelector('strong').textContent=input.value||tr('agent.untitled');
     if(input.name==='enabled'&&item.source_available!==false)editor.querySelector('small').textContent=input.checked?tr('agent.on'):tr('agent.off');
    }
   }else if(['name','tagline','role','pose'].includes(input.name)){
    document.profile[input.name]=input.value;
   }else if(['soul','prompt'].includes(input.name)){
    document[input.name]=input.value;
   }else return;
   changed();
  });
  for(const input of root.querySelectorAll('[data-space] input'))input.addEventListener('invalid',()=>{
   input.closest('.aw-editor')?.setAttribute('open','');input.closest('.aw-item')?.setAttribute('open','');
  });
  bind('[data-space]','submit',event=>{event.preventDefault();return saveSpace();});
  bind('[data-add]','click',(_,node)=>{const group=node.dataset.add;const limit={memory:32,skills:16,links:16}[group];if(document[group].length>=limit)throw new Error(tr('agent.itemLimit'));document[group].push(group==='memory'?{id:uuid(),title:'',text:'',enabled:true,sources:[]}:group==='skills'?{id:uuid(),name:'',instructions:'',enabled:false}:{id:uuid(),label:'',url:''});changed();render();
   const input=root.querySelector('[data-'+group+'="'+(document[group].length-1)+'"] input');
   input?.closest('.aw-item')?.setAttribute('open','');
   input?.focus();
  });
  bind('[data-remove]','click',(_,node)=>{const [group,index]=node.dataset.remove.split(':');document[group].splice(Number(index),1);changed();render();
   root.querySelector('[data-add="'+group+'"]')?.focus();});
  for (const slot of root.querySelectorAll('[data-memory-preview]')) {
   const [i,j]=slot.dataset.memoryPreview.split(':').map(Number);
   const reference=document.memory[i].sources[j];
   const layer=reference.coordinate==='derived_transcript'?tr('agent.layerTranscript'):tr('agent.layerOriginal');
   const trigger=sourcePreviews.sourceTrigger([reference],{label:tr('agent.inspectLayerVersion',{layer,version:reference.version})});
   if(trigger)slot.append(trigger);
  }
  for (const slot of root.querySelectorAll('[data-run-sources]')) {
   const run=history[Number(slot.dataset.runSources)].run;
   const trigger=sourcePreviews.sourceTrigger(run.memory_sources,{heading:tr('agent.memoryEvidence'),label:tr('agent.memoryEvidence')});
   if(trigger)slot.append(trigger);
  }
  root.querySelectorAll('[data-find-source]').forEach(wireSourceSearch);
  bind('[data-remove-source]','click',(_,node)=>{const [i,j]=node.dataset.removeSource.split(':').map(Number);document.memory[i].sources.splice(j,1);changed();render();});
  bind('[data-add-source]','click',async(_,node)=>{const token=revision,item=document.memory[Number(node.dataset.addSource)],spaceVersion=baseline.version,attempt={},container=node.parentElement,id=container.querySelector('[name=record_id]').value.trim(),version=Number(container.querySelector('[name=version]').value),quote=container.querySelector('[name=quote]').value;if(!/^[0-9a-f-]{36}$/i.test(id)||!Number.isSafeInteger(version)||version<1)throw new Error(tr('agent.enterOriginalRecord'));if(!item)return;const itemID=item.id,itemValue=copy(item);sourceAttempts.set(item,attempt);const response=await request('/records/'+id);if(!valid(token))return;if(baseline.version!==spaceVersion||!document.memory.some(value=>value===item&&value.id===itemID)||!same(item,itemValue)||sourceAttempts.get(item)!==attempt){status(tr('agent.sourceSelectionChanged'));return;}sourceAttempts.delete(item);const original=(response.versions||[]).find(x=>x.version===version)|| (response.record?.version===version?response.record:null);if(!original||!(original.text||'').includes(quote))throw new Error(tr('agent.excerptUnavailable'));const refs=item.sources;if(!refs||refs.length>=4)return;refs.push({record_id:id,version,quote});changed();render();});
  bind('[data-open-link]','click',(_,node)=>{const url=document.links[Number(node.dataset.openLink)].url;if(!safeLink(url))throw new Error(tr('agent.httpsLinksOnly'));openExternal(url);});
  bind('[data-latest]','click',async()=>{document=copy(incoming);baseline=copy(incoming);incoming=null;await persist();render();});
  bind('[data-keep]','click',async()=>{baseline=copy(incoming);document.version=incoming.version;incoming=null;await persist();render();});
  bind('[data-version]','submit',async(event,form)=>{event.preventDefault();const token=revision,result=await request(path()+'/space/versions/'+Number(form.elements.version.value));if(valid(token)){spaceHistory=result.space;render();}});
  bind('[data-new-task]','click',()=>{taskDraft=newTask();taskIncoming=null;changed();render();});
  bind('[data-edit-task]','click',(_,node)=>{
   const edit=()=>{
    taskDraft=copy(tasks[Number(node.dataset.editTask)]);taskIncoming=null;changed();render();
    root.querySelector('[data-task] input[name=title]')?.focus();
   };
   if(taskDraft)confirmEdit(node,tr('agent.discardTaskDraftEdit'),tr('agent.discardDraft'),edit);
   else edit();
  });
  bind('[data-task] select[name="trigger"]','change',(_,input)=>{chooseTrigger(input.value);changed();render();});
  bind('[data-task]','input',(event,form)=>{
   const fields=form.elements;
   for(const key of ['title','prompt','timezone'])if(fields[key])taskDraft[key]=fields[key].value;
   if(fields.rule_start&&['rule_start','rule_repeat','rule_zone'].includes(event.target.name)){
    taskDraft.rrule=readRule(fields);
    form.querySelector('[data-rule-preview]').textContent=taskDraft.rrule;
   }
   for(const key of ['hour','minute','month_day'])if(fields[key])taskDraft[key]=Number(fields[key].value);
   if(fields.day1)taskDraft.weekdays=[1,2,3,4,5,6,7].filter(day=>fields['day'+day].checked);
   if(fields.weeklyDay)taskDraft.weekdays=[Number(fields.weeklyDay.value)];
   taskDraft.enabled=!!fields.enabled?.checked;changed();
  });
  bind('[data-task] select[name="source_mode"]','change',(_,input)=>{taskDraft.source_mode=input.value;changed();});
  bind('[data-task]','submit',event=>{event.preventDefault();if(!taskDraft.rrule&&!taskDraft.weekdays.length)throw new Error(tr('agent.chooseWeekday'));return saveTask(taskDraft);});
  bind('[data-task-close]','click',(_,node)=>{
   const dirty=!tasks.some(task=>same(task,taskDraft));
   const close=async()=>{const token=revision;taskDraft=null;taskIncoming=null;await persist();if(valid(token)){status(dirty?tr('agent.taskDraftDiscarded'):tr('agent.taskEditorClosed'));render();}};
   if(dirty)confirmEdit(node,tr('agent.discardTaskDraft'),tr('agent.discardDraft'),close);
   else return close();
  });
  bind('[data-task-latest]','click',async()=>{taskDraft=copy(taskIncoming);taskIncoming=null;await persist();render();});
  bind('[data-task-keep]','click',async()=>{taskDraft.version=taskIncoming.version;taskIncoming=null;await persist();render();});
  bind('[data-toggle-task]','click',(_,node)=>{const value=copy(tasks[Number(node.dataset.toggleTask)]);value.enabled=!value.enabled;return saveTask(value);});
  bind('[data-delete-task]','click',(_,node)=>{
   const value=tasks[Number(node.dataset.deleteTask)];
   const remove=()=>action(async token=>{
    await mutation(path()+'/tasks/'+value.id,'DELETE');
    if(!valid(token))return;
    taskRead++;taskStatus='ready';tasks=tasks.filter(x=>x.id!==value.id);
    if(value.rrule)onTaskChange?.({...value,archived:true});
    if(historyTask===value.id){historyTask='';history=[];}
    if(taskDraft?.id===value.id){taskDraft=null;taskIncoming=null;await persist();}
    if(valid(token)){status(tr('agent.taskRemoved'));render();}
   });
   confirmEdit(node,tr('agent.removeTaskConfirm',{title:value.title}),tr('agent.removeTask'),remove);
  });
  bind('[data-task-history]','click',async(_,node)=>{const token=revision,id=tasks[Number(node.dataset.taskHistory)].id;const result=await request(path()+'/tasks/'+id+'/runs');if(valid(token)&&tab==='tasks'){historyTask=id;history=result.history||[];render();root.querySelector('[data-history-title]')?.focus();}});
  bind('[data-run-task]','click',(_,node)=>action(async token=>{if(!runtime?.configured)throw new Error(tr('agent.runtimeUnavailable'));const {id,rrule,version}=tasks[Number(node.dataset.runTask)];await mutation(path()+'/tasks/'+id+'/run','POST',rrule?{expected_version:version}:{});if(!valid(token))return;const result=await request(path()+'/tasks/'+id+'/runs');if(valid(token)){historyTask=id;history=result.history||[];await persist();render();root.querySelector('[data-history-title]')?.focus();status(tr('agent.runRequested'));}}));
  bind('[data-cancel-run]','click',(_,node)=>action(async token=>{const result=await mutation('/runs/'+node.dataset.cancelRun,'DELETE');if(valid(token)){history=history.map(x=>x.run.id===result.run.id?{...x,run:result.run}:x);render();}}));
  bind('[data-connections-refresh]','click',loadConnections);
  const connectionForm=root.querySelector('[data-connect]');if(connectionForm){connectionForm.elements.token.closest('label').hidden=true;}
  bind('[data-connect] [name=auth]','change',(_,input)=>{const token=input.form.elements.token,bearer=input.value==='bearer';token.closest('label').hidden=!bearer;token.required=bearer;token.value='';});
  bind('[data-connect]','submit',async(event,form)=>{event.preventDefault();const url=form.elements.url.value;if(!safeLink(url)||new URL(url).hash)throw new Error(tr('agent.httpsEndpointOnly'));const type=form.elements.auth.value;let payload={name:form.elements.name.value,url,auth:{type,...(type==='bearer'?{token:form.elements.token.value}:{})}};form.elements.token.value='';try{await action(()=>connect(payload));}finally{payload=null;form.elements.token.value='';}});
  bind('[data-preset]','submit',async(event,form)=>{event.preventDefault();const preset=presets[Number(form.dataset.preset)];let payload={preset_id:preset.id,...(form.elements.token?{auth:{type:'bearer',token:form.elements.token.value}}:{})};if(form.elements.token)form.elements.token.value='';try{await action(()=>connect(payload));}finally{payload=null;}});
  bind('[data-reconnect]','click',(_,node)=>action(async token=>{const result=await mutation(path()+'/connections/'+connections[Number(node.dataset.reconnect)].id+'/connect','POST',{}, {durable:false});if(valid(token)){await loadConnections();if(valid(token))authorization(result.authorization_url);}}));
  bind('[data-disconnect]','click',(_,node)=>action(async token=>{await mutation(path()+'/connections/'+connections[Number(node.dataset.disconnect)].id,'DELETE',undefined,{durable:false});if(valid(token))await loadConnections();}));
  bind('[data-policy]','submit',(event,form)=>{event.preventDefault();return action(async token=>{const item=connections[Number(form.dataset.policy)],auto_approved_tools=(item.tools||[]).filter((_,i)=>form.elements['tool'+i].checked).map(x=>x.name);await mutation(path()+'/connections/'+item.id+'/policy','PUT',{enabled:form.elements.enabled.checked,auto_approved_tools},{durable:false});if(valid(token))await loadConnections();});});
 }
 async function loadRoster(){if(capability('shared_agent_conversation')!==true&&capability('remote_agent_chat')!==true)return request('/agents');try{return await request('/conversation-agents');}catch(error){if(![404,405].includes(Number(error.status)))throw error;return request('/agents');}}
 async function refreshRoster(){
  const token=revision,read=++rosterRead;
  try{
   const list=await loadRoster();
   if(!valid(token)||read!==rosterRead)return;
   roster(list.agents||[]);
   rosterError=false;
  }catch{
   if(!valid(token)||read!==rosterRead)return;
   rosterError=true;
  }
  renderRoster();
 }
 async function loadTasks({reload=false}={}){
  if(!valid()||!runtime||remote()||runtime.scheduled_tasks===false||taskStatus==='loading'||!reload&&taskStatus==='ready')return;
  const token=revision,read=++taskRead;
  taskStatus='loading';
  render();
  try{
   const result=await request(path()+'/tasks');
   if(!valid(token)||read!==taskRead)return;
   tasks=[...(result.tasks||[]),...(result.schedules||[])];tasksSuspended=result.paused===true;
   taskStatus='ready';
  }catch{
   if(!valid(token)||read!==taskRead)return;
   taskStatus='error';
  }
  if(tab==='tasks')render();
 }
 function loadSection(){
  if(tab==='tasks'&&!remote())return loadTasks({reload:true});
  if(tab==='connections'&&!remote())return loadConnections();
  if(tab==='tools')return loadNoteTools();
 }
 async function refresh({poll=false}={}){
  if(!valid())return;
  const token=revision,read=++readRevision;
  if(!poll)void refreshRoster();
  try{
   const response=await request(path()+'/space');
   if(!valid(token)||read!==readRevision||baseline&&response.space.version<baseline.version)return;
   if(document&&!same(document,baseline)){
    if(response.space.version!==baseline.version){
     if(response.pending_update?.status==='applied'&&document.profile.name===response.space.profile.name&&document.prompt===response.space.prompt){
      document=copy(response.space);baseline=copy(response.space);incoming=null;
      await persist();
      if(!valid(token)||read!==readRevision)return;
     }else incoming=response.space;
    }
   }else{
    document=copy(response.space);baseline=copy(response.space);incoming=null;
   }
   runtime=response.runtime;pendingUpdate=response.pending_update||null;
   if(remote()&&['tasks','connections'].includes(tab))tab='overview';
   spaceError=false;message=draftReadError;
  }catch(error){
   if(!valid(token)||read!==readRevision)return;
   runtime=null;spaceError=true;
   message=tr('agent.reachableError',{message:error.message});
  }
  if(!spaceError&&pendingTaskSource){
   const {source,isCurrent}=pendingTaskSource;
   pendingTaskSource=null;
   if(tab==='tasks'&&runtime?.scheduled_tasks===true&&!remote()&&isCurrent?.()!==false){
    if(taskDraft)message=tr('agent.finishTaskDraftFirst');
    else{
     taskDraft=newTask(source);
     await persist().catch(()=>{});
     if(!valid(token)||read!==readRevision)return;
    }
   }
  }
  render();
  if(!poll&&tab==='overview'&&isTormie())await Promise.all([syncMode(),modelControl?.load()]);
  if(!poll&&tab==='tasks')await loadTasks({reload:true});
 }
 async function open(options={}){
  if(disposed||options.isCurrent?.()===false)return;
  await writeQueue.catch(()=>{});
  if(disposed||options.isCurrent?.()===false)return;
  revision++;
  markdownPanel.reset();
  const nextOwner=stamp(getIdentity());
  if(owner!==nextOwner)agents=[];
  owner=nextOwner;
  if(!owner){root.textContent=tr('agent.signInOpen');return;}
  const nextAgent=options.agentID||'tormie';
  agentID=nextAgent;writing=null;progress=null;modeBusy=false;modeError='';
  tab=options.tab||'overview';
  if(macSettings&&onPlugins&&capability('unified_capabilities')&&['tools','connections'].includes(tab))tab='overview';
  baseline=null;document=null;incoming=null;runtime=null;pendingUpdate=null;spaceError=false;rosterError=false;
  cardGrant=null;cardDefinitions=[];policyDraft=null;policyConflict=false;
  tasksSuspended=false;historyTask='';tasks=[];taskStatus='idle';taskDraft=null;taskIncoming=null;pendingTaskSource=null;draftReadError='';history=[];spaceHistory=null;
  connections=[];presets=[];keys={};volatileKeys.clear();busy=false;message='';
  const token=revision;
  modelControl=(macSettings||webInspector)&&isTormie()?createChatModelControl({
   request,owner:getIdentity().userId,current:()=>valid(token)&&isTormie()&&runtime,
   mount:()=>root.querySelector('[data-chat-routes]')
  }):null;
  render({resetScroll:true});
  try{
   const saved=await drafts.read(draftKey());
   if(!valid(token)||options.isCurrent?.()===false)return;
   if(saved?.document&&saved?.baseline){
    baseline=saved.baseline;document=saved.document;taskDraft=saved.taskDraft;keys=saved.keys||{};policyDraft=saved.policyDraft||null;
    render();
   }
  }catch(error){
   if(valid(token)){
    if(options.taskSource)draftReadError=tr('agent.draftReadFailed');
    status(draftReadError||error.message||tr('agent.localDraftFailed'));
   }
  }
  if(!valid(token)||options.isCurrent?.()===false)return;
  if(options.taskSource&&!draftReadError)pendingTaskSource={source:options.taskSource,isCurrent:options.isCurrent};
  await refresh();
  if(!valid(token)||options.isCurrent?.()===false)return;
  if(tab!=='tasks')await loadSection();
  else if(options.taskID){
    const match=[...root.querySelectorAll('[data-schedule],[data-task-target]')].find(el=>(el.dataset.schedule||el.dataset.taskTarget)===options.taskID);
    if(match){
      if(match.tagName==='DETAILS')match.open=true;
      (match.querySelector('summary')||match).focus({preventScroll:true});
      match.scrollIntoView({block:'center'});
    }else if(taskStatus==='ready')status(tr('agent.taskUnavailable'));
  }
 }
 const poll=setInterval(()=>{
  if(!disposed&&valid()&&['queued','applying','uncertain'].includes(pendingUpdate?.status)&&!busy&&root.isConnected&&root.getClientRects().length)void refresh({poll:true});
 },1500);
 return {open,refresh,viewState(){return {agentID,tab};},async prepareClose(){await writeQueue;},dispose(){sourcePreviews.dispose();unifiedSettings?.dispose();markdownPanel.reset();clearInterval(poll);disposed=true;revision++;root.replaceChildren();document=null;baseline=null;taskDraft=null;keys={};volatileKeys.clear();}};
}
