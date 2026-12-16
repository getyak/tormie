import {modeChange,proactiveMarkup} from './account-onboarding.mjs';
import {presentation} from './interface-language.mjs';
import {icon} from './desktop-icons.mjs';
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
export function createAgentWorkspace({root,openCalendar,request,getIdentity,drafts,sharing,onConversation=()=>{},onManageLocalAgents,getSelectedAgent=()=>null,onPreviousConversation=()=>{},capabilities={},macSettings=false,onPlugins,onOriginal=()=>{},openExternal=url=>window.open(url,'_blank','noopener,noreferrer')}) {
 let disposed=false,revision=0,owner='',agentID='tormie',tab='overview',baseline=null,document=null,incoming=null,runtime=null,agents=[],tasks=[],taskDraft=null,taskIncoming=null,history=[],spaceHistory=null,connections=[],presets=[],message='',busy=false,keys={},writeQueue=Promise.resolve(),readRevision=0;
 let rosterRead=0,rosterError=false,spaceError=false,taskRead=0,taskStatus='idle',pendingTaskSource=null,draftReadError='';
 let pendingUpdate=null,cardGrant=null,cardDefinitions=[],policyDraft=null,policyConflict=false;
 const volatileKeys=new Map();
 let progress=null,modeBusy=false,modeError='';
 const isTormie=()=>agentID==='tormie'&&!remote();
 function modePanel(){
  if(!isTormie()||!runtime?.proactive_mode)return '';
  const {t}=presentation(getIdentity());
  if(modeError)return `<div class="aw-note" role="alert">${esc(modeError)} <button type="button" data-mode-retry>${esc(t('auth.retry'))}</button></div>`;
  return proactiveMarkup(progress,t,{busy:modeBusy});
 }
 async function syncMode(field){
  if(!valid()||!isTormie()||modeBusy||!runtime?.proactive_mode)return;
  const token=revision;
  modeBusy=true;
  if(field)field.disabled=true;
  try{
   const options=field?{method:'PUT',idempotencyKey:uuid(),body:{expected_version:progress.version,...modeChange(progress.proactive,field)}}:{};
   const result=await request('/onboarding',options);
   if(!valid(token))return;
   progress=result.onboarding;modeError='';
  }catch(error){
   if(!valid(token))return;
   modeError=error.message||'Could not confirm Proactive Mode.';
  }finally{
   if(valid(token)){
    modeBusy=false;
    const panel=root.querySelector('[data-mode-panel]');
    if(panel){
     panel.innerHTML=modePanel();
     if(field)panel.querySelector('input,button')?.focus({preventScroll:true});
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
  const labels=taskDraft.sources?.map(source=>`<li>${source.coordinate==='derived_transcript'?'Transcript':'Original'} · version ${esc(source.version)}</li>`).join('');
  if(!labels)return '';
  return `<fieldset><legend>Selected note versions</legend><ul>${labels}</ul><label>When to run
   <select name="source_mode"><option value="watch" ${taskDraft.source_mode==='watch'?'selected':''}>On schedule, only if selected notes changed</option>
   <option value="exact" ${taskDraft.source_mode!=='watch'?'selected':''}>On schedule with these exact versions</option></select></label></fieldset>`;
 }
 let unifiedSettings;
 const markdownPanel=createAgentMarkdownPanel({request,onExport:sharing?.exportFile,onOriginal,isCurrent:id=>agentID===id&&valid(),
  macSeed:()=>document&&(remote()||selected()?.location==='mac')?{prompt:document.prompt,soul:document.soul}:null,
  availableRunners:()=>agents.filter(agent=>agent.location!=='mac')});
 const capability=name=>(typeof capabilities==='function'?capabilities():capabilities)?.[name];
 const remote=()=>runtime?.location==='mac';
 const selected=()=>agents.find(a=>a.id===agentID);
 const availability=a=>a?.status||(a?.location==='mac'?'unknown':a?.id===agentID&&runtime?(runtime.configured?'available':'unavailable'):capability('ai')===true?'available':capability('ai')===false?'unavailable':'unknown');
 const availabilityLabel=a=>({available:'Available',online:'Online',busy:'Busy',paused:'Paused',unavailable:'Unavailable',offline:'Offline',unknown:'Status unknown'})[availability(a)]||'Status unknown';
 const responderState=()=>selected()||{id:agentID,location:runtime?.location};
 const canContinue=()=>!!baseline&&!!document&&!!runtime&&['available','online'].includes(availability(responderState()));
 const pendingMessage=()=>({queued:'Waiting for Mac acknowledgement.',applying:'Applying on Mac…',applied:'Saved on Mac.',conflict:'Mac settings changed. Your draft is kept.',failed:'Mac could not apply the change. Your draft is kept.',uncertain:'Mac acknowledgement is uncertain. Refresh to check; your draft is kept.'})[pendingUpdate?.status]||'';
 function roster(items){const incoming=new Map(items.map(a=>[a.id,a]));agents=[...agents.filter(a=>incoming.has(a.id)).map(a=>incoming.get(a.id)),...items.filter(a=>!agents.some(old=>old.id===a.id))];}
 const sourceAttempts=new WeakMap();
 const path=()=>'/agents/'+encodeURIComponent(agentID);
 const draftKey=()=>`agent-space:${agentID}`;
 function valid(token=revision) {const ok=!disposed&&token===revision&&owner&&stamp(getIdentity())===owner;if(!ok&&!disposed&&token===revision){revision++;unifiedSettings?.dispose();root.replaceChildren();root.textContent='Account changed. Reopen Agent space.';}return ok;}
 const sourcePreviews=createCardCitations({
  root,
  getOwner:()=>!disposed&&owner&&stamp(getIdentity())===owner ? owner+':'+revision : null,
  onOpenSource:async source=>{try{if(valid())await onOriginal(copy(source));}catch(error){if(valid())status(error.message||'The original could not be opened.');}},
 });
 function status(text){message=text;const node=root.querySelector('[data-space-status]');if(node)node.textContent=text;}
 function persist() {
  const token=revision,key=draftKey(),value=copy({baseline,document,taskDraft,keys,policyDraft});
  // A malformed link can include a pasted credential. Never retain it on disk.
  if(value.document)value.document.links=value.document.links.map(item=>safeLink(item.url)?item:{...item,url:''});
  writeQueue=writeQueue.catch(()=>{}).then(async()=>{if(!valid(token))return;await drafts.save(key,value);if(valid(token))status('Draft saved on this device.');});
  return writeQueue.catch(error=>{if(valid(token))status(error.message||'Draft could not be saved. Keep this editor open.');throw error;});
 }
 function changed(){status('Keeping draft…');persist().catch(()=>{});}
 function bind(selector,type,handler){root.querySelectorAll(selector).forEach(node=>node.addEventListener(type,event=>{if(!valid())return;try{Promise.resolve(handler(event,node)).catch(error=>{if(valid())status(error.message||'The action did not finish.');});}catch(error){if(valid())status(error.message||'The action did not finish.');}}));}
 const field=(label,name,value,{area=false,type='text',extra=''}={})=>`<label>${label}${area?`<textarea aria-label="${esc(label)}" name="${name}" rows="4" ${extra}>${esc(value)}</textarea>`:`<input aria-label="${esc(label)}" name="${name}" type="${type}" value="${esc(value)}" ${extra}>`}</label>`;
 const check=(label,name,value)=>`<label class="aw-check"><input type="checkbox" name="${name}" ${value?'checked':''}>${label}</label>`;
 function sourceFields(item,index) {return `<details><summary>Original sources (${item.sources.length})</summary>${item.sources.map((_,i)=>`<div class="aw-source"><span data-memory-preview="${index}:${i}"></span><button type="button" data-remove-source="${index}:${i}">Remove source</button></div>`).join('')}<div data-source-editor="${index}">${field('Original record ID','record_id','')}${field('Exact version','version',1,{type:'number',extra:'min="1" step="1"'})}${field('Exact excerpt (optional)','quote','',{area:true})}<button type="button" data-add-source="${index}" ${item.sources.length>=4?'disabled':''}>Link exact original</button></div></details>`;}
 function overview(){
  const {profile}=document;
  if(remote()){
   const fields=runtime.editable_fields;
   const waiting=['queued','applying'].includes(pendingUpdate?.status);
   const host=selected()?.host_name||'Mac';
   return `<form data-remote-space>
    <h2>${macSettings?'Profile &amp; instructions':esc(profile.name)}</h2>
    ${macSettings?'':`<p class="aw-note">${esc(availabilityLabel(selected()))} · ${esc(host)}${runtime.last_seen_at?' · Last seen '+esc(new Date(runtime.last_seen_at).toLocaleString()):''}</p>`}
    ${field('Name','name',profile.name,{extra:fields?.includes('profile.name')?'maxlength="120" required':'readonly'})}
    ${field('Prompt','prompt',document.prompt,{area:true,extra:fields?.includes('prompt')?'':'readonly'})}
    <p class="aw-note">${macSettings?'Manage the model and local permissions on '+esc(host)+'.':'Other settings are managed on Mac.'}</p>
    <div class="aw-actions"><button type="submit" ${busy||incoming||!fields?.length||waiting?'disabled':''}>Save space</button>
    <span>Confirmed version ${baseline.version}</span></div>
   </form>`;
  }
  const instructions=`${field('Role','role',profile.role,{area:true})}
   <label>Pose<select name="pose">${['idle','wave','rest','thinking'].map(pose=>`<option ${profile.pose===pose?'selected':''}>${pose}</option>`).join('')}</select></label>
   ${field('Soul','soul',document.soul,{area:true})}${field('Prompt','prompt',document.prompt,{area:true})}`;
  const memory=`<p class="aw-note">Your interpretation stays separate from its original sources.</p>
   ${document.memory.map((item,i)=>`<fieldset data-memory="${i}"><legend>Memory ${i+1}</legend>
    ${field('Memory title','title',item.title)}
    ${field('Memory text','text',item.text,{area:true})}
    ${check('Use this Memory','enabled',item.enabled)}
    ${item.source_available===false?'<p>Original unavailable. This Memory will not be used until reviewed.</p>':''}
    ${sourceFields(item,i)}<button type="button" data-remove="memory:${i}">Remove Memory</button>
   </fieldset>`).join('')}<button type="button" data-add="memory">Add Memory</button>`;
  const skills=`<p class="aw-note">These instructions shape future replies. Local Pi Skills and connections are configured separately.</p>
   ${document.skills.map((item,i)=>`<fieldset data-skills="${i}"><legend>Skill ${i+1}</legend>
    ${field('Skill name','name',item.name)}${field('Instructions','instructions',item.instructions,{area:true})}
    ${check('Enable instruction Skill','enabled',item.enabled)}
    <button type="button" data-remove="skills:${i}">Remove Skill</button>
   </fieldset>`).join('')}<button type="button" data-add="skills">Add instruction Skill</button>`;
  const links=`${document.links.map((item,i)=>`<fieldset data-links="${i}"><legend>Link ${i+1}</legend>
    ${field('Link label','label',item.label)}${field('HTTPS link','url',item.url,{type:'url'})}
    <button type="button" data-open-link="${i}">Open link</button><button type="button" data-remove="links:${i}">Remove link</button>
   </fieldset>`).join('')}<button type="button" data-add="links">Add link</button>`;
  const disclosure=(id,label,body,webLabel=label)=>macSettings?
   `<details data-profile-disclosure="${id}"><summary>${label}</summary>${body}</details>`:
   `${webLabel?`<h2>${webLabel}</h2>`:''}${body}`;
  return `<form data-space><h2>${macSettings?'Profile':'Identity'}</h2>
   <div class="aw-grid">${field('Name','name',profile.name,{extra:'required maxlength="120"'})}${field('Tagline','tagline',profile.tagline)}</div>
   ${disclosure('instructions','Instructions and appearance',instructions,'')}
   ${disclosure('memory','Curated Memory',memory)}
   ${disclosure('skills','Agent-specific instruction Skills',skills,'Instruction Skills')}
   ${disclosure('links','Agent-specific links',links,'Links')}
   <div class="aw-actions"><button type="submit" ${busy||incoming?'disabled':''}>Save space</button><span>Version ${baseline.version}</span></div>
  </form>`;
 }
 function comparison(){return incoming?`<section class="aw-conflict" aria-label="Space conflict"><h2>Space changed on another device</h2><div class="aw-grid"><div><h3>Your draft</h3><pre>${esc(JSON.stringify(document,null,2))}</pre></div><div><h3>Latest saved version ${incoming.version}</h3><pre>${esc(JSON.stringify(incoming,null,2))}</pre></div></div><button type="button" data-latest>Use latest</button><button type="button" data-keep>Keep my draft</button></section>`:'';}
 const weekdays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
 const taskTypes={
  'note.created':{label:'After a new text note',title:'Follow-up',prompt:'Flag a concrete loose end or a next step I might miss. Skip ordinary observations.'},
  'digest.daily':{label:'Daily digest',title:'Daily review',prompt:'Pick out a useful decision, a change of plan or an unresolved commitment from these notes.'},
  'digest.weekly':{label:'Weekly digest',title:'Weekly review',prompt:'Connect recurring ideas across the week. Suggest a next step only if the notes support it.'}
 };
 const supportsTriggers=()=>runtime?.agent_task_triggers===true||capability('agent_task_triggers')===true;
 function chooseTrigger(trigger){
  const before=taskTypes[taskDraft.trigger],next=taskTypes[trigger];
  for(const key of ['title','prompt'])if(!taskDraft[key]||taskDraft[key]===before?.[key])taskDraft[key]=next?.[key]||'';
  if(trigger)taskDraft.trigger=trigger;else delete taskDraft.trigger;
  taskDraft.weekdays=trigger==='digest.weekly'?[7]:trigger?[1,2,3,4,5,6,7]:[1,2,3,4,5];
 }
 function triggerEditor(task){
  if(task.sources?.length||!supportsTriggers())return '';
  if(task.version)return task.trigger?`<p>${esc(taskTypes[task.trigger]?.label)}</p>`:'';
  return `<label>When to run<select name="trigger"><option value="">On a schedule</option>${Object.entries(taskTypes).map(([value,type])=>
   `<option value="${value}" ${task.trigger===value?'selected':''}>${type.label}</option>`).join('')}</select></label>`;
 }
 function scheduleEditor(task){
  if(task.trigger==='note.created')return '';
  const days=task.trigger==='space.monthly'?field('Day of month','month_day',task.month_day,{type:'number',extra:'min="1" max="31" required'}):task.trigger==='digest.daily'?'':task.trigger==='digest.weekly'
   ?`<label>Day of week<select name="weeklyDay">${weekdays.map((day,i)=>`<option value="${i+1}" ${task.weekdays.includes(i+1)?'selected':''}>${day}</option>`).join('')}</select></label>`
   :`<fieldset><legend>Weekdays</legend>${weekdays.map((d,i)=>check(d,'day'+(i+1),task.weekdays.includes(i+1))).join('')}</fieldset>`;
  return days+field('Time zone','timezone',task.timezone,{extra:'required'})+`<div class="aw-grid">${field('Hour','hour',task.hour,{type:'number',extra:'min="0" max="23" required'})}${field('Minute','minute',task.minute,{type:'number',extra:'min="0" max="59" required'})}</div>`;
 }
 function taskScope(task){
  if(task.trigger==='space.monthly')return `<p class="aw-note">Update “${esc(task.page_title)}” in place. Enabling shares this Space and new Web and Mac text notes with the AI provider. Months without a matching day use the last day. No new notes means no update.</p>`;
  if(!task.trigger)return '';
  return `<p class="aw-note">${task.trigger==='note.created'?'Checks each new text note unless you already requested a reply.':'Reviews new text notes since the previous check.'} Enabling shares new Mac and Web text notes with the AI provider. Imports and attachments stay out. Only useful findings appear in Chat.</p>`;
 }
 function taskEditor(){
  if(!taskDraft)return '';
  const task=taskDraft;
  return `<form data-task><h2>${task.version?'Edit task':'New paused task'}</h2>
   ${triggerEditor(task)}${taskScope(task)}
   ${field('Task title','title',task.title,{extra:'required maxlength="100"'})}
   ${field('Task prompt','prompt',task.prompt,{area:true,extra:'required'})}
   ${taskSources()}${scheduleEditor(task)}
   ${task.version?check(task.trigger?'Enable task':'Enable scheduled task','enabled',task.enabled):'<p>New tasks are saved paused. Review the task before enabling it.</p>'}
   ${taskIncoming?`<section class="aw-conflict"><h3>Task changed on another device</h3><p>Latest version · ${esc(taskIncoming.title)} · ${esc(taskIncoming.version)}</p><pre>${esc(JSON.stringify(taskIncoming,null,2))}</pre><button type="button" data-task-latest>Use latest task</button><button type="button" data-task-keep>Keep my task draft</button></section>`:''}
   <div class="aw-actions"><button type="submit" ${busy||taskIncoming?'disabled':''}>Save task</button><button type="button" data-task-close>Close task editor</button></div></form>`;
 }
 function taskSummary(item){
  const label=taskTypes[item.trigger]?.label;
  if(item.trigger==='note.created')return label;
  const time=String(item.hour).padStart(2,'0')+':'+String(item.minute).padStart(2,'0');
  const days=item.trigger==='space.monthly'?'Monthly on day '+item.month_day:item.trigger==='digest.daily'?'':item.weekdays.map(day=>weekdays[day-1]?.slice(0,3)).join(', ');
  return [label,days,time,item.timezone].filter(Boolean).join(' · ');
 }
 function taskCard(item,i){
  const blocked=!runtime?.configured||item.trigger&&!supportsTriggers();
  const last=item.last_run?.run;
  return `<article><h3>${esc(item.title)}</h3><p>${item.enabled?'Enabled':'Paused'} · ${esc(taskSummary(item))}</p>
   ${!item.enabled?taskScope(item):''}
   ${item.trigger==='space.monthly'&&!item.enabled?'<p>'+esc(item.prompt)+'</p>':''}
   ${item.trigger&&last?`<p class="aw-note">${esc(last.delivery==='quiet'?'Last check found nothing to send':last.delivery==='sent'?'Last update sent to Chat':last.error?.message||last.status)}</p>`:''}
   <div class="aw-actions"><button type="button" data-edit-task="${i}">Edit task</button>
    <button type="button" data-toggle-task="${i}" ${!item.enabled&&blocked?'disabled':''}>${item.enabled?'Pause task':'Enable task'}</button>
    ${item.trigger?'':`<button type="button" data-run-task="${i}" ${blocked?'disabled':''}>Run now</button>`}
    <button type="button" data-task-history="${i}">Run history</button><button type="button" data-delete-task="${i}">Remove task</button>
   </div></article>`;
 }
 function tasksView(){
  if(spaceError||runtime?.scheduled_tasks===false)return '<h2>Scheduled tasks</h2><p>Scheduled tasks are unavailable for this Agent.</p>';
  if(taskStatus==='error')return '<h2>Scheduled tasks</h2><p role="alert">Could not load scheduled tasks.</p><button type="button" data-retry-tasks>Retry tasks</button>';
  if(taskStatus!=='ready')return '<h2>Scheduled tasks</h2><p role="status">Loading scheduled tasks…</p>';
  return `<h2>${supportsTriggers()?'Tasks':'Scheduled tasks'}</h2><p>${runtime?.configured?'Tasks run on the shared service, even when this window is closed.':'Runtime unavailable. You can still save a paused task.'}</p>
   ${isTormie()&&capability('agenda')?`<button type="button" data-agenda>${esc(presentation(getIdentity()).t('agenda.title'))}</button>`:''}
   <button type="button" data-new-task>New task</button>${taskEditor()}${tasks.map(taskCard).join('')}
   <section aria-label="Run history">${history.map((item,index)=>`<article><h3>${esc(item.run.status)}</h3><p>${esc(item.created_at)}</p>
    <pre>${esc(item.run.delivery==='quiet'?'No update needed. Nothing was sent to Chat.':item.run.partial_text||item.run.output?.text||(item.run.output?JSON.stringify(item.run.output,null,2):item.run.error?.message||''))}</pre>
    <div data-run-sources="${index}"></div>${['pending','running'].includes(item.run.status)?`<button type="button" data-cancel-run="${esc(item.run.id)}">Cancel active run</button>`:''}</article>`).join('')}</section>`;
 }
 function connectionsView(){return `<h2>Shared account connections</h2><p>Connect discovers remote tools. It does not run a tool or read originals. Local Pi connections remain separate.</p><button type="button" data-connections-refresh>Refresh connections</button><div data-authorization></div>${presets.map((p,i)=>`<article><h3>${esc(p.name)}</h3><p>${esc(p.description||p.reason||'')}</p>${p.available?`<form data-preset="${i}">${p.auth_type==='bearer'?field('Access token','token','',{type:'password',extra:'required autocomplete="off"'}):''}<button>Connect ${esc(p.name)}</button></form>`:'<p>Unavailable</p>'}</article>`).join('')}${connections.map((c,i)=>`<article><h3>${esc(c.name)}</h3><p>${esc(c.status)}${c.enabled===false?' · Disabled in Chat':''}</p><p>${esc(safeLink(c.url)?c.url:'Remote service')}</p><button type="button" data-reconnect="${i}">Reconnect</button><button type="button" data-disconnect="${i}">Disconnect</button>${c.status==='connected'?`<details><summary>Tool permissions</summary><form data-policy="${i}">${check('Enable in Chat','enabled',c.enabled!==false)}<p>Selected tools may send arguments to this service and change external data without asking again in interactive Chat.</p>${(c.tools||[]).map((tool,j)=>check(`Allow ${esc(tool.name)} without asking`,'tool'+j,(c.auto_approved_tools||[]).includes(tool.name))).join('')}<button>Save permissions</button></form></details>`:''}</article>`).join('')}<details><summary>Add a remote MCP service</summary><form data-connect>${field('Service name','name','',{extra:'required'})}${field('Remote HTTPS endpoint','url','',{type:'url',extra:'required autocomplete="off"'})}<label>Authorization<select name="auth"><option value="none">No credentials</option><option value="bearer">Access token</option><option value="oauth">Authorize in browser</option></select></label>${field('Service access token','token','',{type:'password',extra:'autocomplete="off"'})}<button>Connect service</button></form></details>`;}
 function noteToolsView(){
  if(!cardGrant||!policyDraft)return '<p>Loading note permissions…</p>';
  const grant=policyDraft;
  return `<form data-note-policy><h2>Notes and calculations</h2><p class="aw-note">These permissions apply to this Agent. Referencing a note does not enable tools.</p>${check('Enable note tools','enabled',grant.enabled)}<label>Note access<select name="scope"><option value="selected" ${grant.scope.kind==='selected'?'selected':''}>Sources selected for each turn</option><option value="library" ${grant.scope.kind==='library'?'selected':''}>All my notes</option></select></label><p class="aw-note">All my notes permits account-wide retrieval. Original notes stay unchanged.</p>${cardDefinitions.map((tool,i)=>`<div class="aw-note-tool">${check(esc(tool.name),'noteTool'+i,grant.tools.includes(tool.name))}<p class="aw-note">${esc(tool.description||'')}</p></div>`).join('')}${check('Allow reviewed collection proposals','allow_collection_save',grant.allow_collection_save)}${policyConflict?'<p role="alert">Note permissions changed elsewhere. Your choices are kept for review.</p><button type="button" data-policy-latest>Load saved permissions</button>':''}<button type="submit" ${busy||policyConflict?'disabled':''}>Save note permissions</button></form>`;
 }
 async function loadNoteTools({replace=false}={}){
  const token=revision;const result=await request(path()+'/card-tools');if(!valid(token))return;
  if(!result.grant||!Array.isArray(result.tools))throw new Error('Note permissions are unavailable on this service.');
  cardGrant=copy(result.grant);cardDefinitions=copy(result.tools);if(replace||!policyDraft){policyDraft=copy(cardGrant);policyConflict=false;}else if(policyDraft.generation!==cardGrant.generation)policyConflict=true;
  render();
 }
 async function saveNoteTools(){await action(async token=>{
  if(!policyDraft||policyConflict)return;
  const value=copy(policyDraft),body={expected_generation:value.generation,enabled:value.enabled,tools:value.tools,scope:value.scope,allow_collection_save:value.allow_collection_save};
  try{const result=await mutation(path()+'/card-tools','PATCH',body);if(!valid(token))return;cardGrant=copy(result.grant);if(same(policyDraft,value))policyDraft=copy(result.grant);policyConflict=false;await persist();render();status('Note permissions saved.');}
  catch(error){if(valid(token)&&(error.status===409||error.code==='version_conflict')){policyConflict=true;render();}throw error;}
 });}
 function selectAgent(id){
  if(id&&id!==agentID)return open({agentID:id,tab:'overview'});
 }
 function renderRoster(){
  const list=root.querySelector('.aw-roster');
  if(!list)return;
  const focused=root.ownerDocument.activeElement?.dataset.inspectAgent,scrollLeft=list.scrollLeft,scrollTop=list.scrollTop;
  list.innerHTML=agents.map(agent=>{
   const name=esc(agent.name),label=esc(availabilityLabel(agent)),state=esc(availability(agent));
   return `<button type="button" data-inspect-agent="${esc(agent.id)}" aria-pressed="${agent.id===agentID}" aria-label="Inspect ${name} · ${label}" title="${name} · ${label}" data-availability="${state}"><span class="aw-agent-mark" aria-hidden="true">${agentPortrait(agent,24)}</span><strong>${name}</strong>${macSettings?`<small>${esc(agent.location==='mac'?agent.host_name||'Mac Agent':'Account Agent')}</small>`:''}<span class="aw-agent-state" aria-hidden="true"></span></button>`;
  }).join('')+(rosterError?'<button type="button" data-retry-roster>Retry Agent list</button>':'');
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
  button.textContent=macSettings?(current?'Back to Chat':'Open Chat'):current?'Back to conversation':!runtime?(spaceError?'Conversation unavailable':'Loading Agent…'):canContinue()?'Continue with '+name:name+' is '+availabilityLabel(responderState()).toLowerCase();
 }
 function runtimeSummary(){
  if(!runtime)return '';
  const details=[
   ['Runs on',remote()?selected()?.host_name||'Mac':'Tormie service'],
   ['Provider',runtime.provider],
   ['Model',runtime.model],
   ['Last seen',remote()&&runtime.last_seen_at?new Date(runtime.last_seen_at).toLocaleString():null],
  ].filter(([,value])=>value);
  return `<section class="aw-runtime" aria-label="Runtime"><h2>Runtime</h2><dl>${details.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl></section>`;
 }
 function settingsIdentity(){
  const contact=selected()||{id:agentID,name:document?.profile.name||(agentID==='tormie'?'Tormie':'Agent'),location:runtime?.location};
  const name=document?.profile.name||contact.name;
  return `<span class="aw-settings-mark" aria-hidden="true">${agentPortrait(contact,44)}</span>
   <div><h1 tabindex="-1">${esc(name)}</h1><p><span class="aw-agent-state" data-state="${esc(availability(contact))}" aria-hidden="true"></span>${esc(availabilityLabel(contact))} <span aria-hidden="true">·</span> ${esc(contact.location==='mac'?contact.host_name||'Mac Agent':'Account Agent')}</p></div>`;
 }
 function macMarkup(tabs,content,statusText){
  const manage=onManageLocalAgents?`<button type="button" data-manage-local-agents>${icon('laptop',16)} Configure Mac Agents</button>`:'';
  const create=`<details data-profile-disclosure="create"><summary>${icon('plus',16)} New shared Agent</summary><form data-create-agent>${field('Name','name','',{extra:'required maxlength="120"'})}<button type="submit">Create Agent</button></form></details>`;
  const symbols={overview:'settings',connections:'link',workspace:'folder',tasks:'clock',activity:'history',tools:'records'};
  const nav=tabs.map(([id,label])=>`<button type="button" data-tab="${id}" aria-pressed="${tab===id}">${icon(symbols[id],15)}<span>${label}</span></button>`).join('');
  return `<aside class="aw-sidebar" aria-label="Agent directory">
   <h2>Agents</h2><label class="aw-compact-agent" hidden><span>Agent</span><select data-compact-agent aria-label="Choose Agent"></select></label><div class="aw-roster" role="group" aria-label="Agents" hidden></div>
   <div class="aw-directory-actions">${create}${manage}</div>
  </aside><div class="aw-settings-pane">
   <header class="aw-settings-header">
    <div class="aw-settings-title"></div>
    <div class="aw-settings-actions">${onPlugins&&capability('unified_capabilities')?`<button type="button" data-agent-plugins>${icon('plugins',15)} Plugins</button>`:''}<button type="button" data-chat>Open Chat</button><button type="button" data-refresh aria-label="Refresh Agent settings" title="Refresh Agent settings">${icon('refresh',16)}</button></div>
   </header>
   <nav class="aw-section-nav" aria-label="Agent settings sections">${nav}</nav>
   <div class="aw-settings-scroll"><div class="aw-settings-body">
    <p role="status" aria-live="polite" data-space-status>${esc(statusText)}</p>
    <div class="aw-content">${content}</div>
    ${tab==='overview'?`<footer><button type="button" data-previous-conversation>${icon('history',15)} Previous conversation</button></footer>`:''}
   </div></div>
  </div>`;
 }
 function render({resetScroll=false}={}){
  if(!valid())return;
  const active=root.ownerDocument.activeElement,focused=active?.dataset?.inspectAgent,activeTab=active?.dataset.tab,scroll=root.querySelector('.aw-roster')?.scrollLeft||0;
  const inputFocus=root.contains(active)&&active?.name?{name:active.name,start:active.selectionStart,end:active.selectionEnd}:null;
  const scrollTop=root.querySelector('.aw-settings-scroll')?.scrollTop||0;
  const rosterTop=root.querySelector('.aw-roster')?.scrollTop||0;
  const disclosures=[...root.querySelectorAll('[data-profile-disclosure][open]')].map(node=>node.dataset.profileDisclosure);
  sourcePreviews.reset();
  root.classList.add('agent-workspace');
  root.classList.toggle('mac-agent-settings',macSettings);
  const statusText=pendingMessage()||message;
  let tabs=remote()?[['overview','Overview'],['tools','Tools'],['activity','Activity']]:[['overview','Overview'],['tools','Tools'],['tasks','Tasks'],['connections','Connections'],['activity','Activity']];
  if(macSettings){
   if(onPlugins&&capability('unified_capabilities'))tabs=tabs.filter(([id])=>!['tools','connections'].includes(id));
   if(!isTormie())tabs[0]=['overview','Runtime'];
  }
  if(capability('agent_markdown_workspace'))tabs.splice(1,0,['workspace','Workspace']);
  const mode=tab==='overview'&&isTormie()&&runtime?.proactive_mode?`<div data-mode-panel>${modePanel()}</div>`:'';
  const content=tab==='workspace'&&capability('agent_markdown_workspace')?'<div data-markdown-workspace></div>':document?comparison()+(tab==='overview'?overview():tab==='tools'?noteToolsView():remote()?`<h2>Mac activity</h2><p>${esc(pendingMessage()||'No pending settings change.')}</p><p>Confirmed version ${baseline.version}</p>`:tab==='tasks'?tasksView():tab==='connections'?connectionsView():`<h2>Space history</h2><p>Current saved version ${baseline.version}. Earlier versions are read-only.</p><form data-version>${field('Space version','version',baseline.version,{type:'number',extra:`min="0" max="${baseline.version}" required`})}<button>Inspect space version</button></form>${spaceHistory?`<pre>${esc(JSON.stringify(spaceHistory,null,2))}</pre>`:''}`):spaceError?'':'<p>Loading Agent space…</p>';
  if(macSettings){
   const body=tab==='overview'?mode+runtimeSummary()+content:content;
   root.innerHTML=macMarkup(tabs,body,statusText);
   for(const key of disclosures)root.querySelector('[data-profile-disclosure="'+key+'"]')?.setAttribute('open','');
  }else root.innerHTML=`<header><h1>Agent space</h1><div class="aw-roster" role="group" aria-label="Agents" hidden></div><div class="aw-actions aw-header-actions"><button type="button" data-chat></button>${onManageLocalAgents?'<button type="button" data-manage-local-agents>Configure Mac Agents</button>':''}<button type="button" data-previous-conversation>Previous conversation</button><button type="button" data-refresh aria-label="Refresh space">Refresh</button></div>${!remote()?`<details><summary>Create shared Agent</summary><form data-create-agent>${field('New Agent name','name','',{extra:'required maxlength="120"'})}<button>Create Agent</button></form></details>`:''}<nav aria-label="Agent space sections">${tabs.map(([id,label])=>`<button type="button" data-tab="${id}" aria-pressed="${tab===id}">${label}</button>`).join('')}</nav></header><p role="status" aria-live="polite" data-space-status>${esc(statusText)}</p><div class="aw-content">${mode}${content}</div>`;
  wire();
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
 async function action(operation){if(busy||!valid())return;const token=revision;busy=true;try{await operation(token);}catch(error){if(valid(token))status(error.message||'The action did not finish.');}finally{if(valid(token)){busy=false;root.querySelector('[data-space] button[type=submit]')?.toggleAttribute('disabled',!!incoming);root.querySelector('[data-task] button[type=submit]')?.toggleAttribute('disabled',!!taskIncoming);root.querySelector('[data-note-policy] button[type=submit]')?.toggleAttribute('disabled',policyConflict);root.querySelector('[data-remote-space] button[type=submit]')?.toggleAttribute('disabled',!!incoming||!runtime?.editable_fields?.length||['queued','applying'].includes(pendingUpdate?.status));}}}
 async function mutation(url,method,body,{durable=true}={}) {
  if(!valid())throw new Error('Account changed.');const token=revision;
  // Retry an uncertain payload with its original key, including after relaunch.
  const rawSignature=JSON.stringify([url,method,body]);const signature=durable?rawSignature:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(rawSignature))),byte=>byte.toString(16).padStart(2,'0')).join('');
  const keyStore=durable?keys:null;if(durable)keyStore[signature] ||= uuid();else if(!volatileKeys.has(signature))volatileKeys.set(signature,uuid());const idempotencyKey=durable?keyStore[signature]:volatileKeys.get(signature);
  if(durable)await persist();if(!valid(token))throw new Error('Account changed.');
  const result=await request(url,{method,body,idempotencyKey});if(!valid(token))throw new Error('Account changed.');if(durable)delete keys[signature];else volatileKeys.delete(signature);return result;
 }
 async function saveSpace(){await action(async token=>{if(incoming)return;for(const item of document.links)if(!safeLink(item.url))throw new Error('Use HTTPS links without credentials or access tokens.');const value=copy(document);try{const result=await mutation(path()+'/space','PUT',{...value,expected_version:baseline.version});if(!valid(token))return;runtime=result.runtime||runtime;pendingUpdate=result.pending_update||null;if(!remote()||!pendingUpdate||pendingUpdate.status==='applied'){baseline=copy(result.space);if(same(document,value))document=copy(result.space);}incoming=null;await persist();render();status(pendingMessage()||'Space saved.');}catch(error){if(valid(token)&& (error.status===409||error.code==='version_conflict')){const result=await request(path()+'/space');if(!valid(token))return;incoming=result.space;render();}throw error;}});}
 async function saveTask(value){await action(async token=>{const snapshot=copy(value),existed=!!value.version;try{if(snapshot.trigger&&!supportsTriggers())throw new Error('Reconnect to a service that supports this trigger.');if(snapshot.enabled&&!runtime?.configured)throw new Error('Runtime unavailable. Save this task paused.');const result=await mutation(path()+'/tasks'+(existed?'/'+value.id:''),existed?'PUT':'POST',{...snapshot,...(snapshot.trigger==='space.monthly'?{review_space_update:true}:{}),agent_id:agentID,expected_version:value.version||0,enabled:existed&&value.enabled===true});if(!valid(token))return;taskRead++;taskStatus='ready';tasks=tasks.filter(x=>x.id!==result.task.id);tasks.unshift(result.task);if(same(taskDraft,snapshot))taskDraft=null;taskIncoming=null;await persist();render();status('Task saved.');}catch(error){if(valid(token)&&(error.status===409||error.code==='version_conflict')){taskDraft=copy(value);const result=await request(path()+'/tasks/'+value.id);if(!valid(token))return;taskIncoming=result.task;await persist();render();}throw error;}});}
 async function loadConnections(){const token=revision;const results=await Promise.all([request(path()+'/connections'),request(path()+'/connection-presets')]);if(!valid(token))return;connections=results[0].connections||[];presets=results[1].presets||[];render();}
 function authorization(value){if(!value)return;let url;try{url=new URL(value,getIdentity().origin);if(url.origin!==new URL(getIdentity().origin).origin||url.pathname!=='/api/v1/connections/oauth/start'||url.username||url.password||url.hash)throw new Error();}catch{throw new Error('The authorization link was not accepted. Reconnect the service.');}const target=root.querySelector('[data-authorization]');if(!target)return;const button=documentNode('button','Continue authorization');button.type='button';button.onclick=()=>{if(valid())openExternal(url.href);};target.replaceChildren(button);}
 function documentNode(tag,text){const node=root.ownerDocument.createElement(tag);node.textContent=text;return node;}
 async function connect(payload){const token=revision;try{const result=await mutation(path()+'/connections','POST',payload,{durable:false});if(!valid(token))return;await loadConnections();if(valid(token))authorization(result.authorization_url);}finally{payload=null;}}
 function wire(){
  const panel=root.querySelector('[data-mode-panel]');
  if(panel){
   panel.onchange=event=>{if(event.target.matches('[data-mode=enabled]'))void syncMode(event.target)};
   panel.onclick=event=>{if(event.target.closest('[data-mode-retry]'))void syncMode()};
  }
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
   tab=node.dataset.tab;render({resetScroll:true});if(tab==='overview')await syncMode();await loadSection();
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
  bind('[data-space]','input',(event,form)=>{const row=event.target.closest('[data-memory]');if(row){const item=document.memory[Number(row.dataset.memory)];if(item)sourceAttempts.delete(item);}for(const name of ['name','tagline','role','pose'])document.profile[name]=form.querySelector(`[name="${name}"]`).value;for(const name of ['soul','prompt'])document[name]=form.elements[name].value;for(const group of ['memory','skills','links'])form.querySelectorAll(`[data-${group}]`).forEach(container=>{const item=document[group][Number(container.dataset[group])];for(const input of container.querySelectorAll(':scope > label > input, :scope > label > textarea')){item[input.name]=input.type==='checkbox'?input.checked:input.value;}});changed();});
  bind('[data-space]','submit',event=>{event.preventDefault();return saveSpace();});
  bind('[data-add]','click',(_,node)=>{const group=node.dataset.add;const limit={memory:32,skills:16,links:16}[group];if(document[group].length>=limit)throw new Error('This space has reached its item limit.');document[group].push(group==='memory'?{id:uuid(),title:'',text:'',enabled:true,sources:[]}:group==='skills'?{id:uuid(),name:'',instructions:'',enabled:false}:{id:uuid(),label:'',url:''});changed();render();});
  bind('[data-remove]','click',(_,node)=>{const [group,index]=node.dataset.remove.split(':');document[group].splice(Number(index),1);changed();render();});
  for (const slot of root.querySelectorAll('[data-memory-preview]')) {
   const [i,j]=slot.dataset.memoryPreview.split(':').map(Number);
   const reference=document.memory[i].sources[j];
   const layer=reference.coordinate==='derived_transcript'?'transcript':'original';
   const trigger=sourcePreviews.sourceTrigger([reference],{label:'Inspect '+layer+' version '+reference.version});
   if(trigger)slot.append(trigger);
  }
  for (const slot of root.querySelectorAll('[data-run-sources]')) {
   const run=history[Number(slot.dataset.runSources)].run;
   const trigger=sourcePreviews.sourceTrigger(run.memory_sources,{heading:'Memory evidence',label:'Memory evidence'});
   if(trigger)slot.append(trigger);
  }
  bind('[data-remove-source]','click',(_,node)=>{const [i,j]=node.dataset.removeSource.split(':').map(Number);document.memory[i].sources.splice(j,1);changed();render();});
  bind('[data-add-source]','click',async(_,node)=>{const token=revision,item=document.memory[Number(node.dataset.addSource)],spaceVersion=baseline.version,attempt={},container=node.parentElement,id=container.querySelector('[name=record_id]').value.trim(),version=Number(container.querySelector('[name=version]').value),quote=container.querySelector('[name=quote]').value;if(!/^[0-9a-f-]{36}$/i.test(id)||!Number.isSafeInteger(version)||version<1)throw new Error('Enter an original record ID and exact version.');if(!item)return;const itemID=item.id,itemValue=copy(item);sourceAttempts.set(item,attempt);const response=await request('/records/'+id);if(!valid(token))return;if(baseline.version!==spaceVersion||!document.memory.some(value=>value===item&&value.id===itemID)||!same(item,itemValue)||sourceAttempts.get(item)!==attempt){status('Memory or source selection changed. Link the exact original again.');return;}sourceAttempts.delete(item);const original=(response.versions||[]).find(x=>x.version===version)|| (response.record?.version===version?response.record:null);if(!original||!original.text.includes(quote))throw new Error('That excerpt or original version is unavailable.');const refs=item.sources;if(!refs||refs.length>=4)return;refs.push({record_id:id,version,quote});changed();render();});
  bind('[data-open-link]','click',(_,node)=>{const url=document.links[Number(node.dataset.openLink)].url;if(!safeLink(url))throw new Error('Use an HTTPS link without credentials or access tokens.');openExternal(url);});
  bind('[data-latest]','click',async()=>{document=copy(incoming);baseline=copy(incoming);incoming=null;await persist();render();});
  bind('[data-keep]','click',async()=>{baseline=copy(incoming);document.version=incoming.version;incoming=null;await persist();render();});
  bind('[data-version]','submit',async(event,form)=>{event.preventDefault();const token=revision,result=await request(path()+'/space/versions/'+Number(form.elements.version.value));if(valid(token)){spaceHistory=result.space;render();}});
  bind('[data-new-task]','click',()=>{taskDraft=newTask();taskIncoming=null;changed();render();});
  bind('[data-edit-task]','click',(_,node)=>{taskDraft=copy(tasks[Number(node.dataset.editTask)]);taskIncoming=null;changed();render();});
  bind('[data-task] select[name="trigger"]','change',(_,input)=>{chooseTrigger(input.value);changed();render();});
  bind('[data-task]','input',(_,form)=>{
   const fields=form.elements;
   for(const key of ['title','prompt','timezone'])if(fields[key])taskDraft[key]=fields[key].value;
   for(const key of ['hour','minute','month_day'])if(fields[key])taskDraft[key]=Number(fields[key].value);
   if(fields.day1)taskDraft.weekdays=[1,2,3,4,5,6,7].filter(day=>fields['day'+day].checked);
   if(fields.weeklyDay)taskDraft.weekdays=[Number(fields.weeklyDay.value)];
   taskDraft.enabled=!!fields.enabled?.checked;changed();
  });
  bind('[data-task] select[name="source_mode"]','change',(_,input)=>{taskDraft.source_mode=input.value;changed();});
  bind('[data-task]','submit',event=>{event.preventDefault();if(!taskDraft.weekdays.length)throw new Error('Choose at least one weekday.');return saveTask(taskDraft);});
  bind('[data-task-close]','click',async()=>{taskDraft=null;taskIncoming=null;await persist();render();});
  bind('[data-task-latest]','click',async()=>{taskDraft=copy(taskIncoming);taskIncoming=null;await persist();render();});
  bind('[data-task-keep]','click',async()=>{taskDraft.version=taskIncoming.version;taskIncoming=null;await persist();render();});
  bind('[data-toggle-task]','click',(_,node)=>{const value=copy(tasks[Number(node.dataset.toggleTask)]);value.enabled=!value.enabled;return saveTask(value);});
  bind('[data-delete-task]','click',(_,node)=>action(async token=>{const value=tasks[Number(node.dataset.deleteTask)];await mutation(path()+'/tasks/'+value.id,'DELETE');if(valid(token)){taskRead++;taskStatus='ready';tasks=tasks.filter(x=>x.id!==value.id);render();}}));
  bind('[data-task-history]','click',async(_,node)=>{const token=revision;const result=await request(path()+'/tasks/'+tasks[Number(node.dataset.taskHistory)].id+'/runs');if(valid(token)){history=result.history||[];render();}});
  bind('[data-run-task]','click',(_,node)=>action(async token=>{if(!runtime?.configured)throw new Error('Runtime unavailable.');const id=tasks[Number(node.dataset.runTask)].id;await mutation(path()+'/tasks/'+id+'/run','POST',{});if(!valid(token))return;const result=await request(path()+'/tasks/'+id+'/runs');if(valid(token)){history=result.history||[];await persist();render();status('Run requested.');}}));
  bind('[data-cancel-run]','click',(_,node)=>action(async token=>{const result=await mutation('/runs/'+node.dataset.cancelRun,'DELETE');if(valid(token)){history=history.map(x=>x.run.id===result.run.id?{...x,run:result.run}:x);render();}}));
  bind('[data-connections-refresh]','click',loadConnections);
  const connectionForm=root.querySelector('[data-connect]');if(connectionForm){connectionForm.elements.token.closest('label').hidden=true;}
  bind('[data-connect] [name=auth]','change',(_,input)=>{const token=input.form.elements.token,bearer=input.value==='bearer';token.closest('label').hidden=!bearer;token.required=bearer;token.value='';});
  bind('[data-connect]','submit',async(event,form)=>{event.preventDefault();const url=form.elements.url.value;if(!safeLink(url)||new URL(url).hash)throw new Error('Enter an HTTPS endpoint without credentials or access tokens.');const type=form.elements.auth.value;let payload={name:form.elements.name.value,url,auth:{type,...(type==='bearer'?{token:form.elements.token.value}:{})}};form.elements.token.value='';try{await action(()=>connect(payload));}finally{payload=null;form.elements.token.value='';}});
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
   tasks=result.tasks||[];
   taskStatus='ready';
  }catch{
   if(!valid(token)||read!==taskRead)return;
   taskStatus='error';
  }
  if(tab==='tasks')render();
 }
 function loadSection(){
  if(tab==='tasks'&&!remote())return loadTasks();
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
   message='Agent space could not be reached. Local edits stay here. '+error.message;
  }
  if(!spaceError&&pendingTaskSource){
   const {source,isCurrent}=pendingTaskSource;
   pendingTaskSource=null;
   if(tab==='tasks'&&runtime?.scheduled_tasks===true&&!remote()&&isCurrent?.()!==false){
    if(taskDraft)message='Finish the existing task draft before starting a new note watch.';
    else{
     taskDraft=newTask(source);
     await persist().catch(()=>{});
     if(!valid(token)||read!==readRevision)return;
    }
   }
  }
  render();
  if(!poll&&tab==='overview'&&isTormie())await syncMode();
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
  if(!owner){root.textContent='Sign in to open Agent space.';return;}
  const nextAgent=options.agentID||'tormie';
  agentID=nextAgent;progress=null;modeBusy=false;modeError='';
  tab=options.tab||'overview';
  if(macSettings&&onPlugins&&capability('unified_capabilities')&&['tools','connections'].includes(tab))tab='overview';
  baseline=null;document=null;incoming=null;runtime=null;pendingUpdate=null;spaceError=false;rosterError=false;
  cardGrant=null;cardDefinitions=[];policyDraft=null;policyConflict=false;
  tasks=[];taskStatus='idle';taskDraft=null;taskIncoming=null;pendingTaskSource=null;draftReadError='';history=[];spaceHistory=null;
  connections=[];presets=[];keys={};volatileKeys.clear();busy=false;message='';
  const token=revision;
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
    if(options.taskSource)draftReadError='The saved draft could not be read. Reopen Agent space to try again.';
    status(draftReadError||error.message||'The local draft could not be opened.');
   }
  }
  if(!valid(token)||options.isCurrent?.()===false)return;
  if(options.taskSource&&!draftReadError)pendingTaskSource={source:options.taskSource,isCurrent:options.isCurrent};
  await refresh();
  if(valid(token)&&options.isCurrent?.()!==false&&tab!=='tasks')await loadSection();
 }
 const poll=setInterval(()=>{
  if(!disposed&&valid()&&['queued','applying','uncertain'].includes(pendingUpdate?.status)&&!busy&&root.isConnected&&root.getClientRects().length)void refresh({poll:true});
 },1500);
 return {open,refresh,async prepareClose(){await writeQueue;},dispose(){sourcePreviews.dispose();unifiedSettings?.dispose();markdownPanel.reset();clearInterval(poll);disposed=true;revision++;root.replaceChildren();document=null;baseline=null;taskDraft=null;keys={};volatileKeys.clear();}};
}
