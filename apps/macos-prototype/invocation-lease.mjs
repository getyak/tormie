export async function validateInvocationContext(validate,timeoutMs=1000) {
 let timer;
 try {
  const result=await Promise.race([Promise.resolve().then(validate),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('The invocation lease could not be validated in time.')),Math.max(10,Math.min(timeoutMs,1000)));timer.unref?.();})]);
  if(result?.valid!==true)throw new Error('This invocation lease is no longer valid.');
  return result;
 }finally{clearTimeout(timer);}
}
/** A vendor-controlled loop has no per-turn interception point. Bound the live
 * authority observation to 4s + a 1s validation deadline and cancel on failure. */
export function startInvocationLease({validate,onFailure,intervalMs=4000,timeoutMs=1000}) {
 const interval=Math.max(10,Math.min(intervalMs,4000)),timeout=Math.max(10,Math.min(timeoutMs,1000));
 let stopped=false,pending=false;
 const bounded=()=>validateInvocationContext(validate,timeout);
 const timer=setInterval(async()=>{if(stopped||pending)return;pending=true;try{await bounded();}catch(error){if(!stopped){stop();void Promise.resolve(onFailure(error)).catch(()=>{});}}finally{pending=false;}},interval);timer.unref?.();
 function stop(){stopped=true;clearInterval(timer);}
 return {stop,validate:bounded};
}
