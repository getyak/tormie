/** Per-owner, per-connection discovery leases. An old response cannot revive a
 * disconnected connection or replace a later check. No credentials are stored. */
export class ConnectionOperations {
 constructor(){this.owners=new WeakMap();}
 begin(owner,connection,{isCurrent,signal}={}) {
  let operations=this.owners.get(owner);if(!operations){operations=new Map();this.owners.set(owner,operations);}
  operations.get(connection.id)?.abort();
  const controller=new AbortController(),generation=connection.generation,combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
  const marker={abort:()=>controller.abort()};operations.set(connection.id,marker);
  return {signal:combined,isCurrent:()=>operations.get(connection.id)===marker&&connection.generation===generation&&!combined.aborted&&isCurrent(),finish:()=>{if(operations.get(connection.id)===marker)operations.delete(connection.id);}};
 }
 invalidate(owner,id){const operations=this.owners.get(owner);operations?.get(id)?.abort();operations?.delete(id);}
}
