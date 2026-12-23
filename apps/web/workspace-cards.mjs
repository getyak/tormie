import {createTagNavigation} from './desktop-tags.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);
import {desktopNavItem,desktopSidebar,desktopCaptureFooter,desktopAccountContents} from './desktop-view.mjs';
import {createSidebarLayout} from './desktop-sidebar.mjs';
import {createCaptureLayout} from './desktop-capture.mjs';
import {createCardMenu} from './desktop-card-menu.mjs';
import {recordLink} from './record-link.mjs';
import {icon} from './desktop-icons.mjs';
const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
// Browser binding for the shared desktop frame. Original writers and transports stay mounted.
export function mountCardWorkspace({root=document,getState=()=>({}),onRecords=()=>{},onConversation=()=>{},onAccount=()=>{},onOriginal=()=>{},onReference=()=>{},onDiscuss=onReference,onEdit=()=>{},onShare=()=>{},onClearTag=()=>{},onTags=()=>{},onTrash=()=>{},onAgent=()=>{},onCardAction,request,onSelectTag,onError=()=>{}}={}){
 const doc=root.ownerDocument||root,app=root.nodeType===9?root.querySelector('#application'):root,win=doc.defaultView||window;
 const workspace=app.querySelector('#workspace'),toolbar=app.querySelector('.toolbar'),records=app.querySelector('#recordsPane'),scroller=app.querySelector('#recordScroller'),capture=records?.querySelector('.capture'),form=app.querySelector('#captureForm'),search=app.querySelector('#recordSearch'),account=app.querySelector('#accountButton');
 const identity=()=>JSON.stringify([location.origin,getState().user?.id,getState().epoch]);
 const listeners=[],cleanups=[];let disposed=false,accountMarkup='';
 const listen=(node,name,fn,options)=>{node?.addEventListener(name,fn,options);listeners.push(()=>node?.removeEventListener(name,fn,options));};
 const create=(tag,classes)=>{const node=doc.createElement(tag);node.className=classes||'';return node;};
 const move=(node,target,before=null)=>{if(!node||!target)return;const parent=node.parentNode,next=node.nextSibling;target.insertBefore(node,before);cleanups.push(()=>{if(next?.parentNode===parent)parent.insertBefore(node,next);else parent?.append(node);});};
 app.classList.add('card-workspace','desktop-surface','shell');app.dataset.capturePosition='pinned';
 const frame=create('div','card-main-frame workspace');app.prepend(frame);move(toolbar,frame);move(app.querySelector('.workspace-alerts'),frame);move(workspace,frame);
 const navItems=[['records',say('nav.notes'),'records'],['conversation',say('desktop.conversations'),'conversation'],['trash',say('nav.trash'),'trash']];
 const nav=navItems.map(([id,label,symbol])=>desktopNavItem({id:'sidebar-nav-'+id,label,symbol:icon(symbol,18),selected:id==='records',attributes:`data-card-nav="${id}"` })).join('');
 const contact=`<button id="sidebar-account-agent" class="agent-nav" data-desktop-agent aria-label="Tormie"><span class="agent-nav-avatar"><img src="/design/assets/tormie/idle.png" alt="" width="28" height="28"></span><span class="agent-nav-copy"><span class="name">Tormie</span><span class="agent-nav-caption">${say('cards.assistantSettings')}</span></span></button>`;
 frame.insertAdjacentHTML('beforebegin',desktopSidebar({navigation:nav,contacts:contact,footer:'<div data-desktop-account-slot></div><div data-desktop-status-slot></div>',classes:'card-sidebar'}));
 const sidebar=app.querySelector('.sidebar');const navigation=sidebar.querySelector('.nav'),agentGroup=sidebar.querySelector('.agent-group');
 sidebar.querySelector('.sidebar-scroll').prepend(agentGroup);
 move(app.querySelector('#searchRecordsButton'),navigation.parentElement,navigation);
 move(account,sidebar.querySelector('[data-desktop-account-slot]'));account?.classList.add('account-row');account?.setAttribute('data-card-nav','account');
 const status=app.querySelector('#workspaceStatus');if(status)move(status,sidebar.querySelector('[data-desktop-status-slot]'));
 const resize=create('div','sidebar-resize');resize.id='sidebar-resize';resize.dataset.sidebarResize='';resize.role='separator';resize.tabIndex=0;resize.setAttribute('aria-label',say('desktop.resizeSidebar'));resize.setAttribute('aria-orientation','vertical');app.insertBefore(resize,frame);
 const scrim=create('button','sidebar-scrim card-navigation-scrim');scrim.id='sidebar-scrim';scrim.setAttribute('aria-label',say('desktop.closeNavigation'));app.insertBefore(scrim,frame);
 const toggle=create('button','card-navigation-toggle');toggle.id='sidebar-toggle';toggle.type='button';toggle.setAttribute('aria-label',say('desktop.toggleSidebar'));toggle.innerHTML=icon('sidebar',17);toolbar?.prepend(toggle);
 const brand=create('div','desktop-brand');brand.textContent=say('nav.notes');toggle.after(brand);
 const captureDock=create('div','capture-dock');records.insertBefore(captureDock,scroller);move(capture,captureDock);scroller.classList.add('record-scroll');app.querySelector('#recordList')?.classList.add('records-list');
 const editor=create('div','capture-editor');form?.prepend(editor);move(app.querySelector('#captureInput'),editor);app.querySelector('#captureInput')?.setAttribute('placeholder',say('capture.placeholder'));
 const existingControls=app.querySelector('.capture-controls'),voice=app.querySelector('#voiceButton'),files=app.querySelector('#addFiles'),ask=app.querySelector('.ask-option'),save=app.querySelector('#saveCapture');
 const footerHost=create('div');footerHost.innerHTML=desktopCaptureFooter({tools:'<span data-desktop-tools></span>',search:'<span data-desktop-search></span>',routing:'<span data-desktop-routing></span>',recipient:'<span data-desktop-feedback></span>',save:'<span data-desktop-save></span>'});const footer=footerHost.firstElementChild;footer.classList.add('capture-controls');form?.append(footer);if(existingControls){existingControls.hidden=true;cleanups.push(()=>existingControls.hidden=false);}
 const toolSlot=footer.querySelector('[data-desktop-tools]');for(const [node,symbol,label] of [[voice,'mic',say('capture.recordVoice')],[files,'image',say('capture.addFiles')]]){if(!node)continue;node.classList.add('icon-button');node.setAttribute('aria-label',label);node.title=label;node.innerHTML=icon(symbol,18);move(node,toolSlot);}
 move(search,footer.querySelector('[data-desktop-search]'));if(search){search.hidden=false;search.dataset.persistent='true';}
 move(ask,footer.querySelector('[data-desktop-feedback]'));move(save,footer.querySelector('[data-desktop-save]'));if(save){save.classList.add('capture-save');save.setAttribute('aria-label',say('capture.save'));save.innerHTML=icon('send',17)+'<span>'+say('capture.save')+'</span>';}
 for(const button of form?.querySelectorAll('.shared-workspace-entrances>button')||[])move(button,footer.querySelector('.capture-tools'));
 const tagScope=create('div','card-tag-scope');tagScope.id='tagScope';tagScope.hidden=true;tagScope.setAttribute('aria-label',say('cards.tagFilter'));const tagPath=create('span','card-tag-path'),clearTag=create('button','quiet-button');clearTag.id='clearTagFilter';clearTag.type='button';clearTag.setAttribute('aria-label',say('notes.clearTag'));clearTag.innerHTML=icon('close',14);tagScope.append(tagPath,clearTag);captureDock.append(tagScope);listen(clearTag,'click',onClearTag);
 const heading=records.querySelector('h1');if(heading)heading.classList.add('visually-hidden');
 const tagHolder=create('div','desktop-tag-holder');const filter=create('button','quiet-button');filter.type='button';filter.textContent=say('cards.filter');filter.setAttribute('aria-label',say('cards.filterNotesByTag'));captureDock.append(filter,tagHolder);listen(filter,'click',()=>tagNavigation.state.open?tagNavigation.toggle():showTags());
 let tagNavigation;
 function renderTags(){if(disposed||!tagNavigation)return;const focused=doc.activeElement,query=focused?.id==='tag-query'?{start:focused.selectionStart,end:focused.selectionEnd}:null,scroll=tagHolder.querySelector('.tag-list')?.scrollTop||0;tagHolder.innerHTML=tagNavigation.markup();const next=tagHolder.querySelector('#tag-query');if(query&&next){next.focus({preventScroll:true});next.setSelectionRange(query.start,query.end);}const list=tagHolder.querySelector('.tag-list');if(list)list.scrollTop=scroll;update();}
 tagNavigation=createTagNavigation({getOwner:identity,getQuery:()=>getState().query||'',request:async path=>{if(path!=='records/tags'||!request)throw new Error(say('cards.tagsUnavailable'));const result=await request('/tags');if(!Array.isArray(result.tags))throw new Error(say('cards.tagDirectoryFailed'));return result;},onSelect:path=>onSelectTag?.(path),onChange:renderTags,icon,escape});
 function showTags(){if(!tagNavigation.state.open)tagNavigation.toggle();else renderTags();filter.setAttribute('aria-expanded','true');tagHolder.querySelector('#tag-query')?.focus({preventScroll:true});}
 listen(tagHolder,'input',event=>{if(event.target.id==='tag-query')tagNavigation.setFilter(event.target.value);});
 listen(tagHolder,'click',event=>{const control=event.target.closest('[data-action]');if(!control)return;const {action,tag}=control.dataset;if(action==='select-tag'){void tagNavigation.select(tag);if(app.dataset.sidebarMode==='drawer')layout.dismiss();}else if(action==='tag-branch')tagNavigation.branch(tag);else if(action==='retry-tags')void tagNavigation.catalog();});
 const layout=createSidebarLayout({getIdentity:identity,defaultWidth:208});layout.attach(app);const captureLayout=createCaptureLayout({getIdentity:identity});captureLayout.attach(app);
 listen(toggle,'click',()=>layout.toggle());
 listen(sidebar,'click',event=>{if(account?.contains(event.target))layout.dismiss();},true);
 listen(sidebar,'click',event=>{const control=event.target.closest('[data-card-nav], [data-desktop-agent]');if(!control||control===account)return;const page=control.dataset.cardNav;if(page==='tags'){tagNavigation.state.open?tagNavigation.toggle():showTags();return;}layout.dismiss();if(page==='records'){tagNavigation.state.open=false;renderTags();onRecords();}else if(page==='conversation')onConversation();else if(page==='trash')void onTrash();else onAgent();});
 const selected=id=>(getState().records||[]).find(record=>(record.id||record.record_id)===id);
 const menu=createCardMenu({getIdentity:identity,icon,unavailable:action=>['floating','pin','related'].includes(action)?say('cards.deviceActionMac'):['delete','annotate','reminder'].includes(action)&&!onCardAction?say('cards.actionUnavailable'):null,onAction:async(action,record,context)=>{
  if(!context.isCurrent())return;try{if(action==='share')return onShare(record.id,record);if(action==='edit')return onEdit(record.id,record);if(action==='discuss'){if(!getState().config?.capabilities?.conversation_context_management)throw new Error(say('conv.cardDiscussionsRequireUpdate'));return onDiscuss(record.id,record);}if(action==='reference'||action==='ask')return onReference(record.id,record);if(action==='original')return onOriginal(record.id,record);if(action==='copy-text'||action==='copy-link')return navigator.clipboard.writeText(action==='copy-link'?recordLink(record):record.text);if(action==='export-markdown'){const url=URL.createObjectURL(new Blob([record.text],{type:'text/markdown;charset=utf-8'})),link=doc.createElement('a');link.href=url;link.download='tormie-note-v'+record.version+'.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;}if(action==='open-window'){const url=new URL(location.href);url.searchParams.set('record',record.id);url.searchParams.set('version',String(record.version));win.open(url,'_blank','noopener');return;}return onCardAction?.(action,record,context);}catch(error){if(context.isCurrent())onError(error);}
 }});
 listen(scroller,'click',event=>{const button=event.target.closest('[data-card-menu]');if(!button)return;event.preventDefault();event.stopPropagation();const record=selected(button.dataset.cardMenu);if(!record)return;menu.open({anchor:button,resolveAnchor:()=>app.querySelector('[data-card-menu="'+CSS.escape(record.id)+'"]'),record:{...record,discussionEntry:true,legacyReference:getState().config?.capabilities?.focused_card_discussions===true||!getState().config?.capabilities?.conversation_context_management,canDeleteFromAccount:getState().config?.capabilities?.record_trash===true}});});

 function update(){if(disposed)return;const state=getState();const markup=desktopAccountContents({email:state.user?.email,status:state.status||say('prefs.upToDate')});if(account&&accountMarkup!==markup){account.innerHTML=markup;accountMarkup=markup;}
  if(app.dataset.sharedNavigation==='true'){
    if(search && search.parentNode!==captureDock)captureDock.prepend(search);
    if(ask?.lastChild?.nodeType===3)ask.lastChild.textContent=' '+say('cards.briefReply');
  }
  filter.setAttribute('aria-expanded',String(tagNavigation.state.open));tagNavigation.state.scope=state.tag||null;const view=workspace?.dataset.view||'records';for(const button of sidebar.querySelectorAll('[data-card-nav]')){if(button===account)continue;const selected=button.dataset.cardNav===(doc.querySelector('.web-conversations-page[open]')||view==='chat'?'conversation':'records');button.classList.toggle('selected',selected);button.setAttribute('aria-current',selected?'page':'false');}
  tagScope.hidden=!state.tag;tagPath.textContent=state.tag||'';app.dataset.tagFiltered=String(Boolean(state.tag));captureLayout.refresh();
 }
 const activePage=new MutationObserver(update);activePage.observe(doc.body,{childList:true});cleanups.push(()=>activePage.disconnect());
 update();return {update,recordDeleted:id=>{tagNavigation.recordDeleted(id);tagNavigation.dirty();},closeMenu:()=>menu.close(),get menuOpen(){return menu.isOpen;},sidebar:layout,showTags,openTags:showTags,dispose(){if(disposed)return;disposed=true;tagNavigation.reset();menu.dispose();layout.dispose();captureLayout.dispose();for(const stop of listeners)stop();cleanups.reverse().forEach(fn=>fn());tagScope.remove();editor.remove();captureDock.remove();footer.remove();toggle.remove();brand.remove();sidebar.remove();scrim.remove();resize.remove();frame.remove();app.classList.remove('card-workspace','desktop-surface','shell');delete app.dataset.capturePosition;delete app.dataset.tagFiltered;}};
}
