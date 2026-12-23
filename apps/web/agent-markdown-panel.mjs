import {activeTranslator} from './interface-language.mjs';
const tr=(key,args={})=>activeTranslator()(key,args);
const roots = ['AGENTS.md', 'SOUL.md', 'IDENTITY.md', 'USER.md', 'MEMORY.md', 'HEARTBEAT.md', 'BOOTSTRAP.md'];
const directories = ['memory/', 'skills/', 'tools/', 'blogs/'];
const fileLabels = {
  'AGENTS.md': 'agent.mdOperatingInstructions', 'SOUL.md': 'agent.mdPersonalityTone', 'IDENTITY.md': 'agent.mdAgentIdentity',
  'USER.md': 'agent.mdUserPreferences', 'MEMORY.md': 'agent.mdLongTermMemory', 'HEARTBEAT.md': 'agent.mdRecurringTasks', 'BOOTSTRAP.md': 'agent.mdFirstRunSetup'
};
const statusKeys = {pending:'agent.mdStatusPending', stale:'agent.mdStatusStale', approved:'agent.mdStatusApproved', rejected:'agent.mdStatusRejected'};
const statusText = value => statusKeys[value] ? tr(statusKeys[value]) : value;
const opKeys = {create:'agent.mdOpCreate', replace:'agent.mdOpReplace', delete:'agent.mdOpDelete'};
const opText = value => opKeys[value] ? tr(opKeys[value]) : value;
const createHint = {'memory/':'YYYY-MM-DD.md','skills/':'reading/SKILL.md','tools/':'tool-note.md','blogs/':'draft.md'};
const html = text => String(text ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const button = (label, action, value = '', disabled = false) => `<button type="button" data-md-action="${action}" data-md-value="${html(value)}" ${disabled?'disabled':''}>${html(label)}</button>`;
const maxImportBytes = 2 * 1024 * 1024;

function takeArchive(value) {
  if (!value || !Array.isArray(value.files) || value.files.some(file => typeof file.path !== 'string' || typeof file.content !== 'string')) throw new Error(tr('agent.mdInvalidArchive'));
  const manifestFile = value.files.find(file => file.path === 'workspace.manifest.json');
  return {
    files: value.files.filter(file => file.path !== 'workspace.manifest.json').map(({path,content})=>({path,content})),
    ...(manifestFile ? {manifest:JSON.parse(manifestFile.content)} : value.manifest ? {manifest:value.manifest} : {})
  };
}

async function filesToImport(files, folder) {
  if (!files.length) return null;
  if (files.length > 512 || files.reduce((bytes,file)=>bytes+file.size,0) > maxImportBytes) throw new Error(tr('agent.mdImportLimit'));
  if (!folder && files.length===1 && files[0].name.endsWith('.json') && files[0].name!=='workspace.manifest.json') return takeArchive(JSON.parse(await files[0].text()));
  return takeArchive({files:await Promise.all(files.map(async file => {
    const path = folder ? file.webkitRelativePath.split('/').slice(1).join('/') : file.name;
    return {path,content:await file.text()};
  }))});
}

// A bounded UTF-8 ZIP with stored entries. Use the manifest from the service so
// source attribution survives extraction and re-import through a folder picker.
function zipArchive(archive) {
  const encoder = new TextEncoder();
  const files = [...directories.map(path=>({path,content:''})), ...archive.files];
  const chunks = [], index = [];
  let start = 0, indexBytes = 0;
  for (const {path,content} of files) {
    if (typeof path!=='string' || !path || path.includes('\\') || /[\u0000-\u001f]/.test(path) || path.split('/').some((part,i,parts)=>part==='.'||part==='..'||(!part&&i<parts.length-1))) throw new Error(tr('agent.mdInvalidFile'));
    const name=encoder.encode('workspace/'+path), bytes=encoder.encode(content);
    const header=new Uint8Array(30+name.length), record=new Uint8Array(46+name.length);
    const local=new DataView(header.buffer), central=new DataView(record.buffer);
    let checksum=0xffffffff;
    for (const byte of bytes) {
      checksum ^= byte;
      for(let bit=0;bit<8;bit++) checksum=(checksum>>>1)^(0xedb88320&-(checksum&1));
    }
    checksum = (checksum^0xffffffff)>>>0;
    local.setUint32(0,0x04034b50,true); local.setUint16(4,20,true); local.setUint16(6,0x800,true);
    local.setUint16(12,33,true); local.setUint32(14,checksum,true); local.setUint32(18,bytes.length,true); local.setUint32(22,bytes.length,true); local.setUint16(26,name.length,true);
    central.setUint32(0,0x02014b50,true); central.setUint16(4,20,true); central.setUint16(6,20,true); central.setUint16(8,0x800,true);
    central.setUint16(14,33,true); central.setUint32(16,checksum,true); central.setUint32(20,bytes.length,true); central.setUint32(24,bytes.length,true); central.setUint16(28,name.length,true); central.setUint32(42,start,true);
    if(path.endsWith('/')) central.setUint32(38,16,true);
    header.set(name,30); record.set(name,46); chunks.push(header,bytes); index.push(record);
    start+=header.length+bytes.length;indexBytes+=record.length;
  }
  const end=new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true);end.setUint16(8,index.length,true);end.setUint16(10,index.length,true);end.setUint32(12,indexBytes,true);end.setUint32(16,start,true);
  return new Blob([...chunks,...index,end.buffer],{type:'application/zip'});
}

export function createAgentMarkdownPanel({request,isCurrent,onExport,onOriginal,macSeed=()=>null,availableRunners=()=>[]}) {
  let root=null,agent=null,generation=0,workspace=null,busy=false,message='',edit=null,conflict=null,importDraft=null;
  let proposals=[],grants=[],tasks=[],listErrors={},newDirectory=null,accessToken='',proposalEdit=null,enrollmentRequired=false;
  let grantDraft = {name:'',read_paths:[],propose_paths:[],allow_sources:false};
  const keys=new Map();
  const current=token=>token===generation&&!!agent&&isCurrent(agent);
  const path=()=>'/agents/'+encodeURIComponent(agent)+'/workspace';
  const present=()=>root?.isConnected&&current(generation);
  const pendingProposal=p=>p.status==='pending'||p.status==='stale';
  const bootstrapPending=()=>['pending','in_progress'].includes(workspace?.bootstrap?.status??workspace?.bootstrap);
  const fileFor=path=>workspace?.files?.find(file=>file.path===path);
  const snapshot=result=>{
    const next=result.workspace;
    if(!next||!Number.isSafeInteger(next.revision)||!Array.isArray(next.files))throw new Error(tr('agent.mdOpenFailed'));
    workspace=next;
  };

  async function mutate(endpoint,method,body) {
    // Reuse the key when a response was lost. Draft contents and tokens stay in memory.
    const signature=JSON.stringify([endpoint,method,body]);
    if(!keys.has(signature))keys.set(signature,crypto.randomUUID());
    try {
      const result=await request(endpoint,{method,body,idempotencyKey:keys.get(signature)});
      keys.delete(signature);
      return result;
    }catch(error){if(error.status && error.status<500)keys.delete(signature);throw error;}
  }
  async function loadLists(token) {
    const collections=[['proposals','proposals'],['grants','grants'],['heartbeat','tasks']];
    const results=await Promise.allSettled(collections.map(([name])=>request(path()+'/'+name)));
    if(!current(token))return;
    results.forEach((result,i)=>{
      const [name,key]=collections[i];
      if(result.status==='fulfilled'&&Array.isArray(result.value[key])){
        if(name==='proposals')proposals=result.value[key];
        if(name==='grants')grants=result.value[key];
        if(name==='heartbeat')tasks=result.value[key];
        delete listErrors[name];
      }else listErrors[name]=tr('agent.mdCouldNotLoad',{name:name==='heartbeat'?tr('agent.mdHeartbeatTasks'):name});
    });
  }
  async function perform(operation,{redrawStart=true}={}) {
    if(busy||!current(generation))return;
    const token=generation;busy=true;message='';if(redrawStart)render();
    try{await operation(token);}catch(error){if(current(token))message=error.message||tr('agent.mdActionFailed');}
    finally{if(current(token)){busy=false;render();}}
  }
  let loading;
  function reload(){return loading=perform(async token=>{
    try{
      const result=await request(path());if(!current(token))return;snapshot(result);enrollmentRequired=false;await loadLists(token);
    }catch(error){if(error.code==='workspace_not_enrolled'&&current(token)){enrollmentRequired=true;return;}throw error;}
  });}
  function begin(file,newPath) {
    const selected=file?.path??newPath;
    if(edit?.path===selected)return;
    if(edit&&edit.text!==edit.content){message=tr('agent.mdCloseDraftFirst');render();return;}
    edit={path:selected,text:file?.content??'',content:file?.content??'',hash:file?.hash,revision:workspace.revision};
    conflict=null;message='';newDirectory=null;render();
    root?.querySelector('[name="workspace-markdown"]')?.focus();
  }
  const sections=new Map([
    ['Proactive Mode',/^##[ \t]+Proactive Mode[ \t]*$/im],
    ['Deep Reflection',/^##[ \t]+Deep Reflection[ \t]*$/im]
  ]);
  function jumpToSection(name){
    const editor=root.querySelector('[name="workspace-markdown"]');
    if(!editor || edit?.path!=='AGENTS.md')return;
    const match=editor.value.match(sections.get(name));
    editor.focus();
    if(match)editor.setSelectionRange(match.index,match.index+match[0].length);
    editor.scrollIntoView({block:'center'});
  }
  function fileEditor() {
    if(!edit)return '';
    const links=agent==='tormie'&&edit.path==='AGENTS.md' ? [...sections].filter(([,pattern])=>pattern.test(edit.text))
      .map(([name])=>button(tr(name==='Proactive Mode'?'agent.mdProactiveMode':'agent.mdDeepReflection'),'section',name,busy)).join(''):'';
    return `<form data-md-form="save" class="aw-md-editor"><h3>${html(edit.path)}</h3>
      ${conflict?`<section class="aw-conflict" aria-label="${html(tr('agent.mdFileConflict'))}"><h4>${html(tr('agent.mdSavedFileChanged'))}</h4><div class="aw-grid"><div><strong>${html(tr('agent.mdDraftBase'))}</strong><pre>${html(edit.content)}</pre></div><div><strong>${html(tr('agent.mdLatestSaved'))}</strong><pre>${html(conflict.content??tr('agent.mdFileRemoved'))}</pre></div></div>${button(tr('agent.mdKeepDraftLatest'),'keep-latest','',busy)} ${button(tr('agent.mdUseLatestFile'),'use-latest','',busy)}</section>`:''}
      ${links?`<div class="aw-actions">${links}</div>`:""}
      <label>${html(tr('agent.mdMarkdown'))}<textarea name="workspace-markdown" rows="12" spellcheck="false" ${busy?'readonly':''}>${html(edit.text)}</textarea></label>
      <div class="aw-actions"><button ${busy||conflict?'disabled':''}>${html(tr('agent.mdSaveFile'))}</button>${button(tr('agent.mdCloseEditor'),'close-file','',busy)}</div>
      ${edit.hash?`<details class="aw-md-disclosure"><summary>${roots.includes(edit.path)?html(tr('agent.mdResetFile')):html(tr('agent.mdRemoveFile'))}</summary><p>${html(tr('agent.mdResetHint'))}</p>${button(roots.includes(edit.path)?tr('agent.mdResetPath',{path:edit.path}):tr('agent.mdRemovePath',{path:edit.path}),'remove-file','',busy||!!conflict)}</details>`:''}</form>`;
  }
  function tree() {
    const fileButton=file=>`<button type="button" data-md-action="file" data-md-value="${html(file.path)}" aria-label="${html(file.path)}" aria-current="${edit?.path===file.path?'true':'false'}"><span>${html(file.path)}</span>${fileLabels[file.path]?`<small>${html(tr(fileLabels[file.path]))}</small>`:''}</button>`;
    return `<section aria-label="${html(tr('agent.mdWorkspaceFiles'))}"><div class="aw-md-roots">${roots.map(path=>fileButton(fileFor(path)??{path})).join('')}</div>
      ${directories.map(directory=>`<details class="aw-md-disclosure" ${edit?.path.startsWith(directory)||newDirectory===directory?'open':''}><summary>${directory}</summary>
        <div class="aw-md-roots">${workspace.files.filter(file=>file.path.startsWith(directory)).map(fileButton).join('')}</div>
        ${newDirectory===directory?`<form data-md-form="new" data-directory="${directory}"><label>${html(tr('agent.mdFileName'))}<input name="filename" placeholder="${createHint[directory]}" required maxlength="160"></label><button>${html(tr('agent.mdOpenEditor'))}</button> ${button(tr('agent.mdCancel'),'cancel-new')}</form>`:button(tr('agent.mdNewFile'),'new',directory,busy)}</details>`).join('')}</section>`;
  }
  function proposalPanel() {
    return `<section aria-label="${html(tr('agent.mdExternalProposals'))}"><h3>${html(tr('agent.mdProposals'))}</h3>${listErrors.proposals?`<p role="alert">${listErrors.proposals}</p>`:''}
      ${proposals.length?proposals.map((proposal,i)=>`<details class="aw-md-disclosure" ${proposalEdit?.id===proposal.id?'open':''}><summary><span>${html(proposal.rationale||tr('agent.mdWorkspaceChange'))}</span> <span class="aw-note">${html(statusText(proposal.status))}</span></summary>
        ${proposal.actor_label||proposal.actor?`<p class="aw-note">${html(proposal.actor_label??grants.find(grant=>grant.id===proposal.actor)?.name??tr(proposal.actor==='owner'?'agent.mdAccountOwner':'agent.mdAgentOrIntegration'))}</p>`:''}
        ${(proposal.sources??[]).map((source,j)=>source.record_id&&Number.isSafeInteger(source.version)?button(tr('agent.mdInspectSourceVersion',{version:source.version}),'source',`${i}:${j}`):'').join('')}
        <form data-md-form="proposal" data-proposal-index="${i}">
        ${(proposal.changes??[]).map((change,j)=>`<section class="aw-md-change"><h4>${html(opText(change.op))} · ${html(change.path)}</h4>
          <div class="aw-grid"><div><strong>${html(tr('agent.mdCurrentSavedText'))}</strong><pre>${html(fileFor(change.path)?.content??tr('agent.mdNewFile'))}</pre></div><div>${change.op==='delete'?'<strong>'+html(tr('agent.mdProposedRemoval'))+'</strong>':`<label>${html(tr('agent.mdProposedMarkdown'))}<textarea name="proposal-${j}" rows="4" ${pendingProposal(proposal)?'':'readonly'}>${html(proposalEdit?.id===proposal.id?proposalEdit.changes[j]?.content??'':change.content??'')}</textarea></label>`}</div></div></section>`).join('')}
        ${pendingProposal(proposal)?`<div class="aw-actions"><button name="decision" value="approve" ${busy?'disabled':''}>${html(tr('agent.mdApproveProposal'))}</button><button name="decision" value="reject" ${busy?'disabled':''}>${html(tr('agent.mdReject'))}</button>${proposal.base_revision!==workspace.revision?`<button name="decision" value="rebase" ${busy?'disabled':''}>${html(tr('agent.mdRebaseProposal'))}</button>`:''}</div>`:''}
        </form></details>`).join(''):'<p class="aw-note">'+html(tr('agent.mdNoProposals'))+'</p>'}</section>`;
  }
  function accessPanel() {
    const fields=(name,label)=>`<fieldset class="aw-md-permissions"><legend>${label}</legend>${[...roots,...directories].map(path=>`<label class="aw-check"><input type="checkbox" name="${name}" value="${path}" ${grantDraft[name].includes(path)?'checked':''}>${path}</label>`).join('')}</fieldset>`;
    return `<details class="aw-md-disclosure" ${accessToken||grantDraft.name?'open':''}><summary>${html(tr('agent.mdExternalAccess'))}</summary>
      ${listErrors.grants?`<p role="alert">${listErrors.grants}</p>`:''}
      ${grants.map((grant,i)=>`<details class="aw-md-disclosure"><summary>${html(grant.name)}${grant.revoked_at?' · '+html(tr('agent.mdRevoked')):grant.active===false?' · '+html(tr('agent.mdInactive')):grant.expires_at?' · '+html(tr('agent.mdExpires',{date:new Date(grant.expires_at).toLocaleDateString()})):''}</summary>${grant.read_paths?.length?`<p>${html(tr('agent.mdRead'))} · ${html(grant.read_paths.join(', '))}</p>`:''}${grant.propose_paths?.length?`<p>${html(tr('agent.mdPropose'))} · ${html(grant.propose_paths.join(', '))}</p>`:''}${grant.revoked_at||grant.active===false?'':button(tr('agent.mdRevokeAccess'),'revoke-grant',i,busy)}</details>`).join('')}
      ${accessToken?`<section aria-label="${html(tr('agent.mdNewCredential'))}"><p>${html(tr('agent.mdCredentialOnce'))}</p><label>${html(tr('agent.mdExternalCredential'))}<input readonly type="password" value="${html(accessToken)}"></label>${button(tr('agent.mdCopyCredential'),'copy-grant')} ${button(tr('agent.mdHideCredential'),'hide-grant')}</section>`:''}
      <form data-md-form="grant"><label>${html(tr('agent.mdIntegrationName'))}<input name="name" value="${html(grantDraft.name)}" required maxlength="100"></label><div class="aw-grid">${fields('read_paths',html(tr('agent.mdAllowReads')))}${fields('propose_paths',html(tr('agent.mdAllowProposals')))}</div><label class="aw-check"><input name="allow_sources" type="checkbox" ${grantDraft.allow_sources?'checked':''}>${html(tr('agent.mdAllowSources'))}</label><button ${busy?'disabled':''}>${html(tr('agent.mdCreateAccess'))}</button></form></details>`;
  }
  function lifecyclePanel(){
    const setting=workspace.settings??{};
    const mac=!!macSeed(),runners=mac?availableRunners():[];
    return `<details class="aw-md-disclosure"><summary>${html(tr('agent.mdSettingsSetup'))}</summary>
      ${bootstrapPending()?`<section><h3>${html(tr('agent.mdFirstRunHeading'))}</h3><p>${html(tr('agent.mdFirstRunHint'))}</p>${button(tr('agent.mdCompleteSetup'),'bootstrap','complete',busy)} ${button(tr('agent.mdUseDefaults'),'bootstrap','skip',busy)}</section>`:''}
      <form data-md-form="settings"><label>${html(tr('agent.mdWorkspaceTimezone'))}<input name="timezone" value="${html(setting.timezone??setting.time_zone??'UTC')}" required></label><label class="aw-check"><input name="auto_journal" type="checkbox" ${setting.auto_journal||setting.automatic_journal?'checked':''}>${html(tr('agent.mdAutoJournal'))}</label>${mac?`<label class="aw-check"><input name="allow_offline" type="checkbox" ${setting.allow_offline?'checked':''}>${html(tr('agent.mdAllowOffline'))}</label>`:''}<button ${busy?'disabled':''}>${html(tr('agent.mdSaveSettings'))}</button></form>
      <form data-md-form="restore"><label>${html(tr('agent.mdRestoreEarlier'))}<input name="revision" type="number" min="0" max="${Math.max(0,workspace.revision-1)}" required></label><button ${busy||workspace.revision===0?'disabled':''}>${html(tr('agent.mdRestoreRevision'))}</button></form></details>
      <details class="aw-md-disclosure"><summary>${html(tr('agent.mdHeartbeatTitle'))}</summary>${listErrors.heartbeat?`<p role="alert">${listErrors.heartbeat}</p>`:''}
      ${tasks.length?tasks.map((task,i)=>`<article><h4>${html(task.title||task.key)}</h4><p>${html(task.enabled?tr('agent.enabled'):tr('agent.paused'))}${task.timezone?' · '+html(task.timezone):''}</p>${task.prompt?`<pre>${html(task.prompt)}</pre>`:''}${mac&&!task.enabled?`<label>${html(tr('agent.mdRunWith'))}<select data-md-runner="${i}">${runners.map(runner=>`<option value="${html(runner.id)}" ${runner.id===task.runner_agent_id?'selected':''}>${html(runner.name)}</option>`).join('')}</select></label>`:''}${button(task.enabled?tr('agent.pauseTask'):tr('agent.mdEnableReviewedTask'),'heartbeat',i,busy||(mac&&!task.enabled&&!runners.length))}</article>`).join(''):'<p class="aw-note">'+html(tr('agent.mdTaskDefinitions'))+'</p>'}</details>`;
  }
  function archivePanel(){
    return `<details class="aw-md-disclosure" ${importDraft?'open':''}><summary>${html(tr('agent.mdImportExport'))}</summary>
      <div class="aw-actions">${button(tr('agent.mdExportZip'),'export','zip',busy)} ${button(tr('agent.mdExportJson'),'export','json',busy)}</div>
      <label>${html(tr('agent.mdImportFolder'))}<input type="file" name="workspace-folder" webkitdirectory multiple ${busy?'disabled':''}></label>
      <label>${html(tr('agent.mdImportFiles'))}<input type="file" name="workspace-import" accept=".json,.md" multiple ${busy?'disabled':''}></label>
      ${importDraft?`<section aria-label="${html(tr('agent.mdImportPreview'))}"><h4>${html(tr('agent.mdReviewImport'))}</h4>${(importDraft.preview.changes??[]).map(change=>`<details><summary>${html(opText(change.op??change.action))} · ${html(change.path)}</summary><div class="aw-grid"><div><strong>${html(tr('agent.mdCurrentSavedText'))}</strong><pre>${html(fileFor(change.path)?.content??tr('agent.mdNewFile'))}</pre></div><div><strong>${html(tr('agent.mdIncomingText'))}</strong><pre>${html(change.content??tr('agent.mdFileRemoved'))}</pre></div></div></details>`).join('')}<p>${html(tr('agent.mdOnlyListedChange'))}</p>${button(tr('agent.mdApplyImport'),'apply-import','',busy)} ${button(tr('agent.mdCancelImport'),'cancel-import')}</section>`:''}</details>`;
  }
  function render(){
    if(!present())return;
    const details=[...root.querySelectorAll('details[open]')].map(node=>node.querySelector('summary')?.textContent);
    const focus=root.ownerDocument.activeElement;
    const focused=root.contains(focus)?{name:focus.name,action:focus.dataset?.mdAction,value:focus.dataset?.mdValue}:null;
    root.innerHTML=`<section class="aw-md-panel"><div class="aw-md-heading"><h2>${html(tr('agent.mdWorkspaceHeading'))}</h2>${workspace?`<span class="aw-note">${html(tr('agent.mdRevision',{revision:workspace.revision}))}</span>`:''}</div><p role="status" aria-live="polite">${html(message)}</p>
      ${workspace?`${tree()}${fileEditor()}${proposalPanel()}${archivePanel()}${lifecyclePanel()}${accessPanel()}`:busy?'<p>'+html(tr('agent.mdLoadingWorkspace'))+'</p>':enrollmentRequired?`<p>${html(tr('agent.mdEnrollHint'))}</p>${button(tr('agent.mdEnrollMac'),'enroll','',!macSeed())}`:button(tr('agent.mdRetryWorkspace'),'retry')}</section>`;
    for(const disclosure of root.querySelectorAll('details'))if(details.includes(disclosure.querySelector('summary')?.textContent))disclosure.open=true;
    if(focused){const candidates=root.querySelectorAll('[name],[data-md-action]');[...candidates].find(node=>focused.name?node.name===focused.name:focused.action&&node.dataset.mdAction===focused.action&&node.dataset.mdValue===focused.value)?.focus({preventScroll:true});}
  }
  function changeFor(remove){
    return {op:remove?'delete':edit.hash?'replace':'create',path:edit.path,
      ...(edit.hash?{base_hash:edit.hash}:{}),...(!remove?{content:edit.text}:{})};
  }
  function save(remove=false){return perform(async token=>{
    try{
      const result=await mutate(path(),'PATCH',{expected_revision:edit.revision,changes:[changeFor(remove)]});
      if(!current(token))return;snapshot(result);conflict=null;
      const file=fileFor(edit.path);edit=file?{path:file.path,hash:file.hash,revision:workspace.revision,content:file.content,text:file.content}:null;
      await loadLists(token);if(current(token))message=remove?tr('agent.mdFileRemoved'):tr('agent.mdFileSaved');
    }catch(error){
      if(!current(token)||!(error.status===409||error.code==='version_conflict'||error.code==='workspace_conflict'))throw error;
      const result=await request(path());if(!current(token))return;snapshot(result);conflict=fileFor(edit.path)??{};
      message=tr('agent.mdWorkspaceChanged');
    }
  });}
  function reloadTarget(){
    const file=fileFor(edit.path);edit={...edit,content:file?.content??'',hash:file?.hash,revision:workspace.revision};conflict=null;message='';
  }
  function requestUpdate(endpoint,method,body,done){return perform(async token=>{
    const result=await mutate(path()+endpoint,method,body);if(!current(token))return;
    if(result.workspace)snapshot(result);
    await loadLists(token);if(current(token))message=done;
  });}
  async function exportFile(token,format){
    const {archive}=await request(path()+'/export');if(!current(token))return;
    takeArchive(archive);
    const blob=format==='zip'?zipArchive(archive):new Blob([JSON.stringify(archive,null,2)],{type:'application/json'});
    const filename='tormie-workspace-v'+archive.revision+'.'+format;
    if(onExport){const result=await onExport({blob,filename,isCurrent:()=>current(token)});if(result?.cancelled)return;}
    else{const url=URL.createObjectURL(blob),link=root.ownerDocument.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    if(current(token))message=tr('agent.mdWorkspaceExported');
  }
  function bind(node){
    node.addEventListener('click',event=>{
      const control=event.target.closest('[data-md-action]');if(!control||!present()||root!==node)return;
      const {mdAction:action,mdValue:value}=control.dataset;
      if(action==='retry')return void reload();
      if(action==='enroll'){
        const seed=macSeed();if(!seed)return;
        return void requestUpdate('/enroll','POST',seed,tr('agent.mdMacEnrolled'));
      }
      if(action==='section')return jumpToSection(value);
      if(action==='file')return begin(fileFor(value),value);
      if(action==='source'){
        const [i,j]=value.split(':').map(Number),source=proposals[i]?.sources?.[j];
        if(source)void perform(async()=>onOriginal?.(structuredClone(source)),{redrawStart:false});
        return;
      }
      if(action==='new'){newDirectory=value;render();return;}
      if(action==='cancel-new'){newDirectory=null;render();return;}
      if(action==='close-file'){edit=null;conflict=null;render();return;}
      if(action==='keep-latest'||action==='use-latest'){reloadTarget();if(action==='use-latest')edit.text=edit.content;render();return;}
      if(action==='remove-file')return void save(true);
      if(action==='bootstrap')return void requestUpdate('/bootstrap','POST',{action:value,expected_revision:workspace.revision},tr('agent.mdSetupCompleted'));
      if(action==='heartbeat'){
        const task=tasks[Number(value)];if(!task)return;
        const runner=node.querySelector('[data-md-runner="'+Number(value)+'"]')?.value;
        return void requestUpdate('/heartbeat/'+encodeURIComponent(task.key??task.id),'POST',{enabled:!task.enabled,expected_revision:workspace.revision,...(runner?{runner_agent_id:runner}:{})},task.enabled?tr('agent.mdTaskPaused'):tr('agent.mdTaskEnabled'));
      }
      if(action==='export')return void perform(token=>exportFile(token,value));
      if(action==='cancel-import'){importDraft=null;render();return;}
      if(action==='apply-import'&&importDraft)return void perform(async token=>{
        const result=await mutate(path()+'/import','POST',importDraft.payload);if(!current(token))return;snapshot(result);importDraft=null;await loadLists(token);if(current(token))message=tr('agent.mdWorkspaceImported');
      });
      if(action==='revoke-grant')return void perform(async token=>{
        const grant=grants[Number(value)];if(!grant)return;
        await request(path()+'/grants/'+encodeURIComponent(grant.id),{method:'DELETE'});if(current(token)){await loadLists(token);if(current(token))message=tr('agent.mdAccessRevoked');}
      });
      if(action==='copy-grant'&&accessToken)return void perform(async token=>{await navigator.clipboard.writeText(accessToken);if(current(token))message=tr('agent.mdCredentialCopied');},{redrawStart:false});
      if(action==='hide-grant'){accessToken='';render();}
    });
    node.addEventListener('input',event=>{
      if(!present()||root!==node)return;
      const field=event.target,form=field.form;
      if(edit&&field.name==='workspace-markdown')edit.text=field.value;
      if(form?.dataset.mdForm==='proposal'){
        const proposal=proposals[Number(form.dataset.proposalIndex)];if(!proposal)return;
        proposalEdit={id:proposal.id,changes:proposedChanges(proposal,form)};
      }
      if(form?.dataset.mdForm==='grant')grantDraft=grantInput(form);
    });
    node.addEventListener('change',event=>{
      const picker=event.target;if(!present()||root!==node||!['workspace-import','workspace-folder'].includes(picker.name))return;
      const files=[...picker.files],folder=picker.name==='workspace-folder';
      void perform(async token=>{
        const archive=await filesToImport(files,folder);if(!archive||!current(token))return;
        const payload={expected_revision:workspace.revision,...archive};
        const {preview}=await mutate(path()+'/import/preview','POST',payload);if(!current(token))return;
        importDraft={payload,preview};
      });
    });
    node.addEventListener('submit',event=>{
      const form=event.target,action=form.dataset.mdForm;if(!action||!present()||root!==node)return;
      event.preventDefault();
      if(action==='save')return void save();
      if(action==='new'){const file=form.elements.filename.value.trim();if(!file)return;return begin(undefined,form.dataset.directory+file);}
      if(action==='settings')return void requestUpdate('/settings','PATCH',{expected_revision:workspace.revision,timezone:form.elements.timezone.value,auto_journal:form.elements.auto_journal.checked,
        ...(form.elements.allow_offline?{allow_offline:form.elements.allow_offline.checked}:{})},tr('agent.mdSettingsSaved'));
      if(action==='restore')return void requestUpdate('/restore','POST',{expected_revision:workspace.revision,revision:Number(form.elements.revision.value)},tr('agent.mdRevisionRestored'));
      if(action==='grant')return void perform(async token=>{
        const {token:issued}=await mutate(path()+'/grants','POST',grantInput(form));if(!current(token))return;
        accessToken=present()?issued??'':'';grantDraft={name:'',read_paths:[],propose_paths:[],allow_sources:false};await loadLists(token);
        if(current(token))message=issued?tr('agent.mdExternalAccessCreated'):tr('agent.mdCredentialGone');
      });
      if(action==='proposal')return void perform(async token=>{
        const proposal=proposals[Number(form.dataset.proposalIndex)],decision=event.submitter?.value??'approve';if(!proposal||!pendingProposal(proposal))return;
        const changes=proposedChanges(proposal,form),modified=JSON.stringify(changes)!==JSON.stringify(proposal.changes);
        const result=await mutate(path()+'/proposals/'+encodeURIComponent(proposal.id)+'/review','POST',{action:decision,expected_revision:workspace.revision,
          proposal_version:proposal.version??proposal.proposal_version,...(modified&&decision!=='reject'?{changes}:{})});
        if(!current(token))return;if(result.workspace)snapshot(result);proposalEdit=null;await loadLists(token);
        if(current(token))message={approve:tr('agent.mdProposalApproved'),reject:tr('agent.mdProposalRejected'),rebase:tr('agent.mdProposalRebased')}[decision];
      });
    });
  }
  function proposedChanges(proposal,form){return (proposal.changes??[]).map((change,i)=>change.op==='delete'?change:{...change,content:form.elements['proposal-'+i]?.value??change.content});}
  function grantInput(form){const data=new FormData(form);return {name:String(data.get('name')??'').trim(),read_paths:data.getAll('read_paths'),propose_paths:data.getAll('propose_paths'),allow_sources:data.has('allow_sources')};}
  function reset(){generation++;root=null;agent=null;workspace=null;busy=false;message='';edit=null;conflict=null;importDraft=null;proposals=[];grants=[];tasks=[];listErrors={};newDirectory=null;accessToken='';proposalEdit=null;enrollmentRequired=false;grantDraft={name:'',read_paths:[],propose_paths:[],allow_sources:false};keys.clear();}
  return {mount(node,id){
    if(agent!==id){reset();agent=id;}
    if(!node||node===root)return;
    root=node;bind(node);render();if(!workspace&&!busy)void reload();
  },async openGuide(){
    const token=generation;
    if(!busy && (!edit || edit.text===edit.content)){edit=null;await reload();}
    else await loading;
    if(!current(token)||!present()||!fileFor('AGENTS.md'))return;
    begin(fileFor('AGENTS.md'));
    jumpToSection('Proactive Mode');
  },unmount(){if(root){root=null;accessToken='';}},refresh:reload,reset};
}
