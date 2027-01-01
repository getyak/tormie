import { recordLink } from './record-link.mjs';
import { translator } from './interface-language.mjs';
export { recordLink };
let segmenter;
function wordSegments(text) {
 segmenter ??= new Intl.Segmenter(undefined, { granularity: 'word' });
 return segmenter.segment(text);
}
export function countWords(text){
 const words = String(text || '');
 if (globalThis.Intl?.Segmenter) {
  let total = 0;
  for (const part of wordSegments(words)) if (part.isWordLike) total++;
  return total;
 }
 return words.trim().split(/\s+/u).filter(Boolean).length;
}
// Labels are translated when the menu opens. The document language is kept in
// sync by interface-language.mjs, so the transient menu follows the saved choice.
function menuLanguage(){
 const lang=globalThis.document?.documentElement?.lang;
 const supported=['en','zh-Hans','zh-Hant','ja'];
 try{const active=supported.includes(lang)?lang:'en';return {lang:active,t:translator(active)};}catch{return {lang:'en',t:translator('en')};}
}
function dateLocale(lang){
 return lang==='zh-Hans'?'zh-CN':lang==='zh-Hant'?'zh-TW':lang==='ja'?'ja-JP':'en';
}
const macGroups=record=>[
 [['edit','card.edit','edit'],['pin',record.pinned?'card.unpinNotes':'card.pinTop','pin']],
 [['discuss','card.discuss','reply'],...(record.referenceDraft?[['reference','card.addToDraft','conversation']]:[]),['related','card.related','search']],
 [['floating','card.floatingCard','floating'],['send','card.shareCopy','share'],['later','card.remindSchedule','bell']],
 [['original','card.details','records']],
 [['delete','card.delete','trash']],
];
const branches={
 send:[['copy-text','card.copyText','copy'],['copy-link','card.copyNoteLink','link'],['share','card.shareImage','share'],['export-markdown','card.exportMarkdown','file']],
 later:[['reminder','card.remindMeEllipsis','bell'],['agenda','card.calendarFollowups','calendar']],
};
const groups=(record,canFloat)=>[
 [['share','card.share','share'],['edit','card.edit','edit']],
 record.discussionEntry ? [['discuss','card.discuss','reply'],...(record.legacyReference?[['reference','card.reference','conversation']]:[])] : [['reference','card.reference','reply'],['ask','card.askAgent','agents']],
 [['open-window','card.openWindow','window'],['pin',record.pinned?'card.unpin':'card.pin','pin'],...(canFloat?[['floating','card.floatingWindow','floating']]:[])],
 [['related','card.related','search'],...(record.exploreConnections?[['explore','map.explore','network']]:[]),['annotate','card.annotate','annotation'],['copy-link','card.copyLink','link']],
 [['more','card.more','more']],
 [['delete','card.delete','trash']],
];
const more=[['original','card.originalVersions','records'],['agenda','card.schedule','calendar'],['reminder','card.remindMe','bell'],['copy-text','card.copyText','copy'],['export-markdown','card.exportMarkdown','file']];

/** A transient source-bound menu, separate from the page's mounted editors. */
export function createCardMenu({getIdentity,onAction,icon=()=>'',canFloat=true,available=()=>true,unavailable=()=>null}){
 let scrollAnchors=new Map();
 let hover,main=null,sub=null,anchor=null,owner=null,record=null,timer=null,moreButton=null,resolveAnchor=null,wordCountFrame=0;
 let t=translator('en'),lang='en';
 const stamp=value=>typeof value==='string'?value:JSON.stringify(value??null);
 const current=()=>owner!==null&&owner===stamp(getIdentity());
 function close({focus=false}={}){
  clearTimeout(hover);const entrance=anchor;clearInterval(timer);timer=null;cancelAnimationFrame(wordCountFrame);wordCountFrame=0;main?.remove();sub?.remove();main=null;sub=null;moreButton=null;anchor=null;owner=null;record=null;resolveAnchor=null;
  entrance?.setAttribute('aria-expanded','false');if(focus&&entrance?.isConnected)entrance.focus({preventScroll:true});
 }
 let styleReady;
 function style(){
  if(styleReady)return styleReady;
  let link=document.querySelector('link[href="/desktop-card-menu.css"]');
  if(link?.sheet)return Promise.resolve();
  styleReady=new Promise((resolve,reject)=>{if(!link){link=document.createElement('link');link.rel='stylesheet';link.href='/desktop-card-menu.css';document.head.append(link);}link.addEventListener('load',resolve,{once:true});link.addEventListener('error',reject,{once:true});});return styleReady;
 }
 function items(container){return [...container.querySelectorAll('[role=menuitem]:not(:disabled)')];}
 function position(menu,rect,submenu=false,atPointer=false){
  const margin=8,space=window.innerHeight-margin*2;menu.style.maxHeight=space+'px';
  const bounds=menu.getBoundingClientRect();let left=submenu?rect.right+4:atPointer?rect.left:rect.right-bounds.width;
  if(submenu&&left+bounds.width>window.innerWidth-margin)left=rect.left-bounds.width-4;
  if(atPointer&&left+bounds.width>window.innerWidth-margin)left=left-bounds.width;
  if(!submenu){
   const opensLeft=left+ bounds.width+232>window.innerWidth-margin;
   for(const arrow of menu.querySelectorAll('.card-menu-arrow'))arrow.textContent=opensLeft?'‹':'›';
  }
  let top=submenu?rect.top:atPointer?rect.top:rect.bottom+6;
  if(atPointer&&top+bounds.height>window.innerHeight-margin)top=top-bounds.height;
  else if(top+bounds.height>window.innerHeight-margin)top=submenu?window.innerHeight-margin-bounds.height:rect.top-bounds.height-6;
  menu.style.left=Math.max(margin,Math.min(left,window.innerWidth-margin-bounds.width))+'px';menu.style.top=Math.max(margin,Math.min(top,window.innerHeight-margin-bounds.height))+'px';
 }
 function activate(action){
  if(!current())return close();const selected=structuredClone(record),identity=owner;
  const context={isCurrent:()=>identity===stamp(getIdentity()),opener:anchor};close({focus:record.macSheet});
  Promise.resolve().then(()=>onAction(action,selected,context)).catch(()=>{});
 }
 function keydown(event){
  const menu=event.currentTarget,list=items(menu),index=list.indexOf(document.activeElement);let target;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(menu===sub){sub.remove();sub=null;moreButton?.setAttribute('aria-expanded','false');moreButton?.focus();}else close({focus:true});return;}
  const active=document.activeElement;
  if(menu===sub&&event.key===(record.macSheet&&sub.dataset.left?'ArrowRight':'ArrowLeft')){event.preventDefault();dismissBranch(true);return;}
  if(menu===main&&active?.hasAttribute('aria-haspopup')&&['ArrowLeft','ArrowRight'].includes(event.key)){
   event.preventDefault();openMore(active);return;
  }
  if(event.key==='ArrowDown')target=list[(index+1)%list.length];
  if(event.key==='ArrowUp')target=list[(index-1+list.length)%list.length];
  if(event.key==='Home')target=list[0];if(event.key==='End')target=list.at(-1);
  if(target){event.preventDefault();if(menu===main&&sub)dismissBranch(false);target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});}
  // Tab continues from the trigger. Focusing it before the menu is removed keeps WebKit's
  // navigation starting point on this note instead of the removed item at the document end.
  if(event.key==='Tab'){const entrance=anchor;if(entrance?.isConnected)entrance.focus({preventScroll:true});close();return;}
 }
 const actionHints={discuss:'card.hintDiscuss',reference:'card.hintReference',related:'card.hintRelated',explore:'card.hintExplore'};
 function item([action,key,symbol]){
  const label=t(key);
  const button=document.createElement('button');button.type='button';button.role='menuitem';button.tabIndex=-1;button.dataset.cardAction=action;button.setAttribute('aria-label',label);
  const image=document.createElement('span');image.className='card-menu-icon';image.setAttribute('aria-hidden','true');image.innerHTML=icon(symbol,17);
  const copy=document.createElement('span');copy.className='card-menu-copy';
  const text=document.createElement('span');text.textContent=label;copy.append(text);
  const hintKey=actionHints[action];
  if(hintKey){const hint=document.createElement('small');hint.className='card-menu-hint';hint.textContent=t(hintKey);copy.append(hint);}
  button.append(image,copy);
  const unavailableReason=unavailable(action,record);if(unavailableReason){button.disabled=true;button.title=unavailableReason;}
  if(action==='delete'){
   button.classList.add('card-menu-danger');
   if(record.syncState==='pending'||record.pendingEdit||record.canDeleteFromAccount===false){button.disabled=true;button.title=record.canDeleteFromAccount===false?t('card.tooltipAccountDelete'):t('card.tooltipSyncFirst');}
  }
  if(action==='copy-link'&&record.macSheet)button.title=t('card.tooltipCopyLink');
  if(action==='pin')button.title=t('card.tooltipPin');
  if(action==='more'||branches[action]){
   button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');
   const arrow=document.createElement('span');arrow.className='card-menu-arrow';arrow.textContent='›';button.append(arrow);
   button.onclick=event=>{event.stopPropagation();openMore(button);};
  }else button.onclick=event=>{event.stopPropagation();activate(action);};
  if(record.macSheet)button.onpointerenter=event=>{
   clearTimeout(hover);
   if(sub?.contains(button)||event.pointerType==='touch')return;
   hover=setTimeout(()=>{
    if(!button.isConnected||!button.matches(':hover'))return;
    if(!button.disabled)button.focus({preventScroll:true});
    if(branches[action]&&!button.disabled)openMore(button,false);
    else if(sub)dismissBranch(false);
   },160);
  };
  return button;
 }
 function dismissBranch(focus){
  sub?.remove();sub=null;moreButton?.setAttribute('aria-expanded','false');
  if(focus)moreButton?.focus();
 }
 function openMore(button,focus=true){
  clearTimeout(hover);
  if(!current())return close();
  if(sub&&button===moreButton){if(focus)items(sub)[0]?.focus();return;}
  dismissBranch(false);moreButton=button;
  const branch=branches[button.dataset.cardAction];
  sub=document.createElement('div');sub.className='card-menu card-menu-sub';sub.role='menu';
  sub.setAttribute('aria-label',branch?button.getAttribute('aria-label'):t('card.moreActions'));
  sub.onpointerenter=()=>clearTimeout(hover);sub.addEventListener('keydown',keydown);sub.append(...(branch||more).filter(([id])=>available(id)).map(item));
  if(!branch&&record.canEditPlaces)sub.append(item(['place','card.editPlaces','place']));
  if(!branch&&record.canOpenLibrary)sub.append(item(['library','card.viewLibrary','library']));
  if(branch)sub.dataset.macSheet='';
  document.body.append(sub);position(sub,button.getBoundingClientRect(),true);
  if(sub.getBoundingClientRect().left<button.getBoundingClientRect().left)sub.dataset.left='true';
  button.setAttribute('aria-expanded','true');
  if(focus)items(sub)[0]?.focus();
 }
 function countAfterOpening(text, opening, update) {
  const segments = wordSegments(text)[Symbol.iterator]();
  let total = 0;
  const countSlice = () => {
   wordCountFrame = 0;
   if (main !== opening || !current()) return;
   const until = performance.now() + 4;
   do {
    const part = segments.next();
    if (part.done) { update(total); return; }
    if (part.value.isWordLike) total++;
   } while (performance.now() < until);
   wordCountFrame = requestAnimationFrame(countSlice);
  };
  wordCountFrame = requestAnimationFrame(countSlice);
 }
 function open({anchor:entrance,record:value,resolveAnchor:resolve,point}){
  if(main&&anchor===entrance&&!point)return close({focus:true});close();if(!entrance?.isConnected||!value)return;
  const openingPoint=point&&Number.isFinite(point.x)&&Number.isFinite(point.y)?{x:point.x,y:point.y}:null;
  ({t,lang}=menuLanguage());
  anchor=entrance;resolveAnchor=resolve;owner=stamp(getIdentity());record=structuredClone(value);main=document.createElement('div');main.className='card-menu';main.dataset.recordId=record.id;main.dataset.version=record.version;main.role='menu';main.hidden=true;main.setAttribute('aria-label',t('card.actions'));main.addEventListener('keydown',keydown);
  if(record.macSheet)main.dataset.macSheet="";
  for(const [index,group]of (record.macSheet?macGroups(record):groups(record,canFloat)).map(group=>group.filter(([id])=>available(id))).filter(group=>group.length).entries()){if(index){const divider=document.createElement('div');divider.role='separator';main.append(divider);}main.append(...group.map(item));}
  const meta=document.createElement('footer'),count=document.createElement('span');
  meta.className='card-menu-meta';
  const text = String(record.text || ''), version = t('card.version',{n:record.version});
  const deferCount = !record.macSheet && text.length > 32768 && globalThis.Intl?.Segmenter;
  const showCount = total => { count.textContent = t('card.meta',{count:total,version}); };
  if (deferCount) count.textContent = version;
  else if(!record.macSheet)showCount(countWords(text));
  meta.append(count);
  const changed=record.updatedAt||record.updated_at||record.createdAt||record.created_at||record.captured_at;const date=new Date(changed);if(Number.isFinite(date.valueOf())){const when=document.createElement('time');when.dateTime=date.toISOString();when.textContent=t('card.updated',{date:new Intl.DateTimeFormat(dateLocale(lang),{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(date)});meta.append(when);}
  if(!record.macSheet)main.append(meta);document.body.append(main);scrollAnchors=new Map();for(let node=anchor;node;node=node.parentElement)scrollAnchors.set(node,[node.scrollTop,node.scrollLeft]);scrollAnchors.set(document,[document.scrollingElement.scrollTop,document.scrollingElement.scrollLeft]);const opening=main;void style().then(()=>{if(main!==opening||!current()||!anchor?.isConnected)return;main.hidden=false;position(main,openingPoint?{left:openingPoint.x,top:openingPoint.y}:anchor.getBoundingClientRect(),false,!!openingPoint);anchor.setAttribute('aria-haspopup','menu');anchor.setAttribute('aria-expanded','true');items(main)[0]?.focus({preventScroll:true});if(deferCount)countAfterOpening(text,opening,showCount);},()=>{if(main===opening)close();});
  timer=setInterval(()=>{if(!current())return close();if(!anchor?.isConnected){const next=resolveAnchor?.();if(!next?.isConnected)return close();anchor=next;anchor.setAttribute('aria-expanded','true');position(main,anchor.getBoundingClientRect());}},100);
 }
 const outside=event=>{if(main&&!main.contains(event.target)&&!sub?.contains(event.target)&&!anchor?.contains(event.target))close();};
 const movement=event=>{
  if(event.type==='scroll'){
   // Independent panes can scroll when a reply arrives without moving this note.
   if(!scrollAnchors.has(event.target))return;
   const old=scrollAnchors.get(event.target),node=event.target===document?document.scrollingElement:event.target;
   if(node.scrollTop===old[0]&&node.scrollLeft===old[1])return;
  }
  if(main&&!(event.target instanceof Node&&main.contains(event.target))&&!(sub&&event.target instanceof Node&&sub.contains(event.target)))close();
 };
 document.addEventListener('pointerdown',outside,true);document.addEventListener('scroll',movement,true);window.addEventListener('resize',movement);
 return {open,close,get isOpen(){return main!==null;},dispose(){close();document.removeEventListener('pointerdown',outside,true);document.removeEventListener('scroll',movement,true);window.removeEventListener('resize',movement);}};
}
