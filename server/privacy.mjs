import {rmSync} from 'node:fs';
import {join} from 'node:path';
import {fail,sha} from './store.mjs';

// Consent belongs to the account and the exact configured disclosure, never to
// a device preference or a scoped agent token. Reading/updating it dispatches no work.
export class AccountPrivacy {
 constructor({store,config}) {
  Object.assign(this,{store,config});this.deleting=new Set();this.requests=new Map();
  store.db.exec(`CREATE TABLE IF NOT EXISTS account_privacy(user_id TEXT PRIMARY KEY REFERENCES users(id),ai_processing INTEGER NOT NULL DEFAULT 0,voice_transcription INTEGER NOT NULL DEFAULT 0,disclosure_version TEXT NOT NULL,updated_at TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS account_deletions(id TEXT PRIMARY KEY,deleted_at TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS account_deletion_files(id TEXT PRIMARY KEY);`);
  this.cleanFiles();
  for(const {id} of store.db.prepare('SELECT d.id FROM account_deletions d JOIN users u ON u.id=d.id').all())this.erase(id);
 }
 disclosure(){
  const ai=this.config.ai,voice=this.config.voice;
  const aiHost=ai.base_url?new URL(ai.base_url).hostname:null;
  const voiceHost=voice.base_url?new URL(voice.base_url).hostname:null;
  const aiName=ai.provider==='deepseek'&&aiHost==='api.deepseek.com'?'DeepSeek':ai.provider==='openrouter'&&aiHost==='openrouter.ai'?'OpenRouter and the selected model provider':aiHost?`${ai.provider} (${aiHost})`:'No AI provider configured';
  const voiceName=voice.provider==='doubao'?'ByteDance / Volcengine Doubao':voiceHost==='api.openai.com'?'OpenAI Whisper':`${voice.provider} (${voiceHost||'not configured'})`;
  const value={ai:{provider:aiName,model:ai.model||null,description:'When you request an AI reply, Tormie sends your message, bounded conversation context, selected source text, and any images you explicitly choose to analyze to this provider. Agent tools can retrieve additional sources only within their separate grants. Mac Agents use the provider configured on that Mac.'},voice:{provider:voiceName,model:voice.provider==='doubao'?'Doubao ASR':voice.model,description:'When you request transcription or enable live captions, Tormie sends the selected audio to this provider. The original audio is preserved. This permission is separate from AI replies.'},terms:'Provider processing and retention are governed by the provider’s terms. Tormie does not promise zero retention or that providers never use data for improvement. Permissions can be turned off here. Turning them on does not send existing records or start processing.',policy_url:'https://tormie.com/app-privacy/'};
  return {...value,version:sha(JSON.stringify(value)).slice(0,24)};
 }
 read(user){this.store.publicUser(user);const disclosure=this.disclosure(),row=this.store.db.prepare('SELECT * FROM account_privacy WHERE user_id=?').get(user);const current=row?.disclosure_version===disclosure.version;return {user_id:user,ai_processing:current&&!!row.ai_processing,voice_transcription:current&&!!row.voice_transcription,updated_at:row?.updated_at||null,disclosure};}
 update(user,input){
  this.assertOpen(user);
  if(typeof input.ai_processing!=='boolean'||typeof input.voice_transcription!=='boolean')fail(400,'invalid_privacy','Choose both processing permissions explicitly.');
  const previous=this.read(user);const disclosure=this.disclosure();if((input.ai_processing||input.voice_transcription)&&input.disclosure_version!==disclosure.version)fail(409,'privacy_disclosure_changed','Review the current processing disclosure before allowing access.');
  this.store.db.prepare('INSERT INTO account_privacy VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET ai_processing=excluded.ai_processing,voice_transcription=excluded.voice_transcription,disclosure_version=excluded.disclosure_version,updated_at=excluded.updated_at').run(user,input.ai_processing?1:0,input.voice_transcription?1:0,disclosure.version,new Date().toISOString());this.onRevoke?.(user,{ai:previous.ai_processing&&!input.ai_processing,voice:previous.voice_transcription&&!input.voice_transcription});return this.read(user);
 }
 assertOpen(user){this.store.publicUser(user);if(this.deleting.has(user))fail(409,'account_deleting','Account deletion is in progress. Try again shortly.');}
 require(user,kind){this.assertOpen(user);const value=this.read(user);if(!value[kind])fail(403,kind==='ai_processing'?'ai_consent_required':'voice_consent_required',kind==='ai_processing'?'Review AI processing in Settings > Privacy before requesting a reply.':'Review audio transcription in Settings > Privacy before transcribing or using live captions.');}
 requireRun(user,input){this.require(user,'ai_processing');if(input?.privacy_disclosure_version!==this.disclosure().version)fail(403,'privacy_request_expired','Processing permissions changed after this request. Review your message and explicitly send it again.');}
 track(user,response){this.assertOpen(user);this.requests.set(user,(this.requests.get(user)||0)+1);let done=false,handlerDone=false,responseDone=false;const release=()=>{if(done||!handlerDone||!responseDone)return;done=true;this.requests.set(user,Math.max(0,(this.requests.get(user)||0)-1));};const ended=()=>{responseDone=true;release();};response.once('finish',ended);response.once('close',ended);return ()=>{handlerDone=true;release();};}
 assertIdle(user,{voiceBusy=false,runs,a2a}={}){
  if((this.requests.get(user)||0)>0||voiceBusy)fail(409,'account_busy','Finish or cancel active uploads, recordings and requests before deleting your account.');
  const statuses={runs:['pending','running','awaiting_approval','waiting_for_agent'],record_voice_jobs:['queued','processing'],remote_chat_tasks:['queued','running','cancel_requested'],agent_delegations:['queued','running','cancel_requested','pending','waiting'],connection_calls:['dispatching'],remote_agent_settings_commands:['queued','applying'],audio_waveforms:['processing']};
  for(const [table,values] of Object.entries(statuses))if(this.hasTable(table)&&this.store.db.prepare(`SELECT 1 FROM "${table}" WHERE user_id=? AND status IN (${values.map(()=>'?').join(',')}) LIMIT 1`).get(user,...values))fail(409,'account_busy','Finish or cancel active Agent, transcription and connection work before deleting your account.');
  for(const table of ['remote_chat_tasks','agent_delegations'])if(this.hasTable(table)&&this.store.db.prepare(`SELECT 1 FROM ${table} WHERE user_id=? AND stop_requested=1 LIMIT 1`).get(user))fail(409,'account_busy','A Mac Agent has not confirmed stopping. Reconnect it and finish cancellation before deleting your account.');
  if(a2a?.hasActive(user) || runs&&[...runs.active.keys()].some(id=>this.store.db.prepare('SELECT 1 FROM runs WHERE user_id=? AND id=?').get(user,id)))fail(409,'account_busy','An Agent is still working or stopping. Try deleting again shortly.');
 }
 hasTable(name){return !!this.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);}
 erase(user){
  // All ownership columns are discovered from the live schema. Deferred FK
  // validation keeps future owner tables fail-closed, rather than deleting peers.
  this.store.transaction(()=>{
   this.store.queueBrokerCleanup?.(user);
   this.store.db.exec('PRAGMA defer_foreign_keys=ON');
   if(this.hasTable('connection_call_decisions'))this.store.db.prepare('DELETE FROM connection_call_decisions WHERE call_id IN (SELECT id FROM connection_calls WHERE user_id=?)').run(user);
   if(this.hasTable('connection_dispatch_claims')){
    this.store.db.prepare("DELETE FROM connection_dispatch_claims WHERE EXISTS(SELECT 1 FROM connection_calls c WHERE c.user_id=? AND connection_dispatch_claims.receipt='call:'||c.id) OR EXISTS(SELECT 1 FROM runs r WHERE r.user_id=? AND connection_dispatch_claims.receipt LIKE 'run:'||r.id||':%')").run(user,user);
   }
   this.store.db.prepare("DELETE FROM oauth_flows WHERE json_extract(data,'$.linkUserId')=?").run(user);
   const tables=this.store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
   for(const {name} of tables){const quoted='"'+name.replaceAll('"','""')+'"';if(this.store.db.prepare(`PRAGMA table_info(${quoted})`).all().some(c=>c.name==='user_id'))this.store.db.prepare(`DELETE FROM ${quoted} WHERE user_id=?`).run(user);}
   this.store.db.prepare('DELETE FROM users WHERE id=?').run(user);
   this.store.db.prepare('INSERT OR IGNORE INTO account_deletions VALUES(?,?)').run(user,new Date().toISOString());
   this.store.db.prepare('INSERT OR IGNORE INTO account_deletion_files VALUES(?)').run(user);
  });
  this.cleanFiles();
  return {deleted:true,backup_retention_days:30};
 }
 cleanFiles(){for(const {id} of this.store.db.prepare('SELECT id FROM account_deletion_files').all()){
  if(!/^[0-9a-f-]{36}$/i.test(id))throw new Error('Invalid account deletion file identity');
  rmSync(join(this.store.directory,'assets',id),{recursive:true,force:true});this.store.db.prepare('DELETE FROM account_deletion_files WHERE id=?').run(id);
 }}
}
