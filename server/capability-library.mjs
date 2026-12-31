import {accountCatalog} from './history-reads.mjs';
import {CapabilityMigrations} from './capability-migrations.mjs';
import {referenceURL} from './reference-links.mjs';
import {fail,sha} from './store.mjs';
import {SkillLibrary} from './skill-library.mjs';
import {canonicalJSON,toolIdentity,usableTool,presetConfirmation} from './connection-catalog.mjs';
import {cardToolDefinitions} from './card-tools.mjs';
import {conversationDefinitions} from './conversation-tools.mjs';
const empty=()=>({connections:[],skills:[],links:[]});
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const hash=d=>sha(JSON.stringify(d.inputSchema));
function noteChoice(setup) {
 const binding=setup.connections.find(c=>c.id==='tormie-cards');
 return binding?.tools.length?canonicalJSON({tools:[...new Set(binding.tools)].sort(),scope:binding.scope??'selected',allowCollectionSave:binding.allowCollectionSave===true}):null;
}
// First-party search schema updates change documentation only. Accepted
// arguments and source authority remain identical to each reviewed schema.
const previousNoteSearchSchemas = new Set([
 '24ed892cfff10d603d974f283403b9728f9a1a97540776cf43293c4511ce274c',
 'fc801dff095d50eaadd21f6d0d53d1e3ff090c92dabe8affee5898e61f30d1b5',
 '184574ac27b064d93ba871daac43a33266d7b12e62cc601556461f524ddcd5dc',
 '941cf48ce1f1e81e49424594e787e677265972eb4a123c05498dafa66fbf25a4',
 '14b81a053c4622c4ceca1152a89fb759f1b66a6c6ebba250491dac0b9193af3c',
 'c31fe3bf2135a0a00ac28e3bfe678c9d9964b005f5aea8fd2f2ef934b1c7b907',
]);
const currentNoteSearchSchema = hash(cardToolDefinitions.find(tool => tool.name === 'tormie_notes_search'));
function refreshNoteSearchSchema(setup) {
 const card = setup.connections.find(connection => connection.id === 'tormie-cards');
 if(card?.schemaHashes?.tormie_notes_search && previousNoteSearchSchemas.has(card.schemaHashes.tormie_notes_search))
  card.schemaHashes.tormie_notes_search = currentNoteSearchSchema;
 return setup;
}
const previousConversationSearchSchemas = new Set(['5842a7f01a744bb1038e48efcb0b6e4e5d3f9bca6e1f2ed3b41dd00a607b5e96']);
const currentConversationSearchSchema = hash(conversationDefinitions.find(tool => tool.name === 'tormie_conversations_search'));
function refreshConversationSearchSchema(setup) {
 const history = setup.connections.find(connection => connection.id === 'account-conversations');
 if(history?.schemaHashes?.tormie_conversations_search && previousConversationSearchSchemas.has(history.schemaHashes.tormie_conversations_search))
  history.schemaHashes.tormie_conversations_search = currentConversationSearchSchema;
 return setup;
}
const refreshSchemas = setup => refreshConversationSearchSchema(refreshNoteSearchSchema(setup));
const builtin=(id,name,kind,definitions)=>({id,name,kind,location:'account',generation:1,status:'connected',tools:definitions.map(d=>({...d,schemaHash:hash(d),requiresConfirmation:d.name==='tormie_collection_save'}))});
/** Portable configuration projects into existing enforcement tables in the same transaction. */
export class CapabilityLibrary {
 constructor({store,agents,connections,cardTools,conversationTools,skills}){Object.assign(this,{store,db:store.db,agents,connections,cardTools,conversationTools});this.skills=skills||new SkillLibrary(store);this.db.exec(`CREATE TABLE IF NOT EXISTS workspace_capability_setup(user_id TEXT PRIMARY KEY REFERENCES users(id),revision INTEGER NOT NULL,setup TEXT NOT NULL); CREATE TABLE IF NOT EXISTS capability_reference_links(user_id TEXT NOT NULL REFERENCES users(id),id TEXT NOT NULL,label TEXT NOT NULL,url TEXT NOT NULL,PRIMARY KEY(user_id,id)); CREATE TABLE IF NOT EXISTS agent_capability_selection(user_id TEXT NOT NULL REFERENCES users(id),agent_id TEXT NOT NULL,revision INTEGER NOT NULL,mode TEXT NOT NULL,setup TEXT NOT NULL,PRIMARY KEY(user_id,agent_id));`);this.migrations=new CapabilityMigrations({store,agents,skills:this.skills});cardTools.capabilities=this;conversationTools.capabilities=this;connections?.setCapabilityLibrary?.(this);}
 catalog(user){
  const account=accountCatalog(this.store,user,()=>this.accountConnections(user));
  return [...account,...(this.hostCatalogs?.(user)||[])];
 }
 accountConnections(user){const connections=[builtin('tormie-cards','Tormie notes','cards',cardToolDefinitions),builtin('account-conversations','Account conversations','conversations',conversationDefinitions)];for(const row of this.db.prepare('SELECT id,name,preset_id,generation,status,auth_type,error,tools,account_library,url FROM agent_connections WHERE user_id=? ORDER BY id').all(user))connections.push({id:row.id,name:row.name,kind:row.preset_id==='gmail'?'gmail':'mcp',location:'account',generation:row.generation,status:row.status,auth_type:row.auth_type,...(row.error?{error:String(row.error).slice(0,500)}:{}),tools:JSON.parse(row.tools).filter(t=>usableTool(t,row)).map(t=>({...t,schemaHash:toolIdentity(row,t).schema_hash,requiresConfirmation:presetConfirmation(row,t)}))});return connections;}
 library(user){this.remoteContacts?.(user);return {migration:this.migrations.inventory(user),connections:this.catalog(user),skills:this.skills.list(user),links:this.db.prepare('SELECT id,label,url FROM capability_reference_links WHERE user_id=? ORDER BY rowid').all(user),agents:[...this.agents.list(user).map(a=>({id:a.id,name:a.name,location:'account',mode:a.id==='tormie'?this.rawAgent(user,a.id).mode:this.db.prepare('SELECT mode FROM agent_capability_selection WHERE user_id=? AND agent_id=?').get(user,a.id)?.mode??'custom'})),...this.db.prepare('SELECT id,name,installation_id,local_agent_id FROM remote_agent_contacts WHERE user_id=?').all(user).map(a=>({...a,location:'mac',mode:this.db.prepare('SELECT mode FROM agent_capability_selection WHERE user_id=? AND agent_id=?').get(user,a.id)?.mode??'custom'}))]};}
 getWorkspace(user){const row=this.db.prepare('SELECT * FROM workspace_capability_setup WHERE user_id=?').get(user);return row?{revision:row.revision,setup:this.publicSetup(JSON.parse(row.setup))}:{revision:0,setup:empty()};}
 publicSetup(setup){return refreshSchemas(structuredClone(setup));}
 normalize(user,setup,{allowLegacySchemas=false}={}){if(!object(setup)||!Array.isArray(setup.connections)||setup.connections.length>64||!Array.isArray(setup.skills)||setup.skills.length>40||!Array.isArray(setup.links)||setup.links.length>40)fail(400,'invalid_capability_setup','Choose bounded connections, Skills and reference links.');const catalog=this.catalog(user),seen=new Set();const connections=setup.connections.map(c=>{const found=catalog.find(d=>d.id===c?.id);if(!found||seen.has(c.id))fail(400,'invalid_capability_setup','Select an owned connection once.');seen.add(c.id);if(!Array.isArray(c.tools)||c.tools.length>Math.max(100,found.tools.length)||c.tools.some(n=>!found.tools.some(t=>t.name===n))||!Array.isArray(c.autoApprovedTools??[])||(c.autoApprovedTools??[]).some(n=>!c.tools.includes(n))||c.scope!==undefined&&!['library','selected'].includes(c.scope)||c.allowCollectionSave!==undefined&&typeof c.allowCollectionSave!=='boolean')fail(400,'invalid_capability_setup','Select exact available tools and automatic-call choices.');const tools=[...new Set(c.tools)];if(tools.length&&!allowLegacySchemas&&!object(c.schemaHashes))fail(400,'invalid_capability_setup','Review exact tool schema hashes before saving access.');if(c.schemaHashes!==undefined&&(!object(c.schemaHashes)||Object.keys(c.schemaHashes).some(n=>!tools.includes(n))||tools.some(n=>c.schemaHashes[n]!==found.tools.find(t=>t.name===n).schemaHash)))fail(409,'connection_tool_changed','A reviewed tool schema changed. Reload the catalog before saving.');const host=found.location==='host';if(c.allowHostLocal!==undefined&&typeof c.allowHostLocal!=='boolean'||!host&&c.allowHostLocal===true)fail(400,'invalid_capability_setup','Only a host connection can receive explicit host-local permission.');if(host&&(tools.length||c.allowHostLocal===true)&&(c.catalogHash!==found.catalogHash||c.hostCatalogHash!==found.hostCatalogHash||c.hostCatalogRevision!==(found.hostCatalogRevision??found.generation)))fail(409,'host_catalog_changed','The reviewed host catalog changed. Review its exact hash and revision before saving.');return {id:c.id,tools,...(host?{allowHostLocal:c.allowHostLocal===true,catalogHash:found.catalogHash,hostCatalogHash:found.hostCatalogHash,hostCatalogRevision:found.hostCatalogRevision??found.generation}:{}),autoApprovedTools:[...new Set(host?[]:c.id==='tormie-cards'?tools.filter(n=>n!=='tormie_collection_save'):c.autoApprovedTools??[])].filter(n=>!found.tools.find(t=>t.name===n)?.requiresConfirmation),...(c.id==='tormie-cards'?{scope:c.scope??'selected',allowCollectionSave:c.allowCollectionSave===true}:{}),schemaHashes:Object.fromEntries(tools.map(n=>[n,found.tools.find(t=>t.name===n).schemaHash]))};});const skillSeen=new Set();const skills=setup.skills.map(s=>{if(!object(s)||!Number.isSafeInteger(s.version)||s.version<1||skillSeen.has(s.id))fail(400,'invalid_capability_setup','Select an exact Skill version once.');skillSeen.add(s.id);this.skills.get(user,s.id,s.version);return {id:s.id,version:s.version};});const linkSeen=new Set();const links=setup.links.map(l=>{let url;try{url=referenceURL(l?.url);}catch{}if(!object(l)||typeof l.id!=='string'||l.id.length>120||!l.id||linkSeen.has(l.id)||typeof l.label!=='string'||l.label.length>240||!url)fail(400,'invalid_reference_link','Use a labeled HTTPS reference without credentials.');linkSeen.add(l.id);return {id:l.id,label:l.label,url};});return {connections,skills,links};}
 legacySetup(user,agent){const setup=empty(),cards=this.cardTools.snapshot(user,agent),history=this.conversationTools.snapshot(user,agent);if(cards.enabled)setup.connections.push({id:'tormie-cards',tools:cards.tools,autoApprovedTools:cards.tools.filter(n=>n!=='tormie_collection_save'),scope:cards.scope.kind,allowCollectionSave:cards.allow_collection_save});if(history.enabled)setup.connections.push({id:'account-conversations',tools:history.tools,autoApprovedTools:history.auto_approved_tools});for(const row of this.db.prepare('SELECT c.*,g.tools grant_tools,g.auto_approved_tools grant_auto,g.legacy_full FROM agent_connections c JOIN connection_grants g ON c.id=g.connection_id WHERE c.user_id=? AND g.user_id=? AND g.agent_id=? AND g.enabled=1').all(user,user,agent))setup.connections.push({id:row.id,tools:row.account_library===0&&row.agent_id===agent&&row.legacy_full?JSON.parse(row.tools).filter(t=>usableTool(t,row)).map(t=>t.name):JSON.parse(row.grant_tools).map(t=>typeof t==='string'?t:t.name),autoApprovedTools:JSON.parse(row.grant_auto),schemaHashes:Object.fromEntries(JSON.parse(row.grant_tools).filter(t=>object(t)&&usableTool(t,row)).map(t=>[t.name,toolIdentity(row,t).schema_hash]))});const catalog=this.catalog(user);for(const binding of setup.connections){const connection=catalog.find(c=>c.id===binding.id);binding.schemaHashes=Object.fromEntries(binding.tools.flatMap(name=>{const schemaHash=binding.schemaHashes?.[name]??connection?.tools.find(t=>t.name===name)?.schemaHash;return schemaHash?[[name,schemaHash]]:[];}));}return setup;}
 hasSelection(user,agent){return !!this.db.prepare('SELECT 1 FROM agent_capability_selection WHERE user_id=? AND agent_id=?').get(user,agent);}
 isConversationOnly(user,agent){return this.db.prepare('SELECT mode FROM agent_capability_selection WHERE user_id=? AND agent_id=?').get(user,agent)?.mode==='none';}
 rawAgent(user,agent){
  this.agents.resolve(user,agent);
  const row=this.db.prepare('SELECT * FROM agent_capability_selection WHERE user_id=? AND agent_id=?').get(user,agent);
  if(!row)return {revision:0,mode:'custom',setup:this.legacySetup(user,agent)};
  const source=row.mode==='workspace'
   ? this.db.prepare('SELECT setup FROM workspace_capability_setup WHERE user_id=?').get(user)
   : row;
  const setup=source?refreshSchemas(JSON.parse(source.setup)):empty();
  if(agent!=='tormie'||!this.cardTools.policyState(user,agent).usesBuiltInDefault)return {...row,setup};
  const defaults=this.legacySetup(user,agent).connections.find(c=>c.id==='tormie-cards');
  setup.connections=setup.connections.filter(c=>c.id!=='tormie-cards');
  setup.connections.push(defaults);
  return {...row,revision:row.revision+1,setup};
 }
 getAgent(user,agent){const state=this.rawAgent(user,agent);return {revision:state.revision,mode:state.mode,setup:this.publicSetup(state.setup),manifest:this.resolve(user,agent)};}
 saveWorkspace(user,input,key){
  const work=()=>{
   const before=this.getWorkspace(user);
   if(!Number.isSafeInteger(input.expected_revision)||before.revision!==input.expected_revision)fail(409,'setup_revision_conflict','Workspace setup changed. Reload before applying.');
   const setup=this.normalize(user,input.setup);this.saveLinks(user,setup.links);
   this.db.prepare('INSERT INTO workspace_capability_setup VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,setup=excluded.setup').run(user,before.revision+1,JSON.stringify(setup));
   for(const a of this.db.prepare("SELECT agent_id FROM agent_capability_selection WHERE user_id=? AND mode='workspace'").all(user)){
    const previous=this.rawAgent(user,a.agent_id);
    const keepNotesDefault=this.cardTools.policyState(user,a.agent_id).usesBuiltInDefault &&
      noteChoice(before.setup)===noteChoice(setup);
    this.project(user,a.agent_id,setup,{keepNotesDefault});
    this.db.prepare('UPDATE agent_capability_selection SET revision=? WHERE user_id=? AND agent_id=?')
      .run(previous.revision+(keepNotesDefault?0:1),user,a.agent_id);
   }
   return this.getWorkspace(user);
  };
  return key?this.store.receipt(user,'capabilities:workspace',key,input,work):this.store.transaction(work);
 }
 saveAgent(user,agent,input,key){
  this.agents.resolve(user,agent);
  const work=()=>{
   if(!['workspace','custom','none'].includes(input.mode))fail(400,'invalid_capability_mode','Choose workspace, custom or conversation only.');
   const previous=this.rawAgent(user,agent);
   if(!Number.isSafeInteger(input.expected_revision)||previous.revision!==input.expected_revision)fail(409,'capability_revision_conflict','Agent access changed. Reload before applying.');
   let setup=empty();
   if(input.mode==='workspace'){
    const shared=this.db.prepare('SELECT revision,setup FROM workspace_capability_setup WHERE user_id=?').get(user);
    if(!Number.isSafeInteger(input.expected_workspace_revision)||input.expected_workspace_revision!==(shared?.revision??0))fail(409,'setup_revision_conflict','Workspace defaults changed after review. Review the current defaults before applying.');
    setup=shared?JSON.parse(shared.setup):empty();
   }else if(input.mode==='custom')setup=this.normalize(user,input.setup);
   const keepNotesDefault=agent==='tormie'&&this.cardTools.policyState(user,agent).usesBuiltInDefault && (
    input.mode==='workspace'&&(previous.mode==='workspace'||noteChoice(setup)===null) ||
    input.mode==='custom'&&noteChoice(previous.setup)===noteChoice(setup)
   );
   this.saveLinks(user,setup.links);this.project(user,agent,setup,{keepNotesDefault});
   this.db.prepare('INSERT INTO agent_capability_selection VALUES(?,?,?,?,?) ON CONFLICT(user_id,agent_id) DO UPDATE SET revision=excluded.revision,mode=excluded.mode,setup=excluded.setup').run(user,agent,previous.revision+(keepNotesDefault?0:1),input.mode,JSON.stringify(setup));
   return JSON.parse(JSON.stringify(this.getAgent(user,agent)));
  };
  return key?this.store.receipt(user,'capabilities:agent:'+agent,key,input,work):this.store.transaction(work);
 }
 saveLinks(user,links){for(const l of links)this.db.prepare('INSERT INTO capability_reference_links VALUES(?,?,?,?) ON CONFLICT(user_id,id) DO UPDATE SET label=excluded.label,url=excluded.url').run(user,l.id,l.label,l.url);}
 project(user,agent,setup,{keepNotesDefault=false}={}){const cards=setup.connections.find(c=>c.id==='tormie-cards'),history=setup.connections.find(c=>c.id==='account-conversations');const prior=this.cardTools.snapshot(user,agent);const policy={enabled:!!cards?.tools.length,tools:cards?.tools??[],scope:cards?.scope==='library'?{kind:'library'}:prior.scope.kind==='selected'?prior.scope:{kind:'selected',refs:[]},allow_collection_save:cards?.allowCollectionSave===true};if(!keepNotesDefault)this.cardTools.persistPolicy(user,agent,prior.generation+1,policy);const oldHistory=this.conversationTools.snapshot(user,agent);this.db.prepare('INSERT INTO agent_conversation_tool_policies VALUES(?,?,?,?) ON CONFLICT(user_id,agent_id) DO UPDATE SET generation=excluded.generation,policy=excluded.policy').run(user,agent,oldHistory.generation+1,JSON.stringify({enabled:!!history?.tools.length,tools:history?.tools??[],auto_approved_tools:history?.autoApprovedTools??[]}));this.db.prepare('UPDATE connection_grants SET enabled=0,revision=revision+1 WHERE user_id=? AND agent_id=?').run(user,agent);for(const c of setup.connections.filter(c=>!['tormie-cards','account-conversations'].includes(c.id)&&!c.id.startsWith('host-local:')))this.db.prepare('INSERT INTO connection_grants(connection_id,user_id,agent_id,enabled,tools,auto_approved_tools,revision,legacy_full) VALUES(?,?,?,?,?,?,1,0) ON CONFLICT(connection_id,agent_id) DO UPDATE SET enabled=excluded.enabled,tools=excluded.tools,auto_approved_tools=excluded.auto_approved_tools,revision=connection_grants.revision+1,legacy_full=0').run(c.id,user,agent,c.tools.length?1:0,JSON.stringify(c.tools),JSON.stringify(c.autoApprovedTools));}
 legacyOverride(user,agent,connectionId,previous=this.rawAgent(user,agent)){
  if(typeof connectionId!=='string'||!connectionId)fail(500,'legacy_binding_required','The legacy policy writer must identify its exact edited connection.');
  const setup=structuredClone(previous.setup);
  const edited=this.legacySetup(user,agent).connections.find(c=>c.id===connectionId);
  // Legacy writers already validate this exact binding. Never refresh another
  // reviewed tuple from name-only enforcement rows or today's discovery.
  const replacement=edited?this.normalize(user,{connections:[edited],skills:[],links:[]},{allowLegacySchemas:true}).connections[0]:null;
  const index=setup.connections.findIndex(c=>c.id===connectionId);
  if(index>=0){if(replacement)setup.connections[index]=replacement;else setup.connections.splice(index,1);}
  else if(replacement)setup.connections.push(replacement);
  const nextRevision=previous.revision+(this.cardTools.policyState(user,agent).usesBuiltInDefault?0:1);
  this.db.prepare('INSERT INTO agent_capability_selection VALUES(?,?,?,?,?) ON CONFLICT(user_id,agent_id) DO UPDATE SET revision=excluded.revision,mode=excluded.mode,setup=excluded.setup').run(user,agent,nextRevision,'custom',JSON.stringify(setup));
 }
 resolve(user,agent){const state=this.rawAgent(user,agent),catalog=this.catalog(user),unavailable=[];const connections=state.setup.connections.map(c=>{const item=catalog.find(d=>d.id===c.id);if(!item){unavailable.push({id:c.id,reason:'connection_missing'});return null;}const tools=item.tools.filter(t=>c.tools.includes(t.name)&&(!c.schemaHashes||c.schemaHashes[t.name]===t.schemaHash));for(const name of c.tools)if(item.location!=='host'&&!tools.some(t=>t.name===name))unavailable.push({id:c.id,tool:name,reason:'tool_schema_changed'});if(item.location==='host'){
 const contact=this.db.prepare('SELECT installation_id,host_id FROM remote_agent_contacts WHERE user_id=? AND id=?').get(user,agent);
 let reason=null;
 if(!contact||contact.installation_id!==item.installation_id)reason='requires_mac';
 else if(c.allowHostLocal!==true)reason='host_local_not_allowed';
 else if(c.catalogHash!==item.catalogHash||c.hostCatalogHash!==item.hostCatalogHash||c.hostCatalogRevision!==(item.hostCatalogRevision??item.generation)||tools.length!==c.tools.length)reason='host_catalog_changed';
 else if(item.hostStatus!=='online')reason='host_offline';
 else if(item.catalogStatus!=='connected')reason='host_connection_unavailable';
 else if(contact.host_id!==item.host_id)reason='host_binding_changed';
 const ready=reason===null;
 if(reason)unavailable.push({id:c.id,reason,hostStatus:item.hostStatus});
 const selectedTools=c.tools.map(name=>({name,schemaHash:c.schemaHashes?.[name],requiresConfirmation:true,metadataOnly:!ready}));
 return {...item,status:ready?'connected':'unavailable',metadataOnly:!ready,executionReady:ready,allowHostLocal:c.allowHostLocal===true,unavailableReason:reason,selectedTools,tools:ready?tools.map(tool=>({...tool,requiresConfirmation:true,metadataOnly:false})):[],autoApprovedTools:[],allowCollectionSave:false};
}let grantRevision,generation=item.generation;if(c.id==='tormie-cards')generation=this.cardTools.snapshot(user,agent).generation;else if(c.id==='account-conversations')generation=this.conversationTools.snapshot(user,agent).generation;else grantRevision=this.db.prepare('SELECT revision FROM connection_grants WHERE user_id=? AND agent_id=? AND connection_id=?').get(user,agent,c.id)?.revision;if(item.status!=='connected')unavailable.push({id:c.id,reason:item.status});return {...item,tools,autoApprovedTools:c.autoApprovedTools,generation,scope:c.scope,allowCollectionSave:c.allowCollectionSave,...(grantRevision===undefined?{}:{grantRevision})};}).filter(Boolean);const skills=state.setup.skills.map(s=>{const skill=this.skills.get(user,s.id,s.version),missing=[];for(const req of skill.requires){const referenced=typeof req==='string'?[...connections].sort((a,b)=>b.id.length-a.id.length).find(c=>req===c.id||req.startsWith(c.id+':')):null;const connectionId=typeof req==='string'?(referenced?.id??req.split(':')[0]):req.connectionId??req.connection_id;const tool=typeof req==='string'?(referenced?req.slice(referenced.id.length+1):req.split(':').slice(1).join(':')):req.tool??req.toolName??req.name;const c=connections.find(c=>c.id===connectionId&&c.status==='connected');if(!c?.tools.length||tool&&!c.tools.some(t=>t.name===tool)||typeof req==='object'&&Array.isArray(req.tools)&&req.tools.some(name=>!c?.tools.some(t=>t.name===name)))missing.push(req);}for(const match of skill.instructions.matchAll(/(?:resources|references|scripts|assets)\/[A-Za-z0-9_.\/-]+/g)){if(!skill.resources.some(r=>r.path===match[0].replace(/[.,;]+$/,'')))missing.push({resource:match[0],reason:'resource_missing'});if(match[0].startsWith('scripts/'))missing.push({resource:match[0],reason:'runner_unavailable'});}if(missing.length)unavailable.push({id:skill.id,reason:'skill_dependencies_missing',missing});return {...skill,ready:missing.length===0,missing};});return {user_id:user,agent_id:agent,revision:state.revision,setup_revision:this.getWorkspace(user).revision,mode:state.mode,connections,skills,links:state.setup.links,unavailable};}
 allowsTool(user,agent,id,name,schemaHash){const c=this.resolve(user,agent).connections.find(c=>c.id===id&&c.status==='connected');return !!c?.tools.some(t=>t.name===name&&(!schemaHash||t.schemaHash===schemaHash));}
 assertCurrent(user,agent,manifest){const live=this.resolve(user,agent);if(!manifest||manifest.user_id!==user||manifest.agent_id!==agent||manifest.revision!==live.revision||manifest.mode==='workspace'&&manifest.setup_revision!==live.setup_revision)fail(409,'capability_permission_changed','The selected capability setup changed. Start a new invocation.');const authority=m=>({connections:m.connections?.map(c=>({id:c.id,generation:c.generation,grantRevision:c.grantRevision,tools:c.tools?.map(t=>({name:t.name,schemaHash:t.schemaHash})),scope:c.scope,allowCollectionSave:c.allowCollectionSave,autoApprovedTools:c.autoApprovedTools,status:c.status,allowHostLocal:c.allowHostLocal,metadataOnly:c.metadataOnly,executionReady:c.executionReady,installation_id:c.installation_id,host_id:c.host_id,catalogHash:c.catalogHash,hostCatalogHash:c.hostCatalogHash,hostCatalogRevision:c.hostCatalogRevision})),skills:m.skills?.map(s=>({id:s.id,version:s.version,hash:s.hash,ready:s.ready})),links:m.links??[]});if(canonicalJSON(authority(manifest))!==canonicalJSON(authority(live)))fail(409,'capability_permission_changed','The current tool or Skill authority changed. Start a new invocation.');return live;}
 assertHostTool(user,agent,manifest,connectionId,name,{host_id}={}){
  const live=this.assertCurrent(user,agent,manifest),connection=live.connections.find(c=>c.id===connectionId),tool=connection?.tools.find(t=>t.name===name);
  const contact=this.db.prepare('SELECT installation_id,host_id FROM remote_agent_contacts WHERE user_id=? AND id=?').get(user,agent);
  if(!contact||!connection||connection.location!=='host'||connection.allowHostLocal!==true||connection.status!=='connected'||connection.executionReady!==true||connection.metadataOnly!==false||!tool||contact.installation_id!==connection.installation_id||contact.host_id!==connection.host_id||host_id!==undefined&&host_id!==connection.host_id)fail(403,'host_tool_denied','This exact host tool is not ready for the selected canonical Mac Agent and live host binding.');
  return {connection,tool};
 }
 readSkill(user,agent,args,{manifest}={}){const live=manifest?this.assertCurrent(user,agent,manifest):this.resolve(user,agent);const allowed=s=>s.id===args.id&&s.version===args.version&&s.hash===args.hash&&s.ready!==false;if(!live.skills.some(allowed)||manifest&&!manifest.skills.some(allowed))fail(403,'skill_not_selected','This invocation may read only ready selected Skill versions.');return this.skills.read(user,args);}
}
