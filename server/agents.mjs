import {ConversationContexts} from './conversation-contexts.mjs';
import {randomUUID} from 'node:crypto';
import {AgentSpaceStore,emptySpace} from './agent-space.mjs';
import {fail,validateID} from './store.mjs';

/** Shared agent module: identity, ownership, space revisions and conversation
 * routing. Chat, capture feedback and schedules all cross this interface. */
export class AgentModule {
 constructor(store,spaces=null) {
  this.store=store;this.spaces=spaces||new AgentSpaceStore(store);
  store.db.exec(`CREATE TABLE IF NOT EXISTS remote_agent_contacts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),installation_id TEXT NOT NULL,host_id TEXT NOT NULL,local_agent_id TEXT NOT NULL,name TEXT NOT NULL,UNIQUE(user_id,installation_id,local_agent_id));`);
  if(!store.db.prepare('PRAGMA table_info(remote_agent_contacts)').all().some(column=>column.name==='kind'))store.db.exec('ALTER TABLE remote_agent_contacts ADD COLUMN kind TEXT');
  store.db.exec(`CREATE TABLE IF NOT EXISTS agents(user_id TEXT NOT NULL REFERENCES users(id),id TEXT NOT NULL,name TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(user_id,id));
   CREATE TABLE IF NOT EXISTS agent_conversations(user_id TEXT NOT NULL,agent_id TEXT NOT NULL,conversation_id TEXT NOT NULL UNIQUE,PRIMARY KEY(user_id,agent_id,conversation_id));
   CREATE TABLE IF NOT EXISTS shared_agent_conversations(user_id TEXT NOT NULL REFERENCES users(id),conversation_id TEXT PRIMARY KEY REFERENCES conversations(id));
   CREATE TABLE IF NOT EXISTS shared_conversation_agents(user_id TEXT NOT NULL,conversation_id TEXT NOT NULL REFERENCES conversations(id),agent_id TEXT NOT NULL,PRIMARY KEY(user_id,conversation_id,agent_id));`);
  this.contexts=new ConversationContexts(store,this.spaces);
 }
 resolve(user,id='tormie') {
  const remote=this.store.db.prepare('SELECT id,name,kind FROM remote_agent_contacts WHERE user_id=? AND id=?').get(user,id);
  if(remote)return {id:remote.id,name:remote.name,location:'mac',...(remote.kind?{kind:remote.kind}:{})};
  if(id==='tormie') this.store.db.prepare('INSERT OR IGNORE INTO agents VALUES(?,?,?,?)').run(user,'tormie','Tormie',new Date().toISOString());
  else validateID(id);
  const row=this.store.db.prepare('SELECT * FROM agents WHERE user_id=? AND id=?').get(user,id);
  if(!row) fail(404,'not_found','Agent not found in this workspace.');
  return {...row,name:this.spaces.get(user,id).profile.name};
 }
 list(user) {
  this.resolve(user);
  return this.store.db.prepare("SELECT id FROM agents WHERE user_id=? ORDER BY CASE WHEN id='tormie' THEN 0 ELSE 1 END,created_at,id").all(user).map(row=>this.resolve(user,row.id));
 }
 serviceAgent(user,id='tormie') {const agent=this.resolve(user,id);if(agent.location==='mac')fail(409,'remote_agent_settings','Configure this Agent on its Mac.');return agent;}
 readSpace(user,id='tormie') {this.serviceAgent(user,id);return this.spaces.summary(user,id);}
 writeSpace(user,input,key,id='tormie') {this.serviceAgent(user,id);return this.spaces.save(user,input,key,id);}
 spaceVersion(user,version,id='tormie') {this.serviceAgent(user,id);return this.spaces.version(user,version,id);}
 create(user,input,key) {
  return this.store.receipt(user,'agents:create',key,input,()=>{
   if(typeof input.name!=='string'||!input.name.trim()||Buffer.byteLength(input.name)>120) fail(400,'invalid_agent','Give the agent a short name.');
   this.resolve(user);
   if(this.list(user).length>=12) fail(400,'agent_limit','Keep at most 12 agents in this workspace.');
   const id=validateID(input.id||randomUUID());const stamp=new Date().toISOString();
   if(this.store.db.prepare('SELECT 1 FROM agents WHERE user_id=? AND id=?').get(user,id)) fail(409,'agent_exists','This agent already exists.');
   this.store.db.prepare('INSERT INTO agents VALUES(?,?,?,?)').run(user,id,input.name.trim(),stamp);
   const space=emptySpace();space.profile.name=input.name.trim();space.version=1;space.updated_at=stamp;
   this.store.db.prepare('INSERT INTO agent_module_spaces VALUES(?,?,?,?,?)').run(user,id,1,JSON.stringify(space),stamp);
   this.store.db.prepare('INSERT INTO agent_module_space_versions VALUES(?,?,?,?,?)').run(user,id,1,JSON.stringify(space),stamp);
   return this.resolve(user,id);
  });
 }
 sharedConversation(user) {
  this.resolve(user);
  const conversation=this.store.primaryConversation(user);
  this.store.db.prepare('INSERT OR IGNORE INTO shared_agent_conversations(user_id,conversation_id) VALUES(?,?)').run(user,conversation.id);
  return conversation;
 }
 isSharedConversation(user,id) {return !!this.store.db.prepare('SELECT 1 FROM shared_agent_conversations WHERE user_id=? AND conversation_id=?').get(user,id);}
 assertConversationIdle(user,id) {
  if(this.isSharedConversation(user,id)&&this.store.db.prepare("SELECT 1 FROM runs WHERE user_id=? AND conversation_id=? AND status IN ('pending','running','awaiting_approval','waiting_for_agent') LIMIT 1").get(user,id))fail(409,'conversation_busy','Another Agent is replying in this conversation. Keep this draft until it finishes.');
 }
 messageConversation(user,agent,requested) {
  const id=requested||this.store.primaryConversation(user).id;
  const context=this.contexts.get(user,id);
  if(['card','topic'].includes(context.kind)){
   this.resolve(user,agent);
   return context;
  }
  return this.conversation(user,agent,id);
 }
 conversation(user,id='tormie',requested=null) {
  const agent=this.resolve(user,id);
  if(requested) {
   const conversation=this.store.conversation(user,requested);
   if(conversation.is_primary || this.isSharedConversation(user,conversation.id)) {
    this.store.db.prepare('INSERT OR IGNORE INTO shared_conversation_agents(user_id,conversation_id,agent_id) VALUES(?,?,?)').run(user,conversation.id,id);
    return conversation;
   }
   const binding=this.store.db.prepare('SELECT agent_id FROM agent_conversations WHERE user_id=? AND conversation_id=?').get(user,conversation.id);
   if(binding?binding.agent_id!==id:id!=='tormie') fail(400,'agent_conversation_mismatch','This conversation belongs to another agent.');
   this.store.db.prepare('INSERT OR IGNORE INTO agent_conversations VALUES(?,?,?)').run(user,id,conversation.id);
   return conversation;
  }
  // Tormie keeps the existing primary conversation even if a secondary one
  // was explicitly opened first. Custom agents reuse their own first binding.
  const previous=id==='tormie'?null:this.store.db.prepare("SELECT conversation_id FROM agent_conversations WHERE user_id=? AND agent_id=? AND NOT EXISTS (SELECT 1 FROM conversation_contexts x WHERE x.conversation_id=agent_conversations.conversation_id AND x.kind IN ('card','feedback','topic')) ORDER BY rowid LIMIT 1").get(user,id);
  if(previous) return this.store.conversation(user,previous.conversation_id);
  let conversation;
  if(id==='tormie') conversation=this.store.primaryConversation(user);
  else {
   const conversationID=randomUUID(),stamp=new Date().toISOString();
   conversation={id:conversationID,user_id:user,title:'With '+agent.name,updated_at:stamp,is_primary:0};
   this.store.db.prepare('INSERT INTO conversations VALUES(?,?,?,?,0)').run(conversationID,user,conversation.title,stamp);
   this.store.event(user,'conversation',conversationID,conversation);
  }
  this.store.db.prepare('INSERT OR IGNORE INTO agent_conversations VALUES(?,?,?)').run(user,id,conversation.id);
  return conversation;
 }
 snapshot(user,id='tormie') {this.serviceAgent(user,id);return {agent_id:id,space_version:this.spaces.get(user,id).version};}
 isolatedConversation(user,id='tormie',title='Delegated task') {
  this.resolve(user,id);
  this.conversation(user,id);
  const conversation={id:randomUUID(),user_id:user,title,updated_at:new Date().toISOString(),is_primary:0};
  this.store.db.prepare('INSERT INTO conversations VALUES(?,?,?,?,0)').run(conversation.id,user,title,conversation.updated_at);
  this.store.db.prepare('INSERT INTO agent_conversations VALUES(?,?,?)').run(user,id,conversation.id);
  this.store.event(user,'conversation',conversation.id,conversation);
  return conversation;
 }
 context(user,input) {this.resolve(user,input.agent_id||'tormie');if(!Number.isInteger(input.space_version))return null;const space=this.spaces.forRun(user,input.space_version,input.agent_id||'tormie',input.memory_space_version);return input.space_sources_authorized===true?space:{...space,memory:space.memory.filter(x=>!x.sources?.length)};}
}
