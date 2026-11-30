import {randomUUID} from 'node:crypto';
import {emptySpace} from './agent-space.mjs';
import {identityFields,identityText} from './agent-workspace.mjs';
import {fail,sha,validateID} from './store.mjs';

const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const canonical=value=>Array.isArray(value)?value.map(canonical):object(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const digest=value=>sha(JSON.stringify(canonical(value)));
export const safeSettingsText=value=>String(value).replace(/^\s*(?:export\s+)?[A-Z_][A-Z0-9_]*\s*=.*$/gm,'[Mac-managed value]').replace(/\b(?:tm[sk]_|sk-)[A-Za-z0-9_-]{12,}/g,'[redacted credential]').replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{12,}/gi,'[redacted credential]').replace(/\b(?:api[_-]?key|access[_-]?token|token|secret|password|authorization)\s*[:=]\s*[\"']?[^\s\"'<>]+/gi,'[redacted credential]').replace(/(^|[\s(\"'=])\/(?!\/)[^\s\n\"'<>),;]+/g,'$1[local file]').replace(/[A-Za-z]:\\(?:[^\s\n"'<>]+\\)*[^\s\n"'<>]*/g,'[local file]');
export function safeRemoteSettings(value){
 if(!object(value)||value.schema_version!==1||Object.keys(value).some(key=>!['schema_version','prompt','provider','model'].includes(key))||typeof value.prompt!=='string'||Buffer.byteLength(value.prompt)>12000||value.prompt.includes('\0'))fail(400,'invalid_remote_settings','Only bounded Agent instructions and model labels may be shared.');
 const result={schema_version:1,prompt:safeSettingsText(value.prompt)};
 for(const key of ['provider','model'])if(value[key]!==undefined){if(typeof value[key]!=='string'||Buffer.byteLength(value[key])>160||value[key].includes('\0'))fail(400,'invalid_remote_settings','Use a bounded model label.');result[key]=safeSettingsText(value[key]);}
 return result;
}

/** Last received safe configuration plus durable, session-bound Mac commands.
 * Queued edits do not become Agent Space revisions before Mac confirmation. */
export class RemoteAgentSettings{
 constructor({store,agents,hosts,now=()=>Date.now()}){
  Object.assign(this,{store,agents,hosts,now});
  store.db.exec(`CREATE TABLE IF NOT EXISTS remote_agent_settings_commands(
   id TEXT PRIMARY KEY,user_id TEXT NOT NULL,agent_id TEXT NOT NULL,session_hash TEXT NOT NULL,
   host_id TEXT NOT NULL,host_session_hash TEXT NOT NULL,installation_id TEXT NOT NULL,local_agent_id TEXT NOT NULL,
   expected_version INTEGER NOT NULL,changes TEXT NOT NULL,status TEXT NOT NULL,lease_id TEXT,result_hash TEXT,error TEXT,
   created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS remote_settings_owner ON remote_agent_settings_commands(user_id,agent_id,created_at);`);
 }
 stamp(){return new Date(this.now()).toISOString();}
 binding(user,id){
  const binding=this.store.db.prepare('SELECT * FROM remote_agent_contacts WHERE user_id=? AND id=?').get(user,id);
  if(!binding)fail(404,'not_found','Agent not found in this account.');
  // The installation is stable, while its authenticated transport may rotate.
  const host=this.store.db.prepare('SELECT * FROM collaboration_hosts WHERE user_id=? AND COALESCE(installation_id,id)=? ORDER BY revoked,last_seen_at DESC,rowid DESC LIMIT 1').get(user,binding.installation_id);
  const contact=host&&JSON.parse(host.agents).find(item=>item.id===binding.local_agent_id);
  if(!host||!contact)fail(404,'not_found','This Mac Agent configuration is unavailable.');
  return {binding,host,contact};
 }
 command(user,id){validateID(id);const row=this.store.db.prepare('SELECT * FROM remote_agent_settings_commands WHERE user_id=? AND id=?').get(user,id);if(!row)fail(404,'not_found','Settings update not found.');return row;}
 state(row,status,error){this.store.db.prepare('UPDATE remote_agent_settings_commands SET status=?,error=?,updated_at=? WHERE id=?').run(status,error||null,this.stamp(),row.id);}
 valid(row){
  this.hosts.session(row.user_id,row.session_hash);
  const {host,contact}=this.binding(row.user_id,row.agent_id);
  if(host.id!==row.host_id||host.session_hash!==row.host_session_hash||host.revoked||this.hosts.installation(row.user_id,host.id)!==row.installation_id)fail(409,'settings_host_mismatch','The Mac sign-in changed. Review the draft before submitting again.');
  this.hosts.session(row.user_id,row.host_session_hash);
  return {host,contact};
 }
 reconcile(user){
  for(const row of this.store.db.prepare("SELECT * FROM remote_agent_settings_commands WHERE user_id=? AND status IN ('queued','applying')").all(user)){
   try{
    const {contact}=this.valid(row);
    if(row.status==='queued'&&contact.revision!==row.expected_version)this.state(row,'conflict','This Agent has a newer configuration. Review your draft.');
    else if(row.status==='applying'&&this.now()-Date.parse(row.updated_at)>300000)this.state(row,'uncertain','The Mac update was not confirmed. Inspect its configuration before trying again.');
   }catch{this.state(row,row.status==='queued'?'failed':'uncertain','The authorizing sign-in or Mac binding changed. Review your draft.');}
  }
 }
 hasHostWork(user,host){
  this.reconcile(user);
  return !!this.store.db.prepare("SELECT 1 FROM remote_agent_settings_commands WHERE user_id=? AND installation_id=? AND status='applying'").get(user,this.hosts.installation(user,host));
 }
 read(user,id){
  const {host,contact}=this.binding(user,id);this.reconcile(user);
  const space=emptySpace();space.version=contact.revision;space.updated_at=new Date(host.last_seen_at).toISOString();space.profile={name:contact.name,tagline:'',role:'',pose:'idle'};space.prompt=contact.settings?.prompt||'';
  const latest=this.store.db.prepare('SELECT * FROM remote_agent_settings_commands WHERE user_id=? AND agent_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(user,id);
  const pending=latest?{id:latest.id,status:latest.status,expected_version:latest.expected_version,created_at:latest.created_at,updated_at:latest.updated_at,...(latest.error?{error:latest.error}:{})}:undefined;
  return {space,runtime:{configured:contact.ready!==false,provider:contact.settings?.provider||contact.kind||'mac',...(contact.settings?.model?{model:contact.settings.model}:{}),behavior_version:'mac-safe-settings-v1',skills_mode:'mac-managed',external_tools:false,scheduled_tasks:false,location:'mac',editable_fields:contact.settings?['profile.name','prompt']:[],last_seen_at:space.updated_at},...(pending?{pending_update:pending}:{})};
 }
 managed(user,id,revision){
  const current=this.workspace?.current(user,id);
  if(!current)return null;
  const snapshot=revision===undefined||revision===current.revision?current:this.workspace.snapshot(user,id,revision);
  const {space,runtime}=this.read(user,id);
  const identity=snapshot.files.find(file=>file.path==='IDENTITY.md');
  const prompt=snapshot.files.find(file=>file.path==='AGENTS.md');
  const {values}=identityFields(identity.content);
  return {space:{...space,version:snapshot.revision,updated_at:snapshot.updated_at,profile:{...space.profile,
   name:values.name||space.profile.name,role:values.role||'',tagline:values.style||''},prompt:prompt.content},
   runtime:{...runtime,editable_fields:['profile.name','prompt']},identity,prompt};
 }
 updateManaged(user,id,input,key){
  const current=this.managed(user,id);
  if(!current)return null;
  if(!Number.isSafeInteger(input.expected_version)||input.expected_version<1)fail(409,'version_conflict','Review the current Agent workspace before saving.');
  const starting=input.expected_version===current.space.version?current:this.managed(user,id,input.expected_version);
  const changes=this.changes(input,starting.space),files=[];
  if(changes.name!==undefined)files.push({op:'replace',path:'IDENTITY.md',base_hash:starting.identity.hash,
   content:identityText({...starting.space.profile,name:changes.name},starting.identity.content)});
  if(changes.instructions!==undefined)files.push({op:'replace',path:'AGENTS.md',base_hash:starting.prompt.hash,content:changes.instructions});
  if(files.length)this.workspace.commit(user,id,{expected_revision:input.expected_version,changes:files},key);
  else if(input.expected_version!==current.space.version)fail(409,'version_conflict','Review the current Agent workspace before saving.');
  const {space,runtime}=this.managed(user,id);
  return {space,runtime};
 }
 changes(input,current){
  if(!object(input)||Buffer.byteLength(JSON.stringify(input))>32000||Object.keys(input).some(key=>!['expected_version','schema_version','version','updated_at','profile','prompt','soul','memory','skills','links'].includes(key)))fail(400,'invalid_remote_settings','Use the supported Agent Space fields.');
  if(input.expected_version!==current.version)fail(409,'version_conflict','The Mac Agent has a newer configuration. Review your draft.');
  const profile=input.profile;
  if(!object(profile)||Object.keys(profile).some(key=>!['name','tagline','role','pose'].includes(key)))fail(400,'invalid_remote_settings','Use the supported profile fields.');
  if(typeof profile.name!=='string'||!profile.name.trim()||Buffer.byteLength(profile.name)>120||[...profile.name].length>80||profile.name.includes('\0'))fail(400,'invalid_remote_settings','Give this Agent a short name.');
  if(typeof input.prompt!=='string'||Buffer.byteLength(input.prompt)>12000||input.prompt.includes('\0'))fail(400,'invalid_remote_settings','Use bounded instructions.');
  for(const field of ['soul','memory','skills','links'])if(input[field]!==undefined&&JSON.stringify(input[field])!==JSON.stringify(current[field]))fail(400,'remote_settings_read_only','Memory, Skills and other Mac-managed fields are read-only here.');
  for(const field of ['tagline','role','pose'])if(profile[field]!==undefined&&profile[field]!==current.profile[field])fail(400,'remote_settings_read_only','Only the Agent name and instructions can be changed here.');
  const changes={};if(profile.name.trim()!==current.profile.name)changes.name=profile.name.trim();if(input.prompt!==current.prompt)changes.instructions=input.prompt;
  if(Object.values(changes).some(value=>safeSettingsText(value)!==value))fail(400,'invalid_remote_settings','Keep credentials, environment assignments and local paths on the Mac.');
  return changes;
 }
 update(user,session,id,input,key){
  this.binding(user,id);this.hosts.session(user,session);
  this.store.receipt(user,'remote-agent-settings:'+id,key,input,()=>{
   const current=this.read(user,id),{binding,host}=this.binding(user,id);
   if(!current.runtime.editable_fields.length)fail(409,'remote_settings_read_only','Update Tormie on this Mac before editing its settings remotely.');
   const changes=this.changes(input,current.space);if(!Object.keys(changes).length)return {id:null};
   if(this.store.db.prepare("SELECT 1 FROM remote_agent_settings_commands WHERE user_id=? AND agent_id=? AND status IN ('queued','applying')").get(user,id))fail(409,'settings_update_pending','Wait for the pending Mac update before submitting another draft.');
   const command=randomUUID(),stamp=this.stamp();
   this.store.db.prepare("INSERT INTO remote_agent_settings_commands(id,user_id,agent_id,session_hash,host_id,host_session_hash,installation_id,local_agent_id,expected_version,changes,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,'queued',?,?)").run(command,user,id,session,host.id,host.session_hash,binding.installation_id,binding.local_agent_id,input.expected_version,JSON.stringify(changes),stamp,stamp);
   return {id:command};
  });
  return this.read(user,id);
 }
 claim(user,session,hostID){
  const host=this.hosts.host(user,session,hostID);this.reconcile(user);
  if(this.hosts.hostView(host).status!=='online')fail(409,'host_offline','Refresh the Mac connection before receiving settings.');
  return this.store.transaction(()=>{
   if(this.hasHostWork(user,hostID)||this.hosts.hostWork(user,hostID)||this.hosts.remoteChat?.hasHostWork(user,hostID))return {command:null};
   for(const row of this.store.db.prepare("SELECT * FROM remote_agent_settings_commands WHERE user_id=? AND host_id=? AND status='queued' ORDER BY created_at,rowid").all(user,hostID)){
    const {contact}=this.valid(row);if(contact.busy)continue;
    const lease=randomUUID();this.store.db.prepare("UPDATE remote_agent_settings_commands SET status='applying',lease_id=?,updated_at=? WHERE id=? AND status='queued'").run(lease,this.stamp(),row.id);
    return {command:{id:row.id,host_id:row.host_id,installation_id:row.installation_id,local_agent_id:row.local_agent_id,expected_version:row.expected_version,lease_id:lease,changes:JSON.parse(row.changes)}};
   }
   return {command:null};
  });
 }
 complete(user,session,hostID,id,payload){
  const host=this.hosts.host(user,session,hostID),row=this.command(user,id);
  if(hostID!==row.host_id||host.session_hash!==row.host_session_hash)fail(409,'settings_host_mismatch','This settings update belongs to another Mac sign-in.');
  if(!object(payload)||payload.lease_id!==row.lease_id||!row.lease_id)fail(409,'settings_lease_mismatch','This update belongs to another settings lease.');
  if(Object.keys(payload).some(key=>!['lease_id','status','revision','name','settings'].includes(key))||!['applied','conflict','failed','uncertain'].includes(payload.status))fail(400,'invalid_remote_settings','Return a bounded confirmed settings outcome.');
  const hash=digest(payload);if(row.result_hash){if(hash!==row.result_hash)fail(409,'settings_outcome_conflict','A different outcome was already confirmed.');return this.read(user,row.agent_id);}
  this.valid(row);this.reconcile(user);if(this.command(user,id).status!=='applying')fail(409,'settings_update_closed','This settings update no longer accepts a result.');
  return this.store.transaction(()=>{
   let status=payload.status;
   if(payload.status==='applied'){
    if(payload.revision!==row.expected_version+1)fail(409,'settings_revision_conflict','Confirm the exact next Agent revision.');
    const contacts=JSON.parse(host.agents),contact=contacts.find(item=>item.id===row.local_agent_id),settings=safeRemoteSettings(payload.settings),changes=JSON.parse(row.changes);
    if(!contact||typeof payload.name!=='string'||Buffer.byteLength(payload.name)>120||safeSettingsText(payload.name)!==payload.name)fail(409,'settings_revision_conflict','The returned configuration differs from the requested update.');
    if(contact.revision>payload.revision)status='conflict';
    else{
     if(payload.name!==(changes.name??contact.name)||settings.prompt!==(changes.instructions??contact.settings?.prompt)||settings.provider!==contact.settings?.provider||settings.model!==contact.settings?.model)fail(409,'settings_revision_conflict','The returned configuration differs from the requested update.');
     contact.name=payload.name;contact.settings=settings;contact.revision=payload.revision;
     this.store.db.prepare('UPDATE collaboration_hosts SET agents=? WHERE id=? AND user_id=?').run(JSON.stringify(contacts),hostID,user);
     this.store.db.prepare('UPDATE remote_agent_contacts SET name=? WHERE user_id=? AND id=?').run(contact.name,user,row.agent_id);
    }
   }
   const error=status==='applied'?null:status==='conflict'?'The Mac configuration changed. Review your draft.':status==='uncertain'?'The Mac could not confirm the update. Inspect its configuration.':'The Mac could not apply this update.';
   this.store.db.prepare('UPDATE remote_agent_settings_commands SET status=?,result_hash=?,error=?,updated_at=? WHERE id=?').run(status,hash,error,this.stamp(),id);
   return this.read(user,row.agent_id);
  });
 }
}
