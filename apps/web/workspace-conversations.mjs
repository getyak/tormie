import {browserCardCache} from './web-opening.mjs';
import {cardHead,recentChatRows} from './conversation-timeline.mjs';
import {workTarget,exact} from './work-target.mjs';
export {workTarget};
import {mountPermissions} from './saved-permissions.mjs';
import {createAccountConversation, readNoteUpdateDraft} from './account-conversation.mjs';
import {workspaceIdentity,identityKey} from './workspace-drafts.mjs';
import {presentation} from './interface-language.mjs';
import {icon} from './desktop-icons.mjs';
import {discussionClose} from './desktop-companion.mjs';
import {desktopCard} from './desktop-view.mjs';
import {citationPassageOffset} from './card-citation-core.mjs';
import {noteReviewCard,noteReviewDialog} from './note-review.mjs';
import {derivedRecordBody} from './record-text-layer.mjs';

function element(tag,text) {
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  return node;
}
// Keep the original line breaks in selections and in verified passages. Give
// single breaks some breathing room without adding blank lines to the source.
function appendSourceText(parent,text) {
  for (const part of text.split(/((?:\r?\n)+)/)) {
    if (part === '\n' || part === '\r\n') {
      const gap=element('span',part);
      gap.className='source-break';
      parent.append(gap);
    } else if (part) parent.append(part);
  }
}
function sourceCard(heading,body,actions) {
  const surface=element('div');
  surface.className='agent-note-surface discussion-source-card';
  surface.innerHTML=desktopCard({
    classes:'discussion-source-paper', label:heading.querySelector('h3').ariaLabel, heading:heading.outerHTML,
  });
  surface.querySelector('.record-body').append(body);
  if(actions.length) {
    const footer=element('footer');
    footer.append(...actions);
    surface.querySelector('.note-card').append(footer);
  }
  return surface;
}
const coordinate=record=>derivedRecordBody(record)?'derived_transcript':'original_text';
function layerText(record,layer) {
  if(!record)return;
  const body=coordinate(record);
  if(!layer||layer===body)return record.text;
  if(layer==='derived_transcript'&&record.meta?.transcript?.derived===true)return record.meta.transcript.text;
}
function notePreview(record,ref){
  return {...exact(ref),...(ref.source_hash?{source_hash:ref.source_hash}:{}),captured_at:record.captured_at,quote:layerText(record,ref.coordinate)||'',
    assets:record.assets,duration:record.meta?.audio_duration_seconds};
}
async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
function snapshot(result,version,preferRevision=false) {
  const current=result.record?.version===version ? result.record : undefined;
  if(current&&!preferRevision)return current;
  const revision=result.versions?.find(row=>(row.snapshot||row).version===version);
  return revision?.snapshot||revision||current;
}

// All network mutations use the captured account and view. The existing account
// composer alone owns files, message delivery, polling and approval decisions.
export function createConversationWorkspace(options) {
  const {root,drafts,request,getIdentity,onNavigate}=options;
  const owner=workspaceIdentity(getIdentity()), ownerKey=identityKey(owner);
  const managed=options.capabilities?.conversation_context_management===true;
  const focused=options.capabilities?.focused_card_discussions===true;
  const sharedMain=options.capabilities?.shared_agent_conversation===true;
  const cardPane=options.cardPane===true;
  const macDiscussion=cardPane&&options.source==='macos';
  const chatPage=managed && !cardPane && options.composeConversationHeader===true && !options.hasConversationDirectory?.();
  const scopedDirectory=chatPage&&options.capabilities?.conversation_directory_scopes===true;
  const {lang,t}=presentation(getIdentity());
  const filterLabels={'All':t('chat.all'),'Active':t('chat.active'),'Needs attention':t('chat.attention'),'Archived':t('chat.archived')};
  let directoryScope='chat';
  const macNote=()=>macDiscussion&&target?.kind==='card';
  // Capability differences affect the menu contents, not the header layout.
  const macPanel=()=>macDiscussion&&(target?.kind==='card'||!!target?.writing);
  const macChat=()=>macPanel()||options.source==='macos'&&chatPage&&!target?.researchScope&&!target?.researchHistory;
  let panelReturn=null;
  let panelOpener=null,panelRequest=0,discussionSource=null,discussionWorkSerial=0;
  let serial=0,listSerial=0,chat=null,chatReady=false,disposed=false,target=null,context=null,selection={},search='',filter='All',cursor=null,directoryTouched=false;
  const live=token=>!disposed && token===serial && identityKey(workspaceIdentity(getIdentity()))===ownerKey;
  const assertLive=token=>{if(!live(token))throw new Error(t('conv.conversationChanged'));};
  const status=element('p');status.setAttribute('role','status');
  const shelf=element('details'),summary=element('summary',t('desktop.conversations')),directory=element('section');
  shelf.className='conversation-directory';shelf.append(summary,directory);
  if(chatPage){
    shelf.id='side-chats-'+crypto.randomUUID();
    summary.hidden=true;
    directory.setAttribute('aria-label',t('chat.history'));
    root.dataset.chatPage='';
  }
  let drawerButton,sourceToggle,previewObserver;
  const tools=element('div'),headerTools=element('div'),panel=element('section'),detail=element('div');
  headerTools.className='discussion-toolbar conversation-header-tools';
  tools.className='discussion-toolbar';panel.className='discussion-inspection';detail.className='discussion-detail';
  if(chatPage)panel.id='chat-sources-'+crypto.randomUUID();
  root.classList.add('discussion-workspace');root.append(shelf,tools,status,panel,detail);
  summary.addEventListener('click',()=>{directoryTouched=true;});
  const directoryWidth=matchMedia('(min-width:1120px)');
  const resizeDirectory=()=>{if(!chatPage&&!disposed&&managed&&!shelf.hidden&&!directoryTouched&&!selection.card)shelf.open=directoryWidth.matches;};
  directoryWidth.addEventListener('change',resizeDirectory);
  function button(label,fn) {
    const node=element('button',label);node.type='button';
    node.onclick=async()=>{
      const token=serial;
      try{
        assertLive(token);
        if((cardPane||macChat())&&(tools.contains(node)||headerTools.contains(node))){
          const menu=node.closest('.discussion-more-actions')?.parentElement;
          if(menu){menu.open=false;menu.querySelector('summary').focus({preventScroll:true});}
          else node.focus({preventScroll:true});
        }
        await fn();
      }catch(error){if(live(token))status.textContent=error.message;}
    };
    return node;
  }
  async function call(path,opts={},token=serial) {
    assertLive(token);
    const result=await request(path,{...opts,identity:owner,expectedOrigin:owner.origin,expectedGeneration:owner.generation,expectedUserID:owner.userId});
    assertLive(token);return result;
  }
  async function readSnapshot(ref, token = serial) {
    const path = '/records/' + encodeURIComponent(ref.record_id);
    if (options.capabilities?.exact_record_versions !== true) {
      const result = await call(path, {}, token);
      return { saved: snapshot(result, ref.version, !!ref.range_codepoints), current: { version: result.record.version, coordinate: coordinate(result.record) } };
    }
    try {
      const { record, current } = await call(path + '/versions/' + encodeURIComponent(ref.version), {}, token);
      return { saved: record?.id === ref.record_id && record.version === ref.version ? record : null, current };
    } catch (error) {
      assertLive(token);
      if (error.status === 404 && error.code === 'source_version_missing') return { saved: null };
      throw error;
    }
  }
  const write=(path,method,body,key=crypto.randomUUID())=>call(path,{method,body,idempotencyKey:key});
  const remembered='conversation-last-selection';
  const sideDraftPrefix='conversation-side-chat-draft:';
  const sideDraftKey=id=>sideDraftPrefix+id;
  const lockSideDraft=(id,operation)=>navigator.locks?.request?
    navigator.locks.request('tormie-side-chat:'+ownerKey+':'+id,operation):operation();
  function setDrawer(open,{restoreFocus=false}={}) {
    shelf.open=open;
    drawerButton?.setAttribute('aria-expanded',String(open));
    if(open && chatPage){directoryControls();directory.querySelector('input').focus({preventScroll:true});}
    if(restoreFocus)drawerButton?.focus({preventScroll:true});
  }
  // The header mounts before history finishes loading on Mac. Don't move
  // focus out of a control the user has already opened in the new chat.
  function canFocusAfterOpen(opening){
    return live(opening)&&!shelf.open&&!panel.firstChild&&!headerTools.querySelector('details[open]')&&
      !detail.contains(document.activeElement);
  }
  async function openSideDraft(saved){
    const token=serial;
    const value=saved?{agentID:saved.agentID,topic:saved.topic,...(saved.conversationID?{conversationID:saved.conversationID}:{})}:{agentID:chat?.selectedAgent()?.id||'tormie',topic:{id:crypto.randomUUID(),title:'',sources:[]}};
    if(!saved)await drafts.save(sideDraftKey(value.topic.id),value);
    assertLive(token);
    const opening=serial+1;
    await open(value.conversationID?{conversationID:value.conversationID,sideDraftID:value.topic.id}:value);
    if(canFocusAfterOpen(opening))detail.querySelector('textarea[name=message]')?.focus({preventScroll:true});
  }
  function sideChatLabel(text){
    const label=text.replace(/\s+/gu,' ').trim();
    let length=0;
    for(const {index,segment} of new Intl.Segmenter().segment(label)){
      if(++length>56||index+segment.length>180)return index?label.slice(0,index)+'…':t('conv.sideChat');
    }
    return label||t('conv.sideChat');
  }
  async function localSideDrafts(token){
    const keys=await drafts.keys(sideDraftPrefix);
    const entries=await Promise.all(keys.map(key=>drafts.read(key)));
    const pending=entries.filter(entry=>entry?.topic?.id);
    let legacy=await drafts.read(remembered);
    if(legacy?.conversationID&&legacy.agentID&&!legacy.topic){
      const alias=await drafts.read('conversation-draft-scope:'+legacy.conversationID);
      if(alias?.scope?.startsWith('topic:')&&await hasLocalDraft(legacy.agentID,alias.scope,token)){
        legacy={...legacy,topic:{id:alias.scope.slice(6),title:'',sources:[]}};
      }
    }
    if(legacy?.topic?.id&&!pending.some(entry=>entry.topic.id===legacy.topic.id)){
      const id=legacy.topic.id,marker='conversation-side-chat-migrated:'+id;
      await lockSideDraft(id,async()=>{
        const known=await drafts.read(sideDraftKey(id));
        if(known){pending.push(known);return;}
        if(await drafts.read(marker))return;
        assertLive(token);
        await drafts.save(sideDraftKey(id),legacy);
        await drafts.save(marker,true);
        pending.push(legacy);
      });
    }
    const displayed=await Promise.all(pending.map(async entry=>{
      if(entry.topic.title||entry.conversationID)return entry;
      const suffix=(entry.agentID||'tormie')+':topic:'+entry.topic.id;
      const draft=await drafts.read('account-conversation:'+suffix);
      if(draft?.text?.trim())return {...entry,preview:sideChatLabel(draft.text)};
      if(draft?.references?.length||draft?.reply||entry.topic.id===selection.topic?.id)return entry;
      const media=await drafts.read('account-conversation-media:'+suffix);
      return media?.attachments?.length?entry:null;
    }));
    assertLive(token);
    return displayed.filter(Boolean);
  }
  function action(label,glyph,fn){
    const node=button(label,fn);
    node.insertAdjacentHTML('afterbegin',icon(glyph,16));
    return node;
  }
  function closeControl(fn){
    const close=button('',fn);
    close.className='chat-popover-close';
    close.innerHTML=icon('close',16);
    close.setAttribute('aria-label',t('settings.close'));
    return close;
  }
  function openDrawer(){
    if(panel.hasAttribute('data-sources'))closePanel({restore:false});
    if(!directory.firstChild){
      const create=action(t('chat.new'),'plus',async()=>{
        create.disabled=true;
        try{await openSideDraft();}finally{create.disabled=false;}
      });
      create.className='side-chats-create';
      const heading=element('header');heading.className='chat-popover-heading';
      heading.append(element('h3',t('chat.history')),create,closeControl(()=>setDrawer(false,{restoreFocus:true})));
      directory.append(heading);
    }
    search=directory.querySelector('input')?.value??search;
    setDrawer(true);
  }
  async function choose(row) {
    const value=row?.is_primary?{daily:true}:row?{conversationID:row.id,agentID:row.agent_id}: {daily:true};
    const opening=serial+1;
    await open({...value,rememberSelection:true});
    if(chatPage&&canFocusAfterOpen(opening)){
      const title=detail.querySelector('.chat-identity h2');
      if(title){title.tabIndex=-1;title.focus({preventScroll:true});}
    }
  }
  function directoryControls() {
    let form=directory.querySelector('form'),select=directory.querySelector('select');
    if(!form){
      const input=element('input');input.type='search';input.value=search;
      if(scopedDirectory){
        const group=element('div');group.className='side-chats-scope';
        group.setAttribute('role','group');group.setAttribute('aria-label',t('chat.switch'));
        for(const [scope,title] of [['chat',t('chat.chats')],['notes',t('chat.discussions')]]){
          const choice=button(title,()=>{
            if(directoryScope===scope)return;
            directoryScope=scope;search=input.value;
            return list();
          });
          choice.dataset.directoryScope=scope;
          group.append(choice);
        }
        directory.append(group);
      }
      const submit=button(t('notes.placeholder'),()=>{search=input.value;return list();});submit.className='conversation-search-submit';submit.setAttribute('aria-label',t('notes.placeholder'));submit.innerHTML=icon('search',16);
      form=element('form');form.append(input,submit);form.onsubmit=event=>{event.preventDefault();submit.click();};
      select=element('select');select.setAttribute('aria-label',t('chat.filter'));
      for(const [value,label] of Object.entries(filterLabels))select.append(new Option(label,value));
      select.onchange=()=>{const token=serial;filter=select.value;search=input.value;void list().catch(error=>{if(live(token))status.textContent=error.message;});};
      if(chatPage){
        const controls=element('div');controls.className='side-chats-controls';
        const filterControl=element('label');filterControl.innerHTML=icon('sliders',16);filterControl.append(select);
        controls.append(form,filterControl);directory.append(controls);
        let timer;
        const schedule=()=>{
          clearTimeout(timer);
          timer=setTimeout(()=>{if(input.isConnected&&shelf.open&&input.value!==search)submit.click();},200);
        };
        input.addEventListener('compositionstart',()=>clearTimeout(timer));
        input.addEventListener('compositionend',schedule);
        input.addEventListener('input',event=>{if(!event.isComposing)schedule();});
      }else directory.append(form,select);
    }
    select.value=filter;
    const input=form.querySelector('input');
    if(chatPage){
      select.parentElement.dataset.filtered=String(filter!=='All');
      select.parentElement.title=t('chat.filter')+' · '+filterLabels[filter];
      directory.querySelector('.side-chats-create').hidden=directoryScope==='notes';
    }
    const searchLabel=directoryScope==='notes'?t('chat.searchNotes'):chatPage?t('chat.search'):t('conv.searchConversations');
    input.placeholder=searchLabel;input.setAttribute('aria-label',searchLabel);
    form.querySelector('button').title=searchLabel;
    for(const choice of directory.querySelectorAll('[data-directory-scope]'))
      choice.setAttribute('aria-pressed',String(choice.dataset.directoryScope===directoryScope));
    if(shelf.dataset.focusSearch){delete shelf.dataset.focusSearch;input.focus({preventScroll:true});}
  }
  function chatRow(label,glyph,fn,current,updated){
    const item=button('',fn);
    item.className='chat-history-row';
    item.setAttribute('aria-current',current?'page':'false');
    item.setAttribute('aria-label',label);
    item.innerHTML=icon(glyph,16);
    const name=element('span',label);
    item.append(name);
    item.addEventListener('pointerenter',()=>{
      if(name.scrollWidth>name.clientWidth)item.title=label;
      else item.removeAttribute('title');
    });
    if(current)item.insertAdjacentHTML('beforeend',icon('check',16));
    else if(updated&&Number.isFinite(Date.parse(updated))){
      const date=new Date(updated),now=new Date();
      const format=date.toDateString()===now.toDateString()?{hour:'numeric',minute:'2-digit'}:
        {month:'short',day:'numeric',...(date.getFullYear()!==now.getFullYear()?{year:'numeric'}:{})};
      const time=element('time',date.toLocaleString(lang,format));
      time.dateTime=updated;time.title=date.toLocaleString(lang);
      item.append(time);
      item.setAttribute('aria-description',time.title);
    }
    return item;
  }
  function renderLocalSideDrafts(pending) {
    const results=directory.querySelector('.side-chats-results');
    results.querySelector('.side-chats-local')?.remove();
    const visible=pending.filter(draft=>filter==='All'&&(!search||
      (draft.topic.title||draft.preview||'').toLowerCase().includes(search.toLowerCase())));
    if(!visible.length)return;
    const local=element('div');local.className='side-chats-local';
    local.append(element('h4',t('chat.drafts')));
    for(const draft of visible){
      const title=draft.topic.title||draft.preview||t('chat.resume');
      const resume=chatRow(title,'edit',()=>openSideDraft(draft),draft.topic.id===selection.topic?.id);
      resume.setAttribute('aria-label',t('chat.resume')+' · '+title);
      local.append(resume);
    }
    results.prepend(local);
  }
  async function list(more=false) {
    const ticket=++listSerial,view=serial;
    const currentList=()=>ticket===listSerial&&live(view);
    const notes=directoryScope==='notes';
    const params=new URLSearchParams({view:'workspace',q:search,limit:'30',archived:String(filter==='Archived')});
    if(scopedDirectory)params.set('directory_scope',directoryScope);
    if(filter==='Needs attention'||filter==='Active')params.set('activity',filter==='Active'?'active':'attention');
    if(more&&cursor)params.set('cursor',cursor);
    if(!more)cursor=null;
    directoryControls();
    let results=directory.querySelector('.side-chats-results');
    if(!results){results=element('div');results.className='side-chats-results';directory.append(results);}
    let pending=[];
    if(!more){
      const loading=element('p',chatPage?t('chat.loading'):notes?t('conv.loadingDiscussions'):t('conv.loadingConversations'));
      loading.className='side-chats-loading';loading.setAttribute('role','status');
      results.replaceChildren(loading);
      results.scrollTop=0;
      if(chatPage&&!notes){
        pending=await localSideDrafts(view);
        if(!currentList())return;
        renderLocalSideDrafts(pending);
      }
    }
    let result;
    try{result=await call('/conversations?'+params,{},view);}
    catch(error){
      if(!currentList())return;
      if(!chatPage||more)throw error;
      results.querySelector('.side-chats-loading')?.replaceWith(element('p',t('chat.failed')),button(t('windows.retry'),()=>list()));return;
    }
    if(!currentList())return;
    if(!more){
      results.replaceChildren();
      if(!chatPage)results.append(button(t('conv.newTopic'),()=>pickSources(true)));
      if(!notes&&!search&&filter==='All'){
        const current=target?.kind==='daily'||target?.kind==='primary';
        const daily=chatPage?chatRow(t('notes.main'),'conversation',()=>choose(null),current):button(t('chat.withAgent',{name:'Tormie'}),()=>choose(null));
        daily.setAttribute('aria-current',current?'page':'false');results.append(daily);
      }
      if(chatPage){
        const delivered=pending.filter(draft=>result.conversations.some(row=>row.id===draft.conversationID));
        if(delivered.length){
          pending=pending.filter(draft=>!delivered.includes(draft));
          void Promise.all(delivered.map(draft=>drafts.remove(sideDraftKey(draft.topic.id)))).catch(()=>{});
        }
        renderLocalSideDrafts(pending);
        if(result.conversations.some(row=>!row.is_primary)||search||filter!=='All')
          results.append(element('h4',filter!=='All'?filterLabels[filter]:search?t('notes.results'):t('chat.recent')));
      }
    }
    results.querySelector('[data-more]')?.remove();
    const rows=result.conversations.filter(row=>!row.is_primary||search||filter!=='All');
    for(const row of rows){
      if(chatPage){
        const glyph=row.is_note_research?'search':row.kind==='card'?'records':'conversation';
        results.append(chatRow(row.is_primary?t('notes.main'):row.title,glyph,()=>choose(row),row.id===target?.conversationID,row.updated_at));
        continue;
      }
      const item=button(row.is_primary?t('chat.withAgent',{name:'Tormie'}):row.title,()=>choose(row));
      item.title=row.title;item.setAttribute('aria-current',row.id===target?.conversationID?'page':'false');results.append(item);
    }
    const workRows=!more&&['Needs attention','Active'].includes(filter)
      ?result.note_work.filter(row=>filter==='Active'?row.status!=='failed':['failed','awaiting_approval'].includes(row.status))
      :[];
    if(workRows.length){
      results.append(element('h3',chatPage?t('chat.work'):t('conv.noteWork')));
      for(const work of workRows)results.append(button(t(['failed','awaiting_approval'].includes(work.status)?'chat.attention':'chat.active')+' · '+(work.text||t('chat.feedback')),()=>open(workTarget(work))));
    }
    if(chatPage&&!more&&!rows.length&&!workRows.length){
      const empty=element('p',t(search||filter!=='All'?'chat.noMatch':notes?'chat.emptyNotes':'chat.empty'));
      empty.className='side-chats-empty';results.append(empty);
    }
    cursor=result.next_cursor;
    if(cursor){const next=button(t('chat.more'),()=>list(true));next.dataset.more='';results.append(next);}
  }
  root.addEventListener('keydown',event=>{
    if(chatPage&&shelf.open&&event.key==='Escape'&&!event.isComposing&&event.keyCode!==229){
      event.preventDefault();event.stopPropagation();setDrawer(false,{restoreFocus:true});return;
    }
    if(chatPage||!managed||event.isComposing||event.key.toLowerCase()!=='k'||!(event.metaKey||event.ctrlKey))return;
    const notesSearch=document.getElementById('searchRecordsButton');
    if(options.source==='web'&&notesSearch){event.preventDefault();notesSearch.click();return;}
    if(shelf.hidden)return;
    event.preventDefault();
    if(shelf.open&&directory.querySelector('input[type=search]'))directory.querySelector('input[type=search]').focus();
    else {shelf.dataset.focusSearch='true';shelf.open=true;}
  });
  shelf.ontoggle=()=>{
    const token=serial;
    if(shelf.open&&managed)void list().catch(error=>{if(live(token))status.textContent=error.message;});
  };
  if(chatPage){
    const dismiss=event=>{
      if(reader?.dialog.contains(event.target))return;
      if(shelf.open&&!shelf.contains(event.target)&&!drawerButton?.contains(event.target))setDrawer(false);
      if(panel.hasAttribute('data-sources')&&!panel.contains(event.target)&&!sourceToggle?.contains(event.target))
        closePanel({restore:false});
      const menu=headerTools.querySelector('details[open]');
      if(menu&&!menu.contains(event.target))menu.open=false;
    };
    root.addEventListener('pointerdown',dismiss);
    root.addEventListener('focusin',dismiss);
  }
  let reader;
  function dismissReader(restore=true) {
    if (!reader) return;
    ++panelRequest;
    const {dialog,opener}=reader;
    reader=null;
    chat?.holdFocus(opener);
    dialog.close();
    dialog.remove();
    if(restore)chat?.restoreFocus(opener);
  }
  function closePanel({restore=true,toComposer=false}={}){
    ++panelRequest;
    dismissReader(restore&&!toComposer);
    previewObserver?.disconnect();
    panelReturn=null;
    const sourcesOpen=panel.hasAttribute('data-sources');
    delete panel.dataset.sources;
    sourceToggle?.setAttribute('aria-expanded','false');
    panel.replaceChildren();
    if(sourcesOpen&&restore&&!toComposer)sourceToggle?.focus({preventScroll:true});
    delete panel.dataset.resultOrigin;
    if (!cardPane && restore && toComposer) {
      chat?.restoreFocus(detail.querySelector('textarea[name=message]'));
    }
    if(cardPane){
      detail.inert=false;
      const opener=panelOpener;
      panelOpener=null;
      if(restore){
        chat?.holdFocus(opener);
        const destination=toComposer?detail.querySelector('textarea[name=message]'):
          opener?.isConnected?opener:detail.querySelector('.conversation-agent-avatar');
        if(chat)chat.restoreFocus(destination);
        else destination?.focus({preventScroll:true});
      }
    }
  }
  function renderPanel(nodes, heading, returnToSources=false){
    previewObserver?.disconnect();
    panelReturn=returnToSources?inspectContext:null;
    dismissReader(false);
    ++panelRequest;
    if(chatPage){
      if(shelf.open)setDrawer(false);
      delete panel.dataset.sources;
      sourceToggle?.setAttribute('aria-expanded','false');
    }
    const fromNote=panel.dataset.resultOrigin==='notes';
    const back=button(t('conv.closeDetails'),panelReturn||(()=>closePanel()));
    if(!cardPane){panel.replaceChildren(back,...(heading?[heading]:[]),...nodes);return;}
    if(!panel.firstChild&&!panelOpener&&detail.contains(document.activeElement))panelOpener=document.activeElement;
    const header=element('header');
    const closePane=async()=>{
      try{await options.onClose();}catch(error){if(!disposed)status.textContent=error.message;}
    };
    if(!fromNote){
      back.innerHTML=icon('left',16);back.append(t(panelReturn?'chat.sources':'chat.backDiscussion'));
      header.append(back);
    }
    if(fromNote||target?.kind==='card'||macPanel())header.append(discussionClose(t,closePane,options.paneMode));
    const body=element('div');body.className='discussion-inspection-body';body.append(...nodes);
    // A note reply can finish loading after the user starts writing beside it.
    // Keep focus in the editor so its empty-draft blur handler won't close it.
    const active=document.activeElement;
    const editingOutside=fromNote&&!panel.contains(active)&&
      (active?.isContentEditable||active?.matches('input,textarea,[role="textbox"]'));
    panel.replaceChildren(header,...(heading?[heading]:[]),body);
    detail.inert=true;
    if(!editingOutside)header.firstElementChild.focus({preventScroll:true});
  }
  const showPanel=(...nodes)=>renderPanel(nodes);
  panel.addEventListener('keydown',event=>{
    if((!cardPane&&!panel.hasAttribute('data-sources'))||event.key!=='Escape'||event.defaultPrevented||event.isComposing||event.keyCode===229)return;
    event.preventDefault();event.stopPropagation();
    if(panel.dataset.resultOrigin==='notes')void options.onClose();
    else if(panelReturn)panelReturn();
    else closePanel();
  });
  async function beginNoteUpdateDraft(ref) {
    const activePanel = panelRequest;
    const selectedChat = chat;
    const isCurrent = () => activePanel === panelRequest && selectedChat === chat && selectedChat?.isShowingMain();
    if (!isCurrent()) return;
    try {
      await selectedChat.draftNoteEdit(ref, { isCurrent });
    } catch (error) {
      if (!isCurrent()) return;
      if (!reader) throw error;
      const footer=reader.dialog.querySelector('footer');
      footer.querySelector('[role=alert]')?.remove();
      const notice=element('span',error.message);
      notice.setAttribute('role','alert');
      footer.prepend(notice);
      return;
    }
    if (isCurrent()) { status.textContent = ''; closePanel({ toComposer: true }); }
  }
  function openReader(ref,opener,entries) {
    const group=entries?.filter(item=>item.record_id&&Number.isSafeInteger(item.version)&&item.version>0);
    const selected=group?.findIndex(item=>item.record_id===ref.record_id&&item.version===ref.version
      &&item.coordinate===ref.coordinate&&item.quote===ref.quote)??-1;
    const refs=selected<0?[ref]:group;
    const dialog=element('dialog');
    dialog.className='chat-source-reader';
    dialog.setAttribute('aria-label',t('conv.sourceReader'));
    const header=element('header'), content=element('article'), footer=element('footer');
    const list=element('nav'), count=element('span'), meta=element('div');
    list.setAttribute('aria-label',t('chat.sources'));
    list.append(element('h2',t('chat.sources')));
    function control(name,glyph,action){
      const control=button('',action);
      control.title=name;
      control.setAttribute('aria-label',name);
      control.innerHTML=icon(glyph,16);
      return control;
    }
    let index=0;
    const previous=control(t('conv.previousSource'),'left',()=>select(index-1));
    const next=control(t('conv.nextSource'),'right',()=>select(index+1));
    const close=control(t('conv.closeDetails'),'close',()=>dismissReader());
    close.autofocus=true;
    meta.setAttribute('aria-live','polite');
    header.append(meta);
    if(refs.length>1){
      header.append(previous,count,next);
      dialog.append(list);
    }
    header.append(close);
    content.tabIndex=0;
    dialog.append(header,content,footer);
    const rows=refs.map((item,i)=>{
      const row=button('',()=>select(i));
      const excerpt=item.quote?.trim()||item.assets?.[0]?.filename||
        (item.coordinate==='derived_transcript'?t('capture.derivedTranscript'):t('chat.originalText'));
      row.append(element('small',String(i+1).padStart(2,'0')),element('span',excerpt.slice(0,180)));
      list.append(row);
      return row;
    });
    const token=serial;
    async function select(i){
      if(!refs[i]||!live(token)||reader?.dialog!==dialog)return;
      index=i;
      rows.forEach((row,n)=>row.setAttribute('aria-current',String(n===i)));
      if(list.isConnected)rows[i].scrollIntoView({block:'nearest'});
      previous.disabled=i===0;
      next.disabled=i===refs.length-1;
      count.textContent=(i+1)+' / '+refs.length;
      meta.textContent=t('library.source');
      footer.replaceChildren();
      content.textContent=t('ios.libraryLoadingSource');
      const active=++panelRequest;
      try{
        const {heading,body,actions,mark}=await sourceContent(refs[i],token);
        if(active!==panelRequest||!live(token)||reader?.dialog!==dialog)return;
        meta.replaceChildren(heading);
        content.replaceChildren(body);
        footer.append(...actions);
        content.scrollTop=mark?mark.getBoundingClientRect().top-content.getBoundingClientRect().top+content.scrollTop-48:0;
      }catch{
        if(active!==panelRequest||!live(token)||reader?.dialog!==dialog)return;
        content.replaceChildren(element('p',t('conv.sourceLoadFailed')),button(t('prefs.tryAgain'),()=>select(i)));
      }
    }
    dialog.oncancel=event=>{event.preventDefault();dismissReader();};
    dialog.onclick=event=>{
      const bounds=dialog.getBoundingClientRect();
      if(event.target===dialog&&(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom))dismissReader();
    };
    dialog.onkeydown=event=>{
      if(event.isComposing||event.altKey||event.metaKey||event.ctrlKey||event.shiftKey)return;
      if(event.key==='Escape'){
        event.preventDefault();event.stopPropagation();dismissReader();return;
      }
      if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
        event.preventDefault();
        void select(index+(event.key==='ArrowLeft'?-1:1));
      }
    };
    // A note opened from Sources returns to the same row and scroll position.
    if(!panel.contains(opener))closePanel({restore:false});
    reader={dialog,opener};
    root.append(dialog);
    dialog.showModal();
    return select(Math.max(0,selected));
  }
  async function sourceView(ref,back,opener=document.activeElement,entries) {
    if(chatPage&&!back)return openReader(ref,opener,entries);
    const ticket=++panelRequest, token=serial;
    let result;
    try{result=await sourceContent(ref,token);}
    catch(error){if(ticket===panelRequest&&live(token))throw error;return;}
    const {heading,body,actions,mark}=result;
    if(ticket!==panelRequest||!live(token))return;
    if(cardPane&&!panel.firstChild&&detail.contains(opener))panelOpener=opener;
    const fromSources=macPanel()&&back===inspectContext;
    const navigation=back&&!fromSources?[button(t('library.back'),back)]:[];
    if(macNote()&&discussionSource&&ref.record_id===discussionSource.record_id&&ref.version===discussionSource.version
        &&(!ref.coordinate||ref.coordinate===discussionSource.coordinate)&&body.classList.contains('discussion-source-text')){
      const note={...exact(discussionSource),quote:discussionSource.preview||''};
      if(focused&&options.onMainReference)actions.push(action(t('chat.sourceDraft'),'conversation',()=>options.onMainReference(note)));
      if(options.onFollowUp)actions.push(action(t('chat.sourceFollow'),'annotation',()=>options.onFollowUp(note)));
    }
    if(cardPane && body.classList.contains('discussion-source-text')) {
      renderPanel([sourceCard(heading,body,actions),...navigation],null,fromSources);
    } else renderPanel([body,...actions,...navigation],heading,fromSources);
    const scroller = mark?.closest('.discussion-inspection-body');
    if (scroller) scroller.scrollTop = mark.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight / 3;
  }
  async function sourceContent(ref,token) {
    let old,current;
    try{({saved:old,current}=await readSnapshot(ref,token));}
    catch(error){
      if(error.status!==404 && error.code!=='not_found')throw error;
    }
    const checkHash = ref.source_hash && (options.capabilities?.exact_record_versions === true || ref.range_codepoints);
    const verified = !old || old.id === ref.record_id && old.version === ref.version
      && (!checkHash || await digest(JSON.stringify(old)) === ref.source_hash);
    if (!verified) {
      return {heading:element('h3',t('conv.sourceVersion',{version:ref.version})),body:element('p',t('conv.sourceMismatch')),actions:[]};
    }
    const layer=ref.coordinate||(old&&coordinate(old));
    const text = layerText(old, layer);
    const heading = element('div');
    heading.className = 'discussion-source-heading';
    const label = element('small',layer==='derived_transcript'?t('capture.derivedTranscript'):t('chat.originalText'));
    const title = element('h3',t('conv.sourceVersion',{version:ref.version}));
    if (cardPane || reader) {
      title.setAttribute('aria-label',title.textContent);
      title.setAttribute('aria-description',label.textContent);
      title.textContent = label.textContent;
      label.textContent = t('record.versionLabel',{version:ref.version});
      if(macPanel()){
        title.textContent=t(layer==='derived_transcript'?'view.transcript':'chat.originalText');
        label.textContent=t('chat.sourceVersion',{n:ref.version});
      }
    }
    heading.append(title,label);
    if (Number.isFinite(Date.parse(old?.captured_at))) {
      const time = element('time',new Date(old.captured_at).toLocaleDateString([], {year:'numeric',month:'short',day:'numeric'}));
      time.dateTime = old.captured_at;
      if (cardPane || reader) heading.append(time);
      else label.append(' · ',time);
    }
    const body = element('p');
    body.className = 'discussion-source-text';
    const offset = typeof text === 'string' ? citationPassageOffset(text,ref) : -1;
    let mark;
    if (offset >= 0 && ref.quote.trim() && ref.quote.trim() !== text.trim()) {
      mark = element('mark');
      appendSourceText(body,text.slice(0,offset));
      appendSourceText(mark,ref.quote);
      body.append(mark);
      appendSourceText(body,text.slice(offset+ref.quote.length));
    } else appendSourceText(body,text ?? t('conv.sourceLayerUnavailable'));
    const actions = [];
    if (options.capabilities?.note_edit_proposals === true && chat?.isShowingMain() && chat.selectedAgent().id === 'tormie' && layer === 'original_text' && current?.version === ref.version && text?.trim()) {
      const draft=button(t('ios.draftNoteUpdate'), () => beginNoteUpdateDraft({
        ...exact(ref), ...(ref.source_hash ? { source_hash: ref.source_hash } : {}), coordinate: layer, quote: text,
      }));
      if(cardPane)draft.insertAdjacentHTML('afterbegin',icon('edit',14));
      actions.push(draft);
    }
    return {heading,body,actions,mark};
  }
  async function loadNoteEdit(message) {
    return (await call('/messages/' + encodeURIComponent(message.id) + '/note-edit')).proposal;
  }
  async function saveNoteEdit(message,proposal) {
    const response = await write('/records/' + encodeURIComponent(proposal.record_id) + '/note-edit', 'POST', {
      message_id: message.id, expected_version: proposal.base_version,
    }, 'note-edit:' + message.id);
    const record = response.record;
    if (record?.id !== proposal.record_id || record.version !== proposal.base_version + 1 || record.text !== proposal.text
      || record.meta?.note_edit?.message_id !== message.id) throw new Error(t('notes.unconfirmed'));
    options.onSaved?.(response, { kind: 'record', id: record.id });
    return record;
  }
  function noteEditView(message,update) {
    return noteReviewCard({t,update,load:()=>loadNoteEdit(message),
      save:proposal=>saveNoteEdit(message,proposal),
      open:(opener,show)=>reviewNoteEdit(message,opener,show)});
  }
  async function reviewNoteEdit(message,opener,show) {
    const ticket=++panelRequest;
    const proposal=await loadNoteEdit(message);
    if(ticket!==panelRequest)return;
    show(proposal);
    status.textContent='';
    closePanel({restore:false});
    const save=async()=>{
      try{
        const record=await saveNoteEdit(message,proposal);
        show({...proposal,base_text:proposal.current_text,applied_version:record.version});
        return record;
      }catch(error){
        if(reader?.dialog===dialog && error.status===409 && ['version_conflict','note_edit_target_changed'].includes(error.code)){
          await reviewNoteEdit(message,opener,show);
        }
        throw error;
      }
    };
    const restart=chat?.selectedAgent().id==='tormie' && proposal.current_text.trim() ? ()=>beginNoteUpdateDraft({
      record_id:proposal.record_id,version:proposal.current_version,coordinate:'original_text',quote:proposal.current_text,
    }) : null;
    const dialog=noteReviewDialog({proposal,t,save,restart,close:()=>dismissReader()});
    reader={dialog,opener};
    root.append(dialog);
    dialog.showModal();
  }
  async function reviewNoteTarget(item) {
    const ticket = ++panelRequest;
    const target = item.deliveryBody?.note_edit_target;
    if (!target) throw new Error(t('conv.retainedNoteChoice'));
    const first = await readSnapshot(target);
    if (ticket !== panelRequest) return;
    const next = { ...target, version: first.current?.version, coordinate: 'original_text' };
    if (!next.version || first.current?.coordinate !== 'original_text') throw new Error(t('conv.currentNoteUnavailable'));
    const latest = next.version === target.version ? first : await readSnapshot(next);
    if (ticket !== panelRequest) return;
    const text = layerText(latest.saved, 'original_text');
    if (!text?.trim() || latest.current?.version !== next.version || latest.current.coordinate !== 'original_text') throw new Error(t('conv.noteChangedReview'));
    status.textContent = '';
    showPanel(element('h3', t('chat.reviewUpdatedNote')), element('h4', t('conv.currentVersion',{version:next.version})), element('p', text),
      button(t('ios.draftUseCurrent'), async () => {
        const activePanel = panelRequest;
        await chat.recover(item, { noteEditSource: { ...next, quote: text }, isCurrent: () => activePanel === panelRequest });
        if (activePanel === panelRequest) { status.textContent = ''; closePanel({ toComposer: true }); }
      }));
  }
  function sourceButton(ref,back) {
    return button((ref.quote?.slice(0,65)||t('chat.viewSource'))+' · v'+ref.version,()=>sourceView(ref,back));
  }
  async function editSelection(sources){
    if(!selection.topic || target.conversationID)return replaceSources(sources);
    const key=chatPage?sideDraftKey(selection.topic.id):remembered;
    if(chatPage&&(await drafts.read(key))?.creation)throw new Error(t('conv.finishRetryingFirst'));
    selection={...selection,topic:{...selection.topic,sources}};
    await drafts.save(key,selection);
    await open(selection);inspectContext();
  }
  async function replaceSources(sources,excluded=context.excluded_conversations){
    const active=panelRequest,id=target.conversationID,body={expected_revision:context.revision,sources,excluded_conversations:excluded};
    try{context=(await write('/conversations/'+id+'/context','PATCH',body)).context;target.revision=context.revision;if(active===panelRequest)inspectContext();}
    catch(error){if(error.status===409 && live(serial) && target.conversationID===id){showPanel(element('p',t('conv.contextChangedOtherDevice')),button(t('conv.reviewLatestContext'),async()=>{context=(await call('/conversations/'+id+'/context')).context;target.revision=context.revision;inspectContext();}));}else throw error;}
  }
  function showSources(title,content,back){
    if(macPanel()){
      content.classList.add('discussion-sources');
      renderPanel(back?[element('h3',title),content]:[content],null,!!back);
      return;
    }
    setDrawer(false);
    ++panelRequest;
    previewObserver?.disconnect();
    panel.dataset.sources='';
    sourceToggle?.setAttribute('aria-expanded','true');
    const header=element('header');header.className='chat-popover-heading';
    if(back){
      const previous=action(t('chat.sources'),'left',back);
      previous.className='chat-source-back';
      header.append(previous);
    }
    const close=closeControl(()=>closePanel());
    header.append(element('h3',title),close);
    content.classList.add('chat-sources-body');
    panel.replaceChildren(header,content);
    close.focus({preventScroll:true});
  }
  function inspectPermissions(){
    const token=serial;
    const list=element('section'),body=element('div');
    list.className='chat-permissions';
    if(!chatPage&&!macPanel()){
      const title=element('header');
      title.append(element('h3',t('settings.permissions')),button(t('conv.backToContext'),inspectContext));
      list.append(title);
    }
    list.append(element('p',t('approval.intro')),body);
    if(chatPage||macPanel())showSources(t('settings.permissions'),list,inspectContext);
    else showPanel(list);
    return mountPermissions(body,(path,opts)=>call(path,opts,token),t);
  }
  function chatSources(anchor,sources){
    const body=element('div'),section=element('section');
    const add=action(t('chat.add'),'plus',()=>pickSources(false));
    const heading=element('header');
    heading.append(macPanel()?element('h3',t('chat.sources')):element('h4',t('chat.added')),add);
    section.append(heading);
    // The service only sends IDs for inherited notes. Read exact versions
    // as they become visible, leaving a collapsed history completely idle.
    const pending=new WeakMap(),token=serial;
    async function loadPreview(node,ref){
      const {saved}=await readSnapshot(ref,token);
      if(!saved||saved.id!==ref.record_id||saved.version!==ref.version)return;
      if(ref.source_hash&&options.capabilities?.exact_record_versions&&await digest(JSON.stringify(saved))!==ref.source_hash)return;
      if(!live(token)||!panel.contains(node))return;
      const text=layerText(saved,ref.coordinate)?.trim()||saved.assets?.[0]?.filename;
      if(text)node.textContent=text.slice(0,160);
    }
    const observer=new IntersectionObserver(entries=>{
      for(const {target:node,isIntersecting} of entries){
        if(!isIntersecting||!panel.contains(node))continue;
        observer.unobserve(node);
        void loadPreview(node,pending.get(node)).catch(()=>{}); // The reader still offers retry.
      }
    },{root:body});
    function source(ref,removable=false,index){
      const row=element('div');row.className='chat-source-row';
      const label=ref.quote?.trim()||ref.assets?.[0]?.filename||(ref===anchor&&discussionSource?.preview);
      const preview=element('span',label||[t('chat.view'),index].join(' ').trim());
      const view=action('','records',()=>macPanel()?sourceView(ref,inspectContext,view):openReader(ref,view));
      view.append(preview,element('small','v'+ref.version));
      if(!label){pending.set(preview,ref);observer.observe(preview);}
      row.append(view);
      if(removable){
        const remove=closeControl(()=>editSelection(sources.filter(item=>item!==ref)));
        remove.title=t('chat.remove');remove.setAttribute('aria-label',remove.title);
        row.append(remove);
      }
      return row;
    }
    if(anchor)section.append(element('small',t('chat.anchor')),source(anchor));
    for(const ref of sources)section.append(source(ref,true));
    if(!anchor&&!sources.length)section.append(element('p',t('chat.hint')));
    body.append(section);
    const reply=chat?.visibleReply();
    if(reply?.history_sources?.length||reply?.conversation_sources?.length||reply?.memory_manifest?.length){
      const last=element('section');
      last.append(element('h4',t('chat.last')));
      if(reply.history_sources?.length){
        const history=element('details');
        const summary=element('summary',t('chat.earlier',{count:reply.history_sources.length}));
        summary.insertAdjacentHTML('afterbegin',icon('right',15));
        history.append(summary);
        history.addEventListener('toggle',()=>{
          if(history.open&&history.childElementCount===1)
            history.append(...reply.history_sources.map((ref,i)=>source(ref,false,i+1)));
        });
        last.append(history);
      }
      reply.conversation_sources?.forEach((ref,i)=>last.append(action(t('chat.reference',{n:i+1}),'conversation',()=>onEvidence(ref))));
      if(reply.memory_manifest?.length)last.append(action(t('chat.memory'),'book',()=>inspectResult({...reply,id:reply.message_id||reply.id,text:reply.partial_text||reply.text})));
      body.append(last);
    }
    if(options.capabilities?.action_permissions){
      const footer=element('footer');
      const permissions=action(t('settings.permissions'),'shield',inspectPermissions);
      permissions.insertAdjacentHTML('beforeend',icon('right',15));
      footer.append(permissions);body.append(footer);
    }
    showSources(t('chat.sources'),body);
    previewObserver=observer;
  }
  function inspectContext(){
    const anchor=context?.anchor||target.cardContext,sources=context?.sources||[];
    if(chatPage||macPanel())return chatSources(anchor,sources);
    const nodes=[element('h3',t('conv.selectedNotes'))];
    if(anchor)nodes.push(element('small',t('conv.discussionAnchor')),sourceButton(anchor,inspectContext));
    for(const ref of sources)nodes.push(sourceButton(ref,inspectContext),button(t('agent.removeSource'),()=>editSelection(sources.filter(item=>item!==ref))));
    nodes.push(button(t('chat.add'),()=>pickSources(false)));
    if(options.capabilities?.action_permissions)nodes.push(button(presentation(getIdentity()).t('settings.permissions'),inspectPermissions));
    const reply=chat?.visibleReply();
    if(reply?.history_sources?.length){
      const history=element('details');
      history.className='chat-context-history';
      history.append(element('summary',t('conv.earlierNotesContext',{count:reply.history_sources.length})));
      history.addEventListener('toggle',()=>{
        if(history.open && history.childElementCount===1)
          history.append(...reply.history_sources.map(source=>sourceButton(source,inspectContext)));
      });
      nodes.push(history);
    }
    if(reply?.conversation_sources?.length)nodes.push(element('h4',t('conv.conversationEvidence')),...reply.conversation_sources.map(ref=>button(t('conv.inspectReference'),()=>onEvidence(ref))));
    if(reply?.memory_manifest?.length)nodes.push(button(t('conv.memoryLastReply'),()=>inspectResult({...reply,id:reply.message_id||reply.id,text:reply.partial_text||reply.text})));
    showPanel(...nodes);
  }
  async function pickSources(topic) {
    const compact=chatPage||(!topic&&macPanel());
    const token=serial,form=element('form'),name=element('input'),picked=new Map();
    if(topic){name.placeholder=chatPage?t('chat.titleField'):t('conv.topicTitle');name.setAttribute('aria-label',name.placeholder);form.append(name);}
    const query=element('input'),choices=element('div'),pages=element('div');query.type='search';query.placeholder=compact?t('notes.search'):t('plugins.toolSearch');query.setAttribute('aria-label',query.placeholder);
    let queryText='',requestNumber=0;
    async function load(pageCursor=null){
      const number=++requestNumber,params=new URLSearchParams({limit:'30',q:queryText});
      if(queryText){params.set('match','keywords');params.set('timezone',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');}
      if(pageCursor)params.set('cursor',pageCursor);
      const {records,next_cursor}=await call('/records?'+params,{},token);if(number!==requestNumber)return;
      if(!pageCursor)choices.replaceChildren();
      for(const record of records){
        const ref={record_id:record.id,version:record.version,coordinate:coordinate(record)},id=JSON.stringify(ref);
        const anchor=context?.anchor||target?.cardContext;
        if(!topic && [anchor,...(context?.sources||[])].some(item=>item?.record_id===record.id&&item.version===record.version))continue;
        const label=element('label'),check=element('input');check.type='checkbox';check.checked=picked.has(id);
        check.onchange=()=>{if(check.checked)picked.set(id,ref);else picked.delete(id);};
        label.append(check,document.createTextNode(record.text?.slice(0,100)||t('chat.originalAttachment')));choices.append(label);
      }
      if(compact&&!choices.childElementCount&&!next_cursor)choices.append(element('p',t('notes.empty')));
      pages.replaceChildren();if(next_cursor)pages.append(button(t('chat.moreNotes'),()=>load(next_cursor)));
    }
    const searchNotes=()=>{queryText=query.value;return load();};
    const noteFields=element(topic?'details':'div');
    if(topic){noteFields.className='topic-optional-notes';noteFields.append(element('summary',t('chat.optional')));noteFields.addEventListener('toggle',()=>{if(noteFields.open&&!noteFields.dataset.loaded){noteFields.dataset.loaded='true';void load().catch(error=>{delete noteFields.dataset.loaded;if(live(token))status.textContent=error.message;});}});}
    if(chatPage&&topic)noteFields.querySelector('summary').insertAdjacentHTML('afterbegin',icon('right',15));
    const find=button(compact?t('notes.placeholder'):t('plugins.toolSearch'),searchNotes);
    if(compact){
      const searchBar=element('div');searchBar.className='chat-find-notes';
      searchBar.append(query,find);noteFields.append(searchBar);
      choices.className='chat-note-choices';
    }else noteFields.append(query,find);
    noteFields.append(choices,pages);form.append(noteFields);
    const key=crypto.randomUUID();
    form.onsubmit=e=>{e.preventDefault();if(document.activeElement===query)void searchNotes().catch(error=>{if(live(token))status.textContent=error.message;});else start.click();};
    const start=button(compact?t(topic?'chat.start':'chat.selected'):topic?t('conv.startTopic'):t('chat.selected'),async()=>{
      const refs=[...picked.values()];
      if(topic){
        if(!name.value.trim())throw new Error(chatPage?t('chat.titleRequired'):t('conv.enterTopicTitle'));
        const value={agentID:selection.agentID||'tormie',topic:{id:key,title:name.value.trim(),sources:refs,...(Number.isInteger(context?.latest_space_version)?{space_version:context.latest_space_version}:{})}};
        await drafts.save(chatPage?sideDraftKey(value.topic.id):remembered,value);await open(value);
      }
      else if(target.conversationID || selection.topic)await editSelection([...(context?.sources||[]),...refs]);
      else {for(const ref of refs)await chat.reference(ref,{identity:owner});closePanel({toComposer:true});}
    });form.append(start);
    form.addEventListener('keydown',event=>{if(event.key!=='Enter'||event.isComposing||event.keyCode===229||![name,query].includes(event.target))return;event.preventDefault();if(event.target===name)start.click();else void searchNotes().catch(error=>{if(live(token))status.textContent=error.message;});});
    if(compact){
      if(topic)name.required=true;
      else {
        start.disabled=true;
        choices.addEventListener('change',()=>{start.disabled=!picked.size;});
      }
      showSources(t(topic?'chat.withNotes':'chat.add'),form,topic?null:inspectContext);
    }else {setDrawer(false);showPanel(element('h3',t(topic?'conv.newTopic':'conv.selectNotes')),form);}
    (topic?name:query).focus();if(!topic)await load();
  }
  function noteResultSource(version,preview){
    const source=element('section');
    source.className='note-result-source';
    source.append(element('h4',t('conv.basedOnNote')),element('p',preview||t('conv.savedNoteVersion',{version})));
    return source;
  }
  async function inspectMemory(ref,cited,back,before){
    const path='/agents/'+encodeURIComponent(ref.agent_id)+'/space/memory/'+encodeURIComponent(ref.item_id);
    const ticket=++panelRequest;
    const {current,history,version,next_before}=await call(path+(before?'?before='+before:''));
    if(ticket!==panelRequest)return;
    const refresh=()=>inspectMemory(ref,cited,back);
    const view=element('section');
    view.className='discussion-memory';
    const mark=(name,size=16)=>{
      const node=element('span');
      node.setAttribute('aria-hidden','true');node.innerHTML=icon(name,size);return node;
    };
    const heading=element('div');
    heading.className='memory-heading';
    const title=current?.title||cited.title;
    const name=element('div');
    if(title)name.append(element('small',t('writing.memory')));
    name.append(element('h3',title||t('writing.memory')));
    heading.append(mark('book',21),name);
    view.append(heading);
    const note=element('p');
    note.setAttribute('role','status');
    const same=current?.revision===ref.revision;
    const sources=(parent,item,returnTo)=>{
      for(const source of item.sources||[])parent.append(sourceButton(source,returnTo));
    };
    if(current&&!before){
      const editor=element('div'),actions=element('div');
      actions.className='memory-actions';
      const wording=element('div');
      wording.className='memory-current';
      wording.append(element('small',same?t('conv.savedNowUsed'):t('conv.savedNow')),element('p',current.text));
      if(!current.enabled||!current.source_available)
        wording.append(element('small',!current.enabled?t('conv.disabledFutureReplies'):t('conv.sourceUnavailableInactive')));
      sources(wording,current,refresh);
      const commit=async(action,text)=>{
        if(!view.isConnected||editor.inert)return;
        editor.inert=true;
        try{
          await write(path,'PATCH',{action,text,expected_version:version,expected_revision:current.revision});
          if(view.isConnected)await refresh();
        }catch(error){
          editor.inert=false;
          note.textContent=error.message;
          if(error.status===409)note.append(button(t('conv.reloadMemory'),refresh));
        }
      };
      const reset=()=>{editor.replaceChildren(wording,actions);note.textContent='';};
      const edit=button(t('library.edit'),()=>{
        const field=element('textarea');
        field.value=current.text;field.rows=3;field.setAttribute('aria-label',t('conv.editSavedMemory'));
        const save=button(t('ios.saveChanges'),()=>commit('correct',field.value.trim()));
        save.className='memory-save';
        field.oninput=()=>{save.disabled=!field.value.trim()||field.value.trim()===current.text;};
        field.oninput();
        editor.replaceChildren(field,save,button(t('auth.cancel'),reset));field.focus();
      });
      const forget=button(t('conv.forget'),()=>{
        const confirm=button(t('conv.forgetMemory'),()=>commit('forget'));
        confirm.className='memory-remove';
        editor.replaceChildren(wording,element('p',t('conv.forgetConfirm')),
          confirm,button(t('auth.cancel'),reset));
      });
      edit.prepend(mark('edit'));forget.prepend(mark('trash'));
      actions.append(edit,forget);
      reset();
      view.append(editor,note);
    }else if(!current&&!before)view.append(element('p',t('conv.forgotten')));
    if(!same&&!before){
      const past=element('div');
      past.className='memory-cited';
      past.append(element('small',t('conv.usedInReply')));
      if(cited.title&&cited.title!==title)past.append(element('strong',cited.title));
      past.append(element('p',cited.text||t('conv.originalWordingUnavailable')));
      sources(past,cited,refresh);
      view.append(past);
    }
    // Show only additional changes. The reply can cite an item older than the first page.
    const versions=element('details');
    versions.open=!!before;
    versions.append(element('summary',t('conv.otherChanges')));
    const rows=before?history:history.slice(1);
    for(const row of rows){
      if(!before&&row.item?.revision===ref.revision&&row.item.enabled)continue;
      const entry=element('section');
      const date=new Date(row.updated_at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
      entry.append(element('small',date));
      if(row.item){
        if(row.item.title&&row.item.title!==title)entry.append(element('strong',row.item.title));
        entry.append(element('p',row.item.text));
        if(!row.item.enabled)entry.append(element('small',t('conv.disabled')));
        sources(entry,row.item,()=>inspectMemory(ref,cited,back,before));
      }else entry.append(element('p',t('notes.deletion')));
      versions.append(entry);
    }
    if(next_before)versions.append(button(t('conv.earlierChanges'),()=>inspectMemory(ref,cited,back,next_before)));
    if(before)versions.append(button(t('conv.backToCurrentMemory'),refresh));
    if(versions.childElementCount>1)view.append(versions);
    const returnButton=button(t('conv.backToReply'),back);
    returnButton.className='memory-back';
    returnButton.prepend(mark('left'));
    showPanel(returnButton,view);
  }
  async function inspectResult(message,{feedback=false,result}={}) {
    const cid=message.conversation_id || target?.conversationID;
    const name=message.agent_name||result?.row.agent_name||(message.agent_id==='tormie'?'Tormie':'');
    const nodes=[...(result?[result.source]:[]),element('h3',result&&name?t('conv.replyFrom',{name}):t('chat.reply')),element('p',message.text)];
    const responsePanel=panelRequest;
    const back=()=>inspectResult(message,{feedback,result});
    for(const [label,refs] of [[t('conv.selectedNotes'),message.sources],[t('conv.retrievedNotes'),message.history_sources]])if(refs?.length)nodes.push(element('h4',label),...refs.map(ref=>sourceButton(ref,back)));
    for(const ref of message.conversation_sources||[])nodes.push(button(t('conv.inspectConversationEvidence'),()=>onEvidence(ref)));
    if(message.memory_manifest?.length){
      const {items}=await call('/messages/'+message.id+'/memory');
      if(panelRequest!==responsePanel)return;
      nodes.push(element('h4',t('chat.memory')));
      for(const [index,item] of items.entries()){
        const ref=message.memory_manifest[index];
        nodes.push(element('p',item.text||t('conv.historicalWordingUnavailable')));
        if(options.capabilities?.memory_history&&ref?.item_id&&ref.agent_id)
          nodes.push(button(t('conv.reviewMemory'),()=>inspectMemory(ref,item,back)));
      }
      if(!options.capabilities?.memory_history)nodes.push(button(t('conv.reviewCurrentMemory'),()=>onNavigate('agent',{agentID:message.agent_id})));
    }
    if(result && (!feedback || options.capabilities?.feedback_quotation===true)){
      const action=button(t('conv.continueInConversation'),()=>onNavigate('conversation',{
        ...(feedback?{daily:true}:{conversationID:cid}),quoteFromResult:message,
      }));
      action.title=t('conv.attachQuoteTitle');
      nodes.push(action,element('small',t('conv.addsQuote')));
      if(!feedback && cid===target?.conversationID && target?.kind==='card' && options.capabilities?.card_handoff===true)
        nodes.push(button(t('conv.continueInMain'),()=>onNavigate('conversation',{daily:true,quoteFromResult:message,cardHandoff:true})));
      if(!feedback && cid===target?.conversationID && context?.anchor && options.capabilities?.scheduled_note_watch===true)
        nodes.push(button(t('conv.watchNote'),()=>onNavigate('agent',{tab:'tasks',taskSource:context.anchor})));
    }else if(feedback && options.capabilities?.feedback_quotation===true){
      const quote=async daily=>{
        let token=serial;
        if(daily || !target?.conversationID){
          token++;
          await open({daily:true});assertLive(token);
          if(target?.kind!=='daily')throw new Error(t('conv.reopenMainToAttach'));
        }
        const controller=chat;
        await controller.quote(message);
        if(live(token))closePanel({toComposer:true});
      };
      nodes.push(button(t('ios.repliesQuote'),()=>quote(true)));
      if(target?.conversationID && target.kind!=='daily')nodes.push(button(t('conv.quoteInDiscussion'),()=>quote(false)));
    }
    const key='derived:'+message.id;
    nodes.push(button(t('conv.saveAsNote'),async()=>{
      const result=await write('/records','POST',{text:message.text,kind:'text',meta:{source:'web',derived_from:{conversation_id:cid,message_id:message.id}}},key);
      options.onSaved?.(result,{kind:'record',id:result.record.id});showPanel(element('p',t('conv.savedSeparateNote')));
    }));
    showPanel(...nodes);
  }
  async function onEvidence(ref){
    let wording=t('conv.titleReference');
    if(ref.message_id){
      const token=serial,{message}=await call('/messages/'+ref.message_id+'/inspection');
      if(message.conversation_id!==ref.conversation_id || ref.message_hash!==await digest(message.text))throw new Error(t('conv.referencedMessageMismatch'));
      assertLive(token);wording=Number.isInteger(ref.length)?Array.from(message.text).slice(ref.offset,ref.offset+ref.length).join(''):message.text;
    }
    showPanel(element('h3',t('conv.conversationEvidence')),element('p',wording),button(t('conv.openConversation'),()=>choose({id:ref.conversation_id})),...(target?.conversationID?[button(t('conv.excludeConversation'),()=>replaceSources(context.sources,[...new Set([...context.excluded_conversations,ref.conversation_id])]))]:[]));
  }
  async function workView(row){
    const token=serial,fromNote=!!selection.noteResult;
    const preview=selection.noteResult?.preview||
      (discussionSource?.record_id===row.record_id&&discussionSource.version===row.version&&(!row.coordinate||row.coordinate===discussionSource.coordinate)?discussionSource.preview:null);
    const result=options.source==='web'&&cardPane?{row,source:noteResultSource(row.version,preview)}:null;
    if(result){
      panel.dataset.resultOrigin=fromNote?'notes':'discussion';
      const loading=element('p',t('conv.loadingReply'));loading.setAttribute('role','status');
      showPanel(result.source,loading);
    }
    const requestedPanel=panelRequest;
    if(result&&!preview)void readSnapshot(row,token).then(({saved})=>{
      if(!live(token)||!panel.contains(result.source))return;
      const original=layerText(saved,row.coordinate);
      if(original?.trim())result.source.querySelector('p').textContent=original.trim().slice(0,320);
    }).catch(()=>{});
    try{
      const {run}=await call('/runs/'+row.run_id,{},token);
      if(panelRequest!==requestedPanel)return;
      const nodes=[...(result?[result.source]:[]),element('h3',t('chat.feedback')),element('small',t('record.versionLabel',{version:row.version})+' · '+run.status)];
      if(run.message_id){
        const {message}=await call('/messages/'+run.message_id+'/inspection',{},token);
        if(panelRequest!==requestedPanel)return;
        if(message.conversation_id===row.conversation_id)return await inspectResult(message,{feedback:row.kind==='feedback',result});
      }
      nodes.push(element('p',run.error?.message||run.partial_text||row.text||(run.status==='complete'?t('conv.replyTextUnavailable'):t('conv.replyInProgress'))));
      if(['pending','running','awaiting_approval','waiting_for_agent'].includes(run.status)){
        if(result)nodes.push(button(t('conv.refreshReply'),()=>workView(row)));
        nodes.push(button(t('conv.stop'),async()=>{await write('/runs/'+run.id+'/cancel','POST',{});await open(selection);}));
      }
      if(row.kind==='feedback' && run.status==='failed' && run.error?.retryable){
        const unsupported=t('conv.cannotRetryLayers');
        if(options.capabilities?.feedback_run_retry!==true)nodes.push(element('p',unsupported));
        else nodes.push(button(t('chat.retry'),async()=>{
          const config=await call('/config');
          if(config?.capabilities?.feedback_run_retry!==true)throw new Error(unsupported);
          const result=await write('/records/'+row.record_id+'/feedback','POST',
            {expected_version:row.version,retry_run_id:run.id},'feedback-retry:'+run.id);
          const next=result.run;
          if(!next?.id || next.kind!=='feedback')throw new Error(t('conv.feedbackUnconfirmed'));
          await open({...selection,work:{...row,run_id:next.id,conversation_id:next.conversation_id,status:next.status}});
        }));
      }
      showPanel(...nodes);
    }catch(error){
      if(!result)throw error;
      if(!live(token)||panelRequest!==requestedPanel)return;
      showPanel(result.source,element('p',t('conv.replyLoadFailed')),button(t('chat.retry'),()=>workView(row)));
    }
  }
  async function discussionWork(ref,agentID,conversationID,token){
    const {work}=await call('/record-work?record_ids='+encodeURIComponent(ref.record_id),{},token);
    return work.filter(row=>row.version===ref.version && row.agent_id===agentID &&
      (row.kind==='feedback' ? !row.coordinate||row.coordinate===(ref.coordinate||discussionSource?.coordinate) : row.conversation_id===conversationID));
  }
  function openDiscussionActivity(ref){
    const token=serial;
    const body=element('div'),heading=element('header'),list=element('section');
    body.className='discussion-activity';
    heading.className='discussion-activity-heading';
    const title=t(ref?'chat.discussionActivity':'chat.activity');
    const reload=action(t('prefs.refresh'),'refresh',()=>load(true));
    if(!chatPage)heading.append(element('h3',title));
    heading.append(reload);
    list.className='discussion-activity-list';
    list.setAttribute('aria-live','polite');
    body.append(heading,list);
    if(chatPage)showSources(title,body);
    else showPanel(body);
    const requestedPanel=panelRequest;
    const current=()=>live(token)&&panelRequest===requestedPanel;
    async function load(refresh){
      reload.disabled=true;
      list.replaceChildren(element('p',t('chat.activityLoading')));
      try{
        if(refresh)await chat?.refresh();
        if(!current())return;
        const rows=ref?await discussionWork(ref,chat?.selectedAgent()?.id||selection.agentID||'tormie',target.conversationID,token):chat?.turnActivity()||[];
        if(!current())return;
        const states={complete:'chat.turnAnswered',failed:'chat.turnInterrupted',pending:'chat.turnQueued',running:'chat.phaseReplying',awaiting_approval:'chat.turnNeedsApproval',waiting_for_agent:'chat.phaseWaitingAgent',cancelled:'chat.turnStopped'};
        list.replaceChildren(...rows.map(row=>{
          const feedback=row.kind==='feedback';
          const item=action('',feedback?'insight':'conversation',()=>{
            if(ref)return workView(row);
            closePanel({restore:false});
            chat?.revealTurn(row.id);
          });
          const stamp=ref?row.updated_at:row.time;
          const time=Number.isFinite(Date.parse(stamp))?new Date(stamp).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'';
          const state=ref?(states[row.status]?t(states[row.status]):row.status):row.label;
          const label=ref?t(feedback?'chat.feedback':'chat.discussionReply'):row.question;
          item.append(element('span',label),element('small',[time,state].filter(Boolean).join(' · ')));
          item.insertAdjacentHTML('beforeend',icon('right',14));
          return item;
        }));
        if(!rows.length)list.append(element('p',t(ref?'chat.activityEmpty':'chat.noRecentActivity')));
      }catch(error){
        if(current())list.replaceChildren(element('p',error.message));
      }finally{reload.disabled=false;}
    }
    return load(false);
  }
  async function reviewChanged(item){
    const card=item.body.card_context;
    const settings=item.error?.code==='space_version_conflict';
    const next=card?{card:exact(card),agentID:item.body.agent_id,...(settings?{updated:true}:{}),...(item.error?.code==='card_version_choice_required'?{recoveryItem:item}:{})}:{conversationID:item.body.conversation_id};
    await open(next);
    if(item.error?.code==='card_version_choice_required')return;
    if(!target?.conversationID && !(settings && target?.cardContext))throw new Error(t('conv.selectedDiscussionUnavailable'));
    inspectContext();
    (panel.querySelector('.discussion-inspection-body')||panel).append(element('p',settings?t('conv.reviewSourcesBeforeRestoreSettings'):t('conv.reviewSelectedBeforeRestore')),button(t('conv.restoreWords'),async()=>{await chat.recover(item);closePanel({toComposer:true});}));
  }
  async function startUpdatedTopic(){
    const value={agentID:selection.agentID||'tormie',topic:{id:crypto.randomUUID(),title:target.title,sources:context.sources,space_version:context.latest_space_version}};
    await drafts.save(chatPage?sideDraftKey(value.topic.id):remembered,value);await open(value);
  }
  function writingContextButton(control){
    const count=context?.sources?.length||0;
    control.className='chat-context-button';
    control.innerHTML=icon('book',17);
    control.setAttribute('aria-label',t('conv.context'));
    control.title=count?t(count===1?'conv.contextSelectedOne':'conv.contextSelectedMany',{count}):t('conv.viewChatContext');
    if(count)control.append(element('span',String(count)));
  }
  function appendExplore(actions){
    if(options.capabilities?.card_reflection && options.capabilities.ai!==false && target.kind==='card' && !target.archived){
      const label=presentation(getIdentity()).t(target.conversationID?'reflection.further':'reflection.start');
      const explore=action(label,'insight',()=>chat?.reflect());
      explore.dataset.exploreNote='';
      actions.append(explore);
    }
  }
  function macChatMenu(more,summary,sources,archive){
    summary.innerHTML=icon('more',18);
    summary.setAttribute('aria-label',t('nav.more'));
    summary.title=t('chat.actions');
    const actions=element('div');
    actions.className='discussion-more-actions'+(chatPage?' chat-actions-menu':'');
    if(chatPage){
      // Restore keyboard focus to the visible trigger when a popover closes.
      sourceToggle=summary;
      summary.setAttribute('aria-controls',panel.id);
    }
    sources.className='chat-header-icon';
    sources.innerHTML=icon('book',16);
    sources.append(t('chat.sources'));
    sources.setAttribute('aria-label',t('chat.sources'));
    const activity=action(t('chat.activity'),'history',()=>openDiscussionActivity(
      macNote()?discussionSource||context?.anchor||selection.card:null));
    actions.append(sources,activity);
    if(chatPage)actions.append(action(t('chat.withNotes'),'records',()=>pickSources(true)));
    if(cardPane)appendExplore(actions);
    actions.append(element('hr'),action(t('chat.agentSettings'),'settings',()=>chat?.openAgentSettings()));
    if(archive){
      archive.insertAdjacentHTML('afterbegin',icon(target.archived?'history':'folder',16));
      actions.append(archive);
    }
    more.append(actions);
    more.addEventListener('keydown',event=>{
      if(event.isComposing)return;
      if(event.key==='Tab')requestAnimationFrame(()=>{
        if(!more.contains(document.activeElement))more.open=false;
      });
      if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
      event.preventDefault();
      more.open=true;
      const items=[...actions.querySelectorAll('button:enabled')];
      const index=items.indexOf(document.activeElement);
      const next=event.key==='Home'?0:event.key==='End'?items.length-1:
        event.key==='ArrowDown'?index+1:index<=0?items.length-1:index-1;
      items[next%items.length]?.focus();
    });
  }
  function toolbar(){
    headerTools.querySelector('[data-context-action]')?.remove();
    for(const node of tools.querySelectorAll('[data-context-action],[data-configuration-warning],[data-draft-recovery]'))node.remove();
    if(!managed)return;
    const group=element('div');group.dataset.contextAction='';
    if(cardPane)headerTools.append(group);
    else (options.composeConversationHeader?headerTools:tools).prepend(group);
    const contextButton=button(t('conv.context'),()=>chatPage&&!macChat()&&panel.hasAttribute('data-sources')?closePanel():inspectContext());
    if(options.source==='macos'&&(chatPage||target.writing)&&target.kind==='daily'){
      contextButton.dataset.mainChatContext='';
      contextButton.disabled=!context;
    }
    if(chatPage){
      if(target.kind!=='daily'&&target.kind!=='primary'){
        const main=button(t('chat.back'),()=>choose(null));
        main.className='main-chat-return';main.innerHTML=icon('left',16);main.append(t('notes.main'));main.setAttribute('aria-label',t('chat.back'));
        group.append(main);
      }
      if(!macChat()){
        sourceToggle=contextButton;
        contextButton.className='chat-header-icon';contextButton.innerHTML=icon('book',17);
        contextButton.append(element('span',t('chat.sources')));
        contextButton.setAttribute('aria-label',t('chat.sources'));contextButton.title=t('chat.sources');
        contextButton.setAttribute('aria-controls',panel.id);contextButton.setAttribute('aria-expanded',String(panel.hasAttribute('data-sources')));
      }
      drawerButton=button('',()=>shelf.open?setDrawer(false,{restoreFocus:true}):openDrawer());
      drawerButton.className='side-chats-toggle';drawerButton.innerHTML=icon('history',17);
      drawerButton.append(element('span',t('chat.history')));
      drawerButton.setAttribute('aria-label',t('chat.history'));drawerButton.title=t('chat.switch');
      drawerButton.setAttribute('aria-controls',shelf.id);drawerButton.setAttribute('aria-expanded',String(shelf.open));
      group.append(drawerButton);
    }
    if(!cardPane&&!target.researchHistory&&!macChat())group.append(contextButton);
    if(!target.researchHistory && !target.researchScope && context?.configuration_changed && (context.anchor || target.kind==='topic')){
      const warning=element('div');warning.dataset.configurationWarning='';warning.append(element('span',t('conv.settingsChanged')),button(t('conv.useUpdatedSettings'),()=>context.anchor?open({card:context.anchor,agentID:selection.agentID,updated:true}):startUpdatedTopic()));tools.append(warning);
    }
    if(target?.draftRecovery){
      const recovery=target.draftRecovery;
      const notice=element('div');notice.dataset.draftRecovery='';
      notice.append(element('span',t('conv.draftFromVersion',{version:recovery.version})),
        button(t('conv.openVersionDraft',{version:recovery.version}),()=>open({card:{record_id:recovery.record_id,version:recovery.version,...(recovery.coordinate?{coordinate:recovery.coordinate}:{})},agentID:recovery.agentID,updated:recovery.updated})));
      tools.append(notice);
    }
    const canArchive=target?.conversationID&&target.kind&&!['daily','primary'].includes(target.kind);
    if(!cardPane&&!chatPage&&!canArchive)return;
    const more=element('details'),summary=element('summary',t('nav.more'));
    const archive=canArchive?button(chatPage||macChat()?t(target.archived?'chat.restore':'chat.archive'):target.archived?t('library.restore'):t('conv.archive'),async()=>{
      await write('/conversations/'+target.conversationID,'PATCH',{archived:!target.archived});target.archived=!target.archived;toolbar();if(shelf.open)await list();
    }):null;
    more.append(summary);
    if(macChat())macChatMenu(more,summary,contextButton,archive);
    else if(chatPage){
      summary.innerHTML=icon('more',17);summary.setAttribute('aria-label',t('chat.actions'));summary.title=t('chat.actions');
      const actions=element('div');actions.className='chat-actions-menu';
      actions.append(action(t('chat.withNotes'),'records',()=>pickSources(true)),action(t('prefs.refresh'),'refresh',()=>chat?.refresh()));
      if(archive){archive.insertAdjacentHTML('afterbegin',icon(target.archived?'history':'folder',16));actions.append(archive);}
      actions.addEventListener('click',event=>{
        if(event.target.closest('button')){more.open=false;summary.focus({preventScroll:true});}
      },true);
      more.append(actions);
    }else if(cardPane){
      summary.innerHTML=icon('more',18);summary.setAttribute('aria-label',t('nav.more'));
      summary.title=target.writing?t('conv.chatActivityActions'):t('conv.discussionActions');
      if(target.writing){
        writingContextButton(contextButton);
        group.append(contextButton);
      }
      const actions=element('div');actions.className='discussion-more-actions';
      if(!target.researchScope&&!target.writing)actions.append(contextButton);
      appendExplore(actions);
      actions.append(action(t('prefs.refresh'),'refresh',()=>chat?.refresh()));
      if(archive){
        archive.insertAdjacentHTML('afterbegin',icon(target.archived?'history':'folder',15));
        actions.append(archive);
      }
      if(actions.contains(contextButton))contextButton.insertAdjacentHTML('afterbegin',icon('book',15));
      if(target.writing){
        const recent=element('section');
        recent.className='chat-recent-activity';
        recent.setAttribute('aria-label',t('conv.activityOnPage'));
        more.addEventListener('toggle',()=>{
          recent.replaceChildren();
          if(!more.open)return;
          const turns=chat?.turnActivity()||[];
          if(!turns.length)return;
          recent.append(element('h4',t('conv.activityOnPage')));
          for(const turn of turns){
            const item=button('',()=>chat?.revealTurn(turn.id));
            const time=Number.isFinite(Date.parse(turn.time))?new Date(turn.time).toLocaleString([],
              {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
            item.append(element('span',turn.question),element('small',[turn.label,time].filter(Boolean).join(' · ')));
            item.dataset.turnState=turn.state;
            recent.append(item);
          }
        });
        actions.prepend(recent);
      }
      more.append(actions);
    }else more.append(archive);
    if(cardPane||chatPage)more.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||event.isComposing||!more.open)return;
      event.preventDefault();event.stopPropagation();more.open=false;summary.focus();
    });
    group.append(more);
  }
  async function provisionalScope(ref,updated,configurationKey){
    return 'card:'+await digest(JSON.stringify([exact(ref),!!updated,configurationKey]));
  }
  async function hasLocalDraft(agentID,scope,token,storage=drafts){
    const suffix=agentID+':'+scope;
    const local=await storage.read('account-conversation:'+suffix);assertLive(token);
    if(local?.text || local?.references?.length || local?.reply)return true;
    const media=await storage.read('account-conversation-media:'+suffix);assertLive(token);
    if (media?.attachments?.length) return true;
    const noteDraft = options.capabilities?.note_edit_proposals === true && await readNoteUpdateDraft(storage, suffix);
    assertLive(token);
    return !!noteDraft;
  }
  async function earlierProvisionalDraft(ref,updated,configurationKey,agentID,token){
    if(ref.version<=1)return null;
    // Mac reads reserve retention leases even for missing keys. Probe only saved drafts.
    const keys=new Set(await drafts.keys('account-'));
    assertLive(token);
    if(![...keys].some(key=>key.startsWith('account-conversation:'+agentID+':card:')||
      key.startsWith('account-conversation-media:'+agentID+':card:')||
      key.startsWith('account-note-update:'+agentID+':card:')))return null;
    const saved={
      keys:prefix=>[...keys].filter(key=>key.startsWith(prefix)),
      read:(key,options)=>keys.has(key)?drafts.read(key,options):null
    };
    const coordinates=[...new Set([ref.coordinate,'original_text','derived_transcript'].filter(Boolean))];
    for(let version=Number(ref.version)-1;version>=1;version--){
      for(const coordinate of coordinates){
        const scope=await provisionalScope({record_id:ref.record_id,version,coordinate},updated,configurationKey);
        assertLive(token);
        if(await hasLocalDraft(agentID,scope,token,saved))return {record_id:ref.record_id,version,coordinate,agentID,updated:!!updated};
      }
    }
    return null;
  }
  async function open(detailOptions={}) {
    const token=++serial;
    chatReady=false;
    await chat?.prepareClose?.();if(!live(token))return;
    ++listSerial;chat?.dispose();chat=null;target=null;context=null;discussionSource=null;
    tools.replaceChildren();headerTools.replaceChildren();root.insertBefore(tools,status);closePanel({restore:false});detail.replaceChildren();directory.replaceChildren();shelf.open=false;shelf.hidden=cardPane||!managed||!!options.hasConversationDirectory?.();status.textContent='';directoryTouched=false;
    const {resumeRecent,rememberSelection,transcriptReview,forceLive,...explicit}=detailOptions;
    let value=explicit,rememberRecent=false;
    if(chatPage&&!Object.keys(value).length)value={daily:true};
    if(managed&&!Object.keys(value).length){
      const saved=await drafts.read(remembered);
      assertLive(token);
      if(saved||resumeRecent?.value)value=saved||resumeRecent.value;
      else if(resumeRecent){
        value={daily:true};
        rememberRecent=true;
        let recent;
        try{recent=await call('/conversations?view=workspace&limit=1',{signal:AbortSignal.timeout(2500)},token);}
        catch{assertLive(token);rememberRecent=false;}
        const latest=recent?.conversations[0];
        if(latest&&!latest.is_primary){
          // Older releases could save a daily draft before remembering the
          // selected conversation. Give that draft priority over remote activity.
          const shared=options.capabilities?.shared_agent_conversation;
          const dailyDraftKey=shared?recent.primary_conversation_id:'tormie';
          const readDraft=key=>Promise.all([drafts.read('account-conversation:'+key),drafts.read('account-conversation-media:'+key)]);
          let [draft,media]=dailyDraftKey?await readDraft(dailyDraftKey):[null,null];
          assertLive(token);
          if(shared&&draft===null&&media===null&&(!dailyDraftKey||!await drafts.read('account-conversation-upgrade:'+dailyDraftKey))){
            assertLive(token);
            [draft,media]=await readDraft('tormie');
          }
          assertLive(token);
          if(!(draft?.text||draft?.references?.length||draft?.reply||media?.attachments?.length))
            value={conversationID:latest.id,agentID:latest.agent_id};
        }
      }else value={daily:true};
    }
    assertLive(token);selection=value;
    if(value.noteResult&&value.work&&cardPane){await workView(value.work);return;}
    let agentID=value.agentID||'tormie';
    const writing=value.writingSession;
    if(writing&&!managed){
      status.textContent=t('conv.openChatToAsk');return;
    }
    // A Notes search owns its draft and history. Changing display order leaves
    // membership unchanged, so it only affects the next analysis.
    const research=typeof value.askNotes==='object'&&value.askNotes;
    let researchKey;
    if(research){
      if(!managed || !options.capabilities?.scoped_note_research_sessions || !options.capabilities.note_research_scope){
        status.replaceChildren(t('conv.updateServiceNotesSearch')+' ',button(t('chat.backNotesResearch'),options.onClose));
        return;
      }
      const {q,tag,captured_from,captured_before,kind,match}=research;
      researchKey=(research.mode==='question'?'notes-agent:':'notes-research:')+await digest(JSON.stringify([q,tag,captured_from,captured_before,kind,match]));
      assertLive(token);
      const session=await lockSideDraft(researchKey,async()=>{
        const prior=await drafts.read(researchKey);
        assertLive(token);
        if(prior?.id)return prior;
        return drafts.save(researchKey,{id:crypto.randomUUID()});
      });
      assertLive(token);
      agentID='tormie';
      value=session.conversationID?{...value,conversationID:session.conversationID}
        :{...value,topic:{id:session.id,title:t('conv.notesTopicTitle',{query:[...q].slice(0,90).join('')}),sources:[]}};
    }
    let conversation,card=value.card,result,cardIO;
    if(cardPane && card && transcriptReview){
      // Only the explicit recording action sends. Keep the ordinary Chat draft intact.
      const path='/records/'+encodeURIComponent(card.record_id)+'/transcript-review';
      status.textContent=t('conv.sendingTranscription');
      // An ambiguous timeout can recover this one receipt. A later
      // version or a restored original requires another explicit action.
      const body={action:'chat',asset_id:transcriptReview.assetID,expected_version:transcriptReview.version??card.version,
        ...(transcriptReview.updatedAt?{expected_updated_at:transcriptReview.updatedAt}:{})};
      const submit=()=>call(path,{method:'POST',idempotencyKey:transcriptReview.key,body},token);
      let receipt;
      try{receipt=await submit();}
      catch(error){
        assertLive(token);
        if(error.code!=='connection_timeout')throw error;
        receipt=await submit();
      }
      if(!receipt.conversation_id || receipt.record?.id!==card.record_id || receipt.job?.asset_id!==transcriptReview.assetID)
        throw Error(t('conv.recordingUnconfirmedChat'));
      transcriptReview.onRecord(receipt.record);
      card={...card,version:receipt.record.version,coordinate:coordinate(receipt.record)};
      value={...value,card,conversationID:receipt.conversation_id};
      selection=value;
      status.textContent='';
    }
    const openingSource=macDiscussion&&card?readSnapshot(card,token).then(original=>({original}),error=>({error})):null;
    if(writing?.draftID){
      const session=await call('/writing-companion/session',{method:'POST',body:{draft_id:writing.draftID}},token);
      assertLive(token);
      conversation=session.conversation;
      if(!conversation?.id||conversation.kind!=='topic'||conversation.agent_id!=='tormie'||conversation.user_id!==owner.userId)
        throw Error(t('conv.reopenCurrentDraftDiscussion'));
      agentID='tormie';context=session.context;
      target={kind:'topic',draftScope:'id:'+conversation.id,draftAgentID:agentID,title:t('writing.draft'),writingID:writing.draftID};
    }else if(value.topic){
      if(!managed){status.textContent=t('conv.topicsRequireUpdate');return;}
      const topic=value.topic;
      context={sources:topic.sources,anchor:null,excluded_conversations:[],latest_space_version:topic.space_version};
      target={title:topic.title||t('chat.new'),kind:'topic',draftAgentID:agentID,draftScope:'topic:'+topic.id,
        ...(research?.mode==='question'&&options.capabilities?.agent_search_start===true?
          {researchStart:{id:topic.id,key:researchKey}}:{}),
        async prepareTopic(text){
        const key=sideDraftKey(topic.id);
        const initial={kind:'topic',title:topic.title||sideChatLabel(text),sources:topic.sources,agent_id:agentID,
          ...(Number.isInteger(topic.space_version)?{space_version:topic.space_version}:{})};
        const saved=chatPage?await lockSideDraft(topic.id,async()=>{
          const draft=await drafts.read(key)||value;
          assertLive(token);
          if(draft.creation)return draft;
          const creation={...initial,title:draft.topic.title||initial.title,sources:draft.topic.sources};
          return drafts.save(key,{...draft,topic:{...draft.topic,title:creation.title},creation});
        }):null;
        const payload=saved?.creation||initial;
        assertLive(token);
        const {conversation:row}=await write('/conversations','POST',payload,topic.id);
        if(!row?.id || row.kind!=='topic' || row.agent_id!==agentID || row.user_id!==owner.userId)throw new Error(t('conv.topicUnconfirmed'));
        await drafts.save('conversation-draft-scope:'+row.id,{scope:'topic:'+topic.id});assertLive(token);
        if(research){
          await drafts.save(researchKey,{id:topic.id,conversationID:row.id});
          assertLive(token);
        }
        else if(!chatPage){await drafts.save(remembered,{conversationID:row.id,agentID});assertLive(token);}
        if(saved){await drafts.save(key,{...saved,conversationID:row.id});assertLive(token);}
        context.revision=row.context_revision;target.revision=row.context_revision;target.conversationID=row.id;target.title=row.title||payload.title;toolbar();return row.id;
      }};
    }else if(card && !value.conversationID){
      if(!managed){status.textContent=t('conv.cardDiscussionsRequireUpdate');return;}
      const ref=exact(card);
      if(options.capabilities?.shared_card_discussions===true && !value.updated)ref.reuse_across_agents=true;
      const params=new URLSearchParams({...ref,agent_id:agentID});
      const path='/conversations/card-context?'+params;
      // Only a plain reopen can take the fast path. Exploration, transcript
      // review and settings changes must resolve a fresh context first.
      const eligible=focused && cardPane && !value.updated && !transcriptReview && !value.work && !!ref.coordinate;
      const browser=eligible && !options.readLocalChat && browserCardCache(owner,path);
      const remote=call(path,{},token).then(data=>({data}),error=>({error}));
      const cached=eligible && !forceLive && !value.explore && typeof card.quote==='string'
        ? await (options.readLocalChat?options.readLocalChat(path,owner):browser?.read())?.catch(()=>null) : null;
      assertLive(token);
      const head=cached && cardHead(path,cached,owner.userId);
      let local=head?.conversation && cached.latest?.conversation_id===head.conversation.id &&
        (options.readLocalChat ? cached.latest : recentChatRows(cached.latest.messages,head.conversation.id,owner.userId));
      const warm=!!local || head?.conversation===null;
      let previousAI=cached?.previousAI;
      let verified=head;
      const write=()=>{
        if(browser && live(token) && verified && (!verified.conversation || local?.conversation_id===verified.conversation.id))
          void browser.write({...verified,latest:local,previousAI}).catch(()=>{});
      };
      const clear=()=>{verified=null;local=null;if(browser)void browser.write(null).catch(()=>{});};
      async function fresh(promise){
        const {data,error}=await promise;
        assertLive(token);
        if(error){if([401,403,404,410].includes(error.status))clear();throw error;}
        verified=cardHead(path,data,owner.userId);
        if(!verified)clear();
        else if(!verified.conversation){local=null;write();}
        return data;
      }
      result=warm?head:await fresh(remote);
      if(eligible){
        let opening=warm?remote:null;
        cardIO={
          snapshot:warm?{latest:local,previousAI}:null,
          clear,
          permission(allowed){previousAI=allowed;write();},
          rows(rows,id){if(!browser||!id)return;local=recentChatRows(rows,id,owner.userId);write();},
          resolved(){
            fresh(call(path,{},token).then(data=>({data}),error=>({error}))).then(write).catch(()=>{});
          },
          async refreshEmpty(){
            const data=await fresh(opening);
            if(live(token) && !target.conversationID && data.conversation)
              await open({...detailOptions,forceLive:true});
          },
          async refresh(){
            const next=opening||call(path,{},token).then(data=>({data}),error=>({error}));
            opening=null;
            const data=await fresh(next);
            if(!verified||data.conversation?.id!==target.conversationID){
              clear();throw Object.assign(new Error(t('conv.discussionChangedReopenNote')),{status:410});
            }
            if(data.context.revision<target.revision)return;
            context=data.context;target.revision=context.revision;
            toolbar();write();
          }
        };
      }
      if(value.updated){params.set('space_version',result.latest_space_version);ref.space_version=result.latest_space_version;result=await call('/conversations/card-context?'+params,{},token);}
      conversation=focused&&result.conversation?.archived_at?null:result.conversation;context=conversation?result.context:null;
      ref.coordinate=result.anchor?.coordinate||ref.coordinate;
      if(!conversation){ref.space_version=result.latest_space_version;ref.match_initial_sources=true;}
      if(focused)ref.require_version_choice=true;
      const scope=conversation?'id:'+conversation.id:await provisionalScope(ref,value.updated,result.latest_configuration_key);
      assertLive(token);
      const draftRecovery=conversation?null:await earlierProvisionalDraft(ref,value.updated,result.latest_configuration_key,agentID,token);
      assertLive(token);
      target={cardContext:ref,draftAgentID:agentID,activateSettings:!!value.updated && !!conversation,draftScope:scope,title:conversation?.title||t('conv.discussNote'),kind:'card',...(draftRecovery?{draftRecovery}:{})};
    }else if(value.conversationID){
      if(!managed){status.textContent=t('conv.discussionRequiresUpdate');return;}
      const params=new URLSearchParams({conversation_id:value.conversationID,limit:'1'});
      const [summary,settings]=await Promise.all([call('/messages?'+params,{},token),call('/conversations/'+value.conversationID+'/context',{},token)]);
      conversation=summary.conversation;
      if(conversation?.id!==value.conversationID)throw new Error(t('conv.discussionUnconfirmed'));
      agentID=conversation.agent_id;selection={...value,agentID};
      context=settings.context;
      target={draftScope:conversation.is_primary?'':'id:'+conversation.id,draftAgentID:conversation.is_primary?undefined:agentID,title:conversation.title,kind:conversation.kind,researchHistory:conversation.is_note_research===true};
    }else target={title:value.agentName?t('chat.withAgent',{name:value.agentName}):agentID==='tormie'?t('chat.withAgent',{name:'Tormie'}):t('chat.agentConversation')};
    if(['card','topic'].includes(conversation?.kind)){
      const alias=await drafts.read('conversation-draft-scope:'+conversation.id);assertLive(token);
      if(alias?.scope){target.draftScope=alias.scope;if(alias.agentID)target.draftAgentID=alias.agentID;}
      else if(conversation.kind==='card' && context.saved_configuration_key){
        const ref=exact(context.anchor),scope=await provisionalScope(transcriptReview?detailOptions.card:ref,value.updated,context.saved_configuration_key);assertLive(token);
        if(await hasLocalDraft(agentID,scope,token)){
          // A peer can win while this device still owns only the original draft.
          // Restore its local files and preserve the original first-send guard.
          target.draftScope=scope;
          if(transcriptReview){
            await drafts.save('conversation-draft-scope:'+conversation.id,{scope,agentID});assertLive(token);
          }else{
            target.activateSettings=true;
            target.cardContext={...ref,match_initial_sources:true,space_version:context.space_version};
            status.textContent=t('conv.otherDeviceStarted');
          }
        }
      }
      if(conversation.anchor)target.anchor=exact(conversation.anchor);
    }
    if(research){
      if(conversation && (conversation.kind!=='topic'||agentID!=='tormie'||conversation.archived_at||context.sources?.length)){
        await drafts.remove(researchKey);
        assertLive(token);
        return open(detailOptions);
      }
      target.researchScope=research;
      target.researchHistory=false;
    }
    if(writing){
      target.writing=true;
      target.writingCompanion=writing.companion;
      target.readWritingDraft=value.readWritingDraft;
    }
    if(conversation){target.conversationID=conversation.id;target.revision=context?.revision;target.archived=!!conversation.archived_at;}
    // Only unscoped Ask Tormie and the full Chat page share Main.
    // A panel's layout must not determine whether it can read Main locally.
    const openMacMain=managed && options.source==='macos' && (chatPage || !!writing) && sharedMain &&
      !card && !conversation && !value.topic;
    async function loadInitialContext(id){
      const result=await call('/conversations/'+id+'/context',{},token);
      assertLive(token);
      if(result.conversation && result.conversation.id!==id)throw Object.assign(new Error(t('conv.conversationChangedReopenChat')),{status:409});
      context=result.context;
      target.revision=context.revision;
      const contextButton=headerTools.querySelector('[data-main-chat-context]');
      if(contextButton){
        contextButton.disabled=false;
      }
    }
    if(openMacMain){
      // Mount the real panel before the first account lookup, even on a new
      // Mac. The composer resolves the shared ID before reading any draft.
      target.kind='daily';
    }else if(managed && !card && !conversation && !value.topic){
      const path=focused||sharedMain?'/conversation':'/agents/'+encodeURIComponent(agentID)+'/conversation';
      conversation=(await call(path,{},token)).conversation;
      target.conversationID=conversation.id;
      target.kind=conversation.is_primary?'daily':conversation.kind;
      await loadInitialContext(conversation.id);
    }
    toolbar();
    if(!chatPage && !card && !shelf.hidden && matchMedia('(min-width:1120px)').matches)shelf.open=true;
    const ref=context?.anchor||card;
    let initialNotePreview,latestNoteAction;
    if(ref){
      let original;
      try{
        if(cardIO?.snapshot && ref.record_id===card.record_id && ref.version===card.version){
          const saved={id:card.record_id,version:card.version,text:card.quote,assets:card.assets,
            ...(card.coordinate==='derived_transcript'?{meta:{text_layer:'derived_transcript'}}:{})};
          original={saved,current:ref};
        }else if(openingSource&&ref.record_id===card.record_id&&ref.version===card.version){
          const prefetched=await openingSource;
          assertLive(token);
          if(prefetched.error)throw prefetched.error;
          original=prefetched.original;
        }else original=await readSnapshot(ref,token);
      }
      catch(error){
        assertLive(token);
        if(!conversation || !(error.status===404||error.code==='not_found'))throw error;
      }
      const snap=original?.saved;
      if(!snap || layerText(snap,ref.coordinate)===undefined){
        target.sourceUnavailable=true;tools.append(element('p',t('conv.discussionSourceUnavailable')));
      }else{
        if(target.cardContext&&!target.cardContext.coordinate)target.cardContext.coordinate=coordinate(snap);
        target.anchorImageCount=snap.assets?.filter(asset=>asset.mime_type?.startsWith('image/')).length||0;
        target.anchorHasTwoTextLayers=['original_text','derived_transcript'].every(layer=>{
          const value=layerText(snap,layer);
          return typeof value==='string' && value.trim().length>0;
        });
        const wording=layerText(snap,ref.coordinate);
        discussionSource={...ref,coordinate:ref.coordinate||coordinate(snap),preview:wording?.trim().slice(0,320)};
        if(original.current.version>ref.version){
          const latest={record_id:ref.record_id,version:original.current.version,coordinate:original.current.coordinate};
          // A lookup for the latest version can still return a discussion pinned
          // to an earlier revision. Repeating that lookup would reopen this view.
          latestNoteAction=result?.anchor?.version===latest.version && context?.anchor
            ? {label:'chat.viewLatest',run:opener=>sourceView(latest,null,opener)}
            : {label:'chat.discussLatest',run:()=>open({card:latest,agentID})};
        }
        if(cardPane)initialNotePreview=notePreview(snap,discussionSource);
        else{
          tools.append(button(t('chat.viewSource'),()=>sourceView(ref)));
          if(latestNoteAction)tools.append(element('span',t('chat.olderVersion')),button(t(latestNoteAction.label),()=>latestNoteAction.run(document.activeElement)));
        }
        if(!macDiscussion){
          let workError='';
          const loadWork=()=>{
            const workToken=++discussionWorkSerial;
            tools.querySelectorAll('[data-discussion-work-retry]').forEach(node=>node.remove());
            discussionWork(ref,agentID,conversation?.id,token).then(work=>{
              if(!live(token)||workToken!==discussionWorkSerial)return;
              if(workError&&status.textContent===workError){status.textContent='';workError='';}
              for(const row of work)tools.append(button(t(row.kind==='feedback'?'chat.feedback':'chat.discussionReply')+' · '+row.status,()=>workView(row)));
            }).catch(error=>{
              if(!live(token)||workToken!==discussionWorkSerial)return;
              workError=error.message;status.textContent=error.message;
              const retry=button(t('prefs.tryAgain'),loadWork);retry.dataset.discussionWorkRetry='';tools.append(retry);
            });
          };
          loadWork();
        }
      }
    }
    assertLive(token);
    function resolved(row){
      if(!live(token))return;
      if(target.researchStart){
        context.revision=row.context_revision;
        target.title=row.title||target.title;
        toolbar();
        return;
      }
      cardIO?.resolved();
      target.kind='card';target.archived=!!row.archived_at;
      delete target.draftRecovery;
      if(focused)drafts.save('conversation-draft-scope:'+row.id,{scope:target.draftScope,agentID:target.draftAgentID})
        .catch(error=>{if(live(token))status.textContent=error.message;});
      context={...context,anchor:target.cardContext,revision:target.revision,sources:context?.sources||[],excluded_conversations:context?.excluded_conversations||[]};
      toolbar();
      call('/conversations/'+row.id+'/context',{},token).then(result=>{
        if(live(token)){context=result.context;target.revision=context.revision;toolbar();}
      }).catch(error=>{if(live(token))status.textContent=error.message;});
    }
    const composedHeader=managed&&options.composeConversationHeader===true;
    root.dataset.composedHeader=String(composedHeader);
    const sideDraftID=value.sideDraftID||value.topic?.id;
    if(transcriptReview)target.transcriptionRequested=true;
    chat=createAccountConversation({...options,root:detail,target,chatPage,macChat:macChat(),notePreview:initialNotePreview,latestNoteAction,
      onTranscriptRecord(saved){
        if(!live(token))return;
        (transcriptReview?.onRecord||options.onTranscriptRecord)?.(saved);
        if(context?.anchor?.record_id!==saved.id || context.anchor.version>=saved.version || !target.conversationID)return;
        // Only follow an anchor advance. Changes to the other sources still
        // require the same context review as an ordinary message.
        const revision=target.revision;
        call('/conversations/'+target.conversationID+'/context',{},token).then(({context:next})=>{
          if(!live(token)||target.revision!==revision||next?.revision!==revision+1||
            next.anchor?.record_id!==saved.id||next.anchor.version!==saved.version||
            JSON.stringify(next.sources)!==JSON.stringify(context.sources)||
            JSON.stringify(next.excluded_conversations)!==JSON.stringify(context.excluded_conversations))return;
          context=next;target.revision=next.revision;target.anchor=exact(next.anchor);
          if(target.cardContext)Object.assign(target.cardContext,target.anchor);
          Object.assign(ref,target.anchor);
          discussionSource={...target.anchor,preview:layerText(saved,next.anchor.coordinate)?.trim().slice(0,320)};
          if(cardPane)chat.updateNotePreview(notePreview(saved,discussionSource));
        }).catch(()=>{}); // A stale Send still uses the service's context guard.
      },
      cardIO,prepareContext:openMacMain?()=>loadInitialContext(target.conversationID):cardIO?.snapshot && conversation?cardIO.refresh:null,onSaved(receipt,item){
      if(chatPage&&sideDraftID&&target?.conversationID&&receipt.message?.conversation_id===target.conversationID){
        void drafts.remove(sideDraftKey(sideDraftID)).catch(error=>{if(live(token))status.textContent=error.message;});
      }
      options.onSaved?.(receipt,item);
    },headerActions:cardPane||composedHeader?headerTools:null,contextBar:cardPane?tools:null,onBack:cardPane?options.onClose:composedHeader?options.onBack:null,
      onBackToMain:chatPage&&target.kind&&!['daily','primary'].includes(target.kind)?()=>choose(null):null,
      getIdentity:()=>identityKey(workspaceIdentity(getIdentity()))===ownerKey?owner:null,
      onOriginal:(source,opener,entries)=>sourceView(source,null,opener,entries),onInspect:inspectResult,onReviewContext:reviewChanged,noteEditView,onReviewNoteTarget:reviewNoteTarget,onResolved:resolved});
    // A daily conversation's nominal owner is not a request to replace this
    // device's retained next responder. Only an explicit Agent choice does that.
    const sharedDaily=sharedMain && !target.draftScope && !target.cardContext && !target.prepareTopic;
    const namedAgent={agentName:value.agentName,agentLocation:value.agentLocation};
    const selectedAgentID=sharedDaily?value.agentID:conversation?.agent_id||agentID;
    const responder=selectedAgentID?{agentID:selectedAgentID,...namedAgent}:{};
    if(openMacMain&&writing)responder.onDraftReady=()=>{
      // Leave the Notes editor's selection alone if the writer still owns focus.
      if(!live(token))return;
      const active=document.activeElement;
      if(active===document.body || active===root.closest('dialog') || active?.matches('[data-writing-ai]'))
        detail.querySelector('textarea[name=message]')?.focus({preventScroll:true});
    };
    await chat.open(responder);
    assertLive(token);
    if(cardIO?.snapshot && !conversation)void cardIO.refreshEmpty().catch(error=>{
      if(live(token) && [401,403,404,410].includes(error.status)){
        chat.dispose();status.textContent=error.message;
      }
    });
    if(writing?.draftID)writing.companion?.readDiscussion();
    if(card&&conversation)value.onDiscussionRead?.();
    // Consume a sparkle click once. Refresh, review, history navigation and
    // reopening an existing thread never carry an instruction to send.
    if(value.explore){
      delete value.explore;
      if((!conversation || result?.message_count===0) && target.cardContext && target.kind==='card' && !value.updated)
        await chat.reflect({initial:true});
      assertLive(token);
    }
    if(value.importGuide){chat.offerImportGuide(value.importGuide);delete value.importGuide;}
    if(value.askNotes&&(research?.mode==='question'||!(research&&conversation)))await useNotesSearch(value.askNotes);
    assertLive(token);
    if(rememberRecent)resumeRecent.value=value;
    if(value.quoteFromResult){
      await chat.quote(value.quoteFromResult,{cardHandoff:value.cardHandoff===true});
      assertLive(token);
      if(!chatPage){await drafts.save(remembered,value.daily?{daily:true}:{conversationID:target.conversationID,agentID});assertLive(token);}
    }
    if(value.work)await workView(value.work);
    if(value.recoveryItem)showPanel(element('h3',t('conv.retainedMessage')),
      button(t('conv.restoreWords'),async()=>{await chat.recover(value.recoveryItem);closePanel({toComposer:true});}));
    assertLive(token);
    if(rememberSelection&&!chatPage){
      await drafts.save(remembered,value.daily?{daily:true}:{conversationID:value.conversationID,agentID:value.agentID});
      assertLive(token);
    }
    chatReady=true;
  }
  async function useNotesSearch(search){
    const conversation=chat;
    tools.querySelector('[data-use-notes-search]')?.remove();
    if(await conversation.askNotesSearch(search)||conversation!==chat||disposed)return;
    const example=typeof search==='string';
    const use=button(example?t('conv.useExampleQuestion'):t('conv.askAboutSearch'),async()=>{
      if(await conversation.askNotesSearch(search))use.remove();
      else status.textContent=example?t('conv.finishDraftUseQuestion'):t('conv.finishDraftAskSearch');
    });
    use.dataset.useNotesSearch='';
    tools.append(use);
  }
  return {open,useNotesSearch,canSwitchMainResponder:()=>sharedMain && chatReady && chat?.isShowingMain() && !!target && !target.draftScope && !target.cardContext && !target.prepareTopic,
    switchMainResponder(agent){closePanel({restore:false});return chat.selectAgent(agent);},
    selectedAgent:()=>chat?.selectedAgent?.()||{id:selection.agentID||'tormie',name:'Tormie'},focusAgent:()=>chat?.focusAgent?.(),selectAgent:agent=>target?.researchScope?undefined:focused && (target?.conversationID || target?.cardContext) ?chat?.selectAgent?.(agent):context?.anchor?open({card:context.anchor,agentID:agent.id}):target?.kind==='topic'?open({agentID:agent.id,topic:{id:crypto.randomUUID(),title:target.title,sources:context?.sources||[]}}):chat?.selectAgent?.(agent),newTopic:()=>managed&&pickSources(true),prepareClose:()=>chat?.prepareClose?.(),async reference(...args){if(!chat)await open({daily:true});return chat?.reference(...args);},refresh:()=>chat?.refresh(),dispose(){disposed=true;serial++;previewObserver?.disconnect();directoryWidth.removeEventListener('change',resizeDirectory);chat?.dispose();root.replaceChildren();}};
}
