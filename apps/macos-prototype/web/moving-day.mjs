import {movingDayDecision} from './moving-day-policy.mjs';
import {mountPaperTheatre} from './paper-theatre.mjs';
export function createMovingDay({request,onContinue,getState}){
 let root=null,theatre=null,settled=false,finished=false,replay=false,generation=0,greeted=false;
 // The introduction is decorative. Never hold keyboard focus or the desk
 // while the helper persists a preference for the next launch.
 function complete(reason='automatic',notify=true){
  if(finished)return;
  finished=true;
  if(root)dispose();
  if(!replay)void request('account/moving-day',{reason}).catch(()=>{});
  if(notify)onContinue();
 }
 function maybeContinue(){if(!root||finished)return;const state=getState();if(replay){if(settled){root.querySelector('button').textContent='Back to my desk';}return;}if(movingDayDecision(state?.movingDay,state?.account?.status,settled)==='continue')void complete();}
 function dispose(){generation++;settled=false;const old=theatre;theatre=null;root?.remove();root=null;const app=document.getElementById('app');if(app)app.inert=false;old?.dispose();}
 return {
  present(state,{again=false}={}){
   if(!again&&!greeted&&state?.movingDay?.returning&&['signed_in','local_archive'].includes(state.account?.status)){
    greeted=true;const greeting=document.createElement('aside');greeting.className='moving-day-return';greeting.setAttribute('role','status');
    greeting.innerHTML='<img src="/design/assets/tormie/wave.png" alt=""><div><strong>Welcome back.</strong><span>'+ (state.movingDay.returning==='fresh'?'Your account is here. Review this Mac’s local access in Connections.':'Your desk is right where you left it.')+'</span></div>';
    document.body.append(greeting);setTimeout(()=>greeting.remove(),4200);void request('account/moving-day/return',{}).catch(()=>{});
   }
   if(!again){
    if(finished)return false;
    if(replay&&root)return true;
    // Login and workspace transitions can replace the snapshot before the
    // animation settles. Never leave the previous modal over the new owner.
    if(state?.movingDay?.status!=='new'||['restoring','signing_in'].includes(state.account?.status)){
     if(root)dispose();
     return false;
    }
    if(['signed_in','local_archive'].includes(state.account?.status)){complete('automatic',false);return false;}
   }
   if(again){dispose();finished=false;replay=true;settled=false;}
   if(root){maybeContinue();return true;}
   root=document.createElement('section');root.className='moving-day';root.setAttribute('aria-label','Welcome to Tormie');root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');
   root.innerHTML='<div class="moving-day-art"><div class="moving-day-fallback"><img src="/design/assets/tormie/wave.png" alt=""></div></div><div class="moving-day-copy"><div class="moving-day-kicker">Tormie</div><h1>Make yourself<br>at home.</h1><p>Save a thought. Find it again in Notes.</p><button type="button">Continue</button></div>';
   document.body.append(root);const app=document.getElementById('app');if(app)app.inert=true;root.querySelector('button').focus({preventScroll:true});root.addEventListener('keydown',event=>{if(event.key==='Escape')void complete('skipped');});root.querySelector('button').addEventListener('click',()=>void complete('skipped'));
   const token=++generation;void mountPaperTheatre(root.querySelector('.moving-day-art'),{onSettled(){if(token!==generation)return;settled=true;maybeContinue();}}).then(value=>{if(token!==generation)value.dispose();else theatre=value;});
   return true;
  },
  replay(){return this.present(getState(),{again:true});},dispose
 };
}
