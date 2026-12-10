import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';

const list=value=>Array.isArray(value)?value:[];
const empty=()=>({connections:[],skills:[],links:[]});
const bytes=value=>new TextEncoder().encode(value).length;
const toolLabel=tool=>({tormie_notes_stats:'Count notes',tormie_notes_search:'Find notes',tormie_notes_list:'Browse notes',tormie_notes_read:'Read an original',tormie_notes_on_date:'Find by date',tormie_collection_save:'Save a reviewed collection'}[tool.name]||tool.description||tool.name);
const requiredReview=tool=>tool.requiresConfirmation===true||tool.requires_confirmation===true||['gmail_send_message','tormie_collection_save'].includes(tool.name);
const newEditor=()=>({name:'',description:'',instructions:'',requires:[],resources:[]});
const appLogos=new Set(['notion','linear','github']);
const setupControlAttributes=['data-tool','data-auto','data-skill','data-skill-version','data-host-local'];
const safePath=path=>typeof path==='string'&&path.length<=240&&!/[:%\\\x00-\x1f\x7f]/.test(path)&&path.split('/').every(part=>part&&part!=='.'&&part!=='..');
const privateContent=text=>/\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._~-]{16,})|(?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*["']?[^\s"']{12,}|\/(?:Users|home)\/[^\s/]+\/|[A-Z]:\\Users\\/i.test(text);

/** One account-bound setup surface shared by Web and the Mac host. */
export function createCapabilitySettings({request,getIdentity=()=>true,getServiceOrigin=()=>getIdentity()?.origin||location.origin,onChanged=()=>{},manageLocal,openExternal,root}){
 let dialog,owner,library,workspace,target='workspace',selection,mode='custom',draft=empty(),busy=false,ready=false,revision=0,notice='',tab='connections',generation=0,disposed=false,watcher,conflict=false,editor=newEditor(),inspecting,preview,migrationReview;
 let linkImport=null,linkImportUrl='',linkImportLabel='',linkImportName='';
 let directory=null,accountConnections=[],directoryError='',advancedOpen=false,pendingAuthorization=null,appQuery='';
 const launchExternal=openExternal??(url=>window.open(url,'_blank','noopener,noreferrer'));
 const drafts=new Map(),versions=new Map(),expandedConnections=new Set(),saveReviews=new Map();
 function clear(){generation++;clearInterval(watcher);watcher=null;drafts.clear();versions.clear();saveReviews.clear();expandedConnections.clear();library=workspace=selection=null;draft=empty();editor=newEditor();preview=null;migrationReview=null;directory=null;accountConnections=[];directoryError='';advancedOpen=false;pendingAuthorization=null;appQuery='';linkImport=null;linkImportUrl='';linkImportLabel='';linkImportName='';ready=false;dialog?.close?.();dialog?.remove();dialog=null;}
 const current=()=>{const valid=!disposed&&owner===JSON.stringify(getIdentity())&&(root?dialog?.isConnected:dialog?.open);if(!valid&&dialog&&owner!==JSON.stringify(getIdentity()))clear();return valid;};
 const call=async(path,options={})=>{if(!current())throw Error('The account changed. Reopen settings.');const activeDialog=dialog,value=await request(path,options);if(dialog!==activeDialog||!current())throw Error('The account changed. Reopen settings.');return value;};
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
 function remember(){if(!appQuery.trim())advancedOpen=dialog?.querySelector('[data-app-advanced]')?.open??advancedOpen;for(const node of dialog?.querySelectorAll('[data-connection]')||[]){if(node.open)expandedConnections.add(node.dataset.connection);else expandedConnections.delete(node.dataset.connection);}if(dialog?.querySelector('#unified-access')){const before=JSON.stringify(draft);draft=readDraft();if(before!==JSON.stringify(draft))saveReviews.clear();drafts.set(target,{draft:structuredClone(draft),mode,revision});}rememberEditor();}
 async function hydrate(setup){
  for(const selected of list(setup.skills)){
   const key=selected.id+':'+selected.version,head=list(library.skills).find(skill=>skill.id===selected.id);
   if(head?.version===selected.version)versions.set(key,head);
   else if(!versions.has(key)){const result=await call('/skills/'+encodeURIComponent(selected.id)+'?version='+selected.version);if(result.skill?.id!==selected.id||result.skill.version!==selected.version)throw Error('The selected Skill version could not be verified.');versions.set(key,result.skill);}
  }
 }
 async function loadTarget(){
  const stamp=++generation,requested=target;busy=true;ready=false;render();
  try{
   const value=requested==='workspace'?workspace:await call('/agents/'+encodeURIComponent(requested)+'/capabilities');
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
   if(!connection||connection.status!=='connected'||!grant?.tools?.length||name&&!grant.tools.includes(name)||typeof requirement==='object'&&list(requirement.tools).some(tool=>!grant?.tools.includes(tool)))issues.push('Requires '+(connection?.name||id||'an unavailable connection')+(name?' · '+name:''));
  }
  for(const match of String(skill.instructions||'').matchAll(/(?:resources|references|scripts|assets)\/[A-Za-z0-9_.\/-]+/g)){
   const path=match[0].replace(/[.,;]+$/,'');if(!list(skill.resources).some(resource=>resource.path===path))issues.push('Missing resource: '+path);if(path.startsWith('scripts/'))issues.push('Script runner unavailable: '+path);
  }
  return [...new Set(issues)];
 }
 function connectionMarkup(connection,setup){
  const account=accountConnections.find(item=>item.id===connection.id)?.account?.email;
  const grant=list(setup.connections).find(item=>item.id===connection.id),selected=list(grant?.tools),automatic=list(grant?.autoApprovedTools),state=connection.status==='connected'?connection.location==='local'?'On this Mac':'Connected':connection.status?.replaceAll('_',' ')||'Unavailable';
  return `<details data-connection="${esc(connection.id)}" ${selected.length||expandedConnections.has(connection.id)?'open':''}><summary>${esc(connection.name)}${account?' · '+esc(account):''} <span>${esc(state)}</span></summary>${connection.error?`<p class="unified-warning">${esc(connection.error)}</p>`:''}${connection.location==='host'?`<p class="unified-warning">Mac status: ${esc(connection.hostStatus||'unavailable')}. Runs only on its matching Mac, within that Agent’s local permission. Every action requires review.</p>`:''}${connection.location==='host'?`<label><input type="checkbox" data-host-local ${grant?.allowHostLocal?'checked':''}>Use this Mac’s local capabilities</label>${grant&&((grant.catalogHash&&grant.catalogHash!==connection.catalogHash)||(grant.hostCatalogHash&&grant.hostCatalogHash!==connection.hostCatalogHash)||(grant.hostCatalogRevision!==undefined&&grant.hostCatalogRevision!==connection.hostCatalogRevision))?`<p class="unified-warning">This Mac’s capability catalog changed. Review its tools before accepting the new catalog.</p><button type="button" data-review-host="${esc(connection.id)}">Accept current Mac catalog</button>`:''}`:''}${connection.id==='tormie-cards'?`<label>Note access<select name="noteScope" aria-label="Note access"><option value="selected" ${grant?.scope!=='library'?'selected':''}>Selected notes only</option><option value="library" ${grant?.scope==='library'?'selected':''}>Owned note library</option></select></label>`:''}${list(connection.tools).map(tool=>{
   const mustReview=connection.location==='host'||requiredReview(tool),changed=selected.includes(tool.name)&&grant?.schemaHashes?.[tool.name]&&grant.schemaHashes[tool.name]!==tool.schemaHash;
   return `<div class="unified-tool"><label><input type="checkbox" data-tool="${esc(tool.name)}" ${selected.includes(tool.name)?'checked':''} ${connection.location==='host'&&!grant?.allowHostLocal?'disabled':''}>${esc(toolLabel(tool))}</label>${connection.id==='tormie-cards'&&tool.name!=='tormie_collection_save'?'<span class="unified-auto">Reads within this scope</span>':`<label class="unified-auto"><input type="checkbox" aria-label="Allow ${esc(toolLabel(tool))} without asking" data-auto="${esc(tool.name)}" ${automatic.includes(tool.name)&&!mustReview?'checked':''} ${mustReview?'disabled':''}>${mustReview?'Always review':'Allow without asking'}</label>`}</div>${changed?`<div class="unified-warning"><p>This tool changed. Review the current arguments before applying.</p><pre>${esc(JSON.stringify(tool.inputSchema,null,2))}</pre><button type="button" data-review-schema="${esc(connection.id)}" data-name="${esc(tool.name)}">Accept current schema for ${esc(tool.name)}</button></div>`:''}`;
  }).join('')}${!list(connection.tools).length?'<p>No verified tools available.</p>':''}${!['tormie-cards','account-conversations'].includes(connection.id)&&!['local','host'].includes(connection.location)?`<div class="unified-actions"><button type="button" data-connect="${esc(connection.id)}">${connection.status==='connected'?'Refresh connection':'Reconnect'}</button><button type="button" data-disconnect="${esc(connection.id)}">Disconnect</button></div>${connection.auth_type==='bearer'&&connection.status!=='connected'?`<label>Replacement access token<input type="password" autocomplete="off" data-replacement-token="${esc(connection.id)}"></label><button type="button" data-replace-token="${esc(connection.id)}">Replace access token</button>`:''}`:''}</details>`;
 }
 function skillMarkup(head,setup){
  const chosen=list(setup.skills).find(row=>row.id===head.id),version=chosen?.version??head.version,skill=versions.get(head.id+':'+version)||head,issues=skillIssues(skill,setup),expanded=inspecting===head.id;
  return `<article class="unified-skill"><label><input type="checkbox" aria-label="${esc(head.name)}" data-skill="${esc(head.id)}" ${chosen?'checked':''}>${esc(head.name)}</label><p>${esc(skill.description||'Portable instructions')}</p><label class="unified-version">Version<select data-skill-version="${esc(head.id)}" aria-label="Skill version for ${esc(head.name)}">${[...new Set([version,head.version])].sort((a,b)=>a-b).map(value=>`<option value="${value}" ${value===version?'selected':''}>${value}${value===head.version?' · latest':''}</option>`).join('')}</select></label>${issues.length?`<ul class="unified-warning">${issues.map(issue=>`<li>${esc(issue)}</li>`).join('')}</ul><p class="unified-meta">Unavailable until these dependencies are resolved.</p>`:'<p class="unified-meta">Ready when selected. This Skill grants no tools.</p>'}<div class="unified-actions"><button type="button" data-inspect-skill="${esc(head.id)}">${expanded?'Hide instructions':'Inspect version '+version}</button><button type="button" data-edit-skill="${esc(head.id)}">Edit latest version</button></div>${expanded?`<pre>${esc(skill.instructions)}</pre>${list(skill.resources).map(resource=>`<button type="button" data-preview-resource="${esc(head.id)}" data-version="${version}" data-path="${esc(resource.path)}">${esc(resource.path)}</button>`).join('')}${preview?.id===head.id?`<pre>${esc(preview.text)}</pre>${preview.more?'<p class="unified-meta">Bounded preview. The editor loads the complete text package.</p>':''}`:''}`:''}</article>`;
 }
 function reviewMarkup(){
  const affected=target==='workspace'?list(library.agents).filter(agent=>agent.mode==='workspace'):list(library.agents).filter(agent=>agent.id===target);
  return `<section class="unified-review" aria-label="Affected Agents"><p>${target==='workspace'?affected.length?'This changes the next send for:':'No existing Agents inherit this setup.':'Apply to:'}</p>${affected.map(agent=>`<p class="unified-agent">${esc(agent.name)}${agent.location==='mac'?' · Mac':''}${agent.provider?' · '+esc(agent.provider):''}${agent.model?' · '+esc(agent.model):''}</p>`).join('')}<p class="unified-meta">Retrieved notes and service results enter these Agents’ configured model context. Access is saved to your account and checked again on the next send. Mac capabilities need that Mac online.</p></section>`;
 }
 function linksMarkup(setup){return `${list(library.links).filter(link=>!list(setup.links).some(row=>row.id===link.id)).map(link=>`<p>${esc(link.label)} <button type="button" data-select-link="${esc(link.id)}">Use in this setup</button></p>`).join('')}${list(setup.links).map(link=>`<p>${esc(link.label)} <a href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">${esc(link.url)}</a><button type="button" data-remove-link="${esc(link.id)}">Remove</button></p>`).join('')||'<p>No reference links.</p>'}<label>Link label<input name="linkLabel" maxlength="160"></label><label>HTTPS URL<input name="linkURL" type="url" placeholder="https://example.com"></label><button type="button" data-add-link>Add reference</button><p class="unified-meta">A reference link does not grant browsing or tool access.</p>`;}
 const linkReason=value=>value==='runner_unavailable'?'needs a script runner Tormie does not have':value==='not_included'?'is not included in this Skill':'is missing from this Skill';
 const linkHost=preview=>{try{return new URL(preview?.url||'').host||'';}catch{return preview?.host||'';}};
 function linkImportMarkup(){
  const preview=linkImport;
  if(!preview)return '';
  if(preview.kind==='reference')return `<div class="unified-link-result"><p class="unified-meta">A reference is a link you keep. It does not grant browsing or tool access.</p><label>Reference label<input id="link-import-label" maxlength="160" value="${esc(linkImportLabel)}"></label><p class="unified-meta">${esc(preview.url)}</p><button type="button" id="link-import-save-reference" ${busy?'disabled':''}>Save as reference</button></div>`;
  if(preview.kind==='skill'){const source=preview.source||{};
   return `<div class="unified-link-result"><p><strong>${esc(preview.name||'Skill')}</strong></p><p>${esc(preview.description||'')}</p><p class="unified-meta">Repository: ${esc(source.repository||'')}</p><p class="unified-meta">Commit: ${esc(source.commit||'')}</p><p class="unified-meta">Content hash: ${esc(source.content_hash||'')}</p><p class="unified-meta">Source file: ${esc(source.path||'')} · ${esc(source.url||'')}</p>${list(preview.missing).length?`<p class="unified-warning">This Skill points at files Tormie does not have:</p><ul class="unified-warning">${list(preview.missing).map(item=>`<li>${esc(item.path)} ${esc(linkReason(item.reason))}</li>`).join('')}</ul>`:''}${list(preview.issues).length?`<p class="unified-warning">Read these before importing:</p><ul class="unified-warning">${list(preview.issues).map(issue=>`<li>${esc(issue)}</li>`).join('')}</ul>`:''}<pre>${esc(preview.text||'')}</pre><button type="button" id="link-import-save-skill" ${busy?'disabled':''}>Import this Skill</button></div>`;}
  if(preview.kind==='mcp'){const tools=list(preview.tools);
   return `<div class="unified-link-result"><p class="unified-meta">This service exposes ${tools.length} tool${tools.length===1?'':'s'}:</p><ul class="unified-link-tools">${tools.map(tool=>`<li><strong>${esc(tool.name)}</strong>${tool.description?' · '+esc(tool.description):''}</li>`).join('')}</ul><label>Connection name<input id="link-import-connection-name" maxlength="100" value="${esc(linkImportName)}"></label><button type="button" id="link-import-save-connection" ${busy?'disabled':''}>Save this connection</button></div>`;}
  return '';
 }
 function linkImportSection(){
  return `<section class="unified-link-import" aria-label="Add from link">${root?'':'<h3>Add from link</h3>'}<p class="unified-meta">Paste one public HTTPS link. Tormie shows what it is before anything is saved.</p><label>HTTPS URL<input id="link-import-url" type="url" inputmode="url" spellcheck="false" autocomplete="off" placeholder="https://github.com/owner/repo/blob/main/SKILL.md" value="${esc(linkImportUrl)}" ${busy||!ready?'disabled':''}></label><button type="button" id="link-import-preview" ${busy||!ready?'disabled':''}>Preview</button>${linkImportMarkup()}</section>`;
 }
 function dependenciesMarkup(){
  const choices=[];
  for(const connection of list(library.connections)){choices.push({value:connection.id,label:connection.name});for(const tool of list(connection.tools))choices.push({value:{connectionId:connection.id,tool:tool.name},label:connection.name+' · '+toolLabel(tool)});}
  for(const value of editor.requires)if(!choices.some(choice=>JSON.stringify(choice.value)===JSON.stringify(value)))choices.push({value,label:'Unavailable dependency · '+JSON.stringify(value)});
  return `<details><summary>Required connections and tools</summary>${choices.map(choice=>`<label><input type="checkbox" data-dependency="${esc(JSON.stringify(choice.value))}" ${editor.requires.some(value=>JSON.stringify(value)===JSON.stringify(choice.value))?'checked':''}>${esc(choice.label)}</label>`).join('')}</details>`;
 }
 function skillForm(){return `<details ${editor.id||editor.resources.length?'open':''}><summary>${editor.id?'Update '+esc(editor.name)+' · new version':'Add a shared Skill'}</summary><form id="unified-skill-create"><label>Name<input name="name" value="${esc(editor.name)}" required maxlength="120"></label><label>Description<input name="description" value="${esc(editor.description)}" maxlength="1000"></label><label>Instructions<textarea name="instructions" aria-label="Instructions" rows="5">${esc(editor.instructions)}</textarea></label>${dependenciesMarkup()}<label>Package files<input name="files" type="file" multiple webkitdirectory></label><p class="unified-meta">Import SKILL.md with all referenced text files. Review the complete inventory before saving; scripts need a supported runner.</p>${editor.resources.map((resource,index)=>`<details><summary>${esc(resource.path)} · ${bytes(resource.text)} bytes</summary><label>Resource text<textarea aria-label="Resource text" data-resource-text="${index}" rows="4">${esc(resource.text)}</textarea></label><button type="button" data-remove-resource="${index}">Remove resource</button></details>`).join('')}<label>New resource path<input name="resourcePath" placeholder="references/guide.txt"></label><label>New resource text<textarea name="resourceText" rows="3"></textarea></label><button type="button" data-add-resource>Add text resource</button><label><input type="checkbox" name="reviewPackage" required>I reviewed the instructions, dependencies and all package files</label><button type="submit" ${busy?'disabled':''}>${editor.id?'Save new Skill version':'Save Skill'}</button>${editor.id?'<button type="button" data-new-skill>New Skill</button>':''}</form></details>`;}
 const activeFor=preset=>accountConnections.filter(connection=>connection.preset_id===preset.id&&connection.status!=='disconnected');
 async function readDirectory(){
  const activeDialog=dialog;
  try{
   const [catalog,account]=await Promise.all([call('/connection-catalog'),call('/connections')]);
   if(!Array.isArray(catalog.presets)||!Array.isArray(account.connections))throw Error('Invalid app directory');
   directory=catalog.presets;accountConnections=account.connections;directoryError='';
   if(pendingAuthorization&&!accountConnections.some(item=>item.id===pendingAuthorization.id&&item.status==='authorization_required'))pendingAuthorization=null;
  }catch(error){
   if(dialog!==activeDialog||!current())return;
   directory=null;accountConnections=[];
   directoryError=error.status===404?'This service doesn’t offer an app directory.':'The app directory couldn’t load. Refresh to try again.';
  }
 }
 async function loadDirectory(){
  const activeDialog=dialog;
  busy=true;render();
  await readDirectory();
  if(dialog===activeDialog&&current()){busy=false;render();}
 }
 function appDirectory(){
  if(!directory)return `<p>${esc(directoryError||'Loading apps…')}</p>${connectionForm()}`;
  function row(preset,index){
   const name=esc(preset.name),existing=activeFor(preset),category=preset.category==='development'?'Developer tools':preset.category==='productivity'?'Productivity':'';
   const actions=[],disabled=busy?'disabled':'';
   if(existing.length)actions.push(`<button type="button" data-manage-preset="${index}" aria-label="Manage ${name}" ${disabled}>${root?'Manage':'Manage '+name}</button>`);
   if(!preset.available&&!existing.length)actions.push(`<p class="unified-meta">${esc(preset.reason||'Unavailable')}</p>`);
   const additional=preset.flow==='browser'&&existing.some(item=>item.status==='connected');
   if(preset.available&&(!existing.length||additional)){
    const field=preset.flow==='credential'?`<label>${name} access token<input name="token" type="password" autocomplete="off" spellcheck="false" required></label>`:'';
    const verb=preset.flow==='public'?'Add':'Connect';
    const label=additional?'Add another account for '+name:verb+' '+name;
    actions.push(`<form data-create-preset="${index}">${field}<button type="submit" aria-label="${label}" ${disabled}>${additional?'Add another account':root?verb:label}</button></form>`);
   }
   const search=[preset.name,preset.description,preset.access_summary,category].filter(Boolean).join(' ').toLocaleLowerCase();
   const connected=existing.some(item=>item.status==='connected');
   const pending=existing.some(item=>item.status==='authorization_required');
   const state=connected?'Connected':pending?'Authorization pending':existing.length?'Check connection':'';
   const logo=root&&appLogos.has(preset.icon)?`<img src="/assets/plugins/${preset.icon}.png" alt="" loading="lazy">`:'';
   const appSymbol=preset.id==='context7-public'?'book':preset.id==='context7'?'person':preset.id==='deepwiki'?'code':null;
   const mark=`<span class="unified-app-mark" data-app-icon="${esc(preset.icon||'')}" aria-hidden="true">${root&&appSymbol?icon(appSymbol,20):esc(preset.mark||preset.name.slice(0,1))}${logo}</span>`;
   if(!root)return `<article class="unified-app-row" data-app-search="${esc(search)}">${mark}<div><h4>${name}</h4><p>${esc(preset.description)}</p><p class="unified-meta">${esc(preset.access_summary||'')}</p></div><div class="unified-app-action">${actions.join('')}</div></article>`;
   return `<article class="unified-app-row" data-app-search="${esc(search)}">${mark}<div class="unified-app-info"><h4>${name}</h4><p>${esc(preset.description)}</p></div><div class="unified-app-footer"><p class="unified-meta">${state?`<span class="unified-app-state" data-connected="${connected}">${state}</span>`:esc(preset.access_summary||'')}</p><div class="unified-app-action">${actions.join('')}</div></div></article>`;
  }
  const groups={browser:[],public:[],advanced:[]};
  directory.forEach((preset,index)=>groups[preset.flow==='browser'||preset.flow==='public'?preset.flow:'advanced'].push(row(preset,index)));
  const section=(label,body)=>body.length?`<section class="unified-app-group"><h3>${label}</h3><div class="unified-app-grid">${body.join('')}</div></section>`:'';
  const search=root
   ?`<label class="unified-app-search">${icon('search',18)}<input type="search" aria-label="Search apps" placeholder="Search plugins" data-app-query value="${esc(appQuery)}"></label>`
   :`<label>Search apps<input type="search" data-app-query value="${esc(appQuery)}"></label>`;
  return `${search}<p data-app-empty hidden>No matching apps.</p>${pendingAuthorization?`<p class="unified-app-auth">Finish signing in with the provider, then return to Tormie. <a href="${esc(pendingAuthorization.url)}" target="_blank" rel="noopener noreferrer">Continue authorization</a></p>`:''}${section(root?'Public resources':'Public sources',groups.public)}${section(root?'Account connectors':'Connect an account',groups.browser)}${groups.advanced.length?`<details data-app-advanced ${advancedOpen?'open':''}><summary>Advanced setup</summary>${groups.advanced.join('')}${connectionForm()}</details>`:connectionForm()}`;
 }
 function filterApps(){
  const terms=appQuery.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean),rows=[...dialog.querySelectorAll('[data-app-search]')];
  for(const row of rows)row.hidden=!terms.every(term=>row.dataset.appSearch.includes(term));
  for(const group of dialog.querySelectorAll('.unified-app-group'))group.hidden=!group.querySelector('[data-app-search]:not([hidden])');
  dialog.querySelector('[data-app-empty]').hidden=!terms.length||rows.some(row=>!row.hidden);
  const advanced=dialog.querySelector('[data-app-advanced]');
  if(advanced){
   advanced.hidden=!!terms.length&&!advanced.querySelector('[data-app-search]:not([hidden])');
   advanced.open=terms.length?!advanced.hidden:advancedOpen;
  }
 }
 async function createPreset(event){
  event.preventDefault();
  const form=event.currentTarget,preset=directory?.[Number(form.dataset.createPreset)];
  if(busy||!preset?.available)return;
  const credential=form.elements.token,token=credential?.value;
  if(credential)credential.value='';
  const sameBrowserOrigin=new URL(getServiceOrigin()).origin===location.origin;
  const popup=preset.flow==='browser'&&sameBrowserOrigin?window.open('about:blank','_blank'):null;
  if(popup)popup.opener=null;
  const activeDialog=dialog;
  remember();busy=true;notice='Starting '+preset.name+'…';render();
  try{
   const result=await call('/connections',{method:'POST',idempotencyKey:crypto.randomUUID(),body:{preset_id:preset.id,...(credential?{auth:{type:'bearer',token}}:{})}});
   if(result.authorization_url){
    const url=authorizeURL(result.authorization_url);
    pendingAuthorization={id:result.connection.id,url};
    if(popup&&!popup.closed)popup.location.replace(url);
    else if(openExternal)openExternal(url);
   }else popup?.close();
   await Promise.all([readDirectory(),call('/capability-library').then(value=>{library=value.library;})]);
   const state=accountConnections.find(item=>item.id===result.connection?.id)?.status??result.connection?.status;
   notice=pendingAuthorization?'Authorization pending. Finish signing in with the provider.':state==='connected'?'Connection verified. Choose its tools under Connections.':'Connection saved. Check its current status under Connections.';
  }catch(error){popup?.close();if(dialog===activeDialog&&current())notice=error.message;}
  finally{if(dialog===activeDialog&&current()){busy=false;render();}}
 }
 function showExisting(index){
  const ids=activeFor(directory[index]).map(item=>item.id);
  remember();tab='connections';
  ids.forEach(id=>expandedConnections.add(id));
  render();
  if(!current())return;
  const first=ids.map(id=>dialog.querySelector('[data-connection="'+CSS.escape(id)+'"]')).find(Boolean);
  first?.scrollIntoView({block:'start'});first?.querySelector('summary')?.focus({preventScroll:true});
 }
 function onBrowserFocus(){
  if(!pendingAuthorization||!current()||busy)return;
  void refresh();
 }
 window.addEventListener('focus',onBrowserFocus);
 function connectionForm(){return `<details><summary>Add a remote MCP connection</summary><form id="unified-connection-create"><label>Service name<input name="name" required maxlength="100"></label><label>HTTPS endpoint<input name="url" type="url" required></label><label>Authentication<select name="auth" aria-label="Authentication"><option value="none">None</option><option value="bearer">Bearer token</option><option value="oauth">Authorize in browser</option></select></label><label>Access token<input name="token" type="password" autocomplete="off"></label><button type="submit" ${busy?'disabled':''}>Connect service</button></form></details>`;}
 function render(){
  if(!dialog||!current())return;const setup=chosenSetup(),inherited=target!=='workspace'&&mode!=='custom',count=list(setup.connections).reduce((n,row)=>n+list(row.tools).length,0);
  const active=document.activeElement;
  let focusSelector=null;
  if(active===dialog)focusSelector='[data-close]';
  else if(dialog.contains(active)){
   const attribute=['data-close','data-tab','data-app-query','data-refresh','data-import-toggle','data-manage-preset',...setupControlAttributes].find(name=>active.hasAttribute(name));
   if(active.id)focusSelector='#'+CSS.escape(active.id);
   else if(attribute)focusSelector=`[${attribute}="${CSS.escape(active.getAttribute(attribute))}"]`;
  }
  const connectionId=active?.closest('[data-connection]')?.dataset.connection;
  const importOpen=dialog.querySelector('[data-add-from-link]')?.open;
  const addFromLink=library?`<details class="unified-import-menu" data-add-from-link ${importOpen?'open':''}><summary data-import-toggle>${icon('plus',16)} Add from link</summary>${linkImportSection()}</details>`:'';
  const heading=root
   ?`<header class="unified-page-header"><h1 tabindex="-1">Plugins</h1>${addFromLink}</header>`
   :'<div class="unified-heading"><h2>Connections &amp; Skills</h2><button type="button" data-close aria-label="Close settings">Close</button></div>';
  dialog.innerHTML=`${heading}<p role="status" aria-live="polite">${esc(notice)}</p>${conflict?'<button type="button" data-review-latest>Review latest saved setup</button>':''}${library?`<div class="unified-scope" ${tab==='apps'?'hidden':''}><label>Configure<select id="unified-target" aria-label="Configure" aria-disabled="${busy}"><option value="workspace">Workspace defaults</option>${list(library.agents).map(agent=>`<option value="${esc(agent.id)}">${esc(agent.name)}${agent.location==='mac'?' · Mac':''}</option>`).join('')}</select></label>${target!=='workspace'?`<label>Capability setup<select id="unified-mode" aria-label="Capability setup" aria-disabled="${busy}"><option value="workspace" ${mode==='workspace'?'selected':''}>Use workspace setup</option><option value="custom" ${mode==='custom'?'selected':''}>Customize for this Agent</option><option value="none" ${mode==='none'?'selected':''}>Conversation only</option></select></label>`:''}<p class="unified-summary">${mode==='none'&&target!=='workspace'?'Conversation only':count+(count===1?' tool · ':' tools · ')+list(setup.skills).length+' Skills'}${target!=='workspace'&&mode==='workspace'?' · Inherits workspace defaults':''}</p></div><nav aria-label="Capability sections">${['apps','connections','skills','links'].map(value=>`<button type="button" data-tab="${value}" aria-pressed="${tab===value}" aria-disabled="${busy}">${value==='apps'?'Connect Apps':value==='links'?'Reference links':value[0].toUpperCase()+value.slice(1)}</button>`).join('')}<button type="button" data-refresh aria-label="Refresh" title="Refresh" ${busy?'disabled':''}>${root?icon('refresh',17):'Refresh'}</button></nav>${root?'':linkImportSection()}<form id="unified-access" ${tab==='apps'?'hidden':''}><fieldset ${busy||inherited||!ready?'disabled':''}><div ${tab!=='connections'?'hidden':''}>${list(library.connections).map(connection=>connectionMarkup(connection,setup)).join('')}</div><div ${tab!=='skills'?'hidden':''}>${list(library.skills).map(skill=>skillMarkup(skill,setup)).join('')||'<p>No shared Skills yet.</p>'}</div><div ${tab!=='links'?'hidden':''}>${linksMarkup(setup)}</div></fieldset>${reviewMarkup()}<label><input name="reviewed" type="checkbox" required ${busy||!ready?'disabled':''}>I reviewed the access and selected Agents</label><button type="submit" ${busy||!ready?'disabled':''}>${target==='workspace'?'Save workspace setup':'Apply to Agent'}</button></form>${tab==='skills'?skillForm()+migrationMarkup('skills'):tab==='links'?migrationMarkup('links'):''}${tab==='apps'?appDirectory():''}${tab==='connections'?connectionForm()+(typeof manageLocal==='function'?'<button type="button" data-manage-local>Local capabilities on this Mac</button>':''):''}`:busy?'<p>Loading account setup…</p>':'<button type="button" data-retry-setup>Retry setup</button>'}`;
  dialog.querySelector('[data-close]')?.addEventListener('click',()=>dialog.close());
  dialog.querySelector('[data-retry-setup]')?.addEventListener('click',()=>void load());
  if(library){dialog.querySelector('#unified-target').value=target;bind();}
  if(focusSelector){
   const scope=connectionId?dialog.querySelector(`[data-connection="${CSS.escape(connectionId)}"]`):dialog;
   scope?.querySelector(focusSelector)?.focus({preventScroll:true});
  }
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
 function bind(){
  bindSetupChoice(dialog.querySelector('#unified-target'),event=>{remember();saveReviews.clear();target=event.target.value;void loadTarget();});
  bindSetupChoice(dialog.querySelector('#unified-mode'),event=>{remember();saveReviews.clear();mode=event.target.value;if(mode==='custom'&&selection?.mode==='workspace')draft=structuredClone(inheritedSetup());render();});
  for(const button of dialog.querySelectorAll('[data-tab]'))button.onclick=()=>{if(busy)return;remember();tab=button.dataset.tab;render();if(tab==='apps'&&!directory&&!directoryError)void loadDirectory();};
  const query=dialog.querySelector('[data-app-query]');
  if(query){
   query.oninput=()=>{
    if(!appQuery.trim())advancedOpen=dialog.querySelector('[data-app-advanced]')?.open??advancedOpen;
    appQuery=query.value;filterApps();
   };
   filterApps();
  }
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
  for(const button of dialog.querySelectorAll('[data-manage-preset]'))button.onclick=()=>showExisting(Number(button.dataset.managePreset));
  dialog.querySelector('#unified-access').onsubmit=save;
  for(const input of dialog.querySelectorAll('[data-skill],[data-tool],[data-auto],[data-skill-version],[data-host-local]'))input.onchange=()=>{remember();render();};
  dialog.querySelector('[data-manage-local]')?.addEventListener('click',()=>{remember();if(!root)dialog.close();manageLocal();});
  for(const button of dialog.querySelectorAll('[data-review-host]'))button.onclick=()=>{remember();const binding=draft.connections.find(row=>row.id===button.dataset.reviewHost),connection=library.connections.find(row=>row.id===button.dataset.reviewHost);saveReviews.clear();if(binding)Object.assign(binding,{catalogHash:connection.catalogHash,hostCatalogHash:connection.hostCatalogHash,hostCatalogRevision:connection.hostCatalogRevision});render();};
  const linkUrl=dialog.querySelector('#link-import-url');
  if(linkUrl)linkUrl.oninput=()=>{
   linkImportUrl=linkUrl.value;
   if(!linkImport)return;
   linkImport=null;
   dialog.querySelector('.unified-link-result')?.remove();
   status('Preview the new link before saving it.');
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
  dialog.querySelector('[data-add-link]').onclick=()=>{remember();const form=dialog.querySelector('#unified-access'),label=form.elements.linkLabel.value.trim(),url=form.elements.linkURL.value.trim();try{const parsed=new URL(url);if(parsed.protocol!=='https:'||parsed.username||parsed.password||!label||label.length>160)throw Error();saveReviews.clear();draft.links.push({id:crypto.randomUUID(),label,url:parsed.href});render();}catch{status('Enter a label and an HTTPS link without credentials.');}};
  for(const button of dialog.querySelectorAll('[data-select-link]'))button.onclick=()=>{remember();saveReviews.clear();draft.links.push(structuredClone(library.links.find(link=>link.id===button.dataset.selectLink)));render();};
  for(const button of dialog.querySelectorAll('[data-review-migration]'))button.onclick=()=>void reviewMigration(button.dataset.kind,Number(button.dataset.reviewMigration));
  dialog.querySelector('[data-import-migration]')?.addEventListener('click',()=>void importMigration());
  for(const button of dialog.querySelectorAll('[data-remove-link]'))button.onclick=()=>{remember();saveReviews.clear();draft.links=draft.links.filter(row=>row.id!==button.dataset.removeLink);render();};
  for(const button of dialog.querySelectorAll('[data-review-schema]'))button.onclick=()=>{remember();const id=button.dataset.reviewSchema,name=button.dataset.name;saveReviews.clear();draft.connections.find(row=>row.id===id).schemaHashes[name]=library.connections.find(row=>row.id===id).tools.find(tool=>tool.name===name).schemaHash;render();};
  for(const button of dialog.querySelectorAll('[data-inspect-skill]'))button.onclick=()=>{remember();inspecting=inspecting===button.dataset.inspectSkill?null:button.dataset.inspectSkill;render();};
  for(const button of dialog.querySelectorAll('[data-edit-skill]'))button.onclick=()=>void editSkill(button.dataset.editSkill);
  for(const button of dialog.querySelectorAll('[data-preview-resource]'))button.onclick=()=>void previewResource(button.dataset);
  for(const button of dialog.querySelectorAll('[data-connect],[data-disconnect],[data-replace-token]'))button.onclick=()=>void changeConnection(button);
  dialog.querySelector('#unified-connection-create')?.addEventListener('submit',createConnection);
  dialog.querySelector('#unified-skill-create')?.addEventListener('submit',saveSkill);
  dialog.querySelector('[name="files"]')?.addEventListener('change',event=>void importPackage([...event.target.files]));
  dialog.querySelector('[data-add-resource]')?.addEventListener('click',()=>{remember();const form=dialog.querySelector('#unified-skill-create'),path=form.elements.resourcePath.value.trim(),text=form.elements.resourceText.value;if(!safePath(path)||editor.resources.some(row=>row.path===path)||bytes(text)>65536){status('Use a unique relative text-resource path and at most 64 KB of UTF-8 text.');return;}editor.resources.push({path,text});render();});
  for(const button of dialog.querySelectorAll('[data-remove-resource]'))button.onclick=()=>{remember();editor.resources.splice(Number(button.dataset.removeResource),1);render();};
  dialog.querySelector('[data-new-skill]')?.addEventListener('click',()=>{remember();editor=newEditor();render();});
 }
 function migrationMarkup(kind){
  const items=list(library.migration?.[kind]);if(!items.length)return '';
  return `<details class="unified-migration" ${migrationReview?.kind===kind?'open':''}><summary>${kind==='skills'?'Existing Agent instructions':'Existing Agent references'}</summary><p class="unified-meta">Import an exact reviewed copy. Existing Agent setup and selected access stay unchanged.</p>${items.map((item,index)=>`<p>${esc(item.name||item.label)} · ${esc(item.status.replaceAll('_',' '))}${item.status==='review_required'&&item.eligible!==false?` <button type="button" data-review-migration="${index}" data-kind="${kind}">Review import</button>`:''}${item.status==='invalid'?' · Cannot import this reference':item.eligible===false?' · Edit this instruction to remove credentials or local account paths before importing.':''}</p>`).join('')}${migrationReview?.kind===kind?`<div class="unified-review"><p>${esc(migrationReview.item.name||migrationReview.item.label)} · source version ${migrationReview.item.spaceVersion}</p><pre>${esc(migrationReview.text)}</pre>${list(migrationReview.item.resourceReferences).length?`<p class="unified-warning">Referenced files are missing from this instruction copy. Add all referenced resources before using the imported Skill.</p><ul>${migrationReview.item.resourceReferences.map(path=>`<li>${esc(path)}</li>`).join('')}</ul>`:''}<label><input type="checkbox" data-migration-reviewed>I reviewed this exact instruction or reference</label><button type="button" data-import-migration>Import reviewed copy</button></div>`:''}</details>`;
 }
 async function reviewMigration(kind,index){
  if(busy)return;remember();const item=library.migration[kind][index];busy=true;render();
  try{let text=item.url;if(kind==='skills'){const result=await call('/agents/'+encodeURIComponent(item.agentId)+'/space');if(result.space?.version!==item.spaceVersion)throw Error('The source changed. Refresh before reviewing this import.');const source=result.space.skills.find(skill=>skill.id===item.skillId);if(!source)throw Error('This instruction is no longer available.');text=source.instructions;if(privateContent(text))throw Error('Remove credentials and local account paths from this instruction before importing.');}migrationReview={kind,item,text};notice='Review the exact source and any missing files before importing.';}
  catch(error){notice=error.message;}finally{if(current()){busy=false;render();}}
 }
 async function importMigration(){
  if(busy||!migrationReview||!dialog.querySelector('[data-migration-reviewed]')?.checked)return;
  remember();busy=true;const {kind,item}=migrationReview;render();
  try{const body={agentId:item.agentId,spaceVersion:item.spaceVersion,hash:item.hash,...(kind==='skills'?{skillId:item.skillId}:{id:item.id})};await call('/capability-migrations/'+kind,{method:'POST',idempotencyKey:crypto.randomUUID(),body});library=(await call('/capability-library')).library;migrationReview=null;notice='Reviewed copy imported. Select it in this setup when ready; existing access is unchanged.';}
  catch(error){notice=(error.message||'The import was not confirmed.')+' Your setup draft is kept.';}finally{if(current()){busy=false;render();}}
 }
 async function refresh(rebase=false){
  if(busy)return;remember();saveReviews.clear();busy=true;render();
  try{const [catalog,defaults]=await Promise.all([call('/capability-library'),call('/workspace-setup'),...(tab==='apps'||pendingAuthorization?[readDirectory()]:[])]);library=catalog.library;workspace=defaults;if(rebase){selection=target==='workspace'?defaults:await call('/agents/'+encodeURIComponent(target)+'/capabilities');revision=selection.revision;drafts.set(target,{draft:structuredClone(draft),mode,revision});conflict=false;}await hydrate(chosenSetup());notice=rebase?'Latest saved setup checked. Your draft is kept; review it before applying.':'Connection and Skill status refreshed. Your draft is kept.';}
  catch(error){notice=error.message;}finally{if(current()){busy=false;render();}}
 }
 async function save(event){
  event.preventDefault();if(busy||!ready)return;remember();const destination=target,value=structuredClone(draft),selectedMode=mode;busy=true;render();
  try{if(value.connections.some(connection=>connection.allowHostLocal&&(!connection.tools.length||!connection.catalogHash||!connection.hostCatalogHash||!Number.isSafeInteger(connection.hostCatalogRevision))))throw Error('Select at least one verified local tool and review this Mac’s current catalog.');if((destination==='workspace'||selectedMode==='custom')&&value.connections.some(connection=>connection.tools.some(name=>typeof connection.schemaHashes?.[name]!=='string'||!connection.schemaHashes[name])))throw Error('Every selected tool needs a verified schema before this setup can be saved. Refresh the library and review its tools.');const body={expected_revision:revision,...(destination==='workspace'?{setup:value}:{mode:selectedMode,...(selectedMode==='workspace'?{expected_workspace_revision:workspace.revision}:{}),...(selectedMode==='custom'?{setup:value}:{})})},review=JSON.stringify([owner,destination,body]);if(!saveReviews.has(review))saveReviews.set(review,crypto.randomUUID());const result=await call(destination==='workspace'?'/workspace-setup':'/agents/'+encodeURIComponent(destination)+'/capabilities',{method:'PATCH',idempotencyKey:saveReviews.get(review),body});saveReviews.delete(review);revision=result.revision;drafts.delete(destination);if(destination==='workspace')workspace=result;else selection=result;conflict=false;notice=destination==='workspace'?'Workspace setup saved. Agents using it receive this setup on their next send.':'Agent setup saved. New access applies on the next send.';onChanged(result);}
  catch(error){conflict=error.status===409;notice=(error.message||'Setup was not confirmed.')+' Your draft is kept.';}finally{if(current()){busy=false;render();}}
 }
 function authorizeURL(value){const url=new URL(value,getServiceOrigin()),service=new URL(getServiceOrigin());if(url.origin!==service.origin||url.pathname!=='/api/v1/connections/oauth/start'||url.username||url.password||url.hash)throw Error('The authorization handoff could not be verified.');return url.href;}
 async function createConnection(event){
  event.preventDefault();if(busy)return;const form=event.target,type=form.elements.auth.value,token=form.elements.token.value;form.elements.token.value='';
  try{const url=new URL(form.elements.url.value);if(url.protocol!=='https:'||url.username||url.password||url.hash)throw Error('Use an HTTPS service endpoint without credentials.');if(type==='bearer'&&token.length<16)throw Error('Enter the service’s complete access token.');busy=true;const result=await call('/connections',{method:'POST',idempotencyKey:crypto.randomUUID(),body:{name:form.elements.name.value,url:url.href,auth:{type,...(type==='bearer'?{token}:{})}}});if(result.authorization_url)launchExternal(authorizeURL(result.authorization_url));remember();library=(await call('/capability-library')).library;notice=result.authorization_url?'Authorization pending. Finish in your browser, then refresh.':result.connection?.status==='connected'?'Connection verified. Choose its tools in this setup.':'Connection saved; verified tools are not available yet. Refresh or reconnect.';}
  catch(error){notice=error.message||'Connection was not confirmed.';}finally{if(current()){busy=false;render();}}
 }
 async function changeConnection(button){
  if(busy)return;remember();const id=button.dataset.connect||button.dataset.disconnect||button.dataset.replaceToken,connection=library.connections.find(row=>row.id===id);let options={method:'POST',body:{},idempotencyKey:crypto.randomUUID()},path='/connections/'+encodeURIComponent(id)+'/connect';
  if(button.dataset.disconnect){options={method:'DELETE',idempotencyKey:crypto.randomUUID()};path='/connections/'+encodeURIComponent(id);}
  if(button.dataset.replaceToken){const field=dialog.querySelector('[data-replacement-token="'+CSS.escape(id)+'"]'),token=field.value;field.value='';if(token.length<16){status('Enter the service’s complete access token.');return;}options={method:'PATCH',body:{expected_generation:connection.generation,token},idempotencyKey:crypto.randomUUID()};path='/connections/'+encodeURIComponent(id);}
  busy=true;render();try{const result=await call(path,options);if(result.authorization_url)launchExternal(authorizeURL(result.authorization_url));library=(await call('/capability-library')).library;notice=button.dataset.disconnect?'Connection disconnected. Existing access is unavailable.':result.authorization_url?'Authorization pending. Finish in your browser, then refresh.':result.connection?.status==='connected'?'Connection verified. Review any changed tools before saving.':'Connection is not ready. Review its current status.';}catch(error){notice=error.message||'Connection change was not confirmed.';}finally{if(current()){busy=false;render();}}
 }
 async function readResource(skill,path,complete=false){
  let offset=0,text='',result;do{({result}=await call('/skills/'+encodeURIComponent(skill.id)+'/read',{method:'POST',body:{version:skill.version,hash:skill.hash,path,offset,limit:8000}}));if(result?.id!==skill.id||result.version!==skill.version||result.hash!==skill.hash||result.path!==path||typeof result?.text!=='string'||result.offset!==offset||result.nextOffset!==null&&(!Number.isSafeInteger(result.nextOffset)||result.nextOffset<=offset))throw Error('The exact Skill resource could not be verified.');text+=result.text;if(bytes(text)>65536)throw Error('This text resource exceeds the package limit.');offset=result.nextOffset;}while(complete&&offset!==null);return {text,more:offset!==null};
 }
 async function editSkill(id){
  if(busy)return;remember();busy=true;render();try{const {skill}=await call('/skills/'+encodeURIComponent(id)),resources=[];for(const resource of skill.resources){const value=await readResource(skill,resource.path,true);resources.push({path:resource.path,text:value.text});}editor={...skill,expected_version:skill.version,resources};notice='Editing a new version. Existing selections keep their exact saved version.';}catch(error){notice=error.message;}finally{if(current()){busy=false;render();}}
 }
 async function previewResource(data){
  if(busy)return;remember();busy=true;try{const skill=versions.get(data.previewResource+':'+data.version)||library.skills.find(item=>item.id===data.previewResource);preview={id:skill.id,...await readResource(skill,data.path)};notice='';}catch(error){notice=error.message;}finally{if(current()){busy=false;render();}}
 }
 async function importPackage(files){
  if(busy||!files.length)return;remember();const stamp=generation;busy=true;
  try{
   if(files.length>41)throw Error('Import at most SKILL.md and 40 text resources.');const resources=[],seen=new Set();let instructions=editor.instructions,total=0;
   for(const file of files){const path=file.webkitRelativePath?file.webkitRelativePath.split('/').slice(1).join('/'):file.name;if(!safePath(path)||seen.has(path))throw Error('Package paths must be unique, relative and inside the selected folder.');seen.add(path);if(file.size>65536)throw Error('Choose text files up to 64 KB each.');const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());if(text.includes('\0')||privateContent(text))throw Error('This package contains non-text content, a credential or a local account path. Review and remove it before importing.');total+=bytes(text);if(path==='SKILL.md'){if(bytes(text)>32768)throw Error('Keep SKILL.md within 32 KB.');instructions=text;}else resources.push({path,text});}
   if(total>262144)throw Error('Keep the complete text package within 256 KB.');if(!seen.has('SKILL.md')&&!instructions.trim())throw Error('Include SKILL.md or enter instructions.');
   if(stamp!==generation||!current())return;editor={...editor,instructions,resources};notice='Package imported into this draft. Review every file and dependency before saving.';
  }catch(error){notice=error.message||'The complete text package could not be imported. Nothing was saved.';}finally{if(current()){busy=false;render();}}
 }
 async function saveSkill(event){
  event.preventDefault();if(busy)return;remember();const value=structuredClone(editor);
  if(!value.instructions.trim()){status('Enter instructions or import a complete Skill package.');return;}if(privateContent([value.instructions,...value.resources.map(row=>row.text)].join('\n'))){status('Remove credentials and local account paths before saving a portable Skill.');return;}
  busy=true;render();try{const body={name:value.name,description:value.description,instructions:value.instructions,requires:value.requires,resources:value.resources,...(value.id?{expected_version:value.expected_version}:{})};await call(value.id?'/skills/'+encodeURIComponent(value.id):'/skills',{method:value.id?'PATCH':'POST',idempotencyKey:crypto.randomUUID(),body});library=(await call('/capability-library')).library;editor=newEditor();notice=value.id?'New Skill version saved. Existing selections remain pinned until you choose the new version.':'Skill saved. Select its exact version to use it.';}
  catch(error){notice=(error.message||'The Skill was not saved.')+' Your package draft is kept.';}finally{if(current()){busy=false;render();}}
 }
 async function previewLink(){
  if(busy||!ready)return;
  const value=(dialog?.querySelector('#link-import-url')?.value||'').trim();
  let url;
  try{url=new URL(value);if(url.protocol!=='https:'||url.username||url.password)throw Error();}catch{notice='Enter one HTTPS link without credentials.';render();return;}
  const activeDialog=dialog;
  linkImportUrl=value;busy=true;notice='Reading that link…';render();
  try{
   const result=await call('/link-import/preview',{method:'POST',body:{url:url.href}});
   const preview=result?.preview;
   if(!preview||!['reference','skill','mcp'].includes(preview.kind))throw Error('That link could not be classified.');
   linkImport=preview;
   linkImportLabel=preview.kind==='reference'?(preview.label||''):'';
   linkImportName=preview.kind==='mcp'?linkHost(preview):'';
   notice=preview.kind==='reference'?'This link is a reference. Give it a label and save it.':preview.kind==='skill'?'Review this Skill before importing it.':'Review the tools this service exposes, then save the connection.';
  }catch(error){if(dialog===activeDialog&&current()){linkImport=null;notice=error.message||'That link could not be read.';}}
  finally{if(dialog===activeDialog&&current()){busy=false;render();}}
 }
 async function saveReferenceLink(){
  if(busy||!ready||linkImport?.kind!=='reference')return;
  const label=(dialog?.querySelector('#link-import-label')?.value||'').trim();
  if(!label||label.length>160){notice='Give this reference a short label.';render();return;}
  draft.links.push({id:crypto.randomUUID(),label,url:linkImport.url});
  linkImport=null;
  remember();saveReviews.clear();
  notice='Reference added to this setup. Save the setup to keep it.';
  render();
 }
 async function importPreviewSkill(){
  if(busy||!ready||linkImport?.kind!=='skill')return;
  const activeDialog=dialog,source=linkImport.source||{};
  busy=true;notice='Importing this Skill…';render();
  try{
   const result=await call('/skills/import',{method:'POST',idempotencyKey:crypto.randomUUID(),body:{url:linkImport.url,commit:source.commit,content_hash:source.content_hash}});
   const skill=result?.skill||{};
   linkImport=null;
   notice='Skill saved'+(skill.name?' · '+skill.name:'')+(skill.version?' · version '+skill.version:'')+'. Select that exact version to use it.';
   try{library=(await call('/capability-library')).library;}
   catch{if(dialog===activeDialog&&current())notice='Skill saved. Reopen settings to refresh the list.';}
  }catch(error){if(dialog===activeDialog&&current())notice=error.message||'The Skill import could not be confirmed.';}
  finally{if(dialog===activeDialog&&current()){busy=false;render();}}
 }
 async function savePreviewConnection(){
  if(busy||!ready||linkImport?.kind!=='mcp')return;
  const name=(dialog?.querySelector('#link-import-connection-name')?.value||'').trim();
  if(!name||name.length>100){notice='Give this connection a short name.';render();return;}
  const activeDialog=dialog;
  busy=true;notice='Saving this connection…';render();
  try{
   const result=await call('/connections',{method:'POST',idempotencyKey:crypto.randomUUID(),body:{name,url:linkImport.url,auth:{type:'none'}}});
   remember();
   const id=result?.connection?.id;
   if(id)expandedConnections.add(id);
   tab='connections';linkImport=null;
   notice=result?.connection?.status==='connected'?'Connection saved and verified. Tick the tools this Agent may use, then apply the setup.':'Connection saved. Its tools appear once the service verifies them. Tick the tools this Agent may use, then apply the setup.';
   try{library=(await call('/capability-library')).library;}
   catch{if(dialog===activeDialog&&current())notice='Connection saved. Reopen settings to refresh its tools.';}
  }catch(error){if(dialog===activeDialog&&current())notice=error.message||'The connection save could not be confirmed.';}
  finally{if(dialog===activeDialog&&current()){busy=false;render();}}
 }
 async function load(){
  busy=true;notice='';render();
  try{
   const [catalog,defaults]=await Promise.all([call('/capability-library'),call('/workspace-setup')]);
   if(!current())return;
   library=catalog.library;workspace=defaults;
   if(tab==='apps')await readDirectory();
   if(current())await loadTarget();
  }catch(error){
   if(!current())return;
   notice=error.status===404?'Unified setup is unavailable on this service. Existing access is kept.':error.message;
   busy=false;render();
  }
 }
 return {
  async open({agentId,section}={}){
   if(disposed)return;
   if(dialog?.open){dialog.focus();return;}
   clear();
   if(!getIdentity())return;
   owner=JSON.stringify(getIdentity());target=agentId||'workspace';mode='custom';
   tab=['apps','connections','skills','links'].includes(section)?section:root&&!agentId?'apps':'connections';
   dialog=document.createElement(root?'section':'dialog');dialog.className='unified-capability-settings';
   if(root)dialog.classList.add('unified-capability-page');
   else dialog.setAttribute('aria-label','Connections & Skills');
   (root||document.body).append(dialog);
   if(!document.querySelector('link[data-unified-capability-style]')){
    const style=document.createElement('link');style.rel='stylesheet';style.href=new URL('./capability-settings.css',import.meta.url).href;
    style.dataset.unifiedCapabilityStyle='1';document.head.append(style);
   }
   if(!root){
    dialog.addEventListener('close',()=>{clearInterval(watcher);watcher=null;});
    dialog.showModal();watcher=setInterval(()=>{current();},150);
   }
   await load();
  },
  dispose(){disposed=true;window.removeEventListener('focus',onBrowserFocus);clear();}
 };
}
