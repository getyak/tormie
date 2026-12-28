import {desktopNavItem,desktopMoreMenu} from './desktop-view.mjs';
import {icon} from './desktop-icons.mjs';

export function createNavigation({nav,host,mac,tags,identity,calendar,signal,current,sidebarPreferences}){
 const month=calendar.element;
 const primary=[
  ['notes','Notes','records'],['conversation','Chat','conversation'],
  ['calendar-page','Calendar','calendar'],['library','Library','library'],['tags','Tags','hash'],
  ...(mac?[['plugins','Plugins','plugins']]:[]),
 ];
 const items=[...primary,
  ['capture','Write a note','edit'],['drafts','Other drafts','drafts'],
  ['references','Find references','search'],
  ['agent','Agents','agents'],['places','Places','place'],
  ...(!mac?[['settings','Settings','settings']]:[]),
  ['trash','Trash','trash'],
  ...(host.onRecovery?[['recovery','Data on this device','records']]:[]),
  ...(host.onLocalWorkspace?[['local','On this Mac','laptop'],['local-notes','Local notes','records']]:[]),
 ];
 const defaults=[...primary.map(([id])=>id),'calendar'];
 const routes=items.map(([id])=>id);
 const ids=[...routes,'calendar'];
 const storageKey=identity&&'tormie.sidebar.v1:'+JSON.stringify([identity.origin,identity.userId,identity.workspaceKey,host.source]);
 // Words is a built-in shortcut below More, outside the reorderable routes.
 let order=ids,pinned=new Set(defaults),wordsPinned=false;
 try{
  const saved=sidebarPreferences?.navigation??(storageKey&&JSON.parse(localStorage.getItem(storageKey)));
  if(Array.isArray(saved?.order)&&Array.isArray(saved.pinned)){
   calendar.setFolded(saved.calendarFolded===true);
   order=[...new Set([...saved.order.filter(id=>ids.includes(id)),...ids])];
   wordsPinned=saved.pinned.includes('words');
   pinned=new Set(saved.pinned.filter(id=>ids.includes(id)));
   // The 'calendar' pin belongs to the existing sidebar widget.
   if(!saved.order.includes('calendar-page')){
    order.splice(order.indexOf('calendar-page'),1);
    order.splice(order.indexOf('conversation')+1,0,'calendar-page');
    pinned.add('calendar-page');
   }
   if(sidebarPreferences?.canImport&&!sidebarPreferences.navigation)save();
  }
 }catch{}
 nav.innerHTML=items.map(([id,label,symbol])=>{
  const card=id==='notes'?'records':id==='conversation'?id:'';
  return desktopNavItem({id:'sidebar-nav-'+(card||id),label,symbol:icon(symbol,18),
   attributes:'data-sidebar-item="'+id+'" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"'+(card?' data-card-nav="'+card+'"':'')});
 }).join('')+'<div data-desktop-tag-directory></div>'+desktopMoreMenu(items);
 month.dataset.sidebarBlock='calendar';
 month.tabIndex=0;
 month.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown');
 const announcement=document.createElement('span');
 announcement.className='sr-only';
 announcement.setAttribute('role','status');
 nav.append(month,announcement);
 const directory=nav.querySelector('[data-desktop-tag-directory]');
 const more=nav.querySelector('.desktop-more');
 const buttons=new Map(routes.map(id=>[id,nav.querySelector('[data-sidebar-item="'+id+'"]')]));
 directory.id='sidebar-tag-directory';
 buttons.get('tags').setAttribute('aria-controls',directory.id);
 const actions=new Map(routes.map(id=>[id,more.querySelector('[data-more-route="'+id+'"]')]));
 const pins=new Map(ids.map(id=>[id,more.querySelector('[data-pin="'+id+'"]')]));
 const blocks=new Map([...buttons,['calendar',month]]);
 let available={};
 function sync(next=available){
  available=next;
  for(const id of routes){
   const button=buttons.get(id),action=actions.get(id),pin=pins.get(id);
   const inList=pinned.has(id);
   pin.hidden=available[id]===false;
   button.hidden=pin.hidden||!inList;
   action.hidden=pin.hidden||inList;
   // Keep a unique route target for host shortcuts even when a link moves into More.
   for(const node of [button,action]){
    if((node===button)===inList)node.dataset.desktopRoute=id;
    else delete node.dataset.desktopRoute;
   }
   pin.setAttribute('aria-checked',String(inList));
  }
  const enabled=pinned.has('calendar');
  calendar.setEnabled(enabled&&available.dates);
  pins.get('calendar').setAttribute('aria-checked',String(enabled));
 }
 function arrange(){
  const customize=more.querySelector('[data-customize-sidebar]');
  for(const id of order){
   const block=blocks.get(id);
   if(block===month&&order.at(-1)===id)(nav.querySelector('.space-directory')||more).after(block);
   else more.before(block);
   if(id==='tags')block.after(directory);
   if(actions.has(id)){
    customize.before(actions.get(id));
    pins.get('calendar').before(pins.get(id));
   }
  }
 }
 arrange();
 function save(){
  try{
   if(!storageKey||!current())return;
   const navigation={order,pinned:wordsPinned?[...pinned,'words']:[...pinned],calendarFolded:month.hasAttribute('data-folded')};
   if(sidebarPreferences)sidebarPreferences.save({navigation});
   else localStorage.setItem(storageKey,JSON.stringify(navigation));
  }catch{ /* Session-only preferences when storage is unavailable. */ }
 }
 nav.addEventListener('click',event=>{
  if(current()&&event.target.closest('.month-title [data-action-key="fold"]')){
   calendar.setFolded(!month.hasAttribute('data-folded'));
   save();return;
  }
  const control=event.target.closest('[data-pin],[data-reset-sidebar]');
  if(!control||!current())return;
  event.preventDefault();event.stopPropagation();
  const id=control.dataset.pin;
  if(!id){order=ids;pinned=new Set(defaults);calendar.setFolded(false);arrange();}
  else if(pinned.has(id))pinned.delete(id);
  else pinned.add(id);
  if(id==='tags'&&!pinned.has(id)&&tags.state.open)tags.toggle();
  sync();save();
  more.querySelector('summary').scrollIntoView({block:'nearest'});
 },{signal});

 const visible=()=>order.map(id=>blocks.get(id)).filter(node=>!node.hidden&&node.getClientRects().length);
 const blockId=node=>node.dataset.sidebarItem||node.dataset.sidebarBlock;
 const handle=target=>target.closest('[data-sidebar-item]')||
  (target===month||target.closest('.month-title [data-action-key=browse]')?month:null);
 function move(source,target,after){
  const id=blockId(source);
  order=order.filter(key=>key!==id);
  order.splice(order.indexOf(blockId(target))+Number(after),0,id);
  arrange();
  save();
  source.focus({preventScroll:true});
  source.scrollIntoView({block:'nearest'});
  const list=visible();
  announcement.textContent=source.getAttribute('aria-label')+' · '+(list.indexOf(source)+1)+' / '+list.length;
 }
 nav.addEventListener('keydown',event=>{
  const source=handle(event.target);
  if(!source||!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key))return;
  event.preventDefault();event.stopPropagation();
  const list=visible(),down=event.key==='ArrowDown',target=list[list.indexOf(source)+(down?1:-1)];
  if(target)move(source,target,down);
 },{signal});

 // Pointer capture also works in the embedded Mac web view. A press stays a
 // click until a deliberate, mainly vertical drag starts, so trackpad drift
 // neither reorders rows nor swallows navigation.
 const DRAG_DISTANCE=10;
 let drag;
 function cancel(){
  if(!drag)return;
  drag.source.removeAttribute('data-moving');
  drag.source.style.removeProperty('translate');
  drag.target?.removeAttribute('data-drop');
  drag=null;
 }
 nav.addEventListener('pointerdown',event=>{
  const source=handle(event.target);
  if(!source||event.target===month||event.button!==0||!event.isPrimary||event.pointerType==='touch')return;
  const handleNode=source===month?event.target.closest('button'):source;
  drag={source,handleNode,x:event.clientX,y:event.clientY,id:event.pointerId,top:source.getBoundingClientRect().top};
 },{signal});
 nav.addEventListener('pointermove',event=>{
  if(!drag||drag.cancelled||event.pointerId!==drag.id)return;
  const {source,x,y}=drag;
  if(!source.hasAttribute('data-moving')){
   const dx=event.clientX-x,dy=event.clientY-y;
   if(Math.abs(dy)<DRAG_DISTANCE||Math.abs(dy)<Math.abs(dx))return;
   try{drag.handleNode.setPointerCapture(event.pointerId)}catch{ /* Capture is optional for reordering. */ }
  }
  source.setAttribute('data-moving','');
  const scroll=nav.closest('.sidebar-scroll'),port=scroll.getBoundingClientRect();
  if(event.clientY<port.top+20)scroll.scrollTop-=10;
  if(event.clientY>port.bottom-20)scroll.scrollTop+=10;
  source.style.translate='none';
  const offset=drag.top+event.clientY-y-source.getBoundingClientRect().top;
  source.style.translate='0 '+offset+'px';
  drag.target?.removeAttribute('data-drop');
  drag.target=null;
  const list=visible().filter(node=>node!==source);
  const bounds=nav.getBoundingClientRect();
  if(!list.length||event.clientX<bounds.left-12||event.clientX>bounds.right+12)return;
  const before=list.find(node=>{
   const rect=node.getBoundingClientRect();
   return event.clientY<rect.top+rect.height/2;
  });
  drag.target=before||list.at(-1);
  drag.after=!before;
  drag.target.dataset.drop=before?'before':'after';
 },{signal});
 nav.addEventListener('pointerup',event=>{
  if(!drag||event.pointerId!==drag.id)return;
  const {source,target,after}=drag;
  if(drag.cancelled||source.hasAttribute('data-moving')){
   // A drop may emit no click. Do not consume a subsequent keyboard activation.
   const suppress=e=>{
    if(e.detail===0 || (e.pointerId!=null && e.pointerId!==event.pointerId))return;
    e.preventDefault();e.stopImmediatePropagation();
   };
   nav.addEventListener('click',suppress,{capture:true,once:true,signal});
   setTimeout(()=>nav.removeEventListener('click',suppress,true),0);
  }
  cancel();
  if(target)move(source,target,after);
 },{signal});
 nav.addEventListener('lostpointercapture',cancel,{signal});
 window.addEventListener('blur',cancel,{signal});
 window.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||!drag)return;
  const {source,id}=drag;
  cancel();
  drag={source,id,cancelled:true};
 },{signal,capture:true});
 return {sync,buttons,get wordsPinned(){return wordsPinned;},
  setWordsPinned(value){wordsPinned=value;save();}
 };
}
