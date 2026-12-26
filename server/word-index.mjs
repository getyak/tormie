import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { fail, sha } from './store.mjs';

const unavailable = () => fail(503,'word_index_unavailable','Words could not refresh. Try again.',true);

// Runs only on the shared service. The main thread chooses the authorized
// manifest and checks it again after the worker yields. No persistent text copy.
export class WordIndex {
  pending = new Map();
  timers = new Map();
  serial = 0;
  constructor(store,manifest) {
    this.store=store;
    this.manifest=manifest;
    this.localWrites=store.db.prepare('SELECT total_changes() AS writes');
    this.otherWrites=store.db.prepare('PRAGMA data_version');
  }
  // Reuse only the most recent full-owner manifest. A local write (including
  // an exclusion), external commit or transaction requires revalidation.
  stamp(){
    if(this.store.db.isTransaction)return null;
    return [this.otherWrites.get().data_version,this.localWrites.get().writes,!!this.store.library].join('/');
  }
  start() {
    if(this.enabled)return;
    this.enabled=true;
    this.daily=setInterval(()=>{
      const today=new Date().toISOString().slice(0,10);
      for(const [user,day] of this.dirty)if(day!==today)this.changed(user);
    },60*60*1000);
    this.daily.unref();
  }
  dirty = new Map();
  changed(user) {
    if(!this.enabled || this.timers.has(user))return;
    const timer=setTimeout(async()=>{
      this.timers.delete(user);
      try {
        const rows=this.manifest(user);
        if(!rows.length)return this.forget(user);
        await this.execute(user,rows,null,true);
      } catch { /* On-demand reads revalidate and retry, never report false zeroes. */ }
    },500);
    timer.unref();
    this.timers.set(user,timer);
  }
  execute(user,manifest,args,shared,snapshot) {
    if(!this.worker){
      const path=join(this.store.directory,'tormie.sqlite');
      const worker=new Worker(new URL('./word-worker.mjs',import.meta.url),{workerData:{path},execArgv:[]});
      this.worker=worker;
      worker.on('message',({id,result,error,owner,dirtyDay,evicted})=>{
        if(this.worker!==worker)return;
        if(owner){
          if(dirtyDay)this.dirty.set(owner,dirtyDay);
          else this.dirty.delete(owner);
        }
        for(const user of evicted||[])this.dirty.delete(user);
        const task=this.pending.get(id);
        if(!task)return;
        this.pending.delete(id);
        if(!this.pending.size)worker.unref();
        task(error?null:result);
      });
      worker.on('error',()=>{ /* Exit settles every outstanding operation. */ });
      worker.on('exit',()=>{
        if(this.worker===worker)this.reset();
      });
    }
    this.worker.ref();
    const id=++this.serial;
    return new Promise(resolve=>{
      this.pending.set(id,resolve);
      this.worker.postMessage({id,user,manifest,args,shared,snapshot});
    });
  }
  async query(user,getRows,args,shared,signal) {
    signal?.throwIfAborted();
    const stamp=shared && this.stamp();
    const cached=stamp && this.recent?.user===user && this.recent.stamp===stamp ? this.recent : null;
    const rows=cached?.rows ?? getRows();
    const snapshot=cached?.snapshot ?? sha(JSON.stringify(rows));
    if(args.seed && !rows.some(r=>r.id===args.seed.record_id && r.version===args.seed.version &&
      (!args.seed.source_hash || r.hash===args.seed.source_hash)))fail(403,'card_out_of_scope','The seed is outside the granted sources.');
    let result=await this.execute(user,cached ? null : rows,args,shared,snapshot);
    if(result?.need_manifest){
      signal?.throwIfAborted();
      result=await this.execute(user,rows,args,shared,snapshot);
    }
    signal?.throwIfAborted();
    if(!result)unavailable();
    // Scope, local date, vocabulary and query all affect ordering. A page
    // may request a smaller limit while retaining the same position.
    const {revision:prior,offset,limit,...query}=args;
    const revision=sha(JSON.stringify([args.query || args.seed ? 'links-v2' : 'words',snapshot,result.discovery_day,result.as_of.slice(0,10),
      new Intl.DateTimeFormat('sv-SE',{timeZone:args.timezone,dateStyle:'short'}).format(new Date(result.as_of)),query]));
    if(prior && prior!==revision)fail(409,'word_index_changed','Notes or order changed. Start again at the first page.');
    const unchanged=stamp && stamp===this.stamp();
    if(!unchanged && sha(JSON.stringify(getRows()))!==snapshot)fail(409,'word_index_changed','Notes changed during indexing. Refresh Words.',true);
    if(unchanged && !cached)this.recent={user,stamp,rows,snapshot};
    return {...result,revision};
  }
  forget(user){
    if(this.recent?.user===user)this.recent=null;
    clearTimeout(this.timers.get(user));
    this.timers.delete(user);
    this.dirty.delete(user);
    this.worker?.postMessage({user,forget:true});
  }
  reset(){
    this.recent=null;
    this.worker=null;
    for(const resolve of this.pending.values())resolve(null);
    this.pending.clear();
    this.dirty.clear();
  }
  close(){
    this.enabled=false;
    clearInterval(this.daily);
    for(const timer of this.timers.values())clearTimeout(timer);
    this.timers.clear();
    void this.worker?.terminate();
    this.reset();
  }
}
