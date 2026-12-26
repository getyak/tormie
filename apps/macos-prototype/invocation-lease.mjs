export async function validateInvocationContext(validate,timeoutMs=1000) {
 let timer;
 try {
  const timeout=new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Object.assign(new Error('The invocation lease could not be validated in time.'),
    {code:'lease_timeout'})),Math.max(10,Math.min(timeoutMs,3750)));
   timer.unref?.();
  });
  const result=await Promise.race([Promise.resolve().then(validate),timeout]);
  if(result?.valid!==true)throw new Error('This invocation lease is no longer valid.');
  return result;
 }finally{clearTimeout(timer);}
}
/** Keep every renewal inside the five-second revocation window. Local
 * checks use 4+1 seconds, network checks use 1.25+3.75. Never retry a turn. */
export function startInvocationLease({validate,onFailure,intervalMs=4000,timeoutMs=1000}) {
 const timeout=Math.max(10,Math.min(timeoutMs,3750));
 const interval=Math.max(10,Math.min(intervalMs,4000,5000-timeout));
 let stopped=false,timer,pending;
 const bounded=()=>validateInvocationContext(validate,timeout);
 function schedule(){
  timer=setTimeout(()=>{
   pending=bounded().then(()=>{
    if(!stopped)schedule();
   },error=>{
    if(stopped)return;
    stop();
    return onFailure(error);
   });
   pending.catch(()=>{});
  },interval);
  timer.unref?.();
 }
 function stop(){stopped=true;clearTimeout(timer);}
 schedule();
 return {stop,validate:bounded,async settle(){await pending;stop();}};
}
