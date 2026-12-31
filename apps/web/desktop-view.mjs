import {noteMarkdown} from './workspace-markdown.mjs';
import {tagSpans} from './record-tags.mjs';
import {localLinkSpans} from './record-link.mjs';
import {icon} from './desktop-icons.mjs';
import {activeTranslator,documentLanguage} from './interface-language.mjs';
// Shared desktop presentation only. Hosts retain account authority and mounted writers.
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export function desktopNavItem({id,label,symbol='',selected=false,count,attributes='',after='',expanded}){
 return `<button id="${esc(id)}" class="${selected?'selected':''}" ${attributes} aria-label="${esc(label)}${count==null?'':' '+Number(count).toLocaleString()}" title="${esc(label)}" aria-current="${selected?'page':'false'}" ${expanded==null?'':`aria-expanded="${Boolean(expanded)}"`}>${symbol}<span>${esc(label)}</span>${count==null?'':`<span class="nav-count">${Number(count).toLocaleString()}</span>`}</button>${after}`;
}
export function desktopSidebar({navigation='',utilities='',contacts='',footer='',addition='',classes=''}){
 const t=activeTranslator();
 return `<aside id="workspace-sidebar" class="sidebar ${esc(classes)}" aria-label="${esc(t('desktop.workspaceSidebar'))}"><div id="sidebar-navigation" class="sidebar-scroll" role="region" aria-label="${esc(t('windows.navigation'))}" tabindex="0"><section class="sidebar-section"><h2 class="sidebar-title">${esc(t('prefs.workspace'))}</h2><nav class="nav" aria-label="${esc(t('desktop.mainNavigation'))}">${navigation}</nav>${utilities}</section>${contacts||addition?`<section class="agent-group" aria-label="${esc(t('nav.agent'))}">${contacts}${addition}</section>`:''}</div><footer class="sidebar-bottom">${footer}</footer></aside>`;
}
export function desktopCard({
 id,classes='',attributes='',timestamp,stampLabel=desktopCardTimestamp(timestamp),stampTitle=desktopCardExactTimestamp(timestamp),
 label=activeTranslator()('desktop.noteFrom',{stamp:stampLabel}),heading='',badges='',actions='',
 writing='',attachments='',photoFirst=false,photoCopyLength='',editor=null,details='',
}){
 const editing=editor!==null;
 const media=attachments?`<div class="record-media${editing?' desktop-edit-originals':''}"${editing?` aria-label="${esc(activeTranslator()('desktop.savedAttachments'))}"`:''}>${attachments}</div>`:'';
 const words=photoCopyLength&&writing?'<div class="note-card-writing">'+writing+'</div>':writing;
 const body=editing?editor+media:`<div class="record-body note-markdown"${photoCopyLength?' data-note-photo-copy="'+esc(photoCopyLength)+'"':''}>${photoFirst?media+words:words+media}</div>`;
 // An Agent proposal has a status instead of a capture time. It must not
 // participate in feed navigation, shortcuts or record actions.
 const record=id==null?'':` tabindex="0" data-record="${esc(id)}"`;
 const parts=/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(stampLabel);
 const stamp=parts?`${parts[1]} <span class="card-record-clock">${parts[2]}</span>`:esc(stampLabel);
 const title=heading||`<time class="card-record-time" datetime="${esc(timestamp)}" title="${esc(stampTitle)}">${stamp}</time>`;
 return `<article class="record note-card${editing?' is-editing':''} ${esc(classes)}"${record} aria-label="${esc(label)}" ${attributes}><div class="record-top card-record-header">${title}${badges}<div class="record-actions">${actions}</div></div>${body}${details}</article>`;
}
export function desktopInsightButton(id,{local=false,hint,unread=false}={}){
 const label=hint||activeTranslator()('desktop.discussWithAI');
 return `<button type="button" class="record-insight" ${unread?'data-unread ':''}${local?'data-action="card-insight" data-id':'data-desktop-discuss'}="${esc(id)}" aria-label="${esc(label)}" title="${esc(label)}">${icon('insight',16)}</button>`;
}
export function desktopShareButton(id,{local=false,tabIndex=0}={}){
 const label=esc(activeTranslator()('desktop.shareCard'));
 return `<button type="button" class="record-share" ${local?'data-action="share-note" data-id':'data-desktop-share'}="${esc(id)}"${tabIndex<0?' tabindex="-1"':''} aria-label="${label}" title="${label}" aria-haspopup="dialog">${icon('share',16)}</button>`;
}
export function desktopCaptureFooter({format='',tools='',search='',routing='',recipient='',save=''}){
 return `<div class="capture-footer">${format}<div class="capture-tools" role="toolbar" aria-label="${esc(activeTranslator()('desktop.noteTools'))}">${tools}</div>${search}${routing}${recipient}${save}</div>`;
}
export function desktopAccountContents({email, name=email || activeTranslator()('prefs.yourAccount'), status=activeTranslator()('prefs.upToDate'), statusKey, avatar, chevron='down'}){
 const initial=name.trim().charAt(0).toLocaleUpperCase()||'T';
 return `<span class="account-avatar" aria-hidden="true">${avatar||esc(initial)}</span><span class="account-row-copy"><strong title="${esc(email||name)}">${esc(name)}</strong><span class="account-row-status"${statusKey?` data-interface="${esc(statusKey)}"`:''} title="${esc(status)}">${esc(status)}</span></span><span class="account-caret" aria-hidden="true">${icon(chevron,14)}</span>`;
}

export function desktopMoreMenu(items){
 const pin=(id,label,symbol)=>`<button type="button" role="menuitemcheckbox" tabindex="-1" data-pin="${esc(id)}" aria-checked="false">${icon(symbol,17)}<span>${esc(label)}</span>${id==='calendar'?'<small data-interface="nav.datePickerScope">Notes and day view</small>':''}<i aria-hidden="true">${icon('check',14)}</i></button>`;
 return `<details class="desktop-more sidebar-more"><summary id="sidebar-more-toggle" aria-label="More" aria-expanded="false" aria-haspopup="menu" aria-controls="desktop-more-menu">${icon('more',18)}<span>More</span></summary>
 <div id="desktop-more-menu" role="menu" aria-label="More">
  <div role="none" data-more-links>
   ${items.map(([route,label,symbol])=>`<button type="button" role="menuitem" tabindex="-1" data-more-route="${esc(route)}">${icon(symbol,17)}<span>${esc(label)}</span></button>`).join('')}
   <button type="button" role="menuitem" tabindex="-1" data-customize-sidebar>${icon('sliders',17)}<span data-interface="nav.customize">Customize sidebar</span>${icon('right',14)}</button>
  </div>
  <div role="none" data-more-settings hidden>
   <div class="sidebar-menu-heading" role="none">
    <button type="button" role="menuitem" tabindex="-1" data-sidebar-back aria-label="Back" data-interface-label="library.back">${icon('left',15)}<span data-interface="nav.visibility">Show in sidebar</span></button>
    <button type="button" role="menuitem" tabindex="-1" data-reset-sidebar data-interface="nav.reset">Reset</button>
   </div>
   ${items.map(([route,label,symbol])=>pin(route,label,symbol)).join('')}
   ${pin('calendar','Date picker','sidebar')}
  </div>
 </div></details>`;
}

export function desktopMarkdown(source,{id,tags=[],interactiveTags=true,noteLinks=false}={}){
 const html=noteMarkdown(source);
 if(typeof document==='undefined')return html;
 const template=document.createElement('template');template.innerHTML=html;
 const walker=document.createTreeWalker(template.content,NodeFilter.SHOW_TEXT),nodes=[];
 while(walker.nextNode())nodes.push(walker.currentNode);
 for(const node of nodes){
  if(node.parentElement?.closest('a,button,code,pre,.markdown-image'))continue;
  const spans=[...tagSpans(node.data,tags),...(noteLinks?localLinkSpans(node.data):[])].sort((a,b)=>a.start-b.start);
  if(!spans.length)continue;
  const fragment=document.createDocumentFragment();
  let offset=0;
  for(const span of spans){
   if(span.start<offset)continue;
   fragment.append(document.createTextNode(node.data.slice(offset,span.start)));
   if(span.record_id){
    const link=document.createElement('button');
    link.type='button';link.dataset.savedLink=span.record_id;link.dataset.version=String(span.version);
    link.title=node.data.slice(span.start,span.end);
    link.textContent=activeTranslator()('library.openOriginalVersion',{version:span.version});
    fragment.append(link);offset=span.end;
    continue;
   }
   const tag=document.createElement(interactiveTags?'button':'span');
   if(interactiveTags){
    tag.type='button';tag.setAttribute('aria-label',activeTranslator()('desktop.filterByTag',{tag:span.tag}));
    tag.dataset.action='record-tag';tag.dataset.recordTag=span.tag;if(id)tag.dataset.tagRecord=id;
   }
   tag.className='record-tag';
   tag.textContent=node.data.slice(span.start,span.end);
   fragment.append(tag);
   offset=span.end;
  }
  fragment.append(document.createTextNode(node.data.slice(offset)));
  node.replaceWith(fragment);
 }
 return template.innerHTML;
}

export function standaloneNoteURL(text){
 const value=text.trim();
 if(!/^https?:\/\/[^\s<>]+$/i.test(value))return null;
 try {
  const url=new URL(value);
  return url.hostname&&!url.username&&!url.password?{value,host:url.host}:null;
 }catch{return null;}
}

/** Keep the exact original available without requesting the destination. */
export function desktopNoteLink({value,host}){
 return `<details class="note-link-disclosure"><summary>${icon('link',15)}<span>${esc(host)}</span>${icon('down',12)}</summary><a href="${esc(value)}" target="_blank" rel="noopener noreferrer">${esc(value)}</a></details>`;
}

function desktopCardExactTimestamp(value){
 if(value==null||value==='')return activeTranslator()('ios.cardTimeUnavailable');
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return activeTranslator()('ios.cardTimeUnavailable');
 const pad=value=>String(value).padStart(2,'0');
 const day=[String(date.getFullYear()).padStart(4,'0'),pad(date.getMonth()+1),pad(date.getDate())].join('-');
 const time=[date.getHours(),date.getMinutes(),date.getSeconds()].map(pad).join(':');
 return day+' '+time;
}
// Cards read to the minute; the exact timestamp stays in datetime and title.
function desktopCardTimestamp(value){
 const date=new Date(value);
 return Number.isFinite(date.getTime())?desktopCardExactTimestamp(value).slice(0,16):activeTranslator()('ios.cardTimeUnavailable');
}

export function desktopTimestamp(value){const date=new Date(value);if(!Number.isFinite(date.getTime()))return activeTranslator()('desktop.savedNote');const lang=documentLanguage(),locale=lang==='en'?'en-US':lang;return date.toLocaleDateString(locale,{month:'short',day:'numeric'})+' · '+date.toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit',hour12:false});}
