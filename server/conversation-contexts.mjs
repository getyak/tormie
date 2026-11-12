import {randomUUID} from 'node:crypto';
import {fail,validateID} from './store.mjs';

const active = "('pending','running','awaiting_approval')";
const now = () => new Date().toISOString();
const anchorOf = ({record_id, version, coordinate}) => ({record_id, version, coordinate});
const sameSource = (a,b) => a.record_id===b.record_id && a.version===b.version && a.coordinate===b.coordinate;
const joins = `FROM conversations c
 LEFT JOIN conversation_contexts x ON x.user_id=c.user_id AND x.conversation_id=c.id
 LEFT JOIN agent_conversations a ON a.user_id=c.user_id AND a.conversation_id=c.id`;
const fields = `c.*,COALESCE(x.kind,CASE WHEN c.is_primary=1 THEN 'daily' ELSE 'legacy' END) kind,
 COALESCE(a.agent_id,'tormie') agent_id,x.record_id,x.version,x.coordinate,x.sources,x.archived_at`;
function metadata(row) {
 const {record_id,version,coordinate,sources,...value}=row;
 return {...value,...(record_id?{anchor:{record_id,version,coordinate}}:{}),...(sources?{sources:JSON.parse(sources).map(anchorOf)}:{})};
}
function workPreview(row,scopes) {
 const {ranking,sequence,requires_space,tool_enabled,published,truncated,...work}=row;
 // A published answer is readable as message history. A partial or error
 // exists only on the run and retains that read boundary.
 if(scopes && (!scopes.includes('messages:read') || !scopes.includes('records:read') || tool_enabled ||
   (requires_space && !scopes.includes('space:read')) || (!published && !scopes.includes('agent:run')))){
  return {...work,text:'',truncated:false,text_redacted:true};
 }
 return {...work,truncated:Boolean(truncated)};
}

export class ConversationContexts {
 constructor(store) {
  this.store=store;this.db=store.db;
  this.db.exec(`CREATE TABLE IF NOT EXISTS conversation_contexts(
   conversation_id TEXT PRIMARY KEY REFERENCES conversations(id),user_id TEXT NOT NULL,agent_id TEXT NOT NULL,
   kind TEXT NOT NULL,record_id TEXT,version INTEGER,coordinate TEXT,sources TEXT,archived_at TEXT,
   UNIQUE(user_id,agent_id,kind,record_id,version,coordinate));
   CREATE INDEX IF NOT EXISTS context_runs_by_owner ON runs(user_id,conversation_id,status);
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
  const row=this.db.prepare(`SELECT ${fields} ${joins} WHERE c.user_id=? AND c.id=?`).get(user,id);
  if(!row) fail(404,'not_found','Conversation not found.');
  return metadata(row);
 }
 // Keep the assistant's inherited evidence with its own message, including
 // when the triggering turns are on an earlier page.
 messageEvidence(user,messageID) {
  const row=this.db.prepare(`SELECT m.sources, json_extract(r.input,'$.sources') run_sources,
     json_extract(r.input,'$.context_sources') context_sources,json_extract(r.input,'$.memory_sources') memory_sources,
     json_extract(r.input,'$.space_references') space_references, json_extract(r.input,'$.conversation_record_sources') conversation_record_sources, json_extract(r.input,'$.card_record_sources') card_record_sources
    FROM messages m LEFT JOIN runs r ON m.role='assistant' AND r.status='complete' AND r.message_id=m.id
      AND r.user_id=m.user_id AND r.conversation_id=m.conversation_id
    WHERE m.user_id=? AND m.id=? ORDER BY r.rowid DESC LIMIT 1`).get(user,messageID);
  if(!row)fail(404,'not_found','Message not found.');
  const fields=Object.fromEntries(Object.entries(row).map(([field,value])=>[field,JSON.parse(value||'[]')]));
  fields.context_sources.push(...fields.conversation_record_sources,...fields.card_record_sources);
  delete fields.conversation_record_sources;delete fields.card_record_sources;return fields;
 }
 source(user,ref) {
  if(!ref || !Number.isSafeInteger(ref.version) || ref.version<1 || (ref.coordinate!=null && !['original_text','derived_transcript'].includes(ref.coordinate)))
   fail(400,'invalid_card_context','Choose a saved source version and coordinate.');
  validateID(ref.record_id);
  const [source]=this.store.validateSources(user,[ref]);
  if(ref.coordinate && ref.coordinate!==source.coordinate) fail(400,'invalid_card_context','The selected source coordinate is unavailable.');
  return source;
 }
 create(user,agent,kind,title,anchor=null,sources=null) {
  const id=randomUUID();
  this.db.prepare('INSERT INTO conversations VALUES(?,?,?,?,0)').run(id,user,title,now());
  this.db.prepare('INSERT INTO agent_conversations VALUES(?,?,?)').run(user,agent,id);
  this.db.prepare('INSERT INTO conversation_contexts VALUES(?,?,?,?,?,?,?,?,NULL)').run(id,user,agent,kind,anchor?.record_id??null,anchor?.version??null,anchor?.coordinate??null,sources?JSON.stringify(sources):null);
  const result=this.get(user,id);this.store.event(user,'conversation',id,result);return result;
 }
 card(user,agent,ref,kind='card',title='Card discussion') {
  const anchor=anchorOf(this.source(user,anchorOf(ref||{})));
  const existing=this.db.prepare('SELECT conversation_id FROM conversation_contexts WHERE user_id=? AND agent_id=? AND kind=? AND record_id=? AND version=? AND coordinate=?')
   .get(user,agent,kind,anchor.record_id,anchor.version,anchor.coordinate);
  return existing?this.get(user,existing.conversation_id):this.create(user,agent,kind,kind==='feedback'?'Note feedback':title,anchor);
 }
 topic(user,agent,input) {
  if(input.kind && input.kind!=='topic') fail(400,'invalid_kind','Choose a topic conversation.');
  if(input.sources!==undefined && (!Array.isArray(input.sources)||input.sources.length>20)) fail(400,'invalid_sources','Choose up to twenty source versions.');
  const sources=(input.sources||[]).map(ref=>{
   const source=this.source(user,ref);
   return {...anchorOf(source),...(ref.quote!=null?{quote:source.quote}:{}),purpose:source.purpose};
  });
  return this.create(user,agent,'topic',String(input.title||'With Tormie').slice(0,200),null,sources);
 }
 sendSources(user,conversation,sources=[]) {
  if(conversation.kind==='feedback') fail(400,'feedback_context','Open a card discussion to send a message.');
  const explicit=this.store.validateSources(user,sources);
  const saved=conversation.sources?.length && this.db.prepare('SELECT sources FROM conversation_contexts WHERE user_id=? AND conversation_id=?').get(user,conversation.id);
  const required=conversation.anchor?[conversation.anchor]:saved?JSON.parse(saved.sources):[];
  return [...required,...explicit.filter(source=>!required.some(item=>sameSource(item,source) && (item.purpose||'reference')===source.purpose && (item.quote===undefined || item.quote===source.quote)))];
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
  if(Object.hasOwn(input,'archived')) this.db.prepare('UPDATE conversation_contexts SET archived_at=? WHERE conversation_id=? AND user_id=?').run(input.archived?(value.archived_at||now()):null,id,user);
  this.db.prepare('UPDATE conversations SET title=?,updated_at=? WHERE id=? AND user_id=?').run(input.title?.trim()||value.title,now(),id,user);
  const result=this.get(user,id);this.store.event(user,'conversation',id,result);return result;
 }
 workspace(user,{limit=60,cursor,q='',archived=false}={},previewScopes) {
  limit=Math.min(100,Math.max(1,Math.trunc(Number(limit)||60)));
  const predicates=["c.user_id=?","COALESCE(x.kind,'legacy')!='feedback'", 'x.archived_at IS '+([true,'true'].includes(archived)?'NOT NULL':'NULL'),
   `EXISTS(SELECT 1 FROM messages m WHERE m.user_id=c.user_id AND m.conversation_id=c.id AND
    NOT EXISTS(SELECT 1 FROM attributed_feedback f WHERE m.role='assistant' AND f.user_id=m.user_id AND f.message_id=m.id AND f.conversation_id=m.conversation_id))`];
  const args=[user];
  if(q){predicates.push("instr(lower(c.title),lower(?))>0");args.push(String(q).slice(0,512));}
  if(cursor){
   let key;try{key=JSON.parse(Buffer.from(cursor,'base64url').toString());}catch{}
   if(!Array.isArray(key)||key.length!==2||!key.every(x=>typeof x==='string'))fail(400,'invalid_cursor','Invalid conversation cursor.');
   predicates.push('(c.updated_at,c.id)<(?,?)');args.push(...key);
  }
  const rows=this.db.prepare(`SELECT ${fields} ${joins} WHERE ${predicates.join(' AND ')} ORDER BY c.updated_at DESC,c.id DESC LIMIT ?`).all(...args,limit+1);
  const conversations=rows.slice(0,limit).map(metadata),last=conversations.at(-1);
  return {conversations,next_cursor:rows.length>limit?Buffer.from(JSON.stringify([last.updated_at,last.id])).toString('base64url'):null,
   primary_conversation_id:this.db.prepare('SELECT id FROM conversations WHERE user_id=? AND is_primary=1').get(user)?.id??null,note_work:this.work(user,{transient:true},previewScopes)};
 }
 work(user,{recordIDs,conversationID,transient=false}={},previewScopes) {
  const where=['r.user_id=?'],args=[user];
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
      r.kind,r.status,r.id run_id,r.conversation_id,r.message_id,r.updated_at,r.rowid sequence,
      (json_type(r.input,'$.space_version')='integer' OR json_array_length(r.input,'$.memory_sources')>0
       OR json_array_length(r.input,'$.space_references')>0 OR json_array_length(r.input,'$.memory_manifest')>0 OR json_extract(r.input,'$.context_requires_space')=1) requires_space,
      json_extract(r.input,'$.tools_authorized') tool_enabled,
      (r.status='complete' AND m.role='assistant' AND m.text IS NOT NULL) published,
      substr(COALESCE(m.text,NULLIF(r.partial_text,''),json_extract(r.error,'$.message'),''),1,240) text,
      length(COALESCE(m.text,NULLIF(r.partial_text,''),json_extract(r.error,'$.message'),''))>240 truncated,
      ROW_NUMBER() OVER(PARTITION BY rec.id,COALESCE(f.version,x.version),COALESCE(json_extract(r.input,'$.agent_id'),'tormie'),r.kind,(r.status IN ${active}) ORDER BY r.created_at DESC,r.rowid DESC) ranking
    FROM runs r LEFT JOIN attributed_feedback f ON f.id=r.id
    LEFT JOIN conversation_contexts x ON x.user_id=r.user_id AND x.conversation_id=r.conversation_id AND x.kind='card'
    JOIN records rec ON rec.user_id=r.user_id AND rec.id=COALESCE(f.record_id,x.record_id) AND rec.deleted_at IS NULL
    LEFT JOIN messages m ON m.id=r.message_id AND m.user_id=r.user_id AND m.conversation_id=r.conversation_id
    WHERE ${where.join(' AND ')} AND (f.id IS NOT NULL OR (r.kind='conversation' AND x.record_id IS NOT NULL))
   ) SELECT * FROM projected WHERE (ranking=1 OR status IN ${active})
     ${transient?`AND kind='feedback' AND (status='failed' OR status IN ${active})
      AND NOT EXISTS(SELECT 1 FROM conversation_contexts c WHERE c.user_id=? AND c.agent_id=projected.agent_id AND c.record_id=projected.record_id AND c.version=projected.version AND c.kind='card' AND c.archived_at IS NULL)`:''}
   ORDER BY (status IN ${active}) DESC,updated_at DESC,sequence DESC LIMIT 200`).all(...args,...(transient?[user]:[])).map(row=>workPreview(row,previewScopes));
 }
}
