const stopped=()=>new Error('This execution stopped before a slot was available.');

/** Active work and bounded live approval suspension are separate resources. */
export class ExecutionSlots{
 constructor(){this.active=new Set();this.suspended=new Set();this.waiters=[];}
 acquire(id,{signal}={}){
  if(signal?.aborted)return Promise.reject(stopped());if(this.active.has(id))return Promise.resolve();
  return new Promise((resolve,reject)=>{
   const waiter={id,resolve:()=>{signal?.removeEventListener('abort',abort);this.active.add(id);resolve();},reject};
   const abort=()=>{const index=this.waiters.indexOf(waiter);if(index>=0)this.waiters.splice(index,1);signal?.removeEventListener('abort',abort);reject(stopped());};
   signal?.addEventListener('abort',abort,{once:true});this.waiters.push(waiter);this.drain();
  });
 }
 drain(){if(!this.active.size&&this.waiters.length)this.waiters.shift().resolve();}
 suspend(id){if(!this.active.has(id))throw stopped();if(this.suspended.size)throw new Error('This Mac is already holding one live approval review.');this.suspended.add(id);this.active.delete(id);this.drain();}
 async resume(id,options){if(!this.suspended.has(id))throw stopped();await this.acquire(id,options);this.suspended.delete(id);}
 release(id){this.active.delete(id);this.suspended.delete(id);this.drain();}
}
