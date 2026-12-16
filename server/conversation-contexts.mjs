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
  if (!this.db.prepare('PRAGMA table_info(conversation_contexts)').all().some(column => column.name === 'workspace_instruction_revision'))
   this.db.exec('ALTER TABLE conversation_contexts ADD COLUMN workspace_instruction_revision INTEGER');
  this.db.exec(`CREATE INDEX IF NOT EXISTS context_runs_by_owner ON runs(user_id,conversation_id,status);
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
 create(user,agent,kind,title,anchor=null,sources=null,space=null,branch=false,id=randomUUID()) {
  const workspaceRevision = ['card', 'topic'].includes(kind) ? this.agentWorkspace?.current(user,agent,{paths:[],metadataOnly:true})?.revision ?? null : null;
  this.db.prepare('INSERT INTO conversations VALUES(?,?,?,?,0)').run(id,user,title,now());
  this.db.prepare('INSERT INTO agent_conversations VALUES(?,?,?)').run(user,agent,id);
  this.db.prepare('INSERT INTO conversation_contexts(conversation_id,user_id,agent_id,kind,record_id,version,coordinate,sources,space_version,configuration_hash,is_default,workspace_instruction_revision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,user,agent,kind,anchor?.record_id??null,anchor?.version??null,anchor?.coordinate??null,sources?JSON.stringify(sources):null,space?.version??null,space&&!branch?configurationHash(space):null,branch?0:1,workspaceRevision);
  const result=this.get(user,id);this.store.event(user,'conversation',id,result);return result;
 }
 // Callers that create or change a binding run inside the human Send receipt.
 lookupCard(user,agent,ref,kind='card') {
  const anchor=anchorOf(this.source(user,{...anchorOf(ref||{}),source_hash:ref?.source_hash}));
  const space=this.spaces.get(user,agent);
  const explicit=this.checkSpaceChoice(user,agent,ref,space);
  if(kind==='card' && ref.reuse_across_agents===true){
   const candidates=this.db.prepare(`SELECT conversation_id,is_preferred FROM conversation_contexts
    WHERE user_id=? AND kind='card' AND record_id=? AND version=? AND coordinate=?
    AND archived_at IS NULL AND (is_preferred=1 OR is_default=1)
    ORDER BY is_preferred DESC,rowid LIMIT 2`).all(user,anchor.record_id,anchor.version,anchor.coordinate);
   if(candidates[0]?.is_preferred || candidates.length===1)
    return {anchor,space,conversation:this.get(user,candidates[0].conversation_id)};
  }
  const key=[user,agent,kind,anchor.record_id,anchor.version,anchor.coordinate];
  const where='user_id=? AND agent_id=? AND kind=? AND record_id=? AND version=? AND coordinate=?';
  const id=this.db.prepare('SELECT conversation_id FROM conversation_contexts WHERE '+where+
   (explicit?' AND configuration_hash=?':' AND is_default=1')).get(...key,...(explicit?[configurationHash(space)]:[]))?.conversation_id;
  return {anchor,space,conversation:id?this.get(user,id):null};
 }
 discussion(user,conversation) {
  if(!conversation || conversation.archived_at)return null;
  const {count}=this.db.prepare('SELECT count(*) AS count FROM messages WHERE user_id=? AND conversation_id=?')
   .get(user,conversation.id);
  return count ? {conversation,anchor:conversation.anchor,message_count:count} : null;
 }
 alternateCard(user,agent,anchor,shared=false) {
  const row=this.db.prepare(`SELECT x.conversation_id FROM conversation_contexts x
    WHERE x.user_id=? AND (? OR x.agent_id=?) AND x.kind='card' AND x.record_id=? AND x.version<>?
    AND x.archived_at IS NULL
    AND EXISTS(SELECT 1 FROM messages m WHERE m.user_id=x.user_id AND m.conversation_id=x.conversation_id)
    ORDER BY x.is_preferred DESC,x.is_default DESC,x.version DESC,x.rowid ASC LIMIT 1`).get(user,shared?1:0,agent,anchor.record_id,anchor.version);
  return row?this.discussion(user,this.get(user,row.conversation_id)):null;
 }
 card(user,agent,ref,kind='card',title='Card discussion',sources=[]) {
  return this.resolveCard(user,agent,ref,kind,title,sources).conversation;
 }
 resolveCard(user,agent,ref,kind='card',title='Card discussion',sources=[]) {
  const {anchor,space,conversation:matched}=this.lookupCard(user,agent,ref,kind);
  const conversation=matched?.archived_at && (ref.require_version_choice || ref.force_new_conversation) ? null : matched;
  const movesPreference=kind==='card' && Object.hasOwn(ref,'space_version') && !ref.force_new_conversation &&
   this.db.prepare(`SELECT 1 FROM conversation_contexts WHERE user_id=? AND agent_id=? AND kind='card'
    AND record_id=? AND version=? AND coordinate=? AND is_preferred=1`).get(user,agent,anchor.record_id,anchor.version,anchor.coordinate);
  if(kind==='card'){
   for(const flag of ['force_new_conversation','require_version_choice','reuse_across_agents']){
    if(Object.hasOwn(ref,flag)&&typeof ref[flag]!=='boolean')
     fail(400,'invalid_card_context','Choose whether to start a separate discussion.');
   }
   const canonical=ref.force_new_conversation && this.lookupCard(user,agent,anchor,kind).conversation;
   if(ref.force_new_conversation && (conversation || (canonical && !canonical.archived_at)))
    return {conversation:this.create(user,agent,kind,title,anchor,this.selected(user,sources,anchor,true),space,true),discussion_resolution:'created'};
   if(ref.require_version_choice && !ref.force_new_conversation && !conversation && this.alternateCard(user,agent,anchor,ref.reuse_across_agents===true))
    fail(409,'card_version_choice_required','Choose whether to pin this note version in the existing discussion or start a separate discussion.');
  }
  // Keep archived transcripts addressable by ID while freeing their reuse slot.
  if(matched?.archived_at && !conversation)this.db.prepare('UPDATE conversation_contexts SET configuration_hash=NULL,is_default=0 WHERE user_id=? AND conversation_id=?')
   .run(user,matched.id);
  if(Object.hasOwn(ref,'space_version') && (!conversation || conversation.agent_id===agent)){
   this.db.prepare("UPDATE conversation_contexts SET is_default=0 WHERE user_id=? AND agent_id=? AND kind=? AND record_id=? AND version=? AND coordinate=? AND is_default=1")
    .run(user,agent,kind,anchor.record_id,anchor.version,anchor.coordinate);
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
   if(kind==='card' && (ref.reuse_across_agents===true || movesPreference) && !ref.force_new_conversation)
    this.preferCard(user,conversation.id);
   return {conversation,discussion_resolution:'reused'};
  }
  const selected=kind==='card'?this.selected(user,sources,anchor,true):null;
  const created=this.create(user,agent,kind,kind==='feedback'?'Note feedback':title,anchor,selected,kind==='card'?space:null);
  if(kind==='card' && (ref.reuse_across_agents===true || movesPreference) && !ref.force_new_conversation)
   this.preferCard(user,created.id);
  return {conversation:created,discussion_resolution:'created'};
 }
 preferCard(user,id) {
  const {record_id,version,coordinate}=this.get(user,id).anchor;
  this.db.prepare(`UPDATE conversation_contexts SET is_preferred=0 WHERE user_id=? AND kind='card'
   AND record_id=? AND version=? AND coordinate=? AND is_preferred=1 AND conversation_id<>?`).run(user,record_id,version,coordinate,id);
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
 topic(user,agent,input,id) {
  if(input.kind && input.kind!=='topic') fail(400,'invalid_kind','Choose a topic conversation.');
  const space=this.spaces.get(user,agent);
  this.checkSpaceChoice(user,agent,input,space);
  return this.create(user,agent,'topic',String(input.title||'With Tormie').slice(0,200),null,this.selected(user,input.sources??[],null),space,false,id);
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
   where.push('rec.id IN ('+recordIDs.map(()=>'?').join(',')+')');args.push(...recordIDs);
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
  // Select the latest terminal result per exact source and agent, plus every
  // active run. Rank before projecting attention so superseded failures vanish.
  return this.db.prepare(`WITH projected AS (
    SELECT rec.id record_id,COALESCE(f.version,x.version) version,COALESCE(json_extract(r.input,'$.agent_id'),'tormie') agent_id,
      COALESCE(x.coordinate,json_extract(r.input,'$.sources[0].coordinate'),'original_text') coordinate,
      COALESCE(json_extract(r.input,'$.agent_name'),json_extract(agent_space.body,'$.profile.name')) agent_name,
      r.kind,r.status,r.id run_id,r.conversation_id,r.message_id,r.updated_at,r.rowid sequence,
      (json_type(r.input,'$.space_version')='integer' OR json_array_length(r.input,'$.memory_sources')>0
       OR json_array_length(r.input,'$.space_references')>0 OR json_array_length(r.input,'$.memory_manifest')>0 OR json_extract(r.input,'$.context_requires_space')=1) requires_space,
      json_extract(r.input,'$.tools_authorized') tool_enabled,
      (r.status='complete' AND m.role='assistant' AND m.text IS NOT NULL) published,
      substr(COALESCE(m.text,NULLIF(r.partial_text,''),json_extract(r.error,'$.message'),''),1,240) text,
      length(COALESCE(m.text,NULLIF(r.partial_text,''),json_extract(r.error,'$.message'),''))>240 truncated,
      ROW_NUMBER() OVER(PARTITION BY rec.id,COALESCE(f.version,x.version),COALESCE(json_extract(r.input,'$.agent_id'),'tormie'),r.kind,CASE WHEN r.kind='conversation' THEN r.conversation_id ELSE json_extract(r.input,'$.sources[0].coordinate') END,(r.status IN ${active}) ORDER BY r.created_at DESC,r.rowid DESC) ranking
    FROM runs r LEFT JOIN attributed_feedback f ON f.id=r.id
    LEFT JOIN agent_module_spaces agent_space ON agent_space.user_id=r.user_id AND agent_space.agent_id=COALESCE(json_extract(r.input,'$.agent_id'),'tormie')
    LEFT JOIN conversation_contexts x ON x.user_id=r.user_id AND x.conversation_id=r.conversation_id AND x.kind='card'
    JOIN records rec ON rec.user_id=r.user_id AND rec.id=COALESCE(f.record_id,x.record_id) AND rec.deleted_at IS NULL
    LEFT JOIN messages m ON m.id=r.message_id AND m.user_id=r.user_id AND m.conversation_id=r.conversation_id
    WHERE ${where.join(' AND ')} AND (f.id IS NOT NULL OR (r.kind='conversation' AND x.record_id IS NOT NULL))
   ) SELECT * FROM projected WHERE (ranking=1 OR status IN ${active})
     ${transient?`AND kind='feedback' AND (status='failed' OR status IN ${active})`:''}
     ${transient&&!includeDiscussed?`AND NOT EXISTS(SELECT 1 FROM conversation_contexts c WHERE c.user_id=? AND c.agent_id=projected.agent_id AND c.record_id=projected.record_id AND c.version=projected.version AND c.kind='card' AND c.archived_at IS NULL)`:''}
   ORDER BY (status IN ${active}) DESC,updated_at DESC,sequence DESC LIMIT 200`).all(...args,...(transient&&!includeDiscussed?[user]:[])).map(row=>workPreview(row,previewScopes));
 }
}
