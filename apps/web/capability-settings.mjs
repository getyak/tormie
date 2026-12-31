import {parseSkillProject,skillProjects,skillExamples} from './skill-projects.mjs';
import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';
import {accessCaption,authorizationActions,connectionStateText,pluginCatalogMarkup,pluginDetailsMarkup,starterDirectory} from './plugin-catalog.mjs';
import {activeTranslator} from './interface-language.mjs';
import {pluginMark,skillSymbol} from './plugin-art.mjs';

const list=value=>Array.isArray(value)?value:[];
const empty=()=>({connections:[],skills:[],links:[]});
const bytes=value=>new TextEncoder().encode(value).length;
const toolKeys={tormie_notes_stats:'plugins.toolStats',tormie_notes_words:'plugins.toolWords',tormie_notes_word_cards:'plugins.toolWordCards',tormie_notes_word_links:'plugins.toolWordLinks',tormie_notes_search:'plugins.toolSearch',tormie_notes_list:'plugins.toolList',tormie_notes_read:'plugins.toolRead',tormie_notes_on_date:'plugins.toolOnDate',tormie_collection_save:'plugins.toolSaveCollection'};
const toolLabel=tool=>toolKeys[tool.name]?activeTranslator()(toolKeys[tool.name]):tool.description||tool.name;
const requiredReview=tool=>tool.requiresConfirmation===true||tool.requires_confirmation===true||['gmail_send_message','tormie_collection_save'].includes(tool.name);
const newEditor=()=>({name:'',description:'',instructions:'',requires:[],resources:[]});
const setupControlAttributes=['data-tool','data-auto','data-skill','data-skill-version','data-host-local'];
const safePath=path=>typeof path==='string'&&path.length<=240&&!/[:%\\\x00-\x1f\x7f]/.test(path)&&path.split('/').every(part=>part&&part!=='.'&&part!=='..');
const privateContent=text=>/\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._~-]{16,})|(?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*["']?[^\s"']{12,}|\/(?:Users|home)\/[^\s/]+\/|[A-Z]:\\Users\\/i.test(text);

/** One account-bound setup surface shared by Web and the Mac host. */
function loadCapabilityStyle(){
 const existing=document.querySelector('link[data-unified-capability-style]');
 if(existing?.sheet)return null;
 return new Promise(resolve=>{
  let style=existing;
  const done=()=>{style.dataset.capabilityStyleReady='1';resolve();};
  if(!style){
   style=document.createElement('link');style.rel='stylesheet';style.href=new URL('./capability-settings.css',import.meta.url).href;
   style.dataset.unifiedCapabilityStyle='1';document.head.append(style);
  }else if(style.dataset.capabilityStyleReady==='1'){resolve();return;}
  style.addEventListener('load',done,{once:true});style.addEventListener('error',done,{once:true});
 });
}

export function createCapabilitySettings({request,getIdentity=()=>true,getServiceOrigin=()=>getIdentity()?.origin||location.origin,onChanged=()=>{},manageLocal,openExternal,root,pluginPreview={}}){
 let dialog,owner,library,workspace,target='workspace',selection,mode='custom',draft=empty(),busy=false,ready=false,revision=0,notice='',tab='connections',generation=0,disposed=false,watcher,conflict=false,editor=newEditor(),inspecting,preview,migrationReview;
 let linkImport=null,linkImportUrl='',linkImportLabel='',linkImportName='';
 let directory=null,accountConnections=[],directoryError='',pendingAuthorization=null,appQuery='',appFilter='all',appDetail=null,advancedOpen=false,reviewedApp=false;
 let authorizationTimer,authorizationCheck=null,authorizationDelay=1200;
 const startingApps=new Map();
 let catalogRevision=0;
 let localProject=null,previewApps=null,directoryRead=0;
 let referenceDraft={label:'',url:''};
 const expandedSections=new Set(),downloadKeys=new Map();
 const tr=(key,args={})=>activeTranslator()(key,args);
 const launchExternal=openExternal??(url=>window.open(url,'_blank','noopener,noreferrer'));
 const drafts=new Map(),versions=new Map(),expandedConnections=new Set(),saveReviews=new Map();
 function clear(){generation++;startingApps.clear();catalogRevision++;downloadKeys.clear();localProject=previewApps=null;clearAuthorization();clearInterval(watcher);watcher=null;drafts.clear();versions.clear();saveReviews.clear();expandedConnections.clear();expandedSections.clear();referenceDraft={label:'',url:''};inspecting=null;library=workspace=selection=null;draft=empty();editor=newEditor();preview=null;migrationReview=null;directory=null;accountConnections=[];directoryError='';authorizationCheck=null;appQuery='';appFilter='all';appDetail=null;advancedOpen=reviewedApp=false;linkImport=null;linkImportUrl='';linkImportLabel='';linkImportName='';ready=false;dialog?.close?.();dialog?.remove();dialog=null;}
 const current=()=>{const valid=!disposed&&owner===JSON.stringify(getIdentity())&&(root?dialog?.isConnected:dialog?.open);if(!valid&&dialog&&owner!==JSON.stringify(getIdentity()))clear();return valid;};
 const relabel=()=>{if(dialog?.isConnected&&current())render();};
 if(typeof window!=='undefined'){window.addEventListener('tormie-interface-change',relabel);window.addEventListener('languagechange',relabel);}
 const call=async(path,options={})=>{if(!current())throw Error(tr('plugins.accountChanged'));const activeDialog=dialog,value=await request(path,options);if(dialog!==activeDialog||!current())throw Error(tr('plugins.accountChanged'));return value;};
 function status(value){notice=value;const node=dialog?.querySelector('[role="status"]');if(node)node.textContent=value;}
 const inheritedSetup=()=>selection?.mode==='workspace'?selection.setup:workspace?.setup||empty();
 const chosenSetup=()=>target!=='workspace'&&mode==='workspace'?inheritedSetup():target!=='workspace'&&mode==='none'?empty():draft;
 function rememberEditor(){
  const form=dialog?.querySelector('#unified-skill-create');if(!form)return;
  Object.assign(editor,{name:form.elements.name.value,description:form.elements.description.value,instructions:form.elements.instructions.value});
  editor.requires=[...form.querySelectorAll('[data-dependency]:checked')].map(input=>JSON.parse(input.dataset.dependency));
  editor.resources=editor.resources.map((resource,index)=>({...resource,text:form.querySelector('[data-resource-text="'+index+'"]')?.value??resource.text}));
 }
 function readDraft(){
  const form=dialog?.querySelector('#unified-access');if(!form||target!=='workspace'&&mode!=='custom')return structuredClone(draft);
  const connections=[];
  for(const connection of list(library?.connections)){
   const row=form.querySelector('[data-connection="'+CSS.escape(connection.id)+'"]');if(!row)continue;
   const selected=[...row.querySelectorAll('[data-tool]:checked')].map(input=>input.dataset.tool),host=connection.location==='host',allowHostLocal=row.querySelector('[data-host-local]')?.checked===true;if(host&&!allowHostLocal)continue;if(!host&&!selected.length)continue;
   const old=draft.connections.find(item=>item.id===connection.id),schemaHashes={};
   for(const name of selected){const hash=old?.schemaHashes?.[name]||connection.tools.find(tool=>tool.name===name)?.schemaHash;if(hash)schemaHashes[name]=hash;}
   connections.push({id:connection.id,tools:selected,autoApprovedTools:host?[]:connection.id==='tormie-cards'?selected.filter(name=>name!=='tormie_collection_save'):[...row.querySelectorAll('[data-auto]:checked')].map(input=>input.dataset.auto).filter(name=>selected.includes(name)),...(Object.keys(schemaHashes).length?{schemaHashes}:{}),...(host?{allowHostLocal:true,catalogHash:old?.catalogHash||connection.catalogHash,hostCatalogHash:old?.hostCatalogHash||connection.hostCatalogHash,hostCatalogRevision:old?.hostCatalogRevision??connection.hostCatalogRevision}:{}),...(connection.id==='tormie-cards'?{scope:row.querySelector('[name="noteScope"]').value,allowCollectionSave:selected.includes('tormie_collection_save')}:{} )});
  }
  return {connections,skills:[...form.querySelectorAll('[data-skill]:checked')].map(input=>({id:input.dataset.skill,version:Number(form.querySelector('[data-skill-version="'+CSS.escape(input.dataset.skill)+'"]').value)})),links:list(draft.links)};
 }
 function remember(){for(const node of dialog?.querySelectorAll('[data-connection]')||[]){if(node.open)expandedConnections.add(node.dataset.connection);else expandedConnections.delete(node.dataset.connection);}if(ready&&dialog?.querySelector('#unified-access')){const before=JSON.stringify(draft);draft=readDraft();if(before!==JSON.stringify(draft))saveReviews.clear();drafts.set(target,{draft:structuredClone(draft),mode,revision});}rememberEditor();}
 async function hydrate(setup){
  for(const selected of list(setup.skills)){
   const key=selected.id+':'+selected.version,head=list(library.skills).find(skill=>skill.id===selected.id);
   if(head?.version===selected.version)versions.set(key,head);
   else if(!versions.has(key)){const result=await call('/skills/'+encodeURIComponent(selected.id)+'?version='+selected.version);if(result.skill?.id!==selected.id||result.skill.version!==selected.version)throw Error(tr('plugins.skillVersionUnverified'));versions.set(key,result.skill);}
  }
 }
 async function loadTarget(initial){
  const stamp=++generation,requested=target;busy=true;ready=false;if(!initial){inspecting=preview=null;render();}
  try{
   const value=requested==='workspace'?workspace:initial||await call('/agents/'+encodeURIComponent(requested)+'/capabilities');
   if(stamp!==generation||!current())return;
   const saved=drafts.get(requested);selection=value;revision=saved?.revision??value.revision;mode=saved?.mode??(requested==='workspace'?'custom':value.mode);draft=structuredClone(saved?.draft??value.setup??empty());
   await hydrate(chosenSetup());if(stamp!==generation||!current())return;ready=true;notice='';conflict=false;
  }catch(error){if(stamp===generation)notice=error.message;}
  finally{if(stamp===generation&&current()){busy=false;render();}}
 }
 function skillIssues(skill,setup){
  const issues=[];
  for(const requirement of list(skill.requires)){
   const id=typeof requirement==='string'?requirement.split(':')[0]:requirement.connectionId??requirement.connection_id;
   const name=typeof requirement==='string'?requirement.split(':').slice(1).join(':'):requirement.tool??requirement.toolName??requirement.name;
   const connection=list(library.connections).find(item=>item.id===id),grant=list(setup.connections).find(item=>item.id===id);
   if(!connection||connection.status!=='connected'||!grant?.tools?.length||name&&!grant.tools.includes(name)||typeof requirement==='object'&&list(requirement.tools).some(tool=>!grant?.tools.includes(tool))){const target=(connection?.name||id||tr('plugins.unavailableConnection'))+(name?' · '+name:'');issues.push(tr('plugins.requires',{name:target}));}
  }
  for(const match of String(skill.instructions||'').matchAll(/(?:resources|references|scripts|assets)\/[A-Za-z0-9_.\/-]+/g)){
   const path=match[0].replace(/[.,;]+$/,'');if(!list(skill.resources).some(resource=>resource.path===path))issues.push(tr('plugins.missingResource',{path}));if(path.startsWith('scripts/'))issues.push(tr('plugins.scriptRunnerUnavailable',{path}));
  }
  return [...new Set(issues)];
 }
 function connectionMarkup(connection,setup,duplicate){
  const account=accountConnections.find(item=>item.id===connection.id);
  const presetID=account?.preset_id||(connection.kind==='gmail'?'gmail':null);
  const builtIn=['tormie-cards','account-conversations'].includes(connection.id);
  const onMac=['host','local'].includes(connection.location);
  const grant=list(setup.connections).find(item=>item.id===connection.id);
  const selected=list(grant?.tools),automatic=list(grant?.autoApprovedTools),tools=list(connection.tools);
  const state=connectionStateText(connection.status)||tr('ios.appsUnavailable');
  const summary=[
   account?.account?.email,
   duplicate?'ID '+connection.id.slice(-8):null,
   builtIn?tr('plugins.builtInto'):onMac?tr('plugins.macCapability'):null,
   tools.length?tr('plugins.toolsSelected',{selected:selected.length,total:tools.length}):null,
  ].filter(Boolean).join(' · ');
  const symbol=connection.id==='tormie-cards'?'records':builtIn?'conversation':onMac?'laptop':connection.kind==='gmail'?'mail':'plugins';
  const mark=!builtIn&&!onMac?pluginMark({id:presetID,name:connection.name}):`<span class="unified-app-mark" aria-hidden="true">${icon(symbol,20)}</span>`;
  return `<details class="unified-connection-card" data-connection="${esc(connection.id)}" ${selected.length||expandedConnections.has(connection.id)?'open':''}>
   <summary class="unified-connection-summary">
    ${mark}
    <span class="unified-connection-title"><strong>${esc(connection.name)}</strong>${summary?`<small>${esc(summary)}</small>`:''}</span>
    <span class="unified-connection-status" data-connection-status="${esc(connection.status||'unavailable')}">${esc(state)}</span>
    ${icon('right',16)}
   </summary>
   <div class="unified-connection-body">
${connection.error?`<p class="unified-warning">${esc(connection.error)}</p>`:''}${connection.location==='host'?`<p class="unified-warning">${esc(tr('plugins.macStatusNote',{state:connectionStateText(connection.hostStatus||'unavailable')||connection.hostStatus||'unavailable'}))}</p>`:''}${connection.location==='host'?`<label><input type="checkbox" data-host-local ${grant?.allowHostLocal?'checked':''}>${tr('ios.capabilityUseMacLocal')}</label>${grant&&((grant.catalogHash&&grant.catalogHash!==connection.catalogHash)||(grant.hostCatalogHash&&grant.hostCatalogHash!==connection.hostCatalogHash)||(grant.hostCatalogRevision!==undefined&&grant.hostCatalogRevision!==connection.hostCatalogRevision))?`<p class="unified-warning">${tr('plugins.macCatalogChanged')}</p><button type="button" data-review-host="${esc(connection.id)}">${tr('plugins.acceptMacCatalog')}</button>`:''}`:''}${connection.id==='tormie-cards'?`<label>${tr('agent.noteAccess')}<select name="noteScope" aria-label="${tr('agent.noteAccess')}"><option value="selected" ${grant?.scope!=='library'?'selected':''}>${tr('plugins.selectedNotesOnly')}</option><option value="library" ${grant?.scope==='library'?'selected':''}>${tr('plugins.ownedLibrary')}</option></select></label>`:''}${tools.map(tool=>{
   const mustReview=connection.location==='host'||requiredReview(tool),changed=selected.includes(tool.name)&&grant?.schemaHashes?.[tool.name]&&grant.schemaHashes[tool.name]!==tool.schemaHash;
   const label=toolLabel(tool);
   return `<div class="unified-tool"><label><input type="checkbox" data-tool="${esc(tool.name)}" ${selected.includes(tool.name)?'checked':''} ${connection.location==='host'&&!grant?.allowHostLocal?'disabled':''}>${esc(label)}</label>${connection.id==='tormie-cards'&&tool.name!=='tormie_collection_save'?`<span class="unified-auto">${tr('plugins.readsWithinScope')}</span>`:`<label class="unified-auto"><input type="checkbox" aria-label="${esc(tr('plugins.allowWithoutAskingAria',{tool:label}))}" data-auto="${esc(tool.name)}" ${automatic.includes(tool.name)&&!mustReview?'checked':''} ${mustReview?'disabled':''}>${mustReview?tr('plugins.alwaysReview'):tr('ios.appsAllowWithoutAsking')}</label>`}</div>${changed?`<div class="unified-warning"><p>${tr('plugins.toolChanged')}</p><pre>${esc(JSON.stringify(tool.inputSchema,null,2))}</pre><button type="button" data-review-schema="${esc(connection.id)}" data-name="${esc(tool.name)}">${esc(tr('plugins.acceptSchemaFor',{name:tool.name}))}</button></div>`:''}`;
  }).join('')}${!tools.length?`<p>${tr('plugins.noVerifiedTools')}</p>`:''}${!builtIn&&!onMac?`<div class="unified-actions"><button type="button" data-connect="${esc(connection.id)}">${connection.status==='connected'?tr('ios.appsRefreshConnection'):tr('agent.reconnect')}</button><button type="button" data-disconnect="${esc(connection.id)}">${tr('agent.disconnect')}</button></div>${connection.auth_type==='bearer'&&connection.status!=='connected'?`<label>${tr('plugins.replacementToken')}<input type="password" autocomplete="off" data-replacement-token="${esc(connection.id)}"></label><button type="button" data-replace-token="${esc(connection.id)}">${tr('plugins.replaceToken')}</button>`:''}`:''}</div></details>`;
 }
 function connectionsMarkup(setup,historyOpen){
  const active=[],attention=[],disconnected=[],names=new Map();
  for(const connection of list(library.connections)){
   names.set(connection.name,(names.get(connection.name)||0)+1);
   if(connection.status==='disconnected')disconnected.push(connection);
   else if(connection.status==='connected')active.push(connection);
   else attention.push(connection);
  }
  const grid=connections=>`<div class="unified-connection-grid">${connections.map(connection=>connectionMarkup(connection,setup,names.get(connection.name)>1)).join('')}</div>`;
  const group=(title,connections)=>connections.length?`<section class="unified-connection-group"><h3>${title}</h3>${grid(connections)}</section>`:'';
  return (group(tr('prefs.connected'),active)+group(tr('plugins.needsAttention'),attention)
   +(disconnected.length?`<details class="unified-connection-history" data-connection-history ${historyOpen?'open':''}>
    <summary>${icon('right',16)} ${tr('ios.appsDisconnected')} <span>${disconnected.length}</span></summary>
    ${grid(disconnected)}
   </details>`:''))||`<p class="unified-connection-empty">${tr('plugins.noConnections')}</p>`;
 }
 function libraryCard(mark,content,action,details=''){
  return `<article class="unified-library-card">
   <div class="unified-library-row">${mark}<div class="unified-library-title">${content}</div>${action}</div>
   ${details}
  </article>`;
 }
 function skillMarkup(head,setup){
  const chosen=list(setup.skills).find(row=>row.id===head.id);
  const version=chosen?.version??head.version,skill=versions.get(head.id+':'+version)||head;
  const issues=skillIssues(skill,setup),expanded=inspecting===head.id,id=esc(head.id),name=esc(head.name);
  const saved=list(selection?.setup?.skills).find(row=>row.id===head.id);
  const pending=saved?.version!==chosen?.version;
  const resolved=list(selection?.manifest?.skills).find(row=>row.id===head.id&&row.version===version);
  if(chosen&&!pending&&resolved?.ready===false&&!issues.length)issues.push(tr('plugins.checkRequired'));
  const inherited=target!=='workspace'&&mode!=='custom';
  let state=chosen?tr('agent.enabled'):tr('prefs.off');
  if(pending)state=chosen?tr('agent.mdStatusPending'):tr('plugins.pendingOff');
  if(chosen&&issues.length)state=tr('plugins.needsSetup');
  if(!ready)state=tr('plugins.unknown');
  const row=`<div class="method-row">
   <button type="button" data-inspect-skill="${id}" aria-label="${tr('plugins.detailsFor',{name})}" aria-expanded="${expanded}">
    ${skillSymbol(head.name)}<span><strong>${name}</strong>${icon('right',14)}
    ${skill.description?`<span class="method-description">${esc(skill.description)}</span>`:''}</span>
   </button>
   <label class="method-switch"><span id="skill-state-${id}">${state}</span><input type="checkbox" aria-describedby="skill-state-${id}" aria-label="${name}" data-skill="${id}" ${chosen?'checked':''} ${inherited?'disabled':''}></label>
  </div>`;
  const options=[...new Set([version,head.version])].sort((a,b)=>a-b);
  const details=`<div class="unified-library-body" ${expanded?'':'hidden'}>
   <div class="unified-library-detail-controls">
    <label class="unified-version">${tr('ios.helpVersion')}<select data-skill-version="${id}" ${inherited?'disabled':''} aria-label="${tr('plugins.skillVersionFor',{name})}">${options.map(value=>`<option value="${value}" ${value===version?'selected':''}>${value===head.version?esc(tr('plugins.latestOption',{version:value})):value}</option>`).join('')}</select></label>
    <button type="button" data-edit-skill="${id}">${tr('plugins.editLatest')}</button>
   </div>
   ${expanded?`
    ${issues.length?`<ul class="unified-warning">${issues.map(issue=>`<li>${esc(issue)}</li>`).join('')}</ul>`:''}
    <pre>${esc(skill.instructions)}</pre>
    ${list(skill.resources).map(resource=>`<button type="button" data-preview-resource="${id}" data-version="${version}" data-path="${esc(resource.path)}">${esc(resource.path)}</button>`).join('')}
    ${preview?.id===head.id?`<pre>${esc(preview.text)}</pre>${preview.more?`<p class="unified-meta">${tr('plugins.boundedPreview')}</p>`:''}`:''}
   `:''}
  </div>`;
  return `<article class="method-item">${row}${details}</article>`;
 }
 function reviewMarkup(changes){
  const affected=target==='workspace'
   ?list(library.agents).filter(agent=>agent.mode==='workspace')
   :list(library.agents).filter(agent=>agent.id===target);
  const usesMac=list(chosenSetup().connections).some(connection=>connection.allowHostLocal);
  return `<section class="unified-review" aria-label="${tr('plugins.affectedAgents')}">
   ${changes.length?`<ul class="method-changes">${changes.map(text=>`<li>${text}</li>`).join('')}</ul>`:''}
   ${affected.length?`<ul><li class="unified-review-applies">${tr('plugins.appliesTo')}</li>${affected.map(agent=>`<li>${esc(agent.name)}${agent.location==='mac'?' · Mac':''}</li>`).join('')}</ul>`:`<p>${tr('plugins.noInherit')}</p>`}
   <p class="unified-meta">${tr(usesMac?'plugins.reviewNoteMac':'plugins.reviewNote')}</p>
  </section>`;
 }
 function linksMarkup(setup){
  const selected=list(setup.links);
  const available=list(library.links).filter(link=>!selected.some(row=>row.id===link.id));
  const cards=[...selected,...available].map((link,index)=>{
   const included=index<selected.length,id=esc(link.id),name=esc(link.label);
   const host=linkHost(link);
   const mark=`<span class="unified-app-mark" aria-hidden="true">${icon('link',20)}</span>`;
   const content=`<a href="${esc(link.url)}" title="${esc(link.url)}" target="_blank" rel="noopener noreferrer">${name}</a>
    ${host?`<p>${esc(host)}</p>`:''}`;
   const action=included
    ?`<button type="button" data-remove-link="${id}" aria-label="${tr('plugins.removeFromSetup',{name})}">${tr('capture.remove')}</button>`
    :`<button type="button" data-select-link="${id}" aria-label="${tr('plugins.useInSetup',{name})}">${tr('ios.appsUse')}</button>`;
   return libraryCard(mark,content,action);
  });
  return cards.length?`<div class="unified-library-grid">${cards.join('')}</div>`:`<p class="unified-empty">${tr('plugins.noLinks')}</p>`;
 }
 function referenceForm(){
  return disclosure('add-reference',tr('plugins.addReference'),`<div class="unified-fields">
   <label>${tr('plugins.label')}<input id="unified-reference-label" name="linkLabel" maxlength="160" value="${esc(referenceDraft.label)}"></label>
   <label>${tr('plugins.httpsUrl')}<input id="unified-reference-url" name="linkURL" type="url" placeholder="https://example.com" value="${esc(referenceDraft.url)}"></label>
   <button type="button" data-add-link>${tr('plugins.addToSetup')}</button>
  </div>`);
 }
 function disclosure(key,label,body,className=''){
  return `<details class="unified-disclosure ${className}" data-plugin-disclosure="${key}" ${expandedSections.has(key)?'open':''}>
   <summary data-plugin-summary="${key}">${icon(key==='skill-create'?'plus':'right',14)} ${label}</summary><div class="unified-disclosure-content">${body}</div>
  </details>`;
 }
 function setDisclosure(key,open){
  if(open)expandedSections.add(key);
  else expandedSections.delete(key);
  const section=dialog.querySelector(`[data-plugin-disclosure="${key}"]`);
  if(section)section.open=open;
 }
 const linkReason=value=>value==='runner_unavailable'?tr('plugins.reasonRunner'):value==='not_included'?tr('plugins.reasonNotIncluded'):tr('plugins.reasonMissing');
 const linkHost=preview=>{try{return new URL(preview?.url||'').host||'';}catch{return preview?.host||'';}};
 function linkImportMarkup(){
  const preview=linkImport;
  if(!preview)return '';
  if(preview.kind==='reference')return `<div class="unified-link-result"><p class="unified-meta">${tr('plugins.referenceExplain')}</p><label>${tr('plugins.referenceLabel')}<input id="link-import-label" maxlength="160" value="${esc(linkImportLabel)}"></label><p class="unified-meta">${esc(preview.url)}</p><button type="button" id="link-import-save-reference" ${busy?'disabled':''}>${tr('plugins.saveAsReference')}</button></div>`;
  if(preview.kind==='skill'){const source=preview.source||{};
   return `<div class="unified-link-result"><p><strong>${esc(preview.name||'Skill')}</strong></p><p>${esc(preview.description||'')}</p><p class="unified-meta">${esc(tr('plugins.repository',{value:source.repository||''}))}</p><p class="unified-meta">${esc(tr('plugins.commit',{value:source.commit||''}))}</p><p class="unified-meta">${esc(tr('plugins.contentHash',{value:source.content_hash||''}))}</p><p class="unified-meta">${esc(tr('plugins.sourceFile',{value:(source.path||'')+' · '+(source.url||'')}))}</p>${list(preview.missing).length?`<p class="unified-warning">${tr('plugins.missingFilesIntro')}</p><ul class="unified-warning">${list(preview.missing).map(item=>`<li>${esc(item.path)} ${esc(linkReason(item.reason))}</li>`).join('')}</ul>`:''}${list(preview.issues).length?`<p class="unified-warning">${tr('plugins.readBeforeImport')}</p><ul class="unified-warning">${list(preview.issues).map(issue=>`<li>${esc(issue)}</li>`).join('')}</ul>`:''}<pre>${esc(preview.text||'')}</pre><button type="button" id="link-import-save-skill" ${busy?'disabled':''}>${tr('plugins.importSkill')}</button></div>`;}
  if(preview.kind==='mcp'){const tools=list(preview.tools);
   return `<div class="unified-link-result"><p class="unified-meta">${esc(tr(tools.length===1?'plugins.exposesOneTool':'plugins.exposesTools',{count:tools.length}))}</p><ul class="unified-link-tools">${tools.map(tool=>`<li><strong>${esc(tool.name)}</strong>${tool.description?' · '+esc(tool.description):''}</li>`).join('')}</ul><label>${tr('plugins.connectionName')}<input id="link-import-connection-name" maxlength="100" value="${esc(linkImportName)}"></label><button type="button" id="link-import-save-connection" ${busy?'disabled':''}>${tr('plugins.saveConnection')}</button></div>`;}
  return '';
 }
 function linkImportSection(){
  return `<section class="unified-link-import" aria-label="${tr('plugins.addFromLink')}"><label>${tr('plugins.httpsUrl')}<input id="link-import-url" type="url" inputmode="url" spellcheck="false" autocomplete="off" placeholder="https://…" value="${esc(linkImportUrl)}" ${busy||!ready?'disabled':''}></label><button type="button" id="link-import-preview" ${busy||!ready?'disabled':''}>${tr('ios.recPreview')}</button>${linkImportMarkup()}</section>`;
 }
 function dependenciesMarkup(){
  const choices=[];
  for(const connection of list(library.connections)){choices.push({value:connection.id,label:connection.name});for(const tool of list(connection.tools))choices.push({value:{connectionId:connection.id,tool:tool.name},label:connection.name+' · '+toolLabel(tool)});}
  for(const value of editor.requires)if(!choices.some(choice=>JSON.stringify(choice.value)===JSON.stringify(value)))choices.push({value,label:tr('plugins.unavailableDependency',{value:JSON.stringify(value)})});
  return `<details><summary>${tr('plugins.requiredConnections')}</summary>${choices.map(choice=>`<label><input type="checkbox" data-dependency="${esc(JSON.stringify(choice.value))}" ${editor.requires.some(value=>JSON.stringify(value)===JSON.stringify(choice.value))?'checked':''}>${esc(choice.label)}</label>`).join('')}</details>`;
 }
 function projects(){return localProject?[localProject,...skillProjects]:skillProjects;}
 function projectMarkup(){
  const saved=list(library?.skills);
  return projects().map(({project,skills},index)=>{const local=localProject&&index===0;return `
   <section class="skill-project">
    <h3>${local?esc(tr('plugins.localFile',{project})):tr('plugins.explore')}</h3><div class="method-grid">
    ${skills.map((item,row)=>{
     const key=index+'-'+row;
     const matches=saved.filter(skill=>skill.name.toLowerCase()===item.name.toLowerCase());
     const added=matches.some(skill=>skill.description===item.description&&skill.instructions===item.instructions&&!skill.requires?.length&&!skill.resources?.length);
     if(added&&!local)return '';
     const disabled=busy||!ready?'disabled':'';
     const name=esc(item.name);
     const content=skillSymbol(item.name)+`<span><strong>${name}</strong><span class="method-description">${esc(item.description)}</span>
      ${matches.length&&!added?`<small>${tr('plugins.sameNameCopy')}</small>`:''}</span>`;
     return `<div class="skill-suggestion">
      ${added?`<div class="skill-summary">${content}</div><small class="skill-added">${tr('plugins.inLibrary')}</small>`:
       `<button type="button" class="skill-summary" data-skill-template="${key}" aria-label="${tr('plugins.reviewName',{name})}" ${disabled}>${content}</button>
       ${local?item.source?`<a href="${esc(item.source)}" target="_blank" rel="noopener noreferrer">${tr('plugins.sourceArrow')}</a>`:'':
        `<button type="button" data-download-skill="${key}" aria-label="${tr('plugins.downloadNamed',{name})}" title="${tr('plugins.downloadToInstalled')}" ${disabled}>${icon('download',18)}</button>`}`}
     </div>`;
    }).join('')}
   </div></section>`}).join('');
 }
 async function loadProject(file){
  if(!file||busy)return;
  const stamp=generation;
  try{
   if(file.size>262144)throw Error(tr('plugins.projectTooLarge'));
   const project=parseSkillProject(JSON.parse(await file.text()));
   if(stamp!==generation||!current())return;
   if(privateContent([project.project,...project.skills.flatMap(item=>[item.name,item.description,item.instructions])].join('\n')))throw Error(tr('plugins.projectPrivate'));
   remember();methodQuery='';localProject=project;notice=tr('plugins.projectPreviewNotice');render();
  }catch(error){
   if(stamp===generation&&current())status(error instanceof SyntaxError?tr('plugins.projectInvalidJson'):error.message);
  }
 }
 function showSkillReview(button,item){
  if(busy||!ready||!current())return;
  const review=document.createElement('dialog');
  review.className='skill-reader';
  review.setAttribute('aria-label',item.name);
  const example=skillExamples.get(item.name);
  const source=item.source?new URL(item.source).pathname.split('/').slice(1,3).join('/'):'';
  const duplicate=library.skills.some(skill=>skill.name.toLowerCase()===item.name.toLowerCase());
  review.innerHTML=`<header>${skillSymbol(item.name)}<div><h2>${esc(item.name)}</h2><p>${esc(item.description)}</p></div>
    <button type="button" aria-label="${tr('plugins.closeReview')}" data-dismiss>${icon('close',16)}</button></header>
   <article tabindex="0">
    ${example?`<div class="skill-example"><h3>${tr('plugins.exampleInput')}</h3><p>${esc(example[0])}</p>
     <div><h3>${tr('plugins.sampleOutput')}</h3><p>${esc(example[1])}</p></div></div>`:''}
    <details ${example?'':'open'}><summary>${tr('plugins.fullInstructions')}</summary><p>${esc(item.instructions)}</p></details>
    ${source?`<div class="skill-credit">${tr('plugins.inspiredBy')} <a href="${esc(item.source)}" target="_blank" rel="noopener noreferrer">${esc(source)} ↗</a></div>`:''}
   </article>
   <footer><small>${duplicate?tr('plugins.savesSeparateCopy'):''}${tr('plugins.offUntilEnabled')}</small>
    <button type="button" data-customize>${tr('share.customize')}</button>
    <button type="button" data-install>${icon('download',16)} ${tr('plugins.download')}</button></footer>`;
  const close=()=>{review.close();review.remove();button.focus({preventScroll:true});};
  review.onkeydown=event=>{if(event.key==='Escape')event.stopPropagation();};
  review.onclick=event=>{
   if(event.target!==review)return;
   const rect=review.getBoundingClientRect();
   if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)close();
  };
  review.oncancel=event=>{event.preventDefault();close();};
  review.querySelector('[data-dismiss]').onclick=close;
  review.querySelector('[data-customize]').onclick=()=>{close();reviewTemplate(button);};
  review.querySelector('[data-install]').onclick=()=>{close();void downloadSkill(button.parentElement.querySelector('[data-download-skill]'),item);};
  dialog.append(review);
  review.showModal();
 }
 async function downloadSkill(button,item){
  if(busy||!ready||!current()||!button?.isConnected)return;
  const active=dialog;
  const {name,description,instructions}=item;
  if(!downloadKeys.has(item))downloadKeys.set(item,crypto.randomUUID());
  busy=true;
  const actions=dialog.querySelectorAll('[data-download-skill],[data-skill-template]');
  for(const action of actions)action.disabled=true;
  button.setAttribute('aria-busy','true');
  let saved;
  try{
   const {skill}=await call('/skills',{method:'POST',idempotencyKey:downloadKeys.get(item),
    body:{name,description,instructions,requires:[],resources:[]}});
   if(!skill?.id||skill.name!==name||skill.instructions!==instructions)throw Error(tr('plugins.downloadUnverified'));
   remember();
   downloadKeys.delete(item);
   if(!library.skills.some(row=>row.id===skill.id))library.skills.push(skill);
   saved=skill;
   notice=tr('plugins.installedNotice',{name});
  }catch(error){
   if(dialog===active&&current()){
    const message=document.createElement('small');
    message.setAttribute('role','alert');
    message.textContent=error.message||tr('plugins.downloadFailed');
    button.parentElement.querySelector('[role=alert]')?.remove();
    button.parentElement.append(message);
   }
  }finally{
   if(dialog===active&&current()){
    busy=false;
    for(const action of actions)action.disabled=false;
    button.removeAttribute('aria-busy');
    if(saved){
     render();
     const installed=dialog.querySelector('[data-inspect-skill="'+CSS.escape(saved.id)+'"]');
     installed?.focus({preventScroll:true});
     installed?.scrollIntoView({block:'nearest'});
    }
   }
  }
 }
 function reviewTemplate(button,replace=false){
  if(busy||!ready)return;
  remember();
  const [index,row]=button.dataset.skillTemplate.split('-').map(Number);
  const {name,description,instructions}=projects()[index].skills[row];
  if(!replace&&(editor.id||editor.name||editor.description||editor.instructions||editor.requires.length||editor.resources.length)){
   dialog.querySelector('.skill-replace')?.remove();
   const prompt=document.createElement('div');
   prompt.className='skill-replace';
   prompt.innerHTML=tr('plugins.replaceDraftPrompt')+' <button type="button">'+tr('plugins.keepDraft')+'</button> <button type="button">'+tr('plugins.replaceDraft')+'</button>';
   button.parentElement.append(prompt);
   const [keep,accept]=prompt.querySelectorAll('button');
   keep.onclick=()=>{prompt.remove();button.focus();};
   accept.onclick=()=>reviewTemplate(button,true);
   keep.focus();
   return;
  }
  editor={...newEditor(),name,description,instructions};
  setDisclosure('skill-create',true);setDisclosure('skill-extras',false);
  notice=tr('plugins.reviewDraftNotice');render();
  dialog.querySelector('#unified-skill-create textarea').focus();
 }
 function skillForm(){
  const extras=disclosure('skill-extras',tr('plugins.packageDependencies'),`
   <label>${tr('plugins.packageFiles')}<input name="files" type="file" multiple webkitdirectory></label>
   <p class="unified-meta">${tr('plugins.packageFilesHint')}</p>
   ${dependenciesMarkup()}
   ${editor.resources.map((resource,index)=>`<details><summary>${esc(resource.path)} · ${bytes(resource.text)} bytes</summary>
    <label>${tr('plugins.resourceText')}<textarea aria-label="${tr('plugins.resourceText')}" data-resource-text="${index}" rows="4">${esc(resource.text)}</textarea></label>
    <button type="button" data-remove-resource="${index}">${tr('plugins.removeResource')}</button>
   </details>`).join('')}
   <label>${tr('plugins.newResourcePath')}<input name="resourcePath" placeholder="references/guide.txt"></label>
   <label>${tr('plugins.newResourceText')}<textarea name="resourceText" rows="3"></textarea></label>
   <button type="button" data-add-resource>${tr('plugins.addTextResource')}</button>
  `);
  return disclosure('skill-create',editor.id?esc(tr('plugins.editNamed',{name:editor.name})):tr('plugins.addSharedSkill'),`
   <form id="unified-skill-create">
    <label>${tr('agent.name')}<input name="name" value="${esc(editor.name)}" required maxlength="120"></label>
    <label>${tr('ios.capabilityDescription')}<input name="description" value="${esc(editor.description)}" maxlength="1000"></label>
    <label>${tr('agent.instructions')}<textarea name="instructions" aria-label="${tr('agent.instructions')}" rows="5">${esc(editor.instructions)}</textarea></label>
    ${extras}
    <label><input type="checkbox" name="reviewPackage" required>${tr('plugins.reviewPackageConfirm')}</label>
    <button type="submit" ${busy?'disabled':''}>${editor.id?tr('plugins.saveNewSkillVersion'):tr('plugins.saveSkill')}</button>
    ${editor.id?`<button type="button" data-new-skill>${tr('plugins.newSkill')}</button>`:''}
   </form>`);
 }
 const activeFor=preset=>accountConnections.filter(connection=>connection.preset_id===preset.id&&connection.status!=='disconnected');
 async function readDirectory(showEarly=false){
  const activeDialog=dialog,attempt=++directoryRead;
  try{
   const [catalog,account]=await Promise.all([call('/connection-catalog').then(result=>{
    if(showEarly&&attempt===directoryRead&&dialog===activeDialog&&current()&&!library&&Array.isArray(result.presets)){
     previewApps=result.presets;
     if(tab==='apps')render();
    }
    return result;
   }),call('/connections')]);
   if(attempt!==directoryRead||dialog!==activeDialog||!current())return;
   if(!Array.isArray(catalog.presets)||!Array.isArray(account.connections))throw Error(tr('plugins.invalidDirectory'));
   directory=catalog.presets;accountConnections=account.connections;directoryError='';
   queueAuthorizationCheck(true);
   if(root){
    // Whitelist display fields. Never retain account connections, tools or setup.
    pluginPreview.entries=directory.map(({id,name,mark,icon,description,category,flow,available})=>
     ({id,name,mark,icon,description,category,flow,available}));
    pluginPreview.owner=owner;
   }
  }catch(error){
   if(attempt!==directoryRead||dialog!==activeDialog||!current())return;
   directoryError=error.status===404?tr('plugins.directoryUnsupported'):tr('plugins.directoryFailed');
  }
 }
 async function loadDirectory(){
  const activeDialog=dialog;
  busy=true;render();
  await readDirectory();
  if(dialog===activeDialog&&current()){busy=false;render();}
 }
 function appDirectory(){
  if(!directory)return `<p>${esc(directoryError||tr('ios.appsLoading'))}</p>${directoryError?connectionForm():''}`;
  const preset=directory.find(item=>item.id===appDetail);
  if(preset)return pluginDetailsMarkup({preset,accounts:activeFor(preset),busy,pending:pendingAuthorization});
  return `<div class="unified-plugin-catalog">${directoryError?`<p>${esc(directoryError)}</p>`:''}${pluginCatalogMarkup({directory,connections:accountConnections,query:appQuery,filter:appFilter,busy,advancedOpen})}</div>`;
 }
 function openApp(id){
  if(busy)return;
  appDetail=id;reviewedApp=false;render();
  dialog.querySelector('#plugin-detail-name')?.focus({preventScroll:true});
 }
 function closeApp(){
  const id=appDetail;
  appDetail=null;reviewedApp=false;render();
  dialog.querySelector(`[data-catalog-app="${CSS.escape(id)}"] [data-app-detail]`)?.focus({preventScroll:true});
 }
 async function createPreset(event){
  event.preventDefault();
  const form=event.currentTarget,preset=directory?.find(item=>item.id===form.dataset.createPreset);
  if(busy||!preset?.available||startingApps.has(preset.id))return;
  const credential=form.elements.token,token=credential?.value;
  if(credential)credential.value='';
  const sameBrowserOrigin=new URL(getServiceOrigin()).origin===location.origin;
  const popup=preset.flow==='browser'&&sameBrowserOrigin?window.open('about:blank','_blank'):null;
  if(popup)popup.opener=null;
  const activeDialog=dialog;
  const attempt=crypto.randomUUID();
  startingApps.set(preset.id,attempt);
  remember();appDetail=preset.id;notice=tr('plugins.startingNamed',{name:preset.name});render();
  try{
   const result=await call('/connections',{method:'POST',idempotencyKey:attempt,body:{preset_id:preset.id,...(credential?{auth:{type:'bearer',token}}:{})}});
   if(result.authorization_url){
    const url=trackAuthorization(result);
    if(popup&&!popup.closed)popup.location.replace(url);
    else if(openExternal)openExternal(url);
   }else popup?.close();
   const revision=++catalogRevision;
   const [,snapshot]=await Promise.all([readDirectory(),call('/capability-library')]);
   if(catalogRevision!==revision||dialog!==activeDialog||!current())return;
   library=snapshot.library;
   const connectedAccount=accountConnections.find(item=>item.id===result.connection?.id)??result.connection;
   const state=connectedAccount?.status;
   if(state==='connected'&&pendingAuthorization?.id===result.connection?.id){clearAuthorization();queueAuthorizationCheck();}
   if(appDetail===preset.id||!appDetail)notice=pendingAuthorization?.id===result.connection?.id&&result.authorization_url?tr('plugins.pendingProviderSignIn'):state==='connected'?connectionNotice(connectedAccount):connectedAccount?.error||tr('plugins.connectionSavedCheck');
  }catch(error){popup?.close();if(dialog===activeDialog&&current())notice=error.message;}
  finally{
   if(startingApps.get(preset.id)===attempt){
    startingApps.delete(preset.id);
    if(dialog===activeDialog&&current()){remember();render();}
   }
  }
 }
 function connectionNotice(account){
  const access=accessCaption(account);
  return access?tr('plugins.connectionVerifiedAccess',{access}):tr('plugins.connectionVerifiedReview');
 }
 async function reviewAppTools(id){
  if(busy||!library.connections.some(connection=>connection.id===id))return;
  remember();reviewedApp=!!appDetail;tab='connections';expandedConnections.add(id);
  // A new preset may already have granted the main Agent access. Fetch
  // that selection instead of showing an empty workspace or a stale draft.
  if(target==='workspace'&&root&&!drafts.has(target)&&list(library.agents).some(a=>a.id==='tormie'))target='tormie';
  if(target==='tormie'&&!drafts.has(target)){
   await loadTarget();
   if(!current()||!ready)return;
  }else render();
  const connection=dialog.querySelector(`[data-connection="${CSS.escape(id)}"]`);
  const history=connection?.closest('[data-connection-history]');
  if(history)history.open=true;
  connection?.scrollIntoView({block:'start'});connection?.querySelector('summary')?.focus({preventScroll:true});
 }
 function trackAuthorization(result){
  const url=authorizeURL(result.authorization_url);
  if(typeof result.connection?.id!=='string')throw Error(tr('plugins.authorizationHandoffUnverified'));
  pendingAuthorization={id:result.connection.id,url};
  queueAuthorizationCheck(true);
  return url;
 }
 function clearAuthorization(){
  pendingAuthorization=null;clearTimeout(authorizationTimer);
 }
 // Pending grants belong to the account, not to the most recent popup.
 // Reopening Plugins resumes observation without persisting sign-in URLs.
 function waitingForAuthorization(item){
  return item.retrying===true||item.status==='connecting'||(item.status==='authorization_required'&&!item.error);
 }
 function queueAuthorizationCheck(reset=false){
  clearTimeout(authorizationTimer);
  if(reset)authorizationDelay=1200;
  if(document.hidden||!pendingAuthorization&&!accountConnections.some(waitingForAuthorization))return;
  authorizationTimer=setTimeout(()=>void checkAuthorization(),authorizationDelay);
  authorizationDelay=Math.min(12000,Math.round(authorizationDelay*1.45));
 }
 async function checkAuthorization(manual=false){
  if(!current()||authorizationCheck||document.hidden)return;
  const waiting=accountConnections.filter(waitingForAuthorization).map(item=>item.id);
  if(!pendingAuthorization&&!waiting.length)return;
  if(busy){queueAuthorizationCheck();return;}
  const attempt=pendingAuthorization,activeDialog=dialog,snapshot=accountConnections;
  const ticket=authorizationCheck={};
  const valid=()=>authorizationCheck===ticket&&dialog===activeDialog&&current()&&
   !busy&&pendingAuthorization===attempt&&accountConnections===snapshot;
  if(manual)status(tr('ios.appsCheckingConnection'));
  try{
   const result=await call('/connections');
   if(!valid())return;
   if(!Array.isArray(result.connections))throw Error(tr('plugins.connectionNotConfirmed'));
   const byId=new Map(result.connections.map(item=>[item.id,item]));
   if(attempt&&!waiting.includes(attempt.id))waiting.push(attempt.id);
   const finished=waiting.filter(id=>!byId.has(id)||!waitingForAuthorization(byId.get(id)));
   if(!finished.length){
    if(manual)status(tr('plugins.authorizationStillPending'));
    return;
   }
   const catalog=await call('/capability-library');
   if(!valid()||!catalog.library?.connections)return;
   if(finished.some(id=>byId.get(id)?.status==='connected'&&
    !catalog.library.connections.some(item=>item.id===id&&item.status==='connected')))return;
   remember();
   library=catalog.library;accountConnections=result.connections;
   if(attempt&&finished.includes(attempt.id))clearAuthorization();
   const connection=byId.get(finished.includes(attempt?.id)?attempt.id:finished[0]);
   if(!connection||connection.status==='disconnected')status(tr('plugins.connectionInactive'));
   else if(connection.status==='connected')status(connection.error||connectionNotice(connection));
   else status(connection.error||tr('plugins.connectionAttention'));
   render();
  }catch(error){
   if(valid())status(manual?error.message:tr('plugins.waitingService'));
  }finally{
   if(authorizationCheck===ticket){
    authorizationCheck=null;
    if(dialog===activeDialog&&current())queueAuthorizationCheck();
   }
  }
 }
 function onBrowserFocus(){if(!document.hidden){authorizationDelay=1200;void checkAuthorization();}}
 window.addEventListener('focus',onBrowserFocus);
 document.addEventListener('visibilitychange',onBrowserFocus);
 function connectionForm(){
  return disclosure('connection-create',tr('plugins.addRemoteMcp'),`
   <form id="unified-connection-create">
    <label>${tr('agent.serviceName')}<input name="name" required maxlength="100"></label>
    <label>${tr('plugins.httpsEndpoint')}<input name="url" type="url" required></label>
    <label>${tr('ios.appsAuthentication')}<select name="auth" aria-label="${tr('ios.appsAuthentication')}">
     <option value="none">${tr('ios.appsAuthNone')}</option><option value="bearer">${tr('ios.appsBearerToken')}</option><option value="oauth">${tr('agent.authorizeInBrowser')}</option>
    </select></label>
    <label data-connection-token hidden>${tr('agent.accessToken')}<input name="token" type="password" autocomplete="off"></label>
    <button type="submit" ${busy?'disabled':''}>${tr('agent.connectService')}</button>
   </form>`);
 }
 function render(){
  if(!dialog||!current())return;
  for(const section of dialog.querySelectorAll('[data-plugin-disclosure]')){
   if(section.open)expandedSections.add(section.dataset.pluginDisclosure);
   else expandedSections.delete(section.dataset.pluginDisclosure);
  }
  const active=document.activeElement;
  const searchSelection=active?.matches('[data-app-query],[data-method-search]')?[active.selectionStart,active.selectionEnd]:null;
  let focusSelector=null;
  if(active===dialog)focusSelector='[data-close]';
  else if(dialog.contains(active)){
   const attribute=['data-close','data-tab','data-method-search','data-app-query','data-app-filter','data-refresh','data-import-toggle','data-app-detail','data-check-authorization','data-plugin-summary','data-inspect-skill',...setupControlAttributes].find(name=>active.hasAttribute(name));
   if(active.id)focusSelector='#'+CSS.escape(active.id);
   else if(attribute)focusSelector=`[${attribute}="${CSS.escape(active.getAttribute(attribute))}"]`;
  }
  const connectionId=active?.closest('[data-connection]')?.dataset.connection;
  const importOpen=dialog.querySelector('[data-add-from-link]')?.open;
  const advanced=dialog.querySelector('[data-catalog-advanced]');
  if(advanced)advancedOpen=advanced.open;
  const detailPreset=appDetail&&directory?.find(item=>item.id===appDetail);
  const authorization=pendingAuthorization&&(tab!=='apps'||!detailPreset||!activeFor(detailPreset).some(item=>item.id===pendingAuthorization.id&&item.status==='authorization_required'))
   ?`<div class="unified-plugin-account-actions unified-auth-inline">${authorizationActions(pendingAuthorization)}</div>`:'';
  const backToApp=tab==='connections'&&reviewedApp&&detailPreset?`<button class="unified-back-to-app" type="button" data-back-to-app>${icon('left',16)} ${esc(tr('plugins.backTo',{name:detailPreset.name}))}</button>`:'';
  const addFromLink=library&&(tab==='apps'||tab==='connections')?`<details class="unified-import-menu" data-add-from-link ${importOpen?'open':''}><summary data-import-toggle>${icon('plus',16)} ${tr('plugins.addFromLink')}</summary>${linkImportSection()}</details>`:'';
  const heading=`<header class="unified-page-header"><${root?'h1':'h2'} tabindex="-1">${tr('nav.plugins')}</${root?'h1':'h2'}>
   <div class="unified-page-actions">${root&&!library&&busy?`<span class="unified-meta" role="progressbar" aria-label="${tr('plugins.checkingSetupAria')}">${tr('ios.capabilityCheckingSetup')}</span>`:''}${addFromLink}${root?'':`<button type="button" data-close aria-label="${tr('plugins.closeSettings')}">${tr('settings.close')}</button>`}</div>
  </header>`;
  const historyOpen=dialog.querySelector('[data-connection-history]')?.open
   ??list(library?.connections).some(connection=>connection.status==='disconnected'&&expandedConnections.has(connection.id));
  dialog.innerHTML=`${heading}<p role="status" aria-live="polite">${esc(notice)}</p>${authorization}${backToApp}
   ${conflict?`<button type="button" data-review-latest>${tr('plugins.reviewLatest')}</button>`:''}
   ${library?setupMarkup(historyOpen):initialMarkup()}`;
  // A slow provider only disables its own add button. Keep other apps usable.
  for(const form of dialog.querySelectorAll('[data-create-preset]')){
   if(startingApps.has(form.dataset.createPreset)){
    const button=form.querySelector('button[type="submit"]');
    if(button){button.disabled=true;button.textContent=tr('capture.connecting');}
   }
  }
  dialog.querySelector('[data-close]')?.addEventListener('click',()=>dialog.close());
  dialog.querySelector('[data-retry-setup]')?.addEventListener('click',()=>void load());
  if(library){if(tab!=='apps')dialog.querySelector('#unified-target').value=target;bind();}
  else if(root){
   bindSearch();
   for(const button of dialog.querySelectorAll('[data-tab]'))button.onclick=()=>{tab=button.dataset.tab;render();};
  }
  if(focusSelector){
   const scope=connectionId?dialog.querySelector(`[data-connection="${CSS.escape(connectionId)}"]`):dialog;
   const restored=scope?.querySelector(focusSelector);
   restored?.focus({preventScroll:true});
   if(restored&&searchSelection)restored.setSelectionRange(...searchSelection);
  }
 }
 function navigation(){
  const tabs=[['apps','plugins.connectApps'],['connections','agent.connections'],['skills','ios.spaceSkills'],['links','ios.capabilityReferenceLinks']];
  return `<nav aria-label="${tr('plugins.capabilitySections')}">
   ${tabs.map(([value,label])=>`<button type="button" data-tab="${value}" aria-pressed="${tab===value}" aria-disabled="${busy&&!!library}">${tr(label)}</button>`).join('')}
   <button type="button" data-refresh aria-label="${tr('prefs.refresh')}" title="${tr('prefs.refresh')}" ${busy||!library?'disabled':''}>${icon('refresh',17)}</button>
  </nav>`;
 }
 function initialMarkup(){
  if(!root)return busy?`<p>${tr('plugins.loadingSetup')}</p>`:`<button type="button" data-retry-setup>${tr('plugins.retrySetup')}</button>`;
  const apps=previewApps||pluginPreview.entries||starterDirectory;
  const content=tab==='apps'?`<div class="unified-plugin-catalog">${pluginCatalogMarkup({
   directory:apps,connections:[],query:appQuery,filter:'all',busy:true,advancedOpen,preview:true
  })}</div>`:tab==='skills'?projectMarkup():'';
  return navigation()+(busy?'':`<button type="button" data-retry-setup>${tr('plugins.retrySetup')}</button>`)+content;
 }
 function setupMarkup(historyOpen){
  // The app browser never edits access. Avoid mounting every tool and Skill on each search.
  if(tab==='apps')return navigation()+appDirectory();
  const setup=tab==='skills'&&!ready?empty():chosenSetup(),inherited=target!=='workspace'&&mode!=='custom';
  const scope=`<div class="unified-scope">
   <label>${tab==='skills'?tr('plugins.skillsFor'):tr('plugins.applyAccessTo')}<select id="unified-target" aria-label="${tr('plugins.configure')}" aria-disabled="${busy}">
    <option value="workspace">${tr('ios.capabilityWorkspaceDefaults')}</option>
    ${list(library.agents).map(agent=>`<option value="${esc(agent.id)}">${esc(agent.name)}${agent.location==='mac'?' · Mac':''}</option>`).join('')}
   </select></label>
   ${target!=='workspace'?disclosure('access-options',tr('plugins.accessOptions'),`
    <label>${tr('plugins.capabilitySetup')}<select id="unified-mode" aria-label="${tr('plugins.capabilitySetup')}" aria-disabled="${busy}">
     <option value="workspace" ${mode==='workspace'?'selected':''}>${tr('ios.capabilityModeWorkspace')}</option>
     <option value="custom" ${mode==='custom'?'selected':''}>${tr('plugins.modeCustomize')}</option>
     <option value="none" ${mode==='none'?'selected':''}>${tr('ios.capabilityModeNone')}</option>
    </select></label>`,'unified-access-options'):''}
   ${inherited?`<p class="unified-summary">${mode==='none'?tr('ios.capabilityModeNone'):tr('plugins.usesWorkspaceDefaults')}</p>`:''}
  </div>`;
  const changes=tab==='skills'&&ready?list(library.skills).flatMap(skill=>{
   const before=list(selection?.setup?.skills).find(row=>row.id===skill.id)?.version;
   const after=list(setup.skills).find(row=>row.id===skill.id)?.version;
   return before===after?[]:[after?esc(tr('plugins.enableVersion',{name:skill.name,version:after})):esc(tr('plugins.turnOffSkill',{name:skill.name}))];
  }):[];
  const changed=changes.length>0;
  const review=disclosure('review-access',changed?tr('plugins.reviewAccessSave'):tr('prefs.reviewAccess'),`
   <div class="unified-save-setup">${reviewMarkup(changes)}
    <div class="unified-save-controls">
     <label><input name="reviewed" type="checkbox" required ${busy||!ready?'disabled':''}>${tr('plugins.reviewAccessConfirm')}</label>
     <button type="submit" ${busy||!ready?'disabled':''}>${target==='workspace'?tr('plugins.saveWorkspaceSetup'):tr('plugins.applyToAgent')}</button>
    </div>
   </div>`,changed?'unified-review-access method-pending':'unified-review-access');
  return `${navigation()}${tab==='skills'?'<div class="method-browser"><div class="method-toolbar">':''}${scope}
   ${tab==='skills'&&target==='workspace'?`<p class="method-hint">${tr('plugins.inheritHint')}</p>`:''}
   ${tab==='skills'?`<div class="unified-secondary-actions skill-actions">${skillForm()}
    ${disclosure('skill-project',tr('plugins.fromProject'),`<label>${tr('plugins.projectJson')}<input type="file" accept=".json,application/json" data-project-file></label><p class="unified-meta">${tr('plugins.projectJsonHint')}</p>`)}</div></div>`:''}
   <form id="unified-access">
    <fieldset ${busy||inherited&&tab!=='skills'||!ready?'disabled':''}>
     <div ${tab!=='connections'?'hidden':''}>${connectionsMarkup(setup,historyOpen)}</div>
     <div class="skill-library" ${tab!=='skills'?'hidden':''}><div class="method-heading"><h3>${tr('plugins.installed')} <small>${list(library.skills).length}</small></h3>
     <div class="method-search">${icon('search',16)}<input type="search" data-method-search aria-label="${tr('plugins.searchSkills')}" placeholder="${tr('plugins.searchSkills')}" value="${esc(methodQuery)}"></div></div>${library.skills?.length?`<div class="unified-library-grid">${library.skills.map(skill=>skillMarkup(skill,setup)).join('')}</div>`:`<p class="unified-empty">${tr('plugins.skillsEmpty')}</p>`}</div>
     <div ${tab!=='links'?'hidden':''}>${referenceForm()}${linksMarkup(setup)}</div>
    </fieldset>
    ${review}
   </form>
   ${tab==='skills'?projectMarkup()+`<p class="method-empty" hidden>${tr('plugins.noMatchingSkills')}</p></div>`:''}
   ${tab==='skills'||tab==='links'?migrationMarkup(tab):''}
   ${tab==='connections'?`<div class="unified-secondary-actions">${disclosure('connection-advanced',tr('settings.advanced'),
    `<div class="unified-secondary-actions">${connectionForm()}${typeof manageLocal==='function'?`<button type="button" data-manage-local>${tr('plugins.localCapabilitiesMac')}</button>`:''}</div>`)}
   </div>`:''}`;
 }
 function bindSetupChoice(select,change){
  if(!select)return;
  if(!busy){select.onchange=change;return;}
  // Keep the selected value and its focus while the reviewed setup is loading.
  const value=select.value;
  select.onchange=()=>{select.value=value;};
  select.onpointerdown=event=>event.preventDefault();
  select.onkeydown=event=>{if(event.key!=='Tab'&&event.key!=='Escape')event.preventDefault();};
 }
 function bindSearch(){
  const query=dialog.querySelector('[data-app-query]');
  if(query)query.oninput=event=>{if(!event.isComposing){appQuery=query.value;render();}};
 }
 function bindReferences(){
  for(const name of ['label','url']){
   const field=dialog.querySelector('#unified-reference-'+name);
   field.oninput=event=>{referenceDraft[name]=event.target.value;};
   field.onkeydown=event=>{
    if(event.key!=='Enter'||event.isComposing)return;
    event.preventDefault();
    dialog.querySelector('[data-add-link]').click();
   };
  }
  dialog.querySelector('[data-add-link]').onclick=()=>{
   const label=referenceDraft.label.trim(),url=referenceDraft.url.trim();
   try{
    const parsed=new URL(url);
    if(parsed.protocol!=='https:'||parsed.username||parsed.password||!label||label.length>160)throw Error();
    remember();saveReviews.clear();draft.links.push({id:crypto.randomUUID(),label,url:parsed.href});
    referenceDraft={label:'',url:''};setDisclosure('add-reference',false);render();
   }catch{status(tr('plugins.referenceError'));}
  };
  for(const button of dialog.querySelectorAll('[data-select-link]'))button.onclick=()=>{remember();saveReviews.clear();draft.links.push(structuredClone(library.links.find(link=>link.id===button.dataset.selectLink)));render();};
 }
 function filterMethods(){
  const query=methodQuery.trim().toLowerCase();
  const rows=dialog.querySelectorAll('.method-item,.skill-suggestion');
  let count=0;
  for(const row of rows){
   const match=[...row.querySelectorAll('strong,.method-description,p')].some(el=>el.textContent.toLowerCase().includes(query));
   row.hidden=!match;
   if(match)count++;
  }
  for(const group of dialog.querySelectorAll('.skill-project'))group.hidden=!group.querySelector('.skill-suggestion:not([hidden])');
  const empty=dialog.querySelector('.method-empty');
  if(empty)empty.hidden=!query||count>0;
 }
 let methodQuery='';
 function bind(){
  const search=dialog.querySelector('[data-method-search]');
  if(search&&tab==='skills'){
   search.oninput=()=>{methodQuery=search.value;filterMethods();};
   filterMethods();
  }
  bindSetupChoice(dialog.querySelector('#unified-target'),event=>{remember();saveReviews.clear();target=event.target.value;setDisclosure('review-access',false);void loadTarget();});
  bindSetupChoice(dialog.querySelector('#unified-mode'),event=>{remember();saveReviews.clear();mode=event.target.value;if(mode==='custom'&&selection?.mode==='workspace')draft=structuredClone(inheritedSetup());render();});
  for(const button of dialog.querySelectorAll('[data-tab]'))button.onclick=()=>{
   if(busy||tab===button.dataset.tab)return;
   const fromDirectory=root&&tab==='apps'&&button.dataset.tab==='skills'&&target==='workspace'&&!drafts.has(target);
   remember();tab=button.dataset.tab;notice='';methodQuery='';
   setDisclosure('access-options',false);setDisclosure('review-access',false);
   const importer=dialog.querySelector('[data-add-from-link]');
   if(importer)importer.open=false;
   if(fromDirectory&&list(library.agents).some(agent=>agent.id==='tormie')){
    target='tormie';void loadTarget();return;
   }
   render();
   if(!directory&&(tab==='apps'||tab==='connections'&&!directoryError))void loadDirectory();
  };
  bindSearch();
  for(const button of dialog.querySelectorAll('[data-app-filter]'))button.onclick=()=>{appFilter=button.dataset.appFilter;render();};
  for(const button of dialog.querySelectorAll('[data-app-detail]'))button.onclick=()=>openApp(button.dataset.appDetail);
  dialog.querySelector('[data-app-back]')?.addEventListener('click',closeApp);
  dialog.querySelector('[data-back-to-app]')?.addEventListener('click',()=>{
   if(busy)return;
   remember();tab='apps';openApp(appDetail);
  });
  dialog.querySelector('[data-check-authorization]')?.addEventListener('click',()=>void checkAuthorization(true));
  if(openExternal)dialog.querySelector('[data-continue-authorization]')?.addEventListener('click',event=>{
   event.preventDefault();
   if(pendingAuthorization)openExternal(pendingAuthorization.url);
  });
  for(const button of dialog.querySelectorAll('[data-review-app-tools]'))button.onclick=()=>reviewAppTools(button.dataset.reviewAppTools);
  const importMenu=dialog.querySelector('[data-add-from-link]');
  dialog.onclick=importMenu?event=>{
   if(importMenu.open&&!event.target.closest('[data-add-from-link]'))importMenu.open=false;
  }:null;
  if(importMenu)importMenu.onkeydown=event=>{
   if(!importMenu.open||event.key!=='Escape'||event.isComposing)return;
   event.stopPropagation();event.preventDefault();
   importMenu.open=false;
   importMenu.querySelector('summary').focus();
  };
  for(const form of dialog.querySelectorAll('[data-create-preset]'))form.onsubmit=createPreset;
  dialog.querySelector('#unified-access')?.addEventListener('submit',save);
  for(const input of dialog.querySelectorAll('[data-skill],[data-tool],[data-auto],[data-skill-version],[data-host-local]'))input.onchange=()=>{
   remember();
   if(input.hasAttribute('data-skill-version'))preview=null;
   if(tab==='skills')setDisclosure('review-access',false);
   render();
  };
  dialog.querySelector('[data-manage-local]')?.addEventListener('click',()=>{remember();if(!root)dialog.close();manageLocal();});
  for(const button of dialog.querySelectorAll('[data-review-host]'))button.onclick=()=>{remember();const binding=draft.connections.find(row=>row.id===button.dataset.reviewHost),connection=library.connections.find(row=>row.id===button.dataset.reviewHost);saveReviews.clear();if(binding)Object.assign(binding,{catalogHash:connection.catalogHash,hostCatalogHash:connection.hostCatalogHash,hostCatalogRevision:connection.hostCatalogRevision});render();};
  const linkUrl=dialog.querySelector('#link-import-url');
  if(linkUrl)linkUrl.oninput=()=>{
   linkImportUrl=linkUrl.value;
   if(!linkImport)return;
   linkImport=null;
   dialog.querySelector('.unified-link-result')?.remove();
   status(tr('plugins.previewNewLink'));
  };
  const linkLabel=dialog.querySelector('#link-import-label');
  if(linkLabel)linkLabel.oninput=()=>{linkImportLabel=linkLabel.value;};
  const linkName=dialog.querySelector('#link-import-connection-name');
  if(linkName)linkName.oninput=()=>{linkImportName=linkName.value;};
  dialog.querySelector('#link-import-preview')?.addEventListener('click',()=>void previewLink());
  dialog.querySelector('#link-import-save-reference')?.addEventListener('click',()=>void saveReferenceLink());
  dialog.querySelector('#link-import-save-skill')?.addEventListener('click',()=>void importPreviewSkill());
  dialog.querySelector('#link-import-save-connection')?.addEventListener('click',()=>void savePreviewConnection());
  dialog.querySelector('[data-refresh]').onclick=()=>void refresh();
  dialog.querySelector('[data-review-latest]')?.addEventListener('click',()=>void refresh(true));
  if(tab!=='apps')bindReferences();
  for(const button of dialog.querySelectorAll('[data-review-migration]'))button.onclick=()=>void reviewMigration(button.dataset.kind,Number(button.dataset.reviewMigration));
  dialog.querySelector('[data-import-migration]')?.addEventListener('click',()=>void importMigration());
  for(const button of dialog.querySelectorAll('[data-remove-link]'))button.onclick=()=>{remember();saveReviews.clear();draft.links=draft.links.filter(row=>row.id!==button.dataset.removeLink);render();};
  for(const button of dialog.querySelectorAll('[data-review-schema]'))button.onclick=()=>{remember();const id=button.dataset.reviewSchema,name=button.dataset.name;saveReviews.clear();draft.connections.find(row=>row.id===id).schemaHashes[name]=library.connections.find(row=>row.id===id).tools.find(tool=>tool.name===name).schemaHash;render();};
  for(const button of dialog.querySelectorAll('[data-inspect-skill]'))button.onclick=()=>{remember();inspecting=inspecting===button.dataset.inspectSkill?null:button.dataset.inspectSkill;render();};
  for(const button of dialog.querySelectorAll('[data-edit-skill]'))button.onclick=()=>void editSkill(button.dataset.editSkill);
  for(const button of dialog.querySelectorAll('[data-preview-resource]'))button.onclick=()=>void previewResource(button.dataset);
  for(const button of dialog.querySelectorAll('[data-connect],[data-disconnect],[data-replace-token]'))button.onclick=()=>void changeConnection(button);
  const connectionEditor=dialog.querySelector('#unified-connection-create');
  if(connectionEditor){
   connectionEditor.onsubmit=createConnection;
   connectionEditor.elements.auth.onchange=event=>{
    const bearer=event.target.value==='bearer';
    connectionEditor.querySelector('[data-connection-token]').hidden=!bearer;
    if(!bearer)connectionEditor.elements.token.value='';
   };
  }
  dialog.querySelector('[data-project-file]')?.addEventListener('change',event=>void loadProject(event.target.files[0]));
  for(const button of dialog.querySelectorAll('[data-skill-template]')){
   const [index,row]=button.dataset.skillTemplate.split('-').map(Number);
   const item=projects()[index].skills[row];
   const download=button.parentElement.querySelector('[data-download-skill]');
   button.onclick=()=>download?showSkillReview(button,item):reviewTemplate(button);
   if(download)download.onclick=()=>void downloadSkill(download,item);
  }
  dialog.querySelector('#unified-skill-create')?.addEventListener('submit',saveSkill);
  dialog.querySelector('[name="files"]')?.addEventListener('change',event=>void importPackage([...event.target.files]));
  dialog.querySelector('[data-add-resource]')?.addEventListener('click',()=>{remember();const form=dialog.querySelector('#unified-skill-create'),path=form.elements.resourcePath.value.trim(),text=form.elements.resourceText.value;if(!safePath(path)||editor.resources.some(row=>row.path===path)||bytes(text)>65536){status(tr('plugins.resourcePathError'));return;}editor.resources.push({path,text});render();});
  for(const button of dialog.querySelectorAll('[data-remove-resource]'))button.onclick=()=>{remember();editor.resources.splice(Number(button.dataset.removeResource),1);render();};
  dialog.querySelector('[data-new-skill]')?.addEventListener('click',()=>{remember();editor=newEditor();render();});
 }
 function migrationMarkup(kind){
  const items=list(library.migration?.[kind]);if(!items.length)return '';
  return disclosure(kind+'-migration',kind==='skills'?tr('plugins.existingInstructions'):tr('plugins.existingReferences'),`${items.map((item,index)=>`<p>${esc(item.name||item.label)} · ${esc(item.status.replaceAll('_',' '))}${item.status==='review_required'&&item.eligible!==false?` <button type="button" data-review-migration="${index}" data-kind="${kind}">${tr('agent.mdReviewImport')}</button>`:''}${item.status==='invalid'?' · '+tr('plugins.cannotImportReference'):item.eligible===false?' · '+tr('plugins.editInstructionBeforeImport'):''}</p>`).join('')}${migrationReview?.kind===kind?`<div class="unified-review"><p>${esc(migrationReview.item.name||migrationReview.item.label)} · ${esc(tr('plugins.sourceVersion',{version:migrationReview.item.spaceVersion}))}</p><pre>${esc(migrationReview.text)}</pre>${list(migrationReview.item.resourceReferences).length?`<p class="unified-warning">${tr('plugins.migrationMissingFiles')}</p><ul>${migrationReview.item.resourceReferences.map(path=>`<li>${esc(path)}</li>`).join('')}</ul>`:''}<label><input type="checkbox" data-migration-reviewed>${tr('plugins.migrationReviewConfirm')}</label><button type="button" data-import-migration>${tr('plugins.importReviewedCopy')}</button></div>`:''}`);
 }
 async function reviewMigration(kind,index){
  if(busy)return;remember();const item=library.migration[kind][index];busy=true;render();
  try{let text=item.url;if(kind==='skills'){const result=await call('/agents/'+encodeURIComponent(item.agentId)+'/space');if(result.space?.version!==item.spaceVersion)throw Error(tr('plugins.sourceChanged'));const source=result.space.skills.find(skill=>skill.id===item.skillId);if(!source)throw Error(tr('plugins.instructionGone'));text=source.instructions;if(privateContent(text))throw Error(tr('plugins.instructionCredential'));}migrationReview={kind,item,text};notice=tr('plugins.reviewExactSource');}
  catch(error){notice=error.message;}finally{if(current()){busy=false;render();}}
 }
 async function importMigration(){
  if(busy||!migrationReview||!dialog.querySelector('[data-migration-reviewed]')?.checked)return;
  remember();busy=true;const {kind,item}=migrationReview;render();
  try{const body={agentId:item.agentId,spaceVersion:item.spaceVersion,hash:item.hash,...(kind==='skills'?{skillId:item.skillId}:{id:item.id})};await call('/capability-migrations/'+kind,{method:'POST',idempotencyKey:crypto.randomUUID(),body});library=(await call('/capability-library')).library;migrationReview=null;notice=tr('plugins.migrationImported');}
  catch(error){notice=(error.message||tr('plugins.importNotConfirmed'))+' '+tr('plugins.setupDraftKept');}finally{if(current()){busy=false;render();}}
 }
 async function refresh(rebase=false){
  if(busy)return;remember();saveReviews.clear();busy=true;render();
  try{const [catalog,defaults]=await Promise.all([call('/capability-library'),call('/workspace-setup'),...(tab==='apps'||tab==='connections'||pendingAuthorization?[readDirectory()]:[])]);library=catalog.library;workspace=defaults;if(rebase){selection=target==='workspace'?defaults:await call('/agents/'+encodeURIComponent(target)+'/capabilities');revision=selection.revision;drafts.set(target,{draft:structuredClone(draft),mode,revision});conflict=false;}await hydrate(chosenSetup());notice=rebase?tr('plugins.rebased'):tr('plugins.refreshed');}
  catch(error){notice=error.message;}finally{if(current()){busy=false;render();}}
 }
 async function save(event){
  event.preventDefault();if(busy||!ready||!event.currentTarget.elements.reviewed.checked)return;remember();const destination=target,value=structuredClone(draft),selectedMode=mode;busy=true;render();
  try{if(value.connections.some(connection=>connection.allowHostLocal&&(!connection.tools.length||!connection.catalogHash||!connection.hostCatalogHash||!Number.isSafeInteger(connection.hostCatalogRevision))))throw Error(tr('plugins.selectLocalTool'));if((destination==='workspace'||selectedMode==='custom')&&value.connections.some(connection=>connection.tools.some(name=>typeof connection.schemaHashes?.[name]!=='string'||!connection.schemaHashes[name])))throw Error(tr('plugins.schemaRequired'));const body={expected_revision:revision,...(destination==='workspace'?{setup:value}:{mode:selectedMode,...(selectedMode==='workspace'?{expected_workspace_revision:workspace.revision}:{}),...(selectedMode==='custom'?{setup:value}:{})})},review=JSON.stringify([owner,destination,body]);if(!saveReviews.has(review))saveReviews.set(review,crypto.randomUUID());const result=await call(destination==='workspace'?'/workspace-setup':'/agents/'+encodeURIComponent(destination)+'/capabilities',{method:'PATCH',idempotencyKey:saveReviews.get(review),body});saveReviews.delete(review);revision=result.revision;drafts.delete(destination);if(destination==='workspace')workspace=result;else selection=result;conflict=false;setDisclosure('review-access',false);notice=destination==='workspace'?tr('plugins.workspaceSaved'):tr('plugins.agentSaved');onChanged(result);}
  catch(error){conflict=error.status===409;notice=(error.message||tr('plugins.saveNotConfirmed'))+' '+tr('plugins.draftKept');}
  finally{
   if(current()){
    busy=false;render();
    if(!expandedSections.has('review-access'))dialog.querySelector('[data-plugin-summary="review-access"]')?.focus();
   }
  }
 }
 function authorizeURL(value){const url=new URL(value,getServiceOrigin()),service=new URL(getServiceOrigin());if(url.origin!==service.origin||url.pathname!=='/api/v1/connections/oauth/start'||url.username||url.password||url.hash)throw Error(tr('plugins.authorizationHandoffUnverified'));return url.href;}
 async function createConnection(event){
  event.preventDefault();if(busy)return;const form=event.target,type=form.elements.auth.value,token=form.elements.token.value;form.elements.token.value='';
  try{const url=new URL(form.elements.url.value);if(url.protocol!=='https:'||url.username||url.password||url.hash)throw Error(tr('plugins.endpointError'));if(type==='bearer'&&token.length<16)throw Error(tr('plugins.tokenError'));busy=true;const result=await call('/connections',{method:'POST',idempotencyKey:crypto.randomUUID(),body:{name:form.elements.name.value,url:url.href,auth:{type,...(type==='bearer'?{token}:{})}}});if(result.authorization_url)launchExternal(trackAuthorization(result));remember();library=(await call('/capability-library')).library;notice=result.authorization_url?tr('plugins.authorizationPending'):result.connection?.status==='connected'?tr('plugins.connectionVerifiedChoose'):tr('plugins.connectionSavedNoTools');}
  catch(error){notice=error.message||tr('plugins.connectionNotSaved');}finally{if(current()){busy=false;render();}}
 }
 async function changeConnection(button){
  if(busy)return;remember();const id=button.dataset.connect||button.dataset.disconnect||button.dataset.replaceToken,connection=library.connections.find(row=>row.id===id);let options={method:'POST',body:{},idempotencyKey:crypto.randomUUID()},path='/connections/'+encodeURIComponent(id)+'/connect';
  if(button.dataset.disconnect){options={method:'DELETE',idempotencyKey:crypto.randomUUID()};path='/connections/'+encodeURIComponent(id);}
  if(button.dataset.replaceToken){const field=dialog.querySelector('[data-replacement-token="'+CSS.escape(id)+'"]'),token=field.value;field.value='';if(token.length<16){status(tr('plugins.tokenError'));return;}options={method:'PATCH',body:{expected_generation:connection.generation,token},idempotencyKey:crypto.randomUUID()};path='/connections/'+encodeURIComponent(id);}
  busy=true;render();try{const result=await call(path,options);if(button.dataset.disconnect&&id===pendingAuthorization?.id)clearAuthorization();if(result.authorization_url)launchExternal(trackAuthorization(result));library=(await call('/capability-library')).library;if(directory)await readDirectory();notice=button.dataset.disconnect?tr('plugins.connectionDisconnected'):result.authorization_url?tr('plugins.authorizationPending'):result.connection?.status==='connected'?tr('plugins.connectionVerifiedChanged'):tr('plugins.connectionNotReady');}catch(error){notice=error.message||tr('plugins.connectionChangeNotSaved');}finally{if(current()){busy=false;render();}}
 }
 async function readResource(skill,path,complete=false){
  let offset=0,text='',result;do{({result}=await call('/skills/'+encodeURIComponent(skill.id)+'/read',{method:'POST',body:{version:skill.version,hash:skill.hash,path,offset,limit:8000}}));if(result?.id!==skill.id||result.version!==skill.version||result.hash!==skill.hash||result.path!==path||typeof result?.text!=='string'||result.offset!==offset||result.nextOffset!==null&&(!Number.isSafeInteger(result.nextOffset)||result.nextOffset<=offset))throw Error(tr('plugins.resourceUnverified'));text+=result.text;if(bytes(text)>65536)throw Error(tr('plugins.resourceTooLarge'));offset=result.nextOffset;}while(complete&&offset!==null);return {text,more:offset!==null};
 }
 async function editSkill(id){
  if(busy)return;remember();busy=true;render();try{const {skill}=await call('/skills/'+encodeURIComponent(id)),resources=[];for(const resource of skill.resources){const value=await readResource(skill,resource.path,true);resources.push({path:resource.path,text:value.text});}editor={...skill,expected_version:skill.version,resources};setDisclosure('skill-create',true);if(resources.length)setDisclosure('skill-extras',true);notice=tr('plugins.editingNotice');}catch(error){notice=error.message;}finally{if(current()){busy=false;render();}}
 }
 async function previewResource(data){
  if(busy)return;remember();busy=true;try{const skill=versions.get(data.previewResource+':'+data.version)||library.skills.find(item=>item.id===data.previewResource);preview={id:skill.id,...await readResource(skill,data.path)};notice='';}catch(error){notice=error.message;}finally{if(current()){busy=false;render();}}
 }
 async function importPackage(files){
  if(busy||!files.length)return;remember();const stamp=generation;busy=true;
  try{
   if(files.length>41)throw Error(tr('plugins.importTooMany'));const resources=[],seen=new Set();let instructions=editor.instructions,total=0;
   for(const file of files){const path=file.webkitRelativePath?file.webkitRelativePath.split('/').slice(1).join('/'):file.name;if(!safePath(path)||seen.has(path))throw Error(tr('plugins.packagePathsError'));seen.add(path);if(file.size>65536)throw Error(tr('plugins.packageFileTooLarge'));const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());if(text.includes('\0')||privateContent(text))throw Error(tr('plugins.packagePrivate'));total+=bytes(text);if(path==='SKILL.md'){if(bytes(text)>32768)throw Error(tr('plugins.skillMdTooLarge'));instructions=text;}else resources.push({path,text});}
   if(total>262144)throw Error(tr('plugins.packageTooLarge'));if(!seen.has('SKILL.md')&&!instructions.trim())throw Error(tr('plugins.packageMissingSkillMd'));
   if(stamp!==generation||!current())return;editor={...editor,instructions,resources};setDisclosure('skill-extras',true);notice=tr('plugins.packageImported');
  }catch(error){notice=error.message||tr('plugins.packageFailed');}finally{if(current()){busy=false;render();}}
 }
 async function saveSkill(event){
  event.preventDefault();if(busy)return;remember();const value=structuredClone(editor);
  if(!value.instructions.trim()){status(tr('plugins.instructionsRequired'));return;}if(privateContent([value.instructions,...value.resources.map(row=>row.text)].join('\n'))){status(tr('plugins.skillPrivate'));return;}
  busy=true;render();try{const body={name:value.name,description:value.description,instructions:value.instructions,requires:value.requires,resources:value.resources,...(value.id?{expected_version:value.expected_version}:{})};await call(value.id?'/skills/'+encodeURIComponent(value.id):'/skills',{method:value.id?'PATCH':'POST',idempotencyKey:crypto.randomUUID(),body});library=(await call('/capability-library')).library;editor=newEditor();methodQuery='';setDisclosure('skill-create',false);setDisclosure('skill-extras',false);notice=value.id?tr('plugins.newVersionSaved'):tr('plugins.skillSaved');}
  catch(error){notice=(error.message||tr('plugins.skillNotSaved'))+' '+tr('plugins.packageDraftKept');}finally{if(current()){busy=false;render();}}
 }
 async function previewLink(){
  if(busy||!ready)return;
  const value=(dialog?.querySelector('#link-import-url')?.value||'').trim();
  let url;
  try{url=new URL(value);if(url.protocol!=='https:'||url.username||url.password)throw Error();}catch{notice=tr('plugins.linkError');render();return;}
  const activeDialog=dialog;
  linkImportUrl=value;busy=true;notice=tr('plugins.readingLink');render();
  try{
   const result=await call('/link-import/preview',{method:'POST',body:{url:url.href}});
   const preview=result?.preview;
   if(!preview||!['reference','skill','mcp'].includes(preview.kind))throw Error(tr('plugins.linkUnclassified'));
   linkImport=preview;
   linkImportLabel=preview.kind==='reference'?(preview.label||''):'';
   linkImportName=preview.kind==='mcp'?linkHost(preview):'';
   notice=preview.kind==='reference'?tr('plugins.linkReferenceNotice'):preview.kind==='skill'?tr('plugins.linkSkillNotice'):tr('plugins.linkMcpNotice');
  }catch(error){if(dialog===activeDialog&&current()){linkImport=null;notice=error.message||tr('plugins.linkUnreadable');}}
  finally{if(dialog===activeDialog&&current()){busy=false;render();}}
 }
 async function saveReferenceLink(){
  if(busy||!ready||linkImport?.kind!=='reference')return;
  if(target!=='workspace'&&mode!=='custom'){status(tr('plugins.referenceScopeError'));return;}
  const label=(dialog?.querySelector('#link-import-label')?.value||'').trim();
  if(!label||label.length>160){notice=tr('plugins.referenceLabelError');render();return;}
  draft.links.push({id:crypto.randomUUID(),label,url:linkImport.url});
  linkImport=null;
  remember();saveReviews.clear();tab='links';
  const menu=dialog.querySelector('[data-add-from-link]');
  if(menu)menu.open=false;
  notice=tr('plugins.referenceAdded');
  render();
 }
 async function importPreviewSkill(){
  if(busy||!ready||linkImport?.kind!=='skill')return;
  const activeDialog=dialog,source=linkImport.source||{};
  busy=true;notice=tr('plugins.importingSkill');render();
  try{
   const result=await call('/skills/import',{method:'POST',idempotencyKey:crypto.randomUUID(),body:{url:linkImport.url,commit:source.commit,content_hash:source.content_hash}});
   const skill=result?.skill||{};
   linkImport=null;methodQuery='';tab='skills';
   const menu=dialog.querySelector('[data-add-from-link]');
   if(menu)menu.open=false;
   notice=tr('plugins.skillSavedSelect',{details:(skill.name?' · '+skill.name:'')+(skill.version?' · '+tr('plugins.versionLabeled',{version:skill.version}):'')});
   try{library=(await call('/capability-library')).library;}
   catch{if(dialog===activeDialog&&current())notice=tr('plugins.skillSavedReopen');}
  }catch(error){if(dialog===activeDialog&&current())notice=error.message||tr('plugins.skillImportNotConfirmed');}
  finally{if(dialog===activeDialog&&current()){busy=false;render();}}
 }
 async function savePreviewConnection(){
  if(busy||!ready||linkImport?.kind!=='mcp')return;
  const name=(dialog?.querySelector('#link-import-connection-name')?.value||'').trim();
  if(!name||name.length>100){notice=tr('plugins.connectionNameError');render();return;}
  const activeDialog=dialog;
  busy=true;notice=tr('plugins.savingConnection');render();
  try{
   const result=await call('/connections',{method:'POST',idempotencyKey:crypto.randomUUID(),body:{name,url:linkImport.url,auth:{type:'none'}}});
   remember();
   const id=result?.connection?.id;
   if(id)expandedConnections.add(id);
   tab='connections';linkImport=null;
   const menu=dialog.querySelector('[data-add-from-link]');
   if(menu)menu.open=false;
   notice=result?.connection?.status==='connected'?tr('plugins.connectionSavedVerified'):tr('plugins.connectionSavedPending');
   try{library=(await call('/capability-library')).library;}
   catch{if(dialog===activeDialog&&current())notice=tr('plugins.connectionSavedReopen');}
  }catch(error){if(dialog===activeDialog&&current())notice=error.message||tr('plugins.connectionSaveNotConfirmed');}
  finally{if(dialog===activeDialog&&current()){busy=false;render();}}
 }
 async function load(){
  const activeDialog=dialog;
  busy=true;notice='';render();
  try{
   const [catalog,defaults,agent]=await Promise.all([
    call('/capability-library'),call('/workspace-setup'),
    target==='workspace'?null:call('/agents/'+encodeURIComponent(target)+'/capabilities'),
    root||tab==='apps'||tab==='connections'?readDirectory(!!root):null
   ]);
   if(dialog!==activeDialog||!current())return;
   library=catalog.library;workspace=defaults;
   if(root&&tab==='skills'&&target==='workspace'&&list(library.agents).some(item=>item.id==='tormie')){
    target='tormie';await loadTarget();
   }else await loadTarget(agent||defaults);
  }catch(error){
   if(dialog!==activeDialog||!current())return;
   directoryRead++;directory=null;accountConnections=[];
   notice=error.status===404?tr('plugins.unifiedUnavailable'):error.message;
   busy=false;render();
  }
 }
 return {
  async open({agentId,section,presetId}={}){
   if(disposed)return;
   if(dialog?.open){dialog.focus();return;}
   clear();
   if(!getIdentity())return;
   const styleReady=loadCapabilityStyle();
   if(styleReady){
    await styleReady;
    if(disposed||!getIdentity())return;
    if(dialog?.open){dialog.focus();return;}
   }
   owner=JSON.stringify(getIdentity());
   if(pluginPreview.owner!==owner)pluginPreview.entries=null;
   methodQuery='';target=agentId||'workspace';mode='custom';
   tab=['apps','connections','skills','links'].includes(section)?section:root&&!agentId?'apps':'connections';
   dialog=document.createElement(root?'section':'dialog');dialog.className='unified-capability-settings';
   if(root)dialog.classList.add('unified-capability-page');
   else dialog.setAttribute('aria-label',tr('prefs.connectionsSkills'));
   (root||document.body).append(dialog);
   if(!root){
    dialog.addEventListener('close',()=>{clearInterval(watcher);watcher=null;});
    dialog.showModal();watcher=setInterval(()=>{current();},150);
   }
   if(tab==='apps'&&presetId==='notion')appDetail=presetId;
   await load();
  },
  dispose(){disposed=true;window.removeEventListener('focus',onBrowserFocus);document.removeEventListener('visibilitychange',onBrowserFocus);window.removeEventListener('tormie-interface-change',relabel);window.removeEventListener('languagechange',relabel);clear();}
 };
}
