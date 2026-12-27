import {configurationHash} from './agent-space.mjs';
import {installContextSchema} from './conversation-context-schema.mjs';
import {randomUUID} from 'node:crypto';
import {fail,validateID} from './store.mjs';
import {recordTextLayer} from './record-text.mjs';

const active = "('pending','running','awaiting_approval','waiting_for_agent')";
const now = () => new Date().toISOString();
const anchorOf = ({record_id, version, coordinate}) => ({record_id, version, coordinate});
const sameSource = (a,b) => a.record_id===b.record_id && a.version===b.version && a.coordinate===b.coordinate;
const joins = `FROM conversations c
 LEFT JOIN conversation_contexts x ON x.user_id=c.user_id AND x.conversation_id=c.id
 LEFT JOIN agent_conversations a ON a.user_id=c.user_id AND a.conversation_id=c.id`;
const fields = `c.*,COALESCE(x.kind,CASE WHEN c.is_primary=1 THEN 'daily' ELSE 'legacy' END) kind,
 COALESCE(a.agent_id,'tormie') agent_id,COALESCE(x.revision,1) context_revision,x.record_id,x.version,x.coordinate,x.sources,x.archived_at`;
const dedicatedResearch = `(COALESCE(x.kind,'legacy')='topic' AND EXISTS(
 SELECT 1 FROM runs r WHERE r.user_id=c.user_id AND r.conversation_id=c.id AND r.kind='conversation'
 AND json_extract(r.input,'$.note_research_session')=1))`;
function metadata(row) {
 const {record_id,version,coordinate,sources,is_note_research,...value}=row;
 return {...value,...(is_note_research?{is_note_research:true}:{}),...(record_id?{anchor:{record_id,version,coordinate}}:{}),...(sources?{sources:JSON.parse(sources).map(anchorOf)}:{})};
}
function workPreview(row,scopes) {
 const {ranking,sequence,requires_space,tool_enabled,published,truncated,agent_name,...work}=row;
 if(agent_name&&(!scopes||scopes.includes('space:read')))work.agent_name=agent_name;
 // A published answer is readable as message history. A partial or error
 // exists only on the run and retains that read boundary.
 if(scopes && (!scopes.includes('messages:read') || !scopes.includes('records:read') || tool_enabled ||
   (requires_space && !scopes.includes('space:read')) || (!published && !scopes.includes('agent:run')))){
  return {...work,text:'',truncated:false,text_redacted:true};
 }
 return {...work,truncated:Boolean(truncated)};
}

export class ConversationContexts {
 constructor(store,spaces) {
  this.store=store;this.db=store.db;this.spaces=spaces;
  installContextSchema(store);
  store.cardContexts=this;
  if (!this.db.prepare('PRAGMA table_info(conversation_contexts)').all().some(column => column.name === 'workspace_instruction_revision'))
   this.db.exec('ALTER TABLE conversation_contexts ADD COLUMN workspace_instruction_revision INTEGER');
  this.installCardIdentity();
  this.db.exec(`CREATE INDEX IF NOT EXISTS context_runs_by_owner ON runs(user_id,conversation_id,status);
   CREATE INDEX IF NOT EXISTS context_research ON runs(user_id,conversation_id)
     WHERE kind='conversation' AND json_extract(input,'$.note_research_session')=1;
   CREATE INDEX IF NOT EXISTS recent_settled_runs ON runs(user_id,conversation_id,created_at)
     WHERE status NOT IN ${active};
   CREATE INDEX IF NOT EXISTS feedback_by_record ON runs(user_id,json_extract(input,'$.record_id')) WHERE kind='feedback';
   CREATE INDEX IF NOT EXISTS completed_run_message ON runs(user_id,message_id) WHERE status='complete';
   CREATE VIEW IF NOT EXISTS attributed_feedback AS
   SELECT r.id,r.user_id,r.conversation_id,r.message_id,v.record_id,v.version FROM runs r
   JOIN revisions v ON v.user_id=r.user_id AND v.record_id=json_extract(r.input,'$.record_id')
     AND v.record_id=json_extract(r.input,'$.sources[0].record_id')
     AND v.version=json_extract(r.input,'$.sources[0].version') AND v.hash=json_extract(r.input,'$.sources[0].source_hash')
   WHERE r.kind='feedback' AND NOT EXISTS (SELECT 1 FROM json_each(r.input,'$.sources') s
     WHERE json_extract(s.value,'$.record_id') IS NOT v.record_id OR json_extract(s.value,'$.version') IS NOT v.version
       OR json_extract(s.value,'$.source_hash') IS NOT v.hash);`);
 }
 installCardIdentity() {
  this.store.transaction(()=>{
   if(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='context_card_identity'").get())return;
   // Retire version-specific defaults. Keep intentional branches, original IDs,
   // messages, tool receipts and permission boundaries intact in the archive.
   this.db.exec(`CREATE TEMP TABLE old_card_slots AS
     SELECT x.conversation_id,ROW_NUMBER() OVER (
       PARTITION BY x.user_id,x.record_id,x.agent_id
       ORDER BY (x.archived_at IS NULL) DESC,
        EXISTS(SELECT 1 FROM messages m WHERE m.user_id=x.user_id AND m.conversation_id=x.conversation_id AND m.role='user') DESC,
        x.version DESC,x.is_preferred DESC,x.rowid DESC) AS slot
     FROM conversation_contexts x WHERE kind='card' AND is_default=1;
    UPDATE conversation_contexts SET is_default=0,is_preferred=0,configuration_hash=NULL,
      archived_at=COALESCE(archived_at,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      WHERE conversation_id IN (SELECT conversation_id FROM old_card_slots WHERE slot>1);
    DROP TABLE old_card_slots;
    -- A previous settings switch may also have left the winning configuration
    -- on a later revision. Free that slot before advancing the live anchor.
    UPDATE conversation_contexts SET is_preferred=0,configuration_hash=NULL,
      archived_at=COALESCE(archived_at,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      WHERE conversation_id IN (SELECT conversation_id FROM (SELECT conversation_id,ROW_NUMBER() OVER (
        PARTITION BY user_id,record_id,agent_id,configuration_hash
        ORDER BY is_default DESC,(archived_at IS NULL) DESC,version DESC,rowid DESC) slot
        FROM conversation_contexts WHERE kind='card' AND configuration_hash IS NOT NULL) WHERE slot>1);
    UPDATE conversation_contexts SET is_preferred=0 WHERE kind='card' AND is_preferred=1 AND conversation_id NOT IN
      (SELECT conversation_id FROM (SELECT conversation_id,ROW_NUMBER() OVER (
       PARTITION BY user_id,record_id ORDER BY version DESC,rowid DESC) slot
       FROM conversation_contexts WHERE kind='card' AND is_preferred=1 AND archived_at IS NULL AND is_default=1) WHERE slot=1);
    DROP INDEX IF EXISTS context_preferred_card;
    CREATE UNIQUE INDEX context_preferred_card ON conversation_contexts(user_id,record_id)
      WHERE kind='card' AND is_preferred=1;
    CREATE UNIQUE INDEX context_card_identity ON conversation_contexts(user_id,record_id,agent_id)
      WHERE kind='card' AND is_default=1;`);
   const changed=this.db.prepare(`SELECT DISTINCT r.user_id,r.id FROM conversation_contexts x JOIN records r
    ON r.id=x.record_id AND r.user_id=x.user_id WHERE x.kind='card' AND x.is_default=1
    AND x.archived_at IS NULL AND r.deleted_at IS NULL AND r.version>x.version`).all();
   for(const {user_id,id} of changed)this.advanceCard(user_id,this.store.getCurrentRecord(user_id,id));
  });
 }
 advanceCard(user,record) {
  const rows=this.db.prepare(`SELECT conversation_id,coordinate,sources FROM conversation_contexts
   WHERE user_id=? AND record_id=? AND kind='card' AND is_default=1 AND archived_at IS NULL AND version<?`)
   .all(user,record.id,record.version);
  for(const row of rows){
   const coordinate=row.coordinate==='derived_transcript' && record.meta?.transcript?.derived && typeof record.meta.transcript.text==='string'
    ? row.coordinate : recordTextLayer(record).coordinate;
   const anchor={record_id:record.id,version:record.version,coordinate};
   this.setCardAnchor(user,row.conversation_id,anchor,JSON.parse(row.sources||'[]'));
  }
 }
 setCardAnchor(user,id,anchor,sources) {
  // Invalidate stale composers and queued turns without rewriting their evidence.
  const additional=sources.filter(s=>!sameSource(s,anchor));
  this.db.prepare(`UPDATE conversation_contexts SET version=?,coordinate=?,sources=?,revision=revision+1
   WHERE user_id=? AND conversation_id=?`).run(anchor.version,anchor.coordinate,JSON.stringify(additional),user,id);
  this.store.event(user,'conversation',id,this.get(user,id));
 }
 get(user,id) {
  const row=this.db.prepare(`SELECT ${fields},${dedicatedResearch} AS is_note_research ${joins} WHERE c.user_id=? AND c.id=?`).get(user,id);
  if(!row) fail(404,'not_found','Conversation not found.');
  return metadata(row);
 }
 hiddenFeedback(user,id) {
  return this.db.prepare(`SELECT m.* FROM attributed_feedback f
   JOIN conversation_contexts x ON x.user_id=f.user_id AND x.conversation_id=f.conversation_id AND x.kind='feedback'
   JOIN runs r ON r.id=f.id AND r.status='complete'
   JOIN messages m ON m.user_id=f.user_id AND m.conversation_id=f.conversation_id AND m.id=f.message_id
   WHERE f.user_id=? AND f.message_id=? AND m.role='assistant' AND m.status='complete'`).get(user,id);
 }
 // Keep the assistant's inherited evidence with its own message, including
 // when the triggering turns are on an earlier page.
 messageEvidence(user,messageID) {
  const row=this.db.prepare(`SELECT m.sources,json_extract(reply.evidence,'$.sources') reply_sources, json_extract(r.input,'$.sources') run_sources,
     json_extract(r.input,'$.context_sources') context_sources,json_extract(r.input,'$.memory_sources') memory_sources,
     json_extract(r.input,'$.space_references') space_references, json_extract(r.input,'$.conversation_record_sources') conversation_record_sources, json_extract(r.input,'$.card_record_sources') card_record_sources
    FROM messages m LEFT JOIN message_replies reply ON reply.user_id=m.user_id AND reply.message_id=m.id
    LEFT JOIN runs r ON m.role='assistant' AND r.status='complete' AND r.message_id=m.id
      AND r.user_id=m.user_id AND r.conversation_id=m.conversation_id
    WHERE m.user_id=? AND m.id=? ORDER BY r.rowid DESC LIMIT 1`).get(user,messageID);
  if(!row)fail(404,'not_found','Message not found.');
  const fields=Object.fromEntries(Object.entries(row).map(([field,value])=>[field,JSON.parse(value||'[]')]));
  fields.context_sources.push(...fields.reply_sources,...fields.conversation_record_sources,...fields.card_record_sources);
  delete fields.reply_sources;
  delete fields.conversation_record_sources;delete fields.card_record_sources;return fields;
 }
 source(user,ref) {
  if(!ref || !Number.isSafeInteger(ref.version) || ref.version<1 || (ref.coordinate!=null && !['original_text','derived_transcript'].includes(ref.coordinate)))
   fail(400,'invalid_card_context','Choose a saved source version and coordinate.');
  validateID(ref.record_id);
  const [source]=this.store.validateSources(user,[ref]);
  if(ref.coordinate && ref.coordinate!==source.coordinate) fail(400,'invalid_card_context','The selected source coordinate is unavailable.');
  if(ref.source_hash!=null&&ref.source_hash!==source.source_hash)fail(409,'source_version_conflict','The saved source hash differs. Review its exact version.');
  return source;
 }
 companionTextSource(user,anchor) {
  const {record_id,version,coordinate}=anchor;
  const {original}=this.store.readAgentSourceRevision(user,record_id,version);
  const primary=recordTextLayer(original);
  const transcript=original.meta?.transcript;
  if(coordinate==='original_text' && transcript?.derived===true && typeof transcript.text==='string')
   return {record_id,version,coordinate:'derived_transcript'};
  if(coordinate==='derived_transcript' && primary.coordinate==='original_text')
   return {record_id,version,coordinate:'original_text'};
  return null;
 }
 create(user,agent,kind,title,anchor=null,sources=null,space=null,id=randomUUID()) {
  const workspaceRevision = ['card', 'topic'].includes(kind) ? this.agentWorkspace?.current(user,agent,{paths:[],metadataOnly:true})?.revision ?? null : null;
  this.db.prepare('INSERT INTO conversations VALUES(?,?,?,?,0)').run(id,user,title,now());
  this.db.prepare('INSERT INTO agent_conversations VALUES(?,?,?)').run(user,agent,id);
  this.db.prepare('INSERT INTO conversation_contexts(conversation_id,user_id,agent_id,kind,record_id,version,coordinate,sources,space_version,configuration_hash,is_default,workspace_instruction_revision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,user,agent,kind,anchor?.record_id??null,anchor?.version??null,anchor?.coordinate??null,sources?JSON.stringify(sources):null,space?.version??null,space?configurationHash(space):null,1,workspaceRevision);
  const result=this.get(user,id);this.store.event(user,'conversation',id,result);return result;
 }
 // Callers that create or change a binding run inside the human Send receipt.
 lookupCard(user,agent,ref,kind='card') {
  const anchor=anchorOf(this.source(user,{...anchorOf(ref||{}),source_hash:ref?.source_hash}));
  const space=this.spaces.get(user,agent);
  const explicit=this.checkSpaceChoice(user,agent,ref,space);
  if(kind==='card' && ref.reuse_across_agents===true){
   const candidates=this.db.prepare(`SELECT conversation_id,is_preferred FROM conversation_contexts
    WHERE user_id=? AND kind='card' AND record_id=?
    AND archived_at IS NULL AND (is_preferred=1 OR is_default=1)
    ORDER BY is_preferred DESC,rowid LIMIT 2`).all(user,anchor.record_id);
   if(candidates[0]?.is_preferred || candidates.length===1)
    return {anchor,space,conversation:this.get(user,candidates[0].conversation_id)};
  }
  const key=[user,agent,kind,anchor.record_id];
  let where='user_id=? AND agent_id=? AND kind=? AND record_id=?';
  // Brief feedback is a receipt for one exact input. Card discussions persist
  // across revisions, including when a client supplies a settings version.
  if(kind!=='card'){
   where+=' AND version=? AND coordinate=?';
   key.push(anchor.version,anchor.coordinate);
  }
  if(explicit){
   where+=' AND configuration_hash=?';
   key.push(configurationHash(space));
  }else where+=' AND is_default=1';
  const id=this.db.prepare('SELECT conversation_id FROM conversation_contexts WHERE '+where+
   ' ORDER BY is_default DESC,(archived_at IS NULL) DESC,version DESC,rowid DESC LIMIT 1').get(...key)?.conversation_id;
  return {anchor,space,conversation:id?this.get(user,id):null};
 }
 discussion(user,conversation) {
  if(!conversation || conversation.archived_at)return null;
  const {count}=this.db.prepare('SELECT count(*) AS count FROM messages WHERE user_id=? AND conversation_id=?')
   .get(user,conversation.id);
  return count ? {conversation,anchor:conversation.anchor,message_count:count} : null;
 }
 card(user,agent,ref,kind='card',title='Card discussion',sources=[]) {
  return this.resolveCard(user,agent,ref,kind,title,sources).conversation;
 }
 resolveCard(user,agent,ref,kind='card',title='Card discussion',sources=[]) {
  if(kind==='card' && ref?.force_new_conversation===true)
   fail(409,'card_context_changed','This note has one discussion. Reopen it to continue.');
  const {anchor,space,conversation:matched}=this.lookupCard(user,agent,ref,kind);
  let conversation=matched?.archived_at && ref.require_version_choice ? null : matched;
  const movesPreference=kind==='card' && Object.hasOwn(ref,'space_version') &&
   this.db.prepare(`SELECT 1 FROM conversation_contexts WHERE user_id=? AND agent_id=? AND kind='card'
    AND record_id=? AND is_preferred=1`).get(user,agent,anchor.record_id);
  if(kind==='card'){
   for(const flag of ['force_new_conversation','require_version_choice','reuse_across_agents']){
    if(Object.hasOwn(ref,flag)&&typeof ref[flag]!=='boolean')
     fail(400,'invalid_card_context','Invalid discussion options.');
   }
   if(conversation && !sameSource(anchor,conversation.anchor)){
    if(conversation.archived_at || anchor.version!==this.store.getCurrentRecord(user,anchor.record_id).version)
     fail(409,'card_context_changed','The note changed. Review the current version before sending.');
    const state=this.state(user,conversation.id);
    if(state.excluded_sources.some(source=>sameSource(source,anchor)))
     fail(409,'source_excluded','Add the removed source back to the context before sending.');
    this.setCardAnchor(user,conversation.id,anchor,state.sources);
    conversation=this.get(user,conversation.id);
   }
  }
  // Keep archived transcripts addressable by ID while freeing their reuse slot.
  if(matched?.archived_at && !conversation)this.db.prepare('UPDATE conversation_contexts SET configuration_hash=NULL,is_default=0 WHERE user_id=? AND conversation_id=?')
   .run(user,matched.id);
  if(Object.hasOwn(ref,'space_version') && (!conversation || conversation.agent_id===agent)){
   this.db.prepare("UPDATE conversation_contexts SET is_default=0 WHERE user_id=? AND agent_id=? AND kind=? AND record_id=? AND is_default=1")
    .run(user,agent,kind,anchor.record_id);
   if(conversation)this.db.prepare('UPDATE conversation_contexts SET is_default=1 WHERE user_id=? AND conversation_id=?').run(user,conversation.id);
  }
  if(Object.hasOwn(ref,'match_initial_sources') && typeof ref.match_initial_sources!=='boolean')
   fail(400,'invalid_card_context','Choose whether to match the source selection.');
  if(conversation){
   if(ref.match_initial_sources){
    const state=this.state(user,conversation.id),expected=this.selected(user,sources,anchor,true);
    const ordered=list=>list.map(value=>JSON.stringify(value)).sort();
    if(state.revision!==1 || JSON.stringify(ordered(state.sources))!==JSON.stringify(ordered(expected)))
     fail(409,'card_context_changed','Another device started this discussion with a different context. Review its selected notes before sending.');
   }
   if(kind==='card' && (ref.reuse_across_agents===true || movesPreference))
    this.preferCard(user,conversation.id);
   return {conversation,discussion_resolution:'reused'};
  }
  const selected=kind==='card'?this.selected(user,sources,anchor,true):null;
  const created=this.create(user,agent,kind,kind==='feedback'?'Note feedback':title,anchor,selected,kind==='card'?space:null);
  if(kind==='card' && (ref.reuse_across_agents===true || movesPreference))
   this.preferCard(user,created.id);
  return {conversation:created,discussion_resolution:'created'};
 }
 preferCard(user,id) {
  const {record_id}=this.get(user,id).anchor;
  this.db.prepare(`UPDATE conversation_contexts SET is_preferred=0 WHERE user_id=? AND kind='card'
   AND record_id=? AND is_preferred=1 AND conversation_id<>?`).run(user,record_id,id);
  this.db.prepare('UPDATE conversation_contexts SET is_preferred=1 WHERE user_id=? AND conversation_id=?').run(user,id);
 }
 selected(user,refs,anchor,firstSend=false) {
  if(!Array.isArray(refs)||refs.length>20)fail(400,'invalid_sources','Choose at most twenty source versions.');
  const selected=[];
  for(const ref of refs){
   // Older message clients could omit a source version. Resolve it once at admission.
   const source=firstSend && ref && ref.version===undefined?this.store.validateSources(user,[ref])[0]:this.source(user,ref);
   if(anchor&&sameSource(anchor,source)){
    if(firstSend)continue;
    fail(400,'immutable_anchor','The card anchor is separate from additional sources.');
   }
   selected.push({...anchorOf(source),...(ref.quote!=null?{quote:source.quote}:{}),purpose:source.purpose});
  }
  if(selected.length>(anchor?19:20))fail(400,'invalid_sources','The anchor and additional sources must fit within twenty selections.');
  return selected;
 }
 checkSpaceChoice(user,agent,input,space) {
  if(!Object.hasOwn(input,'space_version'))return false;
  if(!Number.isSafeInteger(input.space_version)||input.space_version<0)
   fail(400,'invalid_space_version','Choose a saved instruction version.');
  if(input.space_version===space.version)return true;
  if(input.space_version<space.version){
   try {
    const prepared=this.spaces.version(user,input.space_version,agent);
    if(configurationHash(prepared)===configurationHash(space))return true;
   } catch(error){if(error.code!=='not_found')throw error;}
  }
  fail(409,'space_version_conflict','Instruction settings changed. Review the latest version.');
 }
 // A draft reserves its eventual record UUID locally. Only a real discussion
 // or a verified offer needs a server conversation. Receipts are owner-scoped.
 writing(user,draftID) {
  validateID(draftID);
  if(this.db.prepare('SELECT 1 FROM records WHERE user_id=? AND id=?').get(user,draftID))
   fail(409,'writing_saved','Continue in the saved note discussion.');
  const {id}=this.store.receipt(user,'writing:open',draftID,{},()=>{
   const row=this.topic(user,'tormie',{title:'Draft discussion'});
   return {id:row.id};
  });
  const row=this.get(user,id);
  if(row.kind!=='topic'||row.agent_id!=='tormie'||row.archived_at)
   fail(409,'writing_changed','This draft discussion is no longer open.');
  return row;
 }
 writingCard(user,record) {
  if(record.meta?.source!=='macos')return;
  const receipt=this.store.lookupReceipt(user,'writing:open',record.id,{});
  if(!receipt)return;
  const card=this.get(user,receipt.id);
  if(card.kind==='card'&&!card.archived_at&&card.anchor?.record_id===record.id)return card;
 }
 bindWriting(user,record) {
  // Called inside records:create, before any save-time Agent work. No message
  // copies, no change to a running turn's frozen inputs or to its draft scope.
  const receipt=this.store.lookupReceipt(user,'writing:open',record.id,{});
  if(!receipt)return;
  const id=receipt.id;
  const updated=this.db.prepare(`UPDATE conversation_contexts SET kind='card',
   record_id=?,version=?,coordinate=?,is_preferred=1,is_default=1
   WHERE user_id=? AND conversation_id=? AND agent_id='tormie' AND kind='topic' AND archived_at IS NULL`)
   .run(record.id,record.version,recordTextLayer(record).coordinate,user,id);
  if(!updated.changes)return;
  this.db.prepare("UPDATE conversations SET title='Note discussion' WHERE user_id=? AND id=? AND title='Draft discussion'").run(user,id);
  this.store.event(user,'conversation',id,this.get(user,id));
 }
 topic(user,agent,input,id) {
  if(input.kind && input.kind!=='topic') fail(400,'invalid_kind','Choose a topic conversation.');
  const space=this.spaces.get(user,agent);
  this.checkSpaceChoice(user,agent,input,space);
  return this.create(user,agent,'topic',String(input.title||'With Tormie').slice(0,200),null,this.selected(user,input.sources??[],null),space,id);
 }
 state(user,id) {
  const conversation=this.get(user,id);
  const row=this.db.prepare('SELECT * FROM conversation_contexts WHERE user_id=? AND conversation_id=?').get(user,id);
  return {revision:row?.revision??1,anchor:conversation.anchor??null,sources:JSON.parse(row?.sources||'[]'),
   excluded_sources:JSON.parse(row?.excluded_sources||'[]'),excluded_conversations:JSON.parse(row?.excluded_conversations||'[]'),
   space_version:row?.space_version??null, ...(row?.workspace_instruction_revision!=null?{workspace_instruction_revision:row.workspace_instruction_revision}:{})};
 }
 settings(user,conversation) {
  const state=this.state(user,conversation.id),space=this.spaces.get(user,conversation.agent_id);
  const latestKey=configurationHash(space);
  const savedKey=state.space_version===null?null:state.space_version===space.version?latestKey:
   configurationHash(this.spaces.version(user,state.space_version,conversation.agent_id));
  const workspaceRevision = ['card', 'topic'].includes(conversation.kind) ? this.agentWorkspace?.current(user,conversation.agent_id,{paths:[],metadataOnly:true})?.revision : null;
  return {...state,latest_space_version:space.version,saved_configuration_key:savedKey,configuration_changed:savedKey!==null && savedKey!==latestKey,
   ...(workspaceRevision!=null?{latest_workspace_revision:workspaceRevision}:{})};
 }
 checkRevision(expected,actual) {
  if(!Number.isSafeInteger(expected)||expected<1)fail(400,'invalid_context_revision','Choose a positive context revision.');
  if(expected!==actual)fail(409,'context_revision_conflict','The conversation context changed. Review it before sending or saving.');
 }
 replace(user,conversation,input) {
  if(conversation.kind==='feedback')fail(400,'feedback_context','Open a discussion to edit context.');
  if(!input||Object.keys(input).some(key=>!['expected_revision','sources','excluded_conversations','adopt_workspace_revision'].includes(key)))
   fail(400,'invalid_context','Only sources, exclusions, and the reviewed workspace revision can be changed.');
  const state=this.state(user,conversation.id);
  this.checkRevision(input.expected_revision,state.revision);
  const selected=this.selected(user,input.sources,state.anchor);
  const exclusions=[];
  for(const ref of [...state.excluded_sources,...state.sources]){
   if(!selected.some(s=>sameSource(s,ref))&&!exclusions.some(s=>sameSource(s,ref)))exclusions.push(anchorOf(ref));
  }
  if(exclusions.length>100)fail(413,'context_exclusion_limit','Review the context: at most one hundred removed source versions can be retained.');
  let omitted=state.excluded_conversations;
  if(Object.hasOwn(input,'excluded_conversations')){
   if(!Array.isArray(input.excluded_conversations)||input.excluded_conversations.length>40)
    fail(400,'invalid_excluded_conversations','Choose at most forty conversations.');
   omitted=[...new Set(input.excluded_conversations)];
   for(const id of omitted){
    this.get(user,validateID(id));
    if(id===conversation.id)fail(400,'invalid_excluded_conversations','Choose other conversations to exclude.');
   }
  }
  let instructionRevision = state.workspace_instruction_revision ?? null;
  if (Object.hasOwn(input,'adopt_workspace_revision')) {
   const head = ['card','topic'].includes(conversation.kind) && this.agentWorkspace?.current(user,conversation.agent_id,{paths:[],metadataOnly:true});
   if (!head || input.adopt_workspace_revision !== head.revision)
    fail(409,'workspace_revision_conflict','Review the current workspace revision before adopting it.');
   instructionRevision = head.revision;
  }
  this.db.prepare('INSERT OR IGNORE INTO conversation_contexts(conversation_id,user_id,agent_id,kind) VALUES(?,?,?,?)')
   .run(conversation.id,user,conversation.agent_id,conversation.kind);
  this.db.prepare('UPDATE conversation_contexts SET revision=revision+1,sources=?,excluded_sources=?,excluded_conversations=?,workspace_instruction_revision=? WHERE user_id=? AND conversation_id=?')
   .run(JSON.stringify(selected),JSON.stringify(exclusions),JSON.stringify(omitted),instructionRevision,user,conversation.id);
  this.store.event(user,'conversation',conversation.id,this.get(user,conversation.id));
  return this.settings(user,conversation);
 }
 sendSources(user,conversation,sources=[],{includeAnchorLayers=false}={}) {
  if(conversation.kind==='feedback') fail(400,'feedback_context','Open a card discussion to send a message.');
  if(!Array.isArray(sources)||sources.length>20)fail(400,'invalid_sources','Use at most 20 source references.');
  const explicit=sources.map(ref=>{
   if(!ref||typeof ref!=='object')fail(400,'invalid_sources','Choose an original note.');
   return Object.hasOwn(ref,'version')?this.source(user,ref):this.store.validateSources(user,[ref])[0];
  });
  const state=this.state(user,conversation.id);
  if(explicit.some(source=>state.excluded_sources.some(ref=>sameSource(source,ref))))
   fail(409,'source_excluded','Add the removed source back to the context before sending.');
  const required=[...(state.anchor?[state.anchor]:[]),...state.sources];
  const selected=[...required,...explicit.filter(source=>!required.some(item=>sameSource(item,source) && (item.purpose||'reference')===source.purpose && (item.quote===undefined || item.quote===source.quote)))];
  if(includeAnchorLayers){
   if(!state.anchor)fail(400,'invalid_card_text_layers','Choose a saved card with two text layers.');
   const reference=this.companionTextSource(user,state.anchor);
   if(!reference)fail(400,'invalid_card_text_layers','Choose a saved card with two text layers.');
   if(state.excluded_sources.some(source=>sameSource(source,reference)))
    fail(409,'source_excluded','Add the removed source back to the context before sending.');
   if(!selected.some(source=>sameSource(source,reference)))selected.push(reference);
  }
  return selected;
 }
 patch(user,id,input) {
  const value=this.get(user,id);
  if(value.kind==='feedback') fail(400,'feedback_context','Open a discussion to change its settings.');
  if(!Object.keys(input).length || Object.keys(input).some(k=>!['archived','title'].includes(k)) ||
    (Object.hasOwn(input,'archived') && typeof input.archived!=='boolean') ||
    (Object.hasOwn(input,'title') && (typeof input.title!=='string'||!input.title.trim()||input.title.length>200)))
   fail(400,'invalid_conversation','Choose a short title or archive state.');
  if(input.archived && value.is_primary) fail(409,'primary_conversation','The daily conversation stays available.');
  this.db.prepare('INSERT OR IGNORE INTO conversation_contexts(conversation_id,user_id,agent_id,kind) VALUES(?,?,?,?)').run(id,user,value.agent_id,value.kind);
  if(Object.hasOwn(input,'archived')) this.db.prepare('UPDATE conversation_contexts SET archived_at=?,is_preferred=CASE WHEN ? THEN 0 ELSE is_preferred END WHERE conversation_id=? AND user_id=?').run(input.archived?(value.archived_at||now()):null,input.archived?1:0,id,user);
  this.db.prepare('UPDATE conversations SET title=?,updated_at=? WHERE id=? AND user_id=?').run(input.title?.trim()||value.title,now(),id,user);
  const result=this.get(user,id);this.store.event(user,'conversation',id,result);return result;
 }
 workspace(user,{limit=60,cursor,q='',archived=false,activity,directory_scope}={},previewScopes) {
  limit=Math.min(100,Math.max(1,Math.trunc(Number(limit)||60)));
  const predicates=["c.user_id=?","COALESCE(x.kind,'legacy')!='feedback'", 'x.archived_at IS '+([true,'true'].includes(archived)?'NOT NULL':'NULL'),
   `EXISTS(SELECT 1 FROM messages m WHERE m.user_id=c.user_id AND m.conversation_id=c.id AND
    NOT EXISTS(SELECT 1 FROM attributed_feedback f WHERE m.role='assistant' AND f.user_id=m.user_id AND f.message_id=m.id AND f.conversation_id=m.conversation_id))`];
  const args=[user];
  if(directory_scope!==undefined){
   if(!['chat','notes'].includes(directory_scope))fail(400,'invalid_directory_scope','Choose chats or note discussions.');
   const notes=`(COALESCE(x.kind,'legacy')='card' OR ${dedicatedResearch})`;
   predicates.push(directory_scope==='notes'?notes:'NOT '+notes);
  }
  if(['active','attention'].includes(activity)){
   const status=activity==='active'?"r.status IN ('pending','running','awaiting_approval','waiting_for_agent')":"(r.status='awaiting_approval' OR (r.status='failed' AND NOT EXISTS (SELECT 1 FROM runs later WHERE later.user_id=r.user_id AND later.conversation_id=r.conversation_id AND later.rowid>r.rowid)))";
   predicates.push("EXISTS(SELECT 1 FROM runs r WHERE r.user_id=c.user_id AND r.conversation_id=c.id AND r.kind='conversation' AND "+status+")");
  }
  if(q){predicates.push("instr(lower(c.title),lower(?))>0");args.push(String(q).slice(0,512));}
  if(cursor){
   let key;try{key=JSON.parse(Buffer.from(cursor,'base64url').toString());}catch{}
   if(!Array.isArray(key)||key.length!==2||!key.every(x=>typeof x==='string'))fail(400,'invalid_cursor','Invalid conversation cursor.');
   predicates.push('(c.updated_at,c.id)<(?,?)');args.push(...key);
  }
  const rows=this.db.prepare(`SELECT ${fields} ${joins} WHERE ${predicates.join(' AND ')} ORDER BY c.updated_at DESC,c.id DESC LIMIT ?`).all(...args,limit+1);
  const conversations=rows.slice(0,limit).map(metadata),last=conversations.at(-1);
  return {conversations,next_cursor:rows.length>limit?Buffer.from(JSON.stringify([last.updated_at,last.id])).toString('base64url'):null,
   primary_conversation_id:this.db.prepare('SELECT id FROM conversations WHERE user_id=? AND is_primary=1').get(user)?.id??null,
   note_work:directory_scope==='chat'?[]:this.work(user,{transient:true,includeDiscussed:['attention','active'].includes(activity)},previewScopes)};
 }
 work(user,{recordIDs,conversationID,transient=false,includeDiscussed=false}={},previewScopes) {
  const where=['r.user_id=?'],args=[user];
  if(previewScopes)where.push(this.store.agentSourcePredicate('rec'));
  if(recordIDs) {
   if(!Array.isArray(recordIDs)||!recordIDs.length||recordIDs.length>50) fail(400,'invalid_record_ids','Choose one to fifty record IDs.');
   recordIDs.forEach(id=>validateID(id));
   // Only these two relationships can supply a work item's record. Narrow
   // by rowid before reading large JSON bodies. Keep the exact attribution,
   // owner, visibility and archive checks below for every candidate.
   const ids=recordIDs.map(()=>'?').join(',');
   where.push(`r.rowid IN (
     SELECT cr.rowid FROM conversation_contexts cx JOIN runs cr
       ON cr.user_id=cx.user_id AND cr.conversation_id=cx.conversation_id
       WHERE cx.user_id=? AND cx.kind='card' AND cx.record_id IN (${ids})
     UNION ALL
     SELECT fr.rowid FROM runs fr WHERE fr.user_id=? AND fr.kind='feedback'
       AND json_extract(fr.input,'$.record_id') IN (${ids})
   ) AND rec.id IN (${ids})`);
   args.push(user,...recordIDs,user,...recordIDs,...recordIDs);
  }
  if(conversationID){
   const conversation=this.get(user,conversationID);
   if(conversation.kind==='card'){
    const {record_id,version}=conversation.anchor;
    where.push("(r.conversation_id=? OR (f.record_id=? AND f.version=? AND COALESCE(json_extract(r.input,'$.agent_id'),'tormie')=?))");
    args.push(conversationID,record_id,version,conversation.agent_id);
   }else{
    where.push('r.conversation_id=?');args.push(conversationID);
   }
  }
  // Keep active runs inspectable. Retired discussions remain available by ID.
  if(recordIDs)where.push("(x.archived_at IS NULL OR r.status IN "+active+")");
  return this.db.prepare(`WITH projected AS (
    SELECT rec.id record_id,COALESCE(f.version,x.version) version,
      COALESCE(f.version,json_extract(r.input,'$.context_anchor.version'),json_extract(r.input,'$.sources[0].version'),x.version) source_version,COALESCE(json_extract(r.input,'$.agent_id'),'tormie') agent_id,
      COALESCE(x.coordinate,json_extract(r.input,'$.sources[0].coordinate'),'original_text') coordinate,
      COALESCE(json_extract(r.input,'$.agent_name'),json_extract(agent_space.body,'$.profile.name')) agent_name,
      CASE WHEN x.record_id IS NOT NULL THEN 'conversation' ELSE r.kind END kind,
      r.status,r.id run_id,r.conversation_id,r.message_id,r.updated_at,r.rowid sequence,
      (json_type(r.input,'$.space_version')='integer' OR json_array_length(r.input,'$.memory_sources')>0
       OR json_array_length(r.input,'$.space_references')>0 OR json_array_length(r.input,'$.memory_manifest')>0 OR json_extract(r.input,'$.context_requires_space')=1) requires_space,
      json_extract(r.input,'$.tools_authorized') tool_enabled,
      (r.status='complete' AND m.role='assistant' AND m.text IS NOT NULL) published,
      substr(COALESCE(m.text,NULLIF(r.partial_text,''),json_extract(r.error,'$.message'),''),1,240) text,
      length(COALESCE(m.text,NULLIF(r.partial_text,''),json_extract(r.error,'$.message'),''))>240 truncated,
      ROW_NUMBER() OVER(PARTITION BY rec.id,COALESCE(f.version,x.version),COALESCE(json_extract(r.input,'$.agent_id'),'tormie'),COALESCE(x.conversation_id,json_extract(r.input,'$.sources[0].coordinate')),(r.status IN ${active}) ORDER BY r.created_at DESC,r.rowid DESC) ranking
    FROM runs r LEFT JOIN attributed_feedback f ON f.id=r.id
    LEFT JOIN conversation_contexts x ON x.user_id=r.user_id AND x.conversation_id=r.conversation_id AND x.kind='card'
    JOIN records rec ON rec.user_id=r.user_id AND rec.id=COALESCE(f.record_id,x.record_id) AND rec.deleted_at IS NULL
    LEFT JOIN agent_module_spaces agent_space ON agent_space.user_id=r.user_id AND agent_space.agent_id=COALESCE(json_extract(r.input,'$.agent_id'),'tormie')
    LEFT JOIN messages m ON m.id=r.message_id AND m.user_id=r.user_id AND m.conversation_id=r.conversation_id
    WHERE ${where.join(' AND ')} AND (f.id IS NOT NULL OR (x.record_id IS NOT NULL AND (r.kind='conversation' OR (r.kind='scheduled' AND json_extract(r.input,'$.proactive') IS NOT NULL AND json_extract(r.input,'$.delivery')='sent'))))
   ) SELECT * FROM projected WHERE (ranking=1 OR status IN ${active})
     ${transient?`AND kind='feedback' AND (status='failed' OR status IN ${active})`:''}
     ${transient&&!includeDiscussed?`AND NOT EXISTS(SELECT 1 FROM conversation_contexts c WHERE c.user_id=? AND c.agent_id=projected.agent_id AND c.record_id=projected.record_id AND c.version=projected.version AND c.kind='card' AND c.archived_at IS NULL)`:''}
   ORDER BY (status IN ${active}) DESC,updated_at DESC,sequence DESC LIMIT 200`).all(...args,...(transient&&!includeDiscussed?[user]:[])).map(row=>workPreview(row,previewScopes));
 }
}
