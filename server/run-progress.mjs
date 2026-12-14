import {createHash} from 'node:crypto';
import {Fault} from './store.mjs';

// Ignore generated call IDs and JSON key order. Include the result so that
// polling a changing resource or advancing a cursor remains productive.
function canonical(_,value){
  if(!value || typeof value!=='object' || Array.isArray(value))return value;
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]]));
}
export function fingerprint(value){
  return createHash('sha256').update(JSON.stringify(value,canonical)).digest('hex');
}
export function observeStep(state,value){
  const recent=state.recent_steps??=[];
  recent.push(fingerprint(value));
  if(recent.length>48)recent.shift();
  for(let period=1;period*4<=recent.length;period++){
    if(recent.slice(-period*3).every((key,i)=>key===recent[recent.length-period*4+i]))
      throw new Fault(409,'tool_no_progress','Repeated steps returned the same results. Work stopped to avoid a loop.');
  }
}

export function idleWatch(controller,ms){
  let timer,closed=false;
  const pause=()=>clearTimeout(timer);
  function progress(){
    if(closed||controller.signal.aborted)return;
    pause();
    timer=setTimeout(()=>controller.abort('timeout'),ms);
  }
  progress();
  return {progress,pause,close(){closed=true;pause();}};
}

// A failure streak belongs to the unfinished operation, not the lifetime
// of a run. A new receipt or completed research batch starts a fresh streak.
export function retryPlan(previous, input, error){
  const cursor=fingerprint([input.tool_state?.recent_steps,input.research?.cursor,input.goal?.todos,input.activity?.answers?.length]);
  const failures=previous.retry_cursor===cursor ? (previous.consecutive_failures||0)+1 : 1;
  const retry=!!error.retryable && failures<4;
  const delay=Math.min(30000,(error.code==='provider_rate_limit'?2000:250)*2**(failures-1));
  return {retry,metrics:{retry_cursor:cursor,consecutive_failures:failures,...(retry?{retry_at:Date.now()+Math.ceil(delay*(1+Math.random()/4))}:{})}};
}
