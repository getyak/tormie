import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { fail, sha } from './store.mjs';
import { connectionPresets } from './connection-catalog.mjs';

const directOAuthPresets = new Map(connectionPresets()
 .filter(preset=>preset.flow==='browser'&&preset.auth_type==='oauth'&&preset.url)
 .map(preset=>[preset.id,preset.url]));

// Nango owns persisted OAuth credentials. This module retains only encrypted
// attempt/connection references and cleanup tombstones, including after erasure.
export function createNangoConnections({store,broker,encryptionKey,seal,unseal,persist,update,accountOwned,view,requireSession,serviceOrigin,discover}) {
 const db=store.db,stamp=()=>new Date().toISOString();
 db.exec(`CREATE TABLE IF NOT EXISTS nango_connection_cleanup (
  id TEXT PRIMARY KEY,owner_hash TEXT NOT NULL,payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',updated_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS nango_cleanup_owner ON nango_connection_cleanup(owner_hash);`);
 const ownerHash=(user,connection)=>createHmac('sha256',encryptionKey).update('nango-cleanup:'+user+':'+connection).digest('hex');
 const sealCleanup=(id,value)=>{
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey,iv);
  cipher.setAAD(Buffer.from('nango-cleanup:'+id));
  const body=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');
 };
 const openCleanup=row=>{
  const bytes=Buffer.from(row.payload,'base64'),cipher=createDecipheriv('aes-256-gcm',encryptionKey,bytes.subarray(0,12));
  cipher.setAAD(Buffer.from('nango-cleanup:'+row.id));cipher.setAuthTag(bytes.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString());
 };
 function queue(row) {
  const saved=unseal(row).nango;if(!saved?.binding)return;
  const id=sha(row.id+':'+saved.binding.request_id);
  db.prepare("INSERT OR IGNORE INTO nango_connection_cleanup(id,owner_hash,payload,status,updated_at) VALUES(?,?,?,'pending',?)")
   .run(id,ownerHash(row.user_id,row.id),sealCleanup(id,{binding:saved.binding,remote:saved.remote||null}),stamp());
 }
 function queueUser(user){for(const row of db.prepare('SELECT * FROM agent_connections WHERE user_id=? AND credentials IS NOT NULL').all(user))queue(row);}
 store.queueBrokerCleanup=queueUser;
 function pending(row){return !!db.prepare("SELECT 1 FROM nango_connection_cleanup WHERE owner_hash=? AND status='pending' LIMIT 1").get(ownerHash(row.user_id,row.id));}
 let busy=false,closed=false,running=null;
 const preparing=new Map(),polling=new Map(),polls=new Map();
 async function reconcileOnce() {
  if(!broker||busy||closed)return;busy=true;
  try {
   // A revoked initiator cannot finish a browser grant in a later session.
   for(const row of db.prepare("SELECT * FROM agent_connections WHERE auth_type='oauth' AND status!='disconnected' AND credentials IS NOT NULL").all()){
    const saved=unseal(row).nango;
    if(!saved?.binding||saved.remote)continue;
    const active=db.prepare("SELECT 1 FROM sessions WHERE hash=? AND user_id=? AND kind='session' AND expires_at>?").get(saved.initiator_hash,row.user_id,stamp());
    if(active&&saved.binding.expires_at>stamp())continue;
    store.transaction(()=>{queue(row);update(row,{credentials:seal(row,{nango:{}}),status:'authorization_required',tools:'[]',generation:row.generation+1,error:'Authorization expired. Reconnect this service.'});db.prepare('DELETE FROM agent_connection_flows WHERE connection_id=?').run(row.id);});
   }
   for(const row of db.prepare("SELECT * FROM nango_connection_cleanup WHERE status!='complete' ORDER BY updated_at LIMIT 12").all()){
    try{
     const payload=openCleanup(row),{binding}=payload;
     const cancelled=await broker.cancelSession(binding);
     const remotes=await broker.findConnectionsForCleanup(binding);
     let removalPending=remotes.length>12;
     for(const remote of remotes.slice(0,12))if((await broker.deleteConnection(remote)).outcome==='pending')removalPending=true;
     // Session deletion/empty polling cannot prove an in-flight OAuth callback
     // has closed. Keep watching for late grants durably across restarts.
     db.prepare('UPDATE nango_connection_cleanup SET status=?,updated_at=? WHERE id=?').run(cancelled.outcome==='pending'||removalPending?'pending':'watching',stamp(),row.id);
    }catch{db.prepare("UPDATE nango_connection_cleanup SET status='pending',updated_at=? WHERE id=?").run(stamp(),row.id);}
   }
  }finally{busy=false;}
 }
 function reconcile(){if(running)return running;running=reconcileOnce().finally(()=>{running=null;});return running;}
 const timer=broker?setInterval(()=>{void reconcile().catch(()=>{});},60000):null;timer?.unref();
 function authorization(row,session,origin) {
  const saved=unseal(row).nango;if(!saved?.state||!saved.binding||saved.binding.expires_at<=stamp())return {};
  const flow=db.prepare('SELECT 1 FROM agent_connection_flows WHERE hash=? AND session_hash=? AND origin=? AND generation=? AND expires_at>?').get(sha(saved.state),session.hash,serviceOrigin(origin),row.generation,stamp());
  return flow?{authorization_url:serviceOrigin(origin)+'/api/v1/connections/oauth/start?state='+encodeURIComponent(saved.state)}:{};
 }
 async function prepareInner(row,session,origin,{allowAuthorization=true,signal}={}) {
  let credentials=unseal(row);if(!credentials.nango)return null;
  if(!broker)fail(503,'connection_broker_unavailable','The connection authorization service is unavailable.');
  requireSession(session);
  let saved=credentials.nango;
  if(saved.remote&&row.status==='connected')return null;
  if(saved.remote){
   if(!allowAuthorization)return {connection:view(accountOwned(row.user_id,row.id))};
   store.transaction(()=>{queue(row);update(row,{credentials:seal(row,{nango:{}}),generation:row.generation+1,status:'authorization_required',tools:'[]'});db.prepare('DELETE FROM agent_connection_flows WHERE connection_id=?').run(row.id);});
   row=accountOwned(row.user_id,row.id);credentials={nango:{}};saved={};
  }
  if(saved.binding){
   const initiator=db.prepare("SELECT * FROM sessions WHERE hash=? AND user_id=? AND kind='session' AND expires_at>?").get(saved.initiator_hash,row.user_id,stamp());
   if(initiator&&saved.binding.expires_at>stamp()){
    const remote=await broker.findConnection({...saved.binding,signal});signal?.throwIfAborted();requireSession(initiator);requireSession(session);
    // Persist rechecks the exact owner/generation after asynchronous readback.
    if(remote){credentials.nango={...saved,remote};delete credentials.authorization_url;persist(row,credentials,session);db.prepare('DELETE FROM agent_connection_flows WHERE connection_id=?').run(row.id);return null;}
    return {connection:view(accountOwned(row.user_id,row.id)),...authorization(row,session,origin)};
   }
   store.transaction(()=>{queue(row);update(row,{credentials:seal(row,{nango:{}}),generation:row.generation+1,status:'authorization_required',tools:'[]'});db.prepare('DELETE FROM agent_connection_flows WHERE connection_id=?').run(row.id);});
   row=accountOwned(row.user_id,row.id);credentials={nango:{}};saved={};
  }
  if(!allowAuthorization)return {connection:view(accountOwned(row.user_id,row.id))};
  let binding;
  try {
   binding=await broker.createSession({user:row.user_id,connection_id:row.id,generation:row.generation,url:row.url,request_id:randomUUID(),signal});
  } catch(error) {
   const unavailable=['nango_unavailable','nango_timeout'].includes(error.code);
   const freshPreset=row.account_library===1&&row.status==='connecting'&&
    row.auth_type==='oauth'&&directOAuthPresets.get(row.preset_id)===row.url&&
    Object.keys(saved).length===0;
   if(!unavailable||!freshPreset)throw error;
   signal?.throwIfAborted();
   // No broker session was handed to the browser. Start the standard direct
   // OAuth flow for this exact service, preserving any other Nango connection.
   persist(row,{},session);
   return null;
  }
  const state=randomBytes(32).toString('base64url');
  credentials={nango:{binding,initiator_hash:session.hash,state},authorization_url:binding.link};
  try{
   signal?.throwIfAborted();
   persist(row,credentials,session);
   db.prepare('DELETE FROM agent_connection_flows WHERE connection_id=?').run(row.id);
   db.prepare('INSERT INTO agent_connection_flows VALUES(?,?,?,?,?,?,?,?,?,?)').run(sha(state),row.id,row.user_id,row.agent_id,session.hash,serviceOrigin(origin),row.generation,binding.expires_at,'nango',0);
   update(row,{status:'authorization_required',error:null});
  }catch(error){
   // Even a session revoked while Nango created its attempt needs cleanup.
   const id=sha(row.id+':'+binding.request_id);
   db.prepare("INSERT OR IGNORE INTO nango_connection_cleanup(id,owner_hash,payload,status,updated_at) VALUES(?,?,?,'pending',?)").run(id,ownerHash(row.user_id,row.id),sealCleanup(id,{binding,remote:null}),stamp());
   throw error;
  }
  return {connection:view(accountOwned(row.user_id,row.id)),...authorization(accountOwned(row.user_id,row.id),session,origin)};
 }
 async function pollInner(user,session,origin,signal){
  for(const row of db.prepare("SELECT * FROM agent_connections WHERE user_id=? AND auth_type='oauth' AND status='authorization_required' AND credentials IS NOT NULL ORDER BY updated_at LIMIT 12").all(user)){
   if(closed||signal.aborted)break;
   if(!unseal(row).nango?.binding)continue;
   const job=Promise.resolve().then(()=>discover(row,session,origin,{allowAuthorization:false,backgroundPoll:true,signal}));
   polling.set(row.id,job);
   try{await job;}catch(error){if(error.code==='session_expired')throw error;}
   finally{if(polling.get(row.id)===job)polling.delete(row.id);}
  }
 }
 function poll(user,session,origin){
  if(closed||!broker)return Promise.resolve();
  const existing=polls.get(user);if(existing)return existing.promise;
  const controller=new AbortController(),entry={controller,promise:null};
  entry.promise=Promise.resolve().then(()=>pollInner(user,session,origin,controller.signal)).catch(()=>{}).finally(()=>{if(polls.get(user)===entry)polls.delete(user);});
  polls.set(user,entry);return entry.promise;
 }
 async function prepare(row,session,origin,options={}){
  if(!options.backgroundPoll)await polling.get(row.id)?.catch(()=>{});
  while(preparing.has(row.id))await preparing.get(row.id).catch(()=>{});
  if(closed)fail(503,'connection_broker_unavailable','The connection authorization service is stopping.');
  requireSession(session);row=accountOwned(row.user_id,row.id);
  const job=Promise.resolve().then(()=>prepareInner(row,session,origin,options));preparing.set(row.id,job);
  try{return await job;}finally{if(preparing.get(row.id)===job)preparing.delete(row.id);}
 }
 return {prepare,poll,queue,queueUser,pending,authorization,reconcile,async close(){closed=true;clearInterval(timer);for(const entry of polls.values())entry.controller.abort();await Promise.allSettled([...polls.values()].map(entry=>entry.promise).concat([...preparing.values()],running?[running]:[]));}};
}
