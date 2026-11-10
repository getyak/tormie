export function recordLink(record){
 if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(record?.id||'')||!Number.isSafeInteger(record.version)||record.version<1)throw new Error('Choose a saved note version.');
 return 'tormie://record/'+record.id+'?version='+record.version;
}
export function countWords(text){
 if(globalThis.Intl?.Segmenter)return [...new Intl.Segmenter(undefined,{granularity:'word'}).segment(String(text||''))].filter(part=>part.isWordLike).length;
 return String(text||'').trim().split(/\s+/u).filter(Boolean).length;
}
const groups=record=>[
 [['share','Share','share'],['edit','Edit','edit']],
 [['reference','Reference in conversation','reply'],['ask','Ask an Agent','agents']],
 [['open-window','Open in new window','window'],['pin',record.pinned?'Unpin':'Pin','pin'],['floating','Floating window','floating']],
 [['related','Related notes','search'],['annotate','Add annotation','annotation'],['copy-link','Copy link','link']],
 [['more','More','more']],
 [['delete','Delete','trash']],
];
const more=[['original','Original and versions','records'],['reminder','Remind me','bell'],['copy-text','Copy text','copy'],['export-markdown','Export Markdown','file']];

/** A transient source-bound menu, separate from the page's mounted editors. */
export function createCardMenu({getIdentity,onAction,icon=()=>''}){
 let main=null,sub=null,anchor=null,owner=null,record=null,timer=null,moreButton=null,resolveAnchor=null;
 const stamp=value=>typeof value==='string'?value:JSON.stringify(value??null);
 const current=()=>owner!==null&&owner===stamp(getIdentity());
 function close({focus=false}={}){
  const entrance=anchor;clearInterval(timer);timer=null;main?.remove();sub?.remove();main=null;sub=null;moreButton=null;anchor=null;owner=null;record=null;resolveAnchor=null;
  entrance?.setAttribute('aria-expanded','false');if(focus&&entrance?.isConnected)entrance.focus({preventScroll:true});
 }
 function style(){if(document.querySelector('link[href="/card-menu.css"]'))return;const link=document.createElement('link');link.rel='stylesheet';link.href='/card-menu.css';link.onload=()=>{if(main&&anchor?.isConnected)position(main,anchor.getBoundingClientRect());};document.head.append(link);}
 function items(container){return [...container.querySelectorAll('[role=menuitem]:not(:disabled)')];}
 function position(menu,rect,submenu=false){
  const margin=8,space=window.innerHeight-margin*2;menu.style.maxHeight=space+'px';
  const bounds=menu.getBoundingClientRect();let left=submenu?rect.right+4:rect.right-bounds.width;
  if(submenu&&left+bounds.width>window.innerWidth-margin)left=rect.left-bounds.width-4;
  let top=submenu?rect.top:rect.bottom+6;
  if(top+bounds.height>window.innerHeight-margin)top=submenu?window.innerHeight-margin-bounds.height:rect.top-bounds.height-6;
  menu.style.left=Math.max(margin,Math.min(left,window.innerWidth-margin-bounds.width))+'px';menu.style.top=Math.max(margin,Math.min(top,window.innerHeight-margin-bounds.height))+'px';
 }
 function activate(action){
  if(!current())return close();const selected=structuredClone(record),identity=owner;
  const context={isCurrent:()=>identity===stamp(getIdentity())};close();
  Promise.resolve().then(()=>onAction(action,selected,context)).catch(()=>{});
 }
 function keydown(event){
  const menu=event.currentTarget,list=items(menu),index=list.indexOf(document.activeElement);let target;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(menu===sub){sub.remove();sub=null;moreButton?.setAttribute('aria-expanded','false');moreButton?.focus();}else close({focus:true});return;}
  if(event.key==='ArrowLeft'&&menu===sub){event.preventDefault();sub.remove();sub=null;moreButton?.setAttribute('aria-expanded','false');moreButton?.focus();return;}
  if(event.key==='ArrowRight'&&document.activeElement===moreButton){event.preventDefault();openMore();return;}
  if(event.key==='ArrowDown')target=list[(index+1)%list.length];
  if(event.key==='ArrowUp')target=list[(index-1+list.length)%list.length];
  if(event.key==='Home')target=list[0];if(event.key==='End')target=list.at(-1);
  if(target){event.preventDefault();target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});}
  if(event.key==='Tab')close();
 }
 function item([action,label,symbol]){
  const button=document.createElement('button');button.type='button';button.role='menuitem';button.tabIndex=-1;button.dataset.cardAction=action;button.setAttribute('aria-label',label);
  const image=document.createElement('span');image.className='card-menu-icon';image.setAttribute('aria-hidden','true');image.innerHTML=icon(symbol,17);
  const text=document.createElement('span');text.textContent=label;button.append(image,text);
  if(action==='delete'){
   button.classList.add('card-menu-danger');
   if(record.syncState==='pending'||record.pendingEdit||record.canDeleteFromAccount===false){button.disabled=true;button.title=record.canDeleteFromAccount===false?'Account deletion requires an updated account service.':'Finish syncing this original before deleting it.';}
  }
  if(action==='pin')button.title='Keep this card at the top on this Mac';
  if(action==='more'){button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');moreButton=button;const arrow=document.createElement('span');arrow.className='card-menu-arrow';arrow.textContent='›';button.append(arrow);button.onclick=event=>{event.stopPropagation();openMore();};}
  else button.onclick=event=>{event.stopPropagation();activate(action);};
  return button;
 }
 function openMore(){
  if(!current())return close();if(sub){sub.remove();sub=null;moreButton.setAttribute('aria-expanded','false');return;}
  sub=document.createElement('div');sub.className='card-menu card-menu-sub';sub.role='menu';sub.setAttribute('aria-label','More note actions');sub.addEventListener('keydown',keydown);sub.append(...more.map(item));document.body.append(sub);position(sub,moreButton.getBoundingClientRect(),true);moreButton.setAttribute('aria-expanded','true');items(sub)[0]?.focus();
 }
 function open({anchor:entrance,record:value,resolveAnchor:resolve}){
  if(main&&anchor===entrance)return close({focus:true});close();if(!entrance?.isConnected||!value)return;
  style();anchor=entrance;resolveAnchor=resolve;owner=stamp(getIdentity());record=structuredClone(value);main=document.createElement('div');main.className='card-menu';main.dataset.recordId=record.id;main.dataset.version=record.version;main.role='menu';main.setAttribute('aria-label','Note actions');main.addEventListener('keydown',keydown);
  for(const [index,group]of groups(record).entries()){if(index){const divider=document.createElement('div');divider.role='separator';main.append(divider);}main.append(...group.map(item));}
  const meta=document.createElement('footer');meta.className='card-menu-meta';const count=document.createElement('span');count.textContent=countWords(record.text)+' words · Version '+record.version;meta.append(count);
  const changed=record.updatedAt||record.updated_at||record.createdAt||record.created_at||record.captured_at;const date=new Date(changed);if(Number.isFinite(date.valueOf())){const when=document.createElement('time');when.dateTime=date.toISOString();when.textContent='Updated '+new Intl.DateTimeFormat('en',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(date);meta.append(when);}
  main.append(meta);document.body.append(main);position(main,anchor.getBoundingClientRect());anchor.setAttribute('aria-haspopup','menu');anchor.setAttribute('aria-expanded','true');items(main)[0]?.focus({preventScroll:true});
  timer=setInterval(()=>{if(!current())return close();if(!anchor?.isConnected){const next=resolveAnchor?.();if(!next?.isConnected)return close();anchor=next;anchor.setAttribute('aria-expanded','true');position(main,anchor.getBoundingClientRect());}},100);
 }
 const outside=event=>{if(main&&!main.contains(event.target)&&!sub?.contains(event.target)&&!anchor?.contains(event.target))close();};
 const movement=event=>{if(main&&!(event.target instanceof Node&&main.contains(event.target))&&!(sub&&event.target instanceof Node&&sub.contains(event.target)))close();};
 document.addEventListener('pointerdown',outside,true);document.addEventListener('scroll',movement,true);window.addEventListener('resize',movement);
 return {open,close,dispose(){close();document.removeEventListener('pointerdown',outside,true);document.removeEventListener('scroll',movement,true);window.removeEventListener('resize',movement);}};
}
