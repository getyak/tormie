import {lstatSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {fail,sha,validateID} from './store.mjs';
import {chatThinking} from './chat-models.mjs';

const originalCleanupBatch = 32;
const quoteIdentifier = name => '"' + name.replaceAll('"', '""') + '"';

// Rows in these tables borrow authority from an owned parent. Erase them
// before deleting that parent, even on databases predating foreign keys here.
const relatedTables = new Map([
  ['cli_device_grants', 'DELETE FROM main.cli_device_grants WHERE hash IN (SELECT hash FROM main.sessions WHERE user_id=:owner)'],
  ['proactive_schedule','DELETE FROM main.proactive_schedule WHERE record_id IN (SELECT record_id FROM main.proactive_notes WHERE user_id=:owner)'],
  ['connection_call_decisions',
    'DELETE FROM main.connection_call_decisions WHERE call_id IN (SELECT id FROM main.connection_calls WHERE user_id=:owner)'],
  ['connection_dispatch_claims',
    `DELETE FROM main.connection_dispatch_claims WHERE EXISTS(
      SELECT 1 FROM main.connection_calls c WHERE c.user_id=:owner AND connection_dispatch_claims.receipt='call:'||c.id
    ) OR EXISTS(
      SELECT 1 FROM main.runs r WHERE r.user_id=:owner
        AND substr(connection_dispatch_claims.receipt,1,length(r.id)+5)='run:'||r.id||':'
    )`],
  ['oauth_flows', "DELETE FROM main.oauth_flows WHERE json_extract(data,'$.linkUserId')=:owner"],
]);

const retainedTables = new Set([
  // Recovery receipts have their own lifecycle after the account row is gone.
  'account_deletions', 'account_deletion_files', 'nango_connection_cleanup',
  // Service-wide migration state, cursor signing material and feedback topics.
  'voice_call_totals', // Anonymous UTC date and cumulative seconds only.
  'agent_workspace_meta', 'note_index_meta', 'onboarding_migrations', 'library_cursor_key', 'feedback_subjects',
]);

function accountErasurePlan(db) {
  const tables = db.prepare(`
    SELECT t.name,t.type,EXISTS(SELECT 1 FROM pragma_table_info(t.name,'main') AS c WHERE c.name='user_id') AS owned
    FROM pragma_table_list AS t
    WHERE t.schema='main' AND t.type IN ('table','virtual') AND substr(t.name,1,7)!='sqlite_'
    ORDER BY t.name
  `).all();
  const names = new Set(tables.map(table => table.name));
  const owned = [];
  for (const table of tables) {
    const special = table.name === 'users' || relatedTables.has(table.name) || retainedTables.has(table.name);
    if (special && table.type === 'table' && !table.owned) continue;
    if (table.name === 'note_fulltext' && table.type === 'virtual' && table.owned) continue;
    if (special || table.type !== 'table' || !table.owned)
      fail(503, 'account_erasure_schema_unrecognized', 'The service could not verify every account data store. The account has been kept.');
    owned.push(quoteIdentifier(table.name));
  }
  return { names, owned };
}

const admittedOriginals = `SELECT f.id FROM main.account_deletion_files f
  JOIN main.account_deletions d ON d.id=f.id WHERE NOT EXISTS (SELECT 1 FROM main.users u WHERE u.id=f.id)`;

// Consent belongs to the account and the disclosed processing scope, never to
// a device preference or a scoped agent token. Reading/updating it dispatches no work.
export class AccountPrivacy {
 #originalCleanupAfter = '';
 constructor({store,config}) {
  Object.assign(this,{store,config});this.deleting=new Set();this.requests=new Map();
  store.db.exec(`CREATE TABLE IF NOT EXISTS account_privacy(user_id TEXT PRIMARY KEY REFERENCES users(id),ai_processing INTEGER NOT NULL DEFAULT 0,voice_transcription INTEGER NOT NULL DEFAULT 0,disclosure_version TEXT NOT NULL,updated_at TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS chat_preferences(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,model TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS account_deletions(id TEXT PRIMARY KEY,deleted_at TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS account_deletion_files(id TEXT PRIMARY KEY);`);
  if(!store.db.prepare("SELECT name FROM pragma_table_info('chat_preferences')").all().some(column=>column.name==='thinking'))
   store.db.exec('ALTER TABLE chat_preferences ADD COLUMN thinking TEXT');
  // Upgrade only verified legacy choices. Unknown old terms cannot be reconstructed.
  const current=this.disclosure();
  store.db.prepare('UPDATE account_privacy SET disclosure_version=? WHERE disclosure_version=?')
    .run(this.consentScope(current),current.version);
  for (const {id} of store.db.prepare('SELECT d.id FROM main.account_deletions d JOIN main.users u ON u.id=d.id').all()) this.#eraseRows(id);
  this.cleanupDeletedOriginals();
 }
 preference(user){
  return this.store.db.prepare('SELECT model,thinking FROM chat_preferences WHERE user_id=?').get(user);
 }
 chatModel(user){
  if(!this.config.chat)return;
  return this.preference(user)?.model ?? this.config.chat.preferred;
 }
 chatRoute(model){
  return this.config.chat?.models.find(item=>item.id===model);
 }
 chatThinking(user,model=this.chatModel(user)){
  const route=this.chatRoute(model);
  return route ? chatThinking(route,this.preference(user)?.thinking)?.depth : undefined;
 }
 disclosure({legacyImages=false,legacySessions=false,legacyChat=false}={}){
  const ai=this.config.ai,voice=this.config.voice;
  const aiHost=ai.base_url?new URL(ai.base_url).hostname:null;
  const voiceHost=voice.base_url?new URL(voice.base_url).hostname:null;
  const aiName=ai.provider==='deepseek'&&aiHost==='api.deepseek.com'?'DeepSeek':ai.provider==='openrouter'&&aiHost==='openrouter.ai'?'OpenRouter and the selected model provider':aiHost?`${ai.provider} (${aiHost})`:'No AI provider configured';
  const voiceName=voice.provider==='doubao'?'ByteDance / Volcengine Doubao':voiceHost==='api.openai.com'?'OpenAI Whisper':`${voice.provider} (${voiceHost||'not configured'})`;
  const value={ai:{provider:aiName,model:ai.model||null,description:'When you request an AI reply, Tormie sends your message, bounded conversation context, selected source text, and any images you explicitly choose to analyze to this provider. Agent tools can retrieve additional sources only within their separate grants. Mac Agents use the provider configured on that Mac.'},voice:{provider:voiceName,model:voice.provider==='doubao'?'Doubao ASR':voice.model,description:'When you request transcription or enable live captions, Tormie sends the selected audio to this provider. The original audio is preserved. This permission is separate from AI replies.'},terms:'Provider processing and retention are governed by the provider’s terms. Tormie does not promise zero retention or that providers never use data for improvement. Permissions can be turned off here. Turning them on does not send existing records or start processing.',policy_url:'https://tormie.com/app-privacy/'};
  if (ai.vision && !legacyImages) {
   value.ai.image_tools = true;
   value.ai.description = 'For a requested reply, the provider receives your message, bounded context and selected text. The Agent may inspect up to four original images or viewing copies from the note being discussed and current attachments when needed. Saving alone never triggers this tool. Other tools require their own grants. Mac Agents use their configured provider.';
  }
  if(ai.dsh && !legacySessions)
   value.ai.description+=' For follow-up replies, Tormie saves a private session with conversation history and tool results. DeepSeek may summarize earlier turns to keep the conversation going. Revoking AI access clears saved sessions.';
  if(this.config.chat && !legacyChat){
   value.ai.provider='OpenAI and DeepSeek';
   value.ai.model=null;
   value.ai.description=value.ai.description.replace('DeepSeek may','The selected provider may')+
    ' Your selected model receives built-in chat and note insights, including eligible prior messages and tool results. Other AI features and web search use DeepSeek.';
   value.ai.chat_models=this.config.chat.models.map(({id,label,model})=>({id,label,model}));
   value.ai.default_chat_model=this.config.chat.preferred;
  }
  return {...value,version:sha(JSON.stringify(value)).slice(0,24)};
 }
 consentScope(disclosure){
  // Exact disclosure versions still fence in-flight requests and stale permission forms.
  // Hosted model routers can change the recipient when the model changes.
  const {version,ai,...rest}=disclosure;
  const model=this.config.ai.provider==='openrouter' ? ai.model : null;
  return 'scope:'+sha(JSON.stringify({...rest,ai:{...ai,model},provider:this.config.ai.provider,
    host:this.config.ai.base_url ? new URL(this.config.ai.base_url).hostname : null})).slice(0,24);
 }
 read(user){
  this.store.publicUser(user);
  const disclosure=this.disclosure(),row=this.store.db.prepare('SELECT * FROM account_privacy WHERE user_id=?').get(user);
  const matches=value=>row?.disclosure_version===value.version || row?.disclosure_version===this.consentScope(value);
  const current=matches(disclosure);
  // Only the AI terms changed. Honor an unchanged, previously approved voice disclosure.
  const voiceCurrent=current || matches(this.disclosure({legacyChat:true})) || (disclosure.ai.image_tools && matches(this.disclosure({legacyImages:true}))) ||
    (this.config.ai.dsh && (matches(this.disclosure({legacySessions:true})) ||
      matches(this.disclosure({legacyImages:true,legacySessions:true}))));
  let chat={};
  if(this.config.chat){
   const preference=this.preference(user),model=preference?.model??this.config.chat.preferred;
   const route=this.chatRoute(model),thinking=route?chatThinking(route,preference?.thinking):undefined;
   chat={chat_model:model,...(thinking?{chat_thinking:thinking.depth,
    chat_thinking_options:Object.keys(route.thinking.levels),chat_thinking_efforts:{...route.thinking.levels}}:{})};
  }
  const defaults=this.store.hasAgentDefaults?.(user);
  return {...chat,...(defaults?{agent_defaults:true}:{}),user_id:user,ai_processing:current&&!!row.ai_processing,voice_transcription:!!voiceCurrent&&!!row?.voice_transcription,updated_at:row?.updated_at||null,disclosure};
 }
 update(user,input){
  // Compare and write under the same SQLite lock. Revocation handlers may
  // start their own transactions, so notify them only after the write.
  const write=()=>this.#updateChoices(user,input);
  const changed=this.store.db.isTransaction?write():this.store.transaction(write);
  this.onRevoke?.(user,changed);
  return this.read(user);
 }
 #updateChoices(user,input){
  this.assertOpen(user);
  if(typeof input.ai_processing!=='boolean'||typeof input.voice_transcription!=='boolean')fail(400,'invalid_privacy','Choose both processing permissions explicitly.');
  const previous=this.read(user);const disclosure=this.disclosure();if((input.ai_processing||input.voice_transcription)&&input.disclosure_version!==disclosure.version)fail(409,'privacy_disclosure_changed','Review the current processing disclosure before allowing access.');
  const scopes=[input.ai_only,input.voice_only,input.model_only,input.thinking_only];
  if(scopes.filter(value=>value===true).length>1)
   fail(400,'invalid_privacy','Choose one setting at a time.');
  if((input.previous_ai_processing!==undefined && input.previous_ai_processing!==previous.ai_processing) ||
     (input.previous_voice_transcription!==undefined && input.previous_voice_transcription!==previous.voice_transcription))
   fail(409,'privacy_disclosure_changed','Your processing choices changed. Review the current permissions.');
  if(input.voice_only===true && (input.ai_processing!==previous.ai_processing ||
     input.chat_model!==undefined || input.chat_thinking!==undefined))
   fail(409,'privacy_disclosure_changed','Review your current settings before changing audio transcription.');
  if(input.ai_only===true && input.voice_transcription!==previous.voice_transcription)
   fail(409,'privacy_disclosure_changed','Your audio permission changed. Review the current permissions.');
  const change=input.chat_model!==undefined && previous.chat_model!==input.chat_model;
  const thinkingChange=input.chat_thinking!==undefined && previous.chat_thinking!==input.chat_thinking;
  if(input.model_only===true && (input.thinking_only===true || input.chat_thinking!==undefined || !input.chat_model ||
     input.previous_chat_model!==previous.chat_model ||
     input.disclosure_version!==disclosure.version || input.ai_processing!==previous.ai_processing ||
     input.voice_transcription!==previous.voice_transcription))
   fail(409,'privacy_disclosure_changed','Review your current settings before changing the model.');
  if(input.thinking_only===true && (!input.chat_thinking || input.chat_model!==undefined ||
     (input.previous_chat_model!==undefined && input.previous_chat_model!==previous.chat_model) ||
     input.previous_chat_thinking!==previous.chat_thinking ||
     input.disclosure_version!==disclosure.version || input.ai_processing!==previous.ai_processing ||
     input.voice_transcription!==previous.voice_transcription))
   fail(409,'privacy_disclosure_changed','Review your current settings before changing thinking depth.');
  if(change && (!this.config.chat?.models.some(m=>m.id===input.chat_model) || input.ai_only ||
     input.disclosure_version!==disclosure.version || input.previous_chat_model!==previous.chat_model))
   fail(409,'privacy_disclosure_changed','Refresh the available models before saving.');
  const targetModel=input.chat_model ?? previous.chat_model;
  const supportsThinking=value=>{
   const route=this.chatRoute(targetModel);
   return !!route?.thinking?.levels && Object.hasOwn(route.thinking.levels,value);
  };
  if(input.chat_thinking!==undefined){
   if(thinkingChange && input.thinking_only!==true && (input.ai_only || input.disclosure_version!==disclosure.version ||
      input.previous_chat_thinking!==previous.chat_thinking))
    fail(409,'privacy_disclosure_changed','Refresh the available thinking depths before saving.');
   if(typeof input.chat_thinking!=='string' || !supportsThinking(input.chat_thinking))
    fail(409,'privacy_disclosure_changed','Refresh the available thinking depths before saving.');
  }
  const write=()=>{
   const stored=this.preference(user);
   const model=input.chat_model!==undefined ? input.chat_model : previous.chat_model;
   // A model-only switch uses the new route's default for an unsupported
   // depth. Keep the explicit preference so switching back can restore it.
   const thinking=input.chat_thinking ?? stored?.thinking ?? null;
   if(change || thinkingChange || (input.chat_thinking!==undefined && (stored?.thinking ?? null)!==thinking))
    this.store.db.prepare('INSERT INTO chat_preferences(user_id,model,thinking) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET model=excluded.model,thinking=excluded.thinking').run(user,model,thinking);
   if(input.model_only===true || input.thinking_only===true)return;
   this.store.db.prepare('INSERT INTO account_privacy VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET ai_processing=excluded.ai_processing,voice_transcription=excluded.voice_transcription,disclosure_version=excluded.disclosure_version,updated_at=excluded.updated_at').run(user,input.ai_processing?1:0,input.voice_transcription?1:0,this.consentScope(disclosure),new Date().toISOString());
   if(input.ai_processing)this.store.activateAgentDefaults?.(user);
  };
  write();
  return {modelChanged:change,ai:previous.ai_processing&&!input.ai_processing,voice:previous.voice_transcription&&!input.voice_transcription};
 }
 assertOpen(user){this.store.publicUser(user);if(this.deleting.has(user))fail(409,'account_deleting','Account deletion is in progress. Try again shortly.');}
 require(user,kind){this.assertOpen(user);const value=this.read(user);if(!value[kind])fail(403,kind==='ai_processing'?'ai_consent_required':'voice_consent_required',kind==='ai_processing'?'Review AI processing in Settings > Privacy before requesting a reply.':'Review audio transcription in Settings > Privacy before transcribing or using live captions.');}
 requireRun(user,input){this.require(user,'ai_processing');if((input?.execution_engine==='dsh' && input.chat_model!==this.chatModel(user)) || input?.privacy_disclosure_version!==this.disclosure().version)fail(403,'privacy_request_expired','Processing permissions changed after this request. Review your message and explicitly send it again.');}
 track(user,response){this.assertOpen(user);this.requests.set(user,(this.requests.get(user)||0)+1);let done=false,handlerDone=false,responseDone=false;const release=()=>{if(done||!handlerDone||!responseDone)return;done=true;this.requests.set(user,Math.max(0,(this.requests.get(user)||0)-1));};const ended=()=>{responseDone=true;release();};response.once('finish',ended);response.once('close',ended);return ()=>{handlerDone=true;release();};}
 assertIdle(user,{voiceBusy=false,runs}={}){
  if((this.requests.get(user)||0)>0||voiceBusy)fail(409,'account_busy','Finish or cancel active uploads, recordings and requests before deleting your account.');
  const statuses={runs:['pending','running','awaiting_approval','waiting_for_agent'],record_voice_jobs:['queued','processing'],remote_chat_tasks:['queued','running','cancel_requested'],agent_delegations:['queued','running','cancel_requested','pending','waiting'],connection_calls:['dispatching'],remote_agent_settings_commands:['queued','applying'],audio_waveforms:['processing']};
  for(const [table,values] of Object.entries(statuses))if(this.hasTable(table)&&this.store.db.prepare(`SELECT 1 FROM "${table}" WHERE user_id=? AND status IN (${values.map(()=>'?').join(',')}) LIMIT 1`).get(user,...values))fail(409,'account_busy','Finish or cancel active Agent, transcription and connection work before deleting your account.');
  for(const table of ['remote_chat_tasks','agent_delegations'])if(this.hasTable(table)&&this.store.db.prepare(`SELECT 1 FROM ${table} WHERE user_id=? AND stop_requested=1 LIMIT 1`).get(user))fail(409,'account_busy','A Mac Agent has not confirmed stopping. Reconnect it and finish cancellation before deleting your account.');
  if(runs&&[...runs.active.keys()].some(id=>this.store.db.prepare('SELECT 1 FROM runs WHERE user_id=? AND id=?').get(user,id)))fail(409,'account_busy','An Agent is still stopping. Try deleting again shortly.');
  accountErasurePlan(this.store.db);
 }
 hasTable(name){return !!this.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);}
 #eraseRows(user) {
  validateID(user);
  const { db } = this.store;
  this.store.transaction(() => {
    const { names, owned } = accountErasurePlan(db);
    this.store.queueBrokerCleanup?.(user);
    db.exec('PRAGMA defer_foreign_keys=ON');
    for (const [name, sql] of relatedTables) {
      if (names.has(name)) db.prepare(sql).run({ ':owner': user });
    }
    for (const table of owned) db.prepare(`DELETE FROM main.${table} WHERE user_id=?`).run(user);
    // Record triggers remove current entries. Clear any older orphaned entries
    // through the FTS root so the virtual table maintains its shadow storage.
    if (names.has('note_fulltext')) {
      db.prepare('DELETE FROM main.note_fulltext WHERE note_fulltext MATCH ? AND user_id=?').run('user_id : "'+user+'"',user);
    }
    const deleted = db.prepare('DELETE FROM main.users WHERE id=?').run(user);
    if (!deleted.changes) fail(401, 'unauthorized', 'Sign in to continue.');
    db.prepare('INSERT OR IGNORE INTO main.account_deletions VALUES(?,?)').run(user,new Date().toISOString());
    db.prepare('INSERT OR IGNORE INTO main.account_deletion_files VALUES(?)').run(user);
  });
 }
 erase(user) {
  this.#eraseRows(user);
  const pending = this.store.db.prepare(admittedOriginals+' AND f.id=?').get(user);
  const originalsRemoved = pending && this.#removeOriginals(user);
  return { deleted:true, backup_retention_days:30, ...(!originalsRemoved ? { originals_cleanup_pending:true } : {}) };
 }
 cleanupDeletedOriginals() {
  const pending = this.store.db.prepare(admittedOriginals+' AND f.id>? ORDER BY f.id LIMIT ?')
    .all(this.#originalCleanupAfter, originalCleanupBatch);
  for (const { id } of pending) this.#removeOriginals(id);
  const more = pending.length === originalCleanupBatch;
  this.#originalCleanupAfter = more ? pending.at(-1).id : '';
  return more;
 }
 #removeOriginals(user) {
  try {
    validateID(user);
    const root = join(this.store.directory, 'assets');
    if (lstatSync(root,{throwIfNoEntry:false})?.isSymbolicLink()) return false;
    rmSync(join(root,user),{recursive:true,force:true});
    this.store.db.prepare('DELETE FROM main.account_deletion_files WHERE id=?').run(user);
    return true;
  } catch {
    // SQL erasure is already durable. Keep this receipt for the next sweep.
    return false;
  }
 }
}
