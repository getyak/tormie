import {icon} from './desktop-icons.mjs';

const releaseDistance=72;
const directionDistance=8;
const labels={
 pulling:'Pull to sync',armed:'Release to sync',syncing:'Syncing notes…',done:'Notes synced',
 cached:'Offline · showing saved notes',failed:'Couldn’t refresh notes',incomplete:'Notes refreshed · sync incomplete',
 pending:'Notes refreshed · saves pending',review:'Notes refreshed · saves need review',
};

export function mountMacNotesRefresh({scroller,gestureRegion=scroller,indicatorRoot,button,canRefresh,getScope,sync,refresh,keepTop,signal}){
 const indicator=document.createElement('div'),live=document.createElement('span');
 indicator.className='mac-notes-refresh';
 indicator.setAttribute('aria-hidden','true');
 indicator.innerHTML=icon('refresh',14)+icon('check',14)+'<span></span>';
 live.className='sr-only';
 live.setAttribute('role','status');
 if(indicatorRoot)indicatorRoot.append(indicator,live);
 else scroller.before(indicator,live);
 let pull,flight,timer,visibilityRevision=0;

 function show(stage,progress=1){
  indicator.dataset.stage=stage;
  indicator.style.setProperty('--pull-progress',progress);
  indicator.lastChild.textContent=labels[stage]||'';
  if(stage!=='pulling'&&stage!=='armed')live.textContent=labels[stage]||'';
 }
 function cancelPull(){
  pull=null;
  if(['pulling','armed'].includes(indicator.dataset.stage))show('');
 }
 function updateVisibility(visible){
  button.hidden=!visible;
  if(button.hidden){visibilityRevision++;cancelPull();clearTimeout(timer);show('');}
 }
 async function syncNotes(){
  if(!canRefresh()||flight)return;
  clearTimeout(timer);
  cancelPull();
  const scope=getScope(),visibility=visibilityRevision,releaseTop=keepTop();
  flight=true;
  button.setAttribute('aria-disabled','true');
  show('syncing');
  const active=()=>!signal.aborted&&canRefresh()&&getScope()===scope&&visibilityRevision===visibility;
  let stage='failed';
  try{
   const account=await sync().catch(()=>null);
   if(!active())return;
   const notes=await refresh();
   if(notes==='retired')return;
   if(notes==='cached')stage='cached';
   else if(notes==='fresh'){
    if(account?.syncStatus!=='synced')stage='incomplete';
    else if(account.needsReview)stage='review';
    else if(account.pendingUploads)stage='pending';
    else stage='done';
   }
   if(active()){
    show(stage);
    timer=setTimeout(()=>show(''),stage==='done'?1050:4200);
   }
  }catch{
   if(active()){
    show('failed');
    timer=setTimeout(()=>show(''),4200);
   }
  }finally{
   releaseTop();
   flight=false;
   button.removeAttribute('aria-disabled');
   if(indicator.dataset.stage==='syncing')show('');
  }
 }
 function canStart({x,y}){
  if(scroller.scrollTop>1)return false;
  let target=document.elementFromPoint(x,y);
  if(!target||!gestureRegion.contains(target))return false;
  for(;target!==gestureRegion;target=target.parentElement){
   if(target.matches('textarea,[contenteditable],select,[data-card-menu],[role="menu"]'))return false;
   if(target.scrollHeight>target.clientHeight&&/^(auto|scroll)$/.test(getComputedStyle(target).overflowY))return false;
  }
  return true;
 }
 function gesture({detail:event}){
  if(!canRefresh()||flight||!event){cancelPull();return;}
  if(pull&&pull.scope!==getScope())cancelPull();
  if(event.phase==='cancel'){cancelPull();return;}
  if(event.phase==='end'){
   const armed=pull?.distance>=releaseDistance;
   cancelPull();
   if(armed)void syncNotes();
   return;
  }
  if(event.phase==='begin'){
   cancelPull();
   if(!canStart(event))return;
   pull={scope:getScope(),distance:0,horizontal:0,directionLocked:false};
  }
  if(!pull||!Number.isFinite(event.dx)||!Number.isFinite(event.dy))return;
  if(scroller.scrollTop>1){cancelPull();return;}
  if(!pull.directionLocked){
   pull.horizontal+=Math.abs(event.dx);
   pull.distance+=event.dy;
   if(Math.max(pull.horizontal,Math.abs(pull.distance))<directionDistance)return;
   if(pull.distance<pull.horizontal){cancelPull();return;}
   pull.directionLocked=true;
  }else pull.distance=Math.max(0,pull.distance+event.dy);
  if(pull.distance>0){
   clearTimeout(timer);
   const progress=Math.min(1,pull.distance/releaseDistance);
   show(progress===1?'armed':'pulling',progress);
  }else if(['pulling','armed'].includes(indicator.dataset.stage))show('');
 }
 button.addEventListener('click',syncNotes,{signal});
 window.addEventListener('tormie-refresh-notes',syncNotes,{signal});
 window.addEventListener('tormie-notes-scroll',gesture,{signal});
 window.addEventListener('blur',cancelPull,{signal});
 signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
 return {updateVisibility};
}
