import {icon} from './desktop-icons.mjs';
import {activeTranslator} from './interface-language.mjs';

const releaseDistance=72;
const directionDistance=8;
const problems=new Set(['cached','failed','incomplete','review','agents','delivery']);
const labels={
 idle:'desktop.syncNotes',pulling:'desktop.pullToSync',armed:'desktop.releaseToSync',syncing:'desktop.syncingNotes',
 cached:'desktop.showingCachedNotes',failed:'desktop.refreshNotesFailed',incomplete:'desktop.accountSyncIncomplete',
 pending:'desktop.savesPending',review:'desktop.savesNeedReview',agents:'desktop.refreshAgentsFailed',delivery:'desktop.checkPendingSavesFailed',
};

function accountStage(account){
 if(account?.needsReview)return 'review';
 if(account?.syncStatus==='offline'||account?.syncStatus==='syncing'&&account.error)return 'incomplete';
 if(['loading','syncing'].includes(account?.syncStatus))return 'syncing';
 if(account?.pendingUploads)return 'pending';
 return 'idle';
}

// The title owns sync feedback. Only a deliberate Mac pull needs a gesture hint.
export function mountNotesRefresh({button,scroller,gestureRegion=scroller,indicatorRoot,canRefresh,getScope,sync,getAccount,refresh,retryBackground,keepTop,signal}){
 const live=document.createElement('span');
 live.className='sr-only';
 live.setAttribute('role','status');
 button.after(live);
 const indicator=document.createElement('div');
 indicator.className='mac-notes-refresh';
 indicator.setAttribute('aria-hidden','true');
 indicator.innerHTML=icon('refresh',14)+'<span></span>';
 if(sync)indicatorRoot.append(indicator);
 let pull,flight=false,visibilityRevision=0,readStage='idle',queueStage='idle',receipt;
 const background=new Set();

 function paint(){
  if(signal.aborted)return;
  const account=getAccount?.();
  // A fresh account event supersedes a manual receipt, a feed read alone cannot.
  if(receipt&&receipt.snapshot!==account)receipt=null;
  const device=receipt?.stage||accountStage(account);
  const states=[queueStage,readStage,device,...background];
  const stage=flight?'syncing':states.find(value=>problems.has(value))||
   (states.includes('syncing')?'syncing':states.includes('pending')?'pending':'idle');
  if(button.dataset.stage===stage)return;
  const busy=stage==='syncing',problem=problems.has(stage);
  const tr=activeTranslator();
  const label=tr(labels[stage])+(problem?' · '+tr('desktop.retrySync'):stage==='pending'?' · '+tr('desktop.syncNotes'):'');
  button.dataset.stage=stage;
  button.toggleAttribute('data-problem',problem);
  button.setAttribute('aria-label',label);
  button.setAttribute('aria-busy',String(busy));
  button.title=label;
  button.innerHTML=icon(problem?'syncError':stage==='pending'?'clock':'refresh',16);
  live.textContent=problem?tr(labels[stage]):'';
 }
 function show(stage,progress=1){
  indicator.dataset.stage=stage;
  indicator.style.setProperty('--pull-progress',progress);
  indicator.lastChild.textContent=stage?activeTranslator()(labels[stage]):'';
 }
 function cancelPull(){
  pull=null;
  if(indicator.dataset.stage)show('');
 }
 function updateVisibility(visible){
  if(!visible){visibilityRevision++;cancelPull();}
 }
 async function syncNotes(){
  if(!canRefresh()||flight)return;
  cancelPull();
  const scope=getScope(),visibility=visibilityRevision,releaseTop=keepTop();
  flight=true;
  paint();
  const active=()=>!signal.aborted&&canRefresh()&&getScope()===scope&&visibilityRevision===visibility;
  try{
   if(background.size)retryBackground(background);
   if(sync){
    const result=await sync().catch(()=>null);
    if(signal.aborted)return;
    const stage=result?.syncStatus==='synced'?accountStage(result):'incomplete';
    receipt={stage,snapshot:getAccount?.()};
   }
   if(!active())return;
   const result=await refresh();
   if(active()&&result==='fresh')live.textContent=activeTranslator()('desktop.notesRefreshed');
  }catch{
   if(active())readStage='failed';
  }finally{
   releaseTop();
   flight=false;
   paint();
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
   const progress=Math.min(1,pull.distance/releaseDistance);
   show(progress===1?'armed':'pulling',progress);
  }else if(['pulling','armed'].includes(indicator.dataset.stage))show('');
 }
 paint();
 button.addEventListener('click',syncNotes,{signal});
 if(sync){
  window.addEventListener('tormie-refresh-notes',syncNotes,{signal});
  window.addEventListener('tormie-notes-scroll',gesture,{signal});
  window.addEventListener('blur',cancelPull,{signal});
 }
 return {
  updateVisibility,paint,relabel(){button.dataset.stage='';paint();},
  read(result){readStage=result==='fresh'?'idle':result;paint();},
  pending(records){queueStage=records.some(record=>record.pendingFailure)?'review':records.length?'pending':'idle';paint();},
  background(key,failed){if(failed)background.add(key);else background.delete(key);paint();},
 };
}
