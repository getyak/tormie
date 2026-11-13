import {movingDayDecision} from './moving-day-policy.mjs';
import {mountPaperTheatre} from './paper-theatre.mjs';
export function createMovingDay({request,onContinue,getState}){
 let root=null,theatre=null,settled=false,finishing=false,finished=false,replay=false,generation=0,greeted=false;
 async function complete(reason='automatic'){
  if(finishing||finished)return;finishing=true;
  try{if(!replay)await request('account/moving-day',{reason});finished=true;dispose();onContinue();}
  catch(error){if(root){root.querySelector('.moving-day-status').textContent='Your desk is still here.';root.querySelector('.moving-day-error').textContent='The welcome could not be kept. Choose Continue to try again.';root.querySelector('button').textContent='Continue';}finishing=false;}
 }
 function maybeContinue(){if(!root||finishing)return;const state=getState();if(replay){if(settled){root.querySelector('.moving-day-status').textContent='Your desk is ready.';root.querySelector('button').textContent='Back to my desk';}return;}if(movingDayDecision(state?.movingDay,state?.account?.status,settled)==='continue')void complete();}
 function dispose(){generation++;theatre?.dispose();theatre=null;root?.remove();root=null;const app=document.getElementById('app');if(app)app.inert=false;}
 return {
  present(state,{again=false}={}){
   if(!again&&!greeted&&state?.movingDay?.returning&&['signed_in','demo'].includes(state.account?.status)){
    greeted=true;const greeting=document.createElement('aside');greeting.className='moving-day-return';greeting.setAttribute('role','status');
    greeting.innerHTML='<img src="/design/assets/tormie/wave.png" alt=""><div><strong>Welcome back.</strong><span>'+ (state.movingDay.returning==='fresh'?'Your account is here. Review this Mac’s local access in Connections.':'Your desk is right where you left it.')+'</span></div>';
    document.body.append(greeting);setTimeout(()=>greeting.remove(),4200);void request('account/moving-day/return',{}).catch(()=>{});
   }
   if(!again&&(finished||state?.movingDay?.status!=='new'))return false;
   if(again){dispose();finished=false;finishing=false;replay=true;settled=false;}
   if(root){maybeContinue();return true;}
   root=document.createElement('section');root.className='moving-day';root.setAttribute('aria-label','Welcome to Tormie');root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');
   root.innerHTML='<div class="moving-day-art"><div class="moving-day-fallback"><img src="/design/assets/tormie/wave.png" alt=""></div></div><div class="moving-day-copy"><div class="moving-day-kicker">A little moving day</div><h1>Make yourself<br>at home.</h1><p>A place to leave a thought,<br>and return to it.</p><div class="moving-day-status" role="status">Opening your desk…</div><div class="moving-day-error" role="alert"></div><button type="button">Skip introduction</button></div><div class="moving-day-credit">A small desk. A familiar place.</div>';
   document.body.append(root);const app=document.getElementById('app');if(app)app.inert=true;root.querySelector('button').focus({preventScroll:true});root.addEventListener('keydown',event=>{if(event.key==='Escape')void complete('skipped');});root.querySelector('button').addEventListener('click',()=>void complete('skipped'));
   const token=++generation;void mountPaperTheatre(root.querySelector('.moving-day-art'),{onSettled(){if(token!==generation)return;settled=true;maybeContinue();}}).then(value=>{if(token!==generation)value.dispose();else theatre=value;});
   return true;
  },
  replay(){return this.present(getState(),{again:true});},dispose
 };
}
