import {createGzip,constants} from 'node:zlib';

// Durable change notifications carry only IDs. Read the current authorized
// projection after commit, on reconnect and whenever a slow reader resumes.
export class RunEvents {
  #listeners=new Map();
  #pending=new Set();
  #closed=false;
  watching(id){return this.#listeners.has(id);}
  progress(id,run){
    for(const peer of this.#listeners.get(id)||[])peer.update(undefined,run);
  }
  changed(id){
    if(!this.watching(id)||this.#pending.has(id))return;
    this.#pending.add(id);
    queueMicrotask(()=>{
      this.#pending.delete(id);
      for(const peer of this.#listeners.get(id)||[])peer.update();
    });
  }
  close(){
    this.#closed=true;
    for(const peers of this.#listeners.values())for(const peer of peers)peer.end();
  }
  stream(id,response,read){
    if(this.#closed||response.destroyed){response.end();return;}
    const first=read();
    // Receipts can contain the same source list in the message and the run.
    // Flush at each event boundary so compression never waits for more text.
    const gzip=String(response.req?.headers['accept-encoding']||'').split(',')
      .some(value=>value.trim().toLowerCase()==='gzip');
    const output=gzip ? createGzip({flush:constants.Z_SYNC_FLUSH}) : response;
    if(gzip){
      response.setHeader('Content-Encoding','gzip');
      output.on('error',()=>response.destroy());
      response.once('close',()=>output.destroy());
      output.pipe(response);
    }
    response.appendHeader('Vary','Accept-Encoding');
    response.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8',
      'Cache-Control':'private, no-store, no-transform','X-Accel-Buffering':'no'});
    const listeners=this.#listeners.get(id)||new Set();
    this.#listeners.set(id,listeners);
    return new Promise(resolve=>{
      let previous,shape,waiting=false,ended=false;
      const finish=()=>{
        if(ended)return;
        ended=true;
        clearInterval(pulse);
        listeners.delete(peer);
        if(!listeners.size)this.#listeners.delete(id);
        output.off('drain',drain);
        resolve();
      };
      const end=()=>{finish();output.end();};
      const drain=()=>{waiting=false;update();};
      function update(snapshot,progress){
        if(ended||waiting)return;
        try{
          const result=snapshot||read(progress);
          const {partial_text='',updated_at,metrics,...rest}=result.run;
          const key=JSON.stringify(rest);
          const terminal=['complete','cancelled','failed'].includes(rest.status);
          let frame=result;
          // Only elide a prefix delivered on this exact connection. A reset,
          // correction, tool change or saved message always gets a full frame.
          if(!terminal && key===shape && partial_text.startsWith(previous)){
            frame=partial_text===previous ? null :
              {id,from:previous.length,append:partial_text.slice(previous.length),updated_at};
          }
          previous=partial_text;
          shape=key;
          if(!output.write(frame?'data: '+JSON.stringify(frame)+'\n\n':': live\n\n')){
            waiting=true;
            output.once('drain',drain);
          }
          if(terminal)end();
        }catch{end();}
      }
      const peer={update,end};
      listeners.add(peer);
      const pulse=setInterval(()=>update(),8000);
      pulse.unref();
      response.once('close',finish);
      response.once('error',finish);
      update(first);
    });
  }
}
