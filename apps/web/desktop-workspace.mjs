import {mountCompanion,discussionClose,labelDiscussionClose} from './desktop-companion.mjs';
import {presentation,activeTranslator} from './interface-language.mjs';
const say=(key,args)=>activeTranslator()(key,args);
import { icon } from './desktop-icons.mjs';
import { createWorkspaceReminders } from './workspace-reminders.mjs';
import { createCardCitations } from './card-citations.mjs';
import { citationFromHref } from './card-citation-core.mjs';
import { collectMessageCitationSources } from './insight-sources.mjs';
import { readCitationSource } from './card-citation-read.mjs';
const fingerprint = value => value ? JSON.stringify([value.origin,value.userId,value.generation,value.workspaceKey]) : '';
const labels = () => ({records:say('nav.notes'),conversation:say('desktop.conversations')});
import {publicAsset,workspaceStyles as cssFiles} from './shell-styles.mjs';
const panelStyles = {
  agent: ['agent-workspace.css'],
  conversation: ['account-conversation.css','agent-workspace.css'],
  records: ['account-records.css'],
  related: ['account-records.css'],
  settings: ['account-settings.css'],
  onboarding: ['account-settings.css'],
  plugins: ['account-settings.css'],
};
const styleLoads=new WeakMap();
function stylesComplete(sheet,seen=new Set()){
  if(!sheet)return false;if(seen.has(sheet))return true;seen.add(sheet);
  try{const rules=[...sheet.cssRules];return rules.length>0&&rules.every(rule=>rule.type!==3||stylesComplete(rule.styleSheet,seen));}catch{return false;}
}
export function loadWorkspaceStyles(files=cssFiles,attribute='workspaceStyle') {
  const ready=Promise.all(files.map(file=>{
    // The packaged browser entry activates its combined critical CSS before mounting.
    if(document.querySelector('link[data-bundled-styles~="'+file+'"][media="all"]'))return;
    const selector=attribute==='workspaceStyle'?'data-workspace-style':'data-desktop-asset';
    let link=document.querySelector('link['+selector+'="'+file+'"]');
    // Both hosts preload some shared styles. Reuse their link and wait for its imports.
    const resource=publicAsset('/'+file),href=new URL(resource,document.baseURI).href;
    link ??= [...document.querySelectorAll('link[rel="stylesheet"]')].find(candidate=>candidate.href===href);
    if(link&&styleLoads.has(link))return styleLoads.get(link);
    if(link?.sheet&&stylesComplete(link.sheet))return Promise.resolve();
    if(link?.sheet){link.remove();link=null;}
    const fresh=!link;
    if(fresh){link=document.createElement('link');link.rel='stylesheet';link.href=resource;link.dataset[attribute]=file;}
    const pending=new Promise((resolve,reject)=>{
      const finish=error=>{clearTimeout(timeout);link.removeEventListener('load',loaded);link.removeEventListener('error',failed);if(error){link.remove();reject(error);}else resolve();};
      const failure=()=>new Error(say('workspace.appearanceFailed'));
      const loaded=()=>finish(stylesComplete(link.sheet)?undefined:failure()),failed=()=>finish(failure());
      const timeout=setTimeout(failed,20000);link.addEventListener('load',loaded,{once:true});link.addEventListener('error',failed,{once:true});
    });
    styleLoads.set(link,pending);if(fresh)document.head.append(link);return pending;
  }));
  void ready.catch(()=>{});return ready;
}

/** A common account workspace; Mac-only local execution remains in its host. */
export function createDesktopWorkspace(options) {
  const {request,getIdentity,drafts,sharing,onSaved,onQueued,onSignOut,onMoreSettings,onBrowseTags,linkProvider,scheduleReminder,cancelReminder,openExternal,getLocation,liveCaptions,source,deviceSettings}=options;
  let dialog=null,content=null,controller=null,controllerKey=null,generation=0,closed=false,monitor=null,owner='',opener=null,restoreView=null,frameObserver=null;
  const agentTabs=new Map();
  const settingsSections=new Map();
  const pluginPreview={}; // Lives only as long as this desktop workspace.
  let companion=null;
  const preferred={width:360};
  let inspector=null,inspectorRoot=null,historyAbort=null,inspectorRequest=0;
  const macAgentSettings=source==='macos'&&options.presentation==='desktop';
  const narrow=matchMedia('(max-width:760px)');
  function alignFrame(frame) {
    if(!dialog)return;
    const bounds=frame.getBoundingClientRect();
    dialog.style.setProperty('--workspace-start',bounds.left+'px');
    dialog.style.setProperty('--workspace-top',Math.max(0,bounds.top)+'px');
  }
  function inspectorLayout(){if(!content)return;const main=content.querySelector('.workspace-conversation-panel');if(main){main.inert=!!inspector&&(macAgentSettings||narrow.matches||dialog?.classList.contains('card-discussion-pane'));if(main.inert)main.setAttribute('aria-hidden','true');else main.removeAttribute('aria-hidden');controller?.reconcileSources?.();}}
  narrow.addEventListener('change',inspectorLayout);
  async function closeInspector({restore=true}={}){
    const previous=inspector,host=inspectorRoot,token=generation;
    if(!previous)return;
    const attempt=++inspectorRequest;
    await previous.prepareClose?.();
    if(token!==generation||attempt!==inspectorRequest||inspector!==previous)return;
    historyAbort?.abort();historyAbort=null;
    inspector=null;previous.dispose();host?.remove();inspectorRoot=null;
    if(content)delete content.dataset.agentInspectorOpen;
    inspectorLayout();
    if(restore)controller?.focusAgent?.();
  }
  function resetAgentHistory(host){
    historyAbort?.abort();historyAbort=null;
    const history=host?.querySelector('[data-agent-history]');
    if(!history)return;
    history.remove();
    const mount=host.querySelector('.agent-workspace');
    mount.hidden=false;mount.inert=false;
  }
  async function previousConversation(agent,host=inspectorRoot){
    if(!host)return;const expected=owner,identity=structuredClone(getIdentity()),mount=host.querySelector('.agent-workspace');
    historyAbort?.abort();const abort=new AbortController();historyAbort=abort;host.querySelector('[data-agent-history]')?.remove();
    const history=document.createElement('section');history.dataset.agentHistory='';history.setAttribute('aria-label',say('workspace.previousAria',{name:agent.name}));
    const back=document.createElement('button');back.type='button';back.textContent=say('workspace.backAgentSpace');back.onclick=()=>{abort.abort();history.remove();mount.hidden=false;mount.inert=false;mount.querySelector('[data-previous-conversation]')?.focus();};
    const title=document.createElement('h2');title.textContent=say('workspace.previousTitle',{name:agent.name});const note=document.createElement('p');note.textContent=say('workspace.readOnly');history.append(back,title,note);mount.hidden=true;mount.inert=true;host.append(history);back.focus();
    const valid=()=>host.isConnected&&expected===owner&&expected===fingerprint(getIdentity())&&!abort.signal.aborted;
    const call=(path,options={})=>request(path,{...options,signal:options.signal?AbortSignal.any([abort.signal,options.signal]):abort.signal,identity,expectedUserID:identity.userId,expectedOrigin:identity.origin,expectedGeneration:identity.generation});
    let historicalMessages=[],historicalRuns=[];
    const sourcesFor=message=>collectMessageCitationSources(message,historicalRuns.find(run=>run.message_id===message?.id)?.tool_requests||[]);
    const citations=createCardCitations({root:history,getOwner:()=>valid()?expected:null,
      resolveSource:anchor=>citationFromHref(anchor.getAttribute('href'),sourcesFor(historicalMessages.find(message=>message.id===anchor.closest('[data-message-id]')?.dataset.messageId))),
      loadSource:(source,options)=>readCitationSource(call,source,options),
      onOpenSource:source=>{if(valid())void open('records',{source:structuredClone(source)}).catch(showError);}
    });
    abort.signal.addEventListener('abort',()=>citations.dispose(),{once:true});
    try{const result=await call('/agents/'+encodeURIComponent(agent.id)+'/conversation');if(!valid())return;const id=result.conversation?.id;if(!/^[0-9a-f-]{36}$/i.test(id||''))throw new Error(say('workspace.previousUnavailable'));
      const {markdown}=await import('./workspace-markdown.mjs');
      const load=async cursor=>{const data=await call('/messages?'+new URLSearchParams({conversation_id:id,limit:'50',...(cursor?{cursor}:{})}));if(!valid())return;if(data.conversation_id&&data.conversation_id!==id)throw new Error(say('workspace.conversationMismatch'));citations.reset();historicalMessages=(data.messages||[]).filter(item=>['user','assistant'].includes(item.role));historicalRuns=data.runs||[];history.querySelector('[data-history-messages]')?.remove();const rows=document.createElement('div');rows.dataset.historyMessages='';
        for(const message of historicalMessages){const row=document.createElement('article'),author=document.createElement('strong'),body=document.createElement('div');row.dataset.messageId=message.id;author.textContent=message.role==='assistant'?message.agent_name||agent.name:say('ios.researchYou');body.innerHTML=markdown(String(message.text??message.content??''),{sources:sourcesFor(message)});row.append(author,body);
          const originals=citations.sourceTrigger(message.sources||message.references);
          const memory=citations.sourceTrigger(message.memory_sources,{heading:say('chat.memoryEvidence'),label:say('chat.memoryEvidence')});
          if(originals)row.append(originals);
          if(memory)row.append(memory);
          rows.append(row);}if(!rows.children.length){const empty=document.createElement('p');empty.textContent=say('workspace.noEarlier');rows.append(empty);}if(data.next_cursor){const earlier=document.createElement('button');earlier.type='button';earlier.textContent=say('workspace.earlier');earlier.onclick=()=>void load(data.next_cursor).catch(error=>{note.textContent=error.message;});rows.append(earlier);}history.append(rows);};await load();
    }catch(error){if(valid())note.textContent=error.message||say('workspace.previousFailed');}
  }
  const onAutomations=options.capturePreferences?automationAgent=>
    open('settings',{section:'capture',automationAgent}).catch(showError):undefined;
  async function openInspector(detail={}){
    if(!controllerKey?.startsWith('conversation:'))return;
    const paneMode=dialog?.dataset.noteDiscussion;
    const returnToDiscussion=!!paneMode;
    const expected=owner,conversation=controller,token=generation,attempt=++inspectorRequest;
    const current=()=>token===generation&&attempt===inspectorRequest&&expected===owner&&expected===fingerprint(getIdentity())&&conversation===controller;
    if(!current())return;
    try{
    if(!inspector){
      const {createAgentWorkspace}=await import('./agent-workspace.mjs');if(!current())return;
      inspectorRoot=document.createElement('aside');inspectorRoot.dataset.agentInspector='';inspectorRoot.setAttribute('aria-label',macAgentSettings?say('chat.agentSettings'):say('chat.agentSpace'));
      if(macAgentSettings)inspectorRoot.classList.add('mac-agent-inspector');
      const closeButton=document.createElement('button');closeButton.type='button';closeButton.className='agent-inspector-close';closeButton.textContent=macAgentSettings?say('agent.backToChat'):say('notes.close');
      if(!returnToDiscussion&&!macAgentSettings)closeButton.setAttribute('aria-label',say('workspace.closeAgentSpace'));closeButton.addEventListener('click',()=>void closeInspector());
      const mount=document.createElement('section');
      if(returnToDiscussion){
        const header=document.createElement('header');
        header.className='discussion-agent-heading';
        const {t}=presentation(getIdentity());
        const title=document.createElement('h2');title.textContent=t(macAgentSettings?'chat.agentSettings':'chat.agentSpace');
        closeButton.innerHTML=icon('left',16);
        closeButton.append(t('chat.backDiscussion'));
        header.append(closeButton,title,discussionClose(t,()=>void close().catch(showError),paneMode));inspectorRoot.append(header);
      }else if(macAgentSettings){
        const header=document.createElement('header');
        header.className='mac-agent-back';
        closeButton.prepend(document.createRange().createContextualFragment(icon('left',16)));
        header.append(closeButton);inspectorRoot.append(header);
      }else inspectorRoot.append(closeButton);
      inspectorRoot.append(mount);content.append(inspectorRoot);content.dataset.agentInspectorOpen='true';
      inspectorRoot.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing&&event.keyCode!==229){event.preventDefault();event.stopPropagation();void closeInspector();}});
      inspector=createAgentWorkspace({root:mount,discussionInspector:returnToDiscussion,onAutomations,onTaskChange:conversation.updateTaskCard,openCalendar:options.openCalendar,macSettings:macAgentSettings,webInspector:!macAgentSettings,onPlugins:options.onPlugins,openExternal:macAgentSettings?openExternal:undefined,onManageLocalAgents:options.onManageLocalAgents,capabilities:options.capabilities,request,getIdentity,drafts,sharing,onOriginal:source=>open('records',{source}),onPreviousConversation:previousConversation,getSelectedAgent:()=>conversation.selectedAgent(),onConversation:async(id,agent)=>{if(conversation.selectedAgent()?.id!==id)await conversation.selectAgent(agent||{id});if(inspectorRoot?.contains(mount))await closeInspector();}});
    }
    resetAgentHistory(inspectorRoot);
    const opened=inspector;inspectorLayout();inspectorRoot?.querySelector('.agent-inspector-close')?.focus({preventScroll:true});await opened.open({agentID:detail.agentID||conversation.selectedAgent().id,tab:detail.tab,taskID:detail.taskID,taskSource:detail.taskSource,isCurrent:current});
    if(!current()||opened!==inspector)return;
    if([document.body,inspectorRoot?.querySelector('.agent-inspector-close')].includes(document.activeElement))
      inspectorRoot?.querySelector('[data-inspect-agent][aria-pressed="true"]')?.focus({preventScroll:true});
    return inspector;
    }catch(error){if(!current())return;throw error;}
  }
  const ownsReminders=!options.reminders;
  const reminders=options.reminders||createWorkspaceReminders({getIdentity,drafts,scheduleReminder,cancelReminder,onOpenSource:source=>open('records',{source}).catch(showError),onError:error=>options.onError?options.onError(error):showError(error)});
  if(ownsReminders)void reminders.refresh().catch(error=>options.onError?options.onError(error):showError(error));
  loadWorkspaceStyles();
  function disposeController(){const previous=controller,scene=previous?.viewState?.();if(scene?.tab&&scene.agentID&&owner)agentTabs.set(owner+':'+scene.agentID,scene.tab);if(scene?.section&&owner)settingsSections.set(owner,scene.section);controller=null;historyAbort?.abort();historyAbort=null;inspector?.dispose();inspector=null;inspectorRoot=null;if(content)delete content.dataset.agentInspectorOpen;content?.replaceChildren();return previous?.dispose();}
  async function close(){
    const token=++generation,closingOwner=owner||fingerprint(getIdentity()),restore=opener,restoreID=opener?.id;
    const returnToView=restoreView;
    const closingDiscussion=source==='macos'&&dialog?.matches('.card-discussion-pane,.mac-conversation-detail')?dialog:null;
    if(closingDiscussion)closingDiscussion.dataset.discussionClosing=String(token);
    try{await inspector?.prepareClose?.();await controller?.prepareClose?.();if(token===generation)await companion?.leave();}
    catch(error){if(token===generation)showError(error);throw error;}
    finally{if(closingDiscussion?.dataset.discussionClosing===String(token))delete closingDiscussion.dataset.discussionClosing;}
    if(token!==generation)return false;
    const restoreFocus = dialog?.contains(document.activeElement) || document.activeElement===document.body;
    // Closing the side panel reflows Notes at a wider width.
    const restoreNotes = companion ? options.rememberNotesPosition?.() : null;
    const pending=disposeController();
    clearInterval(monitor);monitor=null;frameObserver?.disconnect();frameObserver=null;
    companion?.dispose();companion=null;
    dialog?.remove();dialog=null;content=null;controllerKey=null;owner='';restoreView=null;
    options.onViewChange?.(null);
    restoreNotes?.();
    await pending;
    const committed=token===generation&&!dialog&&closingOwner===fingerprint(getIdentity());
    if(committed)returnToView?.();
    if(committed&&restoreFocus&&document.activeElement===document.body){
      const destination=(typeof restore==='function'?restore():restore?.isConnected?restore:restoreID?document.getElementById(restoreID):null)
        ||(closingDiscussion&&document.getElementById('sidebar-nav-records'));
      destination?.focus({preventScroll:true});
    }
    return committed;
  }

  async function open(next,{resolveOpener,restoreOnClose,...detail}={}) {
    if(closed)return;
    const identity=getIdentity();if(!identity)throw new Error(say('workspace.signIn'));
    const expected=fingerprint(identity);
    const shortcut=next==='conversation'&&detail.shortcutAgent;
    if(shortcut)detail={daily:true,agentID:shortcut.id,agentName:shortcut.name,agentLocation:shortcut.location,rememberSelection:true};
    if(next==='agent'&&controllerKey?.startsWith('conversation:')&&controller)return openInspector(detail);
    if(next==='records'&&!detail.source&&!detail.record&&typeof onBrowseTags==='function'){const committed=await close();if(committed&&expected===fingerprint(getIdentity()))await onBrowseTags(detail.tag??null);return;}
    let annotationSource=null;
    if(next==='annotation'){
      const selected=detail.source;
      if(!selected || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(selected.record_id) || !Number.isSafeInteger(selected.version) || selected.version<1 || typeof selected.quote!=='string')throw new Error(say('workspace.exactSource'));
      annotationSource=Object.freeze({record_id:selected.record_id,version:selected.version,quote:selected.quote,purpose:'annotation'});
    }
    const available=typeof options.capabilities==='function'?options.capabilities():options.capabilities;
    const writing=next==='conversation'&&!!detail.writingSession;
    const research=next==='conversation'&&typeof detail.askNotes==='object'&&!!detail.askNotes;
    const sharedMacChat=!writing&&!research&&source==='macos' && next==='conversation' && !detail.card && options.hostNavigation===true &&
      available?.conversation_context_management===true && available.shared_agent_conversation===true && !options.hasConversationDirectory?.();
    const nextKey=annotationSource?'note-annotation:'+annotationSource.record_id+':'+annotationSource.version:next==='conversation'?'conversation:'+(writing?'writing':detail.card?'card':detail.askNotes&&!sharedMacChat?'ask-notes':'page'):next;
    const token=++generation;
    try{
    const reuseMain=sharedMacChat && !shortcut && controllerKey===nextKey && controller?.canSwitchMainResponder() &&
      Object.keys(detail).every(key=>['askNotes','daily'].includes(key));
    if(shortcut&&controllerKey===nextKey&&controller?.canSwitchMainResponder()){
      const conversation=controller;
      await closeInspector({restore:false});
      if(token!==generation||expected!==fingerprint(getIdentity())||controller!==conversation)return;
      if(conversation.canSwitchMainResponder()){
        await conversation.switchMainResponder(shortcut);
        if(token!==generation||expected!==fingerprint(getIdentity())||controller!==conversation)return;
        dialog.setAttribute('aria-busy','false');
        return conversation;
      }
    }
    if(controllerKey!==nextKey||(shortcut||reuseMain)&&inspector){
      await inspector?.prepareClose?.();
      if(!reuseMain)await controller?.prepareClose?.();
      if(token!==generation||expected!==fingerprint(getIdentity()))return;
      if(controllerKey===nextKey)await closeInspector({restore:false});
      if(token!==generation||expected!==fingerprint(getIdentity()))return;
    }
    await Promise.all([loadWorkspaceStyles(),loadWorkspaceStyles(panelStyles[next]||[])]);if(token!==generation||expected!==fingerprint(getIdentity()))return;
    if(resolveOpener)opener=resolveOpener;
    restoreView=restoreOnClose;
    if(!dialog){
      if(!resolveOpener)opener=detail.card?document.querySelector('[data-card-menu="'+CSS.escape(detail.card.record_id)+'"]')||document.activeElement:document.activeElement;
      owner=expected;
      dialog=document.createElement('dialog');dialog.className='desktop-workspace-dialog';dialog.dataset.workspaceNavigation=options.hostNavigation?'host':'local';
      dialog.innerHTML=`<header class="desktop-workspace-heading"><strong data-workspace-title>Tormie</strong><nav aria-label="${say('workspace.accountWorkspace')}"></nav><button type="button" data-workspace-more hidden>${say('workspace.moreSettings')}</button><button type="button" data-workspace-signout hidden>${say('prefs.signOut')}</button><button type="button" data-workspace-close aria-label="${say('workspace.closeWorkspace')}">${say('notes.close')}</button></header><main class="desktop-workspace-content"></main>`;
      content=dialog.querySelector('main');
      const nav=dialog.querySelector('nav');
      for(const [value,label] of Object.entries(labels())){const button=document.createElement('button');button.type='button';button.dataset.workspacePage=value;button.textContent=label;button.addEventListener('click',()=>{if(value==='records' && options.onNotes)void close().then(committed=>committed&&options.onNotes()).catch(showError);else void open(value).catch(showError);});nav.append(button);}
      dialog.querySelector('[data-workspace-close]').addEventListener('click',()=>void close().catch(()=>{}));
      if(source==='macos')dialog.addEventListener('tormie-close-discussion',event=>{
        event.preventDefault();
        if(!dialog.dataset.discussionClosing)void close().catch(()=>{});
      });
      dialog.querySelector('[data-workspace-more]').addEventListener('click',async()=>{const committed=await close();if(committed)await onMoreSettings?.();});
      dialog.querySelector('[data-workspace-signout]').addEventListener('click',async()=>{const committed=await close();if(!committed)return;try{await onSignOut?.();}catch(error){await open('settings');showError(error);}});
      dialog.addEventListener('cancel',event=>{event.preventDefault();void close().catch(()=>{});});
      const cardMount=options.getCardMount?.();
      const frame=cardMount?.parentElement ||
        ((source==='web'||options.presentation==='desktop') && document.querySelector('.card-main-frame'));
      if(frame){
        // Changing the grid while WebKit is delivering size notifications can
        // immediately resize the observed Notes frame again.
        const mountedDialog=dialog;
        frameObserver=new ResizeObserver(()=>requestAnimationFrame(()=>{
          if(dialog!==mountedDialog)return;
          if(companion)companion.layout();
          else alignFrame(frame);
        }));
        frameObserver.observe(frame);
        // The Mac shell can refresh the Notes grid without resizing its frame.
        // Refit the mounted discussion so the draft stays visible after Settings.
        if(cardMount)frameObserver.observe(cardMount);
        alignFrame(frame);
      }
      dialog.addEventListener('keydown',event=>{
        if(event.key!=='Escape'||event.isComposing||event.keyCode===229||event.defaultPrevented||dialog.matches(':modal'))return;
        event.preventDefault();
        // WebKit can move focus to the dialog after a pointer click on a checkbox.
        if(event.target===dialog&&dialog.hasAttribute('data-note-discussion')){
          const back=dialog.querySelector('.discussion-agent-heading .agent-inspector-close')
            ||dialog.querySelector('.discussion-inspection > header button:first-child')
            ||dialog.querySelector('.conversation-header-tools details[open] > summary');
          if(back){back.click();return;}
        }
        void close().catch(()=>{});
      });
      monitor=setInterval(()=>{if(owner!==fingerprint(getIdentity()))void close().catch(()=>{});},100);
    }
    const asking=next==='conversation'&&!!detail.askNotes, related=next==='related';
    // The Mac Notes inspector is hidden in Library. A cited version needs
    // the standalone reader, including its version selector and quote mark.
    const noteInfo=source==='macos'&&next==='records'&&!!detail.source&&!detail.highlightQuote&&!detail.reminder&&!detail.edit&&!!options.getCardMount?.();
    const followUp=source==='macos'&&next==='annotation'&&detail.followUp===true&&!!options.getCardMount?.();
    dialog.toggleAttribute('data-note-info',noteInfo);
    dialog.toggleAttribute('data-note-followup',followUp);
    dialog.toggleAttribute('data-quick-reminder',source==='macos'&&next==='records'&&!!detail.reminder);
    const side=noteInfo||followUp||related || next==='conversation' && (writing||!!detail.card||asking);dialog.classList.toggle('card-discussion-pane',side);
    const workspacePage=next==='conversation' && !side && (source==='web'||options.presentation==='desktop') && available?.conversation_context_management;dialog.classList.toggle('web-conversations-page',!!workspacePage);
    dialog.querySelector('[data-workspace-close]').hidden=!!workspacePage&&options.hostNavigation!==true;
    const macDetail=next==='conversation'&&!side&&options.hasConversationDirectory?.()&&innerWidth>=1000;
    dialog.classList.toggle('mac-conversation-detail',!!macDetail);
    const pageMount=macAgentSettings&&['agent','plugins'].includes(next)?options.getPageMount?.():null;
    const agentMount=next==='agent'&&pageMount;
    dialog.classList.toggle('mac-agent-page',!!agentMount);
    dialog.classList.toggle('mac-plugins-page',next==='plugins'&&!!pageMount);
    const nonmodal=Boolean(pageMount || macDetail || side || workspacePage && (options.hostNavigation===true||innerWidth>=700));
    const mount = pageMount || (side && options.getCardMount?.()) || document.body;
    const attached=side && mount.hasAttribute('data-card-discussion-slot');
    if(companion&&!attached){companion.dispose();companion=null;}
    if(mount!==document.body)alignFrame(mount.parentElement);
    // Hide the page navigation before the dialog takes focus. Otherwise the first stop is a
    // navigation button that is hidden immediately, and keyboard focus is lost with it.
    dialog.querySelector('nav').hidden=options.hostNavigation===true||next==='settings'||side||workspacePage&&innerWidth>=700;
    if(!dialog.open || dialog.parentElement!==mount || nonmodal===dialog.matches(':modal')){
      dialog.close();
      if(dialog.parentElement!==mount)mount.append(dialog);
      if(attached&&!companion)companion=mountCompanion({slot:mount,dialog,options,preferred,close:()=>void close().catch(showError)});
      if(nonmodal)dialog.show();else dialog.showModal();
    }
    const back=dialog.querySelector('[data-workspace-close]');
    const paneMode=nextKey==='conversation:card'?'note':source==='macos'&&writing?(detail.writingSession.draftID?'draft':'main'):null;
    const notePane=!!paneMode;
    if(notePane)dialog.dataset.noteDiscussion=paneMode;
    else delete dialog.dataset.noteDiscussion;
    if(noteInfo||notePane)back.innerHTML=icon('close',17);
    else if(side){
      back.innerHTML=writing||asking||related||noteInfo||followUp?icon('left',16):icon('file',15);
      const label=document.createElement('span');
      label.textContent=writing?'Close main chat':asking?'Back to Notes':'Back to note';
      back.append(label);
    }else back.textContent=presentation(identity).t('settings.close');
    back.setAttribute('aria-label',side?(writing?say('chat.closeMainChat'):asking?say('chat.backNotesResearch'):say('chat.backNote')):presentation(identity).t('settings.closeWindow'));
    if(notePane){
      const {t}=presentation(identity);
      labelDiscussionClose(back,t,paneMode);
    }else if(side)back.title=back.getAttribute('aria-label');
    else back.removeAttribute('title');
    if(owner!==expected){close();throw new Error(say('workspace.accountChanged'));}
    dialog.setAttribute('aria-busy','true');
    dialog.dataset.workspaceKind=next;
    const writerT=presentation(identity).t;
    const writerTitle=next==='annotation'?(followUp?writerT('chat.sourceFollow'):writerT('capture.annotation')):next==='capture'?writerT('notes.new'):'';
    dialog.setAttribute('aria-label',noteInfo?writerT('card.details'):dialog.hasAttribute('data-quick-reminder')?writerT('card.remindMe'):writerTitle||(next==='settings'?writerT('nav.settings'):related?writerT('card.related'):side?(writing?writerT('notes.main'):asking?(detail.askNotes?.mode==='question'?writerT('notes.askAgent'):writerT('notes.askAI')):writerT('chat.noteDiscussion')):writerT('desktop.tormieWorkspace')));
    const heading=dialog.querySelector('[data-workspace-title]');
    heading.textContent=noteInfo?writerT('card.details'):dialog.hasAttribute('data-quick-reminder')?writerT('card.remindMe'):writerTitle||(next==='settings'?writerT('nav.settings'):workspacePage?writerT('desktop.conversations'):'Tormie');
    if(noteInfo){
      heading.tabIndex=-1;
      if(document.activeElement===back)heading.focus({preventScroll:true});
    }else heading.removeAttribute('tabindex');
    if(writerTitle||noteInfo){
      heading.setAttribute('role','heading');
      heading.setAttribute('aria-level','2');
    }else{
      heading.removeAttribute('role');
      heading.removeAttribute('aria-level');
    }
    if(controllerKey!==nextKey){
      disposeController();controllerKey=nextKey;
      if(next==='conversation' && options.readLocalChat) content.replaceChildren();
      else content.innerHTML='<p role="status">'+writerT('desktop.opening')+'</p>';
    }
    dialog.querySelectorAll('[data-workspace-page]').forEach(button=>button.setAttribute('aria-current',button.dataset.workspacePage===next?'page':'false'));
    dialog.querySelector('[data-workspace-signout]').hidden=true;
    dialog.querySelector('[data-workspace-more]').hidden=true;
    if(pageMount){
      dialog.setAttribute('role','region');
      dialog.setAttribute('aria-label',agentMount?writerT('chat.agentSettings'):writerT('nav.plugins'));
    }else dialog.removeAttribute('role');
    options.onViewChange?.({kind:next,mode:writing?'writing':side?'card':workspacePage||pageMount?'page':'overlay'});
      const common={paneMode,desktopMarkdown:options.desktopMarkdown,icon,onNoteAction:options.onNoteAction,
      onFollowUp:source=>open('annotation',{source,followUp:true}).catch(showError),
      onMainReference:async source=>{
        if(expected!==fingerprint(getIdentity())||!await close()||expected!==fingerprint(getIdentity()))return;
        await reference(source);
      },onAutomations,openCalendar:options.openCalendar,accountEmail:options.accountEmail,onProfileChange:options.onProfileChange,agentBridge:options.agentBridge,capturePreferences:options.capturePreferences,onManageLocalAgents:options.onManageLocalAgents,onPlugins:options.onPlugins,cardPane:side&&!sharedMacChat,composeConversationHeader:sharedMacChat||options.hostNavigation===true&&!!workspacePage,onBack:options.onNotes?async()=>{const committed=await close();if(committed&&expected===fingerprint(getIdentity()))await options.onNotes();}:close,hasConversationDirectory:options.hasConversationDirectory,embedded:true,deviceSettings,readPastedImage:options.readPastedImage,onDeviceTools:typeof onMoreSettings==='function'?async()=>{const expected=fingerprint(getIdentity());const committed=await close();if(committed&&expected===fingerprint(getIdentity()))await onMoreSettings();}:undefined,onSignOut: typeof onSignOut === 'function' ? async intent => {
        if (expected !== fingerprint(getIdentity())) return;
        if (source === 'web' && intent?.accountDeleted) return onSignOut(intent);
        const committed = await close();
        if (!committed || expected !== fingerprint(getIdentity())) return;
        try { await onSignOut(intent); }
        catch (error) { await open('settings'); showError(error); }
      } : undefined,request,getIdentity,drafts,sharing,onSaved,onQueued,onChanged:onSaved,openExternal,getLocation,liveCaptions,source,onClose:close,reminders,onTag:typeof onBrowseTags==='function'?tag=>open('records',{tag}):undefined,
      onOpenSpace:options.onOpenSpace,onSpacesChanged:options.onSpacesChanged,
      onOriginal:source=>open('records',{source}).catch(showError),
      onReference:source=>(options.onReferenceSource||reference)(source,identity),
      onConversation:(agentID,agent)=>open('conversation',{agentID,agentName:agent?.name}).catch(showError),onAgentSpace:openInspector,onPreviousConversation:async agent=>{if(agentMount)return previousConversation(agent,content);const conversation=await open('conversation');if(!conversation||conversation!==controller||expected!==fingerprint(getIdentity()))return;const current=generation;const opened=await openInspector({agentID:agent.id});if(opened&&current===generation&&conversation===controller)await previousConversation(agent);},
      onNavigate:(page,detail)=>{
        const next=page==='chat'?'conversation':page;
        return next==='conversation'&&detail?.quoteFromResult&&options.onContinueInConversation
          ? options.onContinueInConversation(detail)
          : open(next,detail).catch(showError);
      }};
    if(!controller){
      let module,create;
      if(next==='capture'||next==='annotation'){module=await import('./capture-workspace.mjs');create=module.createCaptureWorkspace;}
      else if(next==='conversation'){module=await import('./workspace-conversations.mjs');create=module.createConversationWorkspace;}
      else if(next==='agent'){module=await import('./agent-workspace.mjs');create=module.createAgentWorkspace;}
      else if(next==='plugins'){
        module=await import('./capability-settings.mjs');
        create=props=>module.createCapabilitySettings({...props,pluginPreview,manageLocal:options.onDeviceTools,onChanged:options.onPluginsChanged});
      }
      else if(next==='records'){module=await import('./account-records.mjs');create=module.createAccountRecords;}
      else if(next==='related'){module=await import('./related-notes.mjs');create=module.createRelatedNotes;}
      else if(next==='settings'){module=await import('./account-settings.mjs');create=module.createAccountSettings;}
      else if(next==='onboarding'){module=await import('./account-onboarding.mjs');create=module.createAccountOnboarding;}
      else throw new Error(say('workspace.unavailable'));
      if(token!==generation||owner!==fingerprint(getIdentity()))return;
      const mount=document.createElement('section');content.replaceChildren(mount);
      if(next==='conversation')mount.className='workspace-conversation-panel';
      controller=create({...common,...(annotationSource?{draftKey:nextKey,annotationSource,followUp,heading:writerTitle}:{}),root:mount,macSettings:!!agentMount,assetURL:options.assetURL,readLocalOriginal:options.readLocalOriginal,saveLocalEdit:options.saveLocalEdit,localSaveNotice:source==='web'?'ios.storeSavedWaiting':'record.editSavedWaiting',readLocalChat:options.readLocalChat,capabilities:typeof options.capabilities==='function'?options.capabilities():options.capabilities,linkProvider,scheduleReminder,cancelReminder});
    }
    if(reuseMain){
      if(asking)await controller.useNotesSearch(detail.askNotes);
    }else{
      if(agentMount)resetAgentHistory(content);
      if(next==='agent'&&!detail.tab){const saved=agentTabs.get(expected+':'+(detail.agentID||'tormie'));if(saved)detail={...detail,tab:saved};}
      if(next==='settings'&&!detail.section){const saved=settingsSections.get(expected);if(saved)detail={...detail,section:saved};}
      await controller.open(next==='annotation'?{}:next==='records'?{...detail,noteInfo,quickReminder:dialog.hasAttribute('data-quick-reminder')}:detail);
    }
    if(token!==generation||owner!==fingerprint(getIdentity()))return;
    dialog.setAttribute('aria-busy','false');
    if(pageMount&&(document.activeElement===document.body||document.activeElement===dialog))content.querySelector('h1')?.focus({preventScroll:true});
    if(related&&document.activeElement===document.body)back.focus({preventScroll:true});
    else if(writing && !(source==='macos' && available?.shared_agent_conversation) && !content.contains(document.activeElement))
      content.querySelector('textarea[name=message]')?.focus({preventScroll:true});
    else if(side&&[document.body,back].includes(document.activeElement))
      content.querySelector('.account-conversation-heading[tabindex], .account-conversation-heading .conversation-back')?.focus({preventScroll:true});
    return controller;
    }catch(error){if(token!==generation||expected!==fingerprint(getIdentity()))return;throw error;}
  }
  async function reference(source,identity=getIdentity()){
    const selected=fingerprint(identity);if(!selected || selected!==fingerprint(getIdentity()))return;
    const available=typeof options.capabilities==='function'?options.capabilities():options.capabilities;
    if(available?.conversation_context_management&&!available.focused_card_discussions)return open('conversation',{card:source});
    const destination=available?.focused_card_discussions && controllerKey!=='conversation:ask-notes' && controllerKey?.startsWith('conversation:') && controller
      ?controller:await open('conversation',{daily:true});
    if(selected===fingerprint(getIdentity()))await destination?.reference(source,{identity});
    return destination;
  }
  function showError(error){if(content){let p=content.querySelector(':scope > [data-workspace-error]');if(!p){p=document.createElement('p');p.role='alert';p.dataset.workspaceError='';content.append(p);}p.textContent=error.message;}}
  return {open,close,reference,reminders,retire(){closed=true;generation++;companion?.dispose();companion=null;clearInterval(monitor);monitor=null;frameObserver?.disconnect();frameObserver=null;dialog?.close();dialog?.remove();disposeController();dialog=null;content=null;controllerKey=null;owner='';restoreView=null;if(ownsReminders)reminders.dispose();narrow.removeEventListener('change',inspectorLayout);},dispose(){closed=true;narrow.removeEventListener('change',inspectorLayout);if(ownsReminders)reminders.dispose();return close();},async refresh(){if(ownsReminders)await reminders.refresh();return controller?.refresh();}};
}
