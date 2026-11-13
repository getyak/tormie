import { randomUUID, createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, realpathSync, lstatSync } from 'node:fs';
import { join, basename, dirname, resolve, relative, isAbsolute } from 'node:path';

const fail = (message,status=400) => { throw Object.assign(new Error(message),{status}); };
const stamp = () => new Date().toISOString();
const hash = value => createHash('sha256').update(value).digest('hex');
const text = (value,label,max,optional=false) => {
 if(typeof value!=='string'||value.length>max||(!optional&&!value.trim())) fail(label+' is required and must be shorter than '+max+' characters.');
 return value.trim();
};
const unique = (values,max,label) => {if(!Array.isArray(values)||values.length>max||new Set(values).size!==values.length||values.some(x=>typeof x!=='string'||x.length>160))fail('Choose valid '+label+'.');return [...values];};
const fileTools=['read','write','edit'].map(name=>({name,description:({read:'Read files in the selected workspace',write:'Create files in the selected workspace',edit:'Edit files in the selected workspace'})[name],inputSchema:{type:'object'},schemaHash:hash('workspace-files:'+name+':1')}));
const quietInstructions='Help turn an intention into a useful next step. Keep plans easy to begin, preserve the person’s stated constraints, and leave room to change their mind. Use files only when they help. Mention a result file only after it was actually created. Do not change the original record.';
function skillVersion(skill,version) {return skill?.versions.find(item=>item.version===version);}
function findSkill(store,id) {return store.data.capabilityLibrary.skills.find(x=>x.id===id)||fail('This Skill was not found.',404);}
export function findConnection(store,id) {return store.data.capabilityLibrary.connections.find(x=>x.id===id)||fail('This connection was not found.',404);}
function parseSkill(source,fallback) {
 const header=/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source);
 const read=key=>header?.[1].match(new RegExp('^'+key+':\\s*(.+)$','m'))?.[1]?.replace(/^['"]|['"]$/g,'');
 return {name:read('name')||fallback,description:read('description')||'Imported instructions. Referenced scripts and resources are not installed.',instructions:source.slice(header?.[0].length||0).trim()};
}
export function initializeCapabilities(store) {
 const data=store.data;
 data.capabilityLibrary ||= {format:1,skills:[{id:'quiet-planning',kind:'instruction',versions:[{version:1,name:'Quiet planning',description:'Turn a thought into a gentle, practical next step.',instructions:quietInstructions,requires:[],updatedAt:stamp()}]}],connections:[]};
 if(!data.capabilityLibrary.connections.some(x=>x.id==='workspace-files'))data.capabilityLibrary.connections.unshift({id:'workspace-files',name:'Workspace files',kind:'workspace',location:'local',authType:'none',status:'connected',generation:1,tools:fileTools,checkedAt:stamp()});
 for(const agent of data.agents) {
  if(agent.capabilities)continue;
  const skills=[];
  for(const path of [...new Set(agent.skillPaths||[])]) {
   const id='import-'+hash(path).slice(0,24);let item=data.capabilityLibrary.skills.find(x=>x.id===id);
   if(!item) {
    let version;
    try {const info=lstatSync(path);if(!info.isFile()||info.size>256*1024)throw new Error();version={version:1,...parseSkill(readFileSync(path,'utf8'),basename(dirname(path))),requires:[],updatedAt:stamp()};}
    catch {version={version:1,name:basename(dirname(path))||'Imported Skill',description:'The selected Skill file is unavailable.',instructions:'',requires:[],updatedAt:stamp(),unavailable:true};}
    item={id,kind:'local_file',versions:[version]};data.capabilityLibrary.skills.push(item);
   }
   skills.push({id,version:item.versions.at(-1).version,enabled:true});
  }
  agent.capabilities={skills,connections:[{id:'workspace-files',tools:(agent.tools||[]).filter(x=>['read','write','edit'].includes(x)),autoApprovedTools:[]}]};
 }
 return data.capabilityLibrary;
}
function skillInput(store,input) {
 const requires=unique(input.requires||[],12,'Skill dependencies');for(const id of requires)findConnection(store,id);
 return {name:text(input.name,'Skill name',80),description:text(input.description||'','Description',500,true),instructions:text(input.instructions,'Skill instructions',12000),requires,updatedAt:stamp()};
}
export function createSkill(store,input) {
 initializeCapabilities(store);if(store.data.capabilityLibrary.skills.length>=48)fail('Keep at most 48 Skills in this library.');
 const skill={id:randomUUID(),kind:'instruction',versions:[{version:1,...skillInput(store,input)}]};store.data.capabilityLibrary.skills.push(skill);
 return {...skill.versions[0],id:skill.id,kind:skill.kind};
}
export function updateSkill(store,id,input) {
 const skill=findSkill(store,id),last=skill.versions.at(-1);
 if(input.expectedVersion!==last.version)fail('This Skill changed. Reopen it before saving a new version.',409);
 if(skill.versions.length>=64)fail('This Skill has reached its version limit. Create a new Skill.');
 const next={version:last.version+1,...skillInput(store,input)};skill.versions.push(next);return {...next,id:skill.id,kind:skill.kind};
}
export function importSkill(store,path) {
 if(typeof path!=='string'||!isAbsolute(path)||basename(path)!=='SKILL.md')fail('Choose a SKILL.md file on this Mac.');
 let source;try {const target=realpathSync(path),info=lstatSync(target);if(!info.isFile()||info.size>24000)fail('Choose a Skill smaller than 24 KB.');source=readFileSync(target,'utf8');}catch(error){if(error.status)throw error;fail('This Skill file could not be read.');}
 return createSkill(store,{...parseSkill(source,basename(dirname(path))),requires:[]});
}
export function createConnection(store,input) {
 initializeCapabilities(store);if(store.data.capabilityLibrary.connections.filter(item=>item.status!=='disconnected').length>=16)fail('Keep at most 16 service connections.');
 if(!['none','bearer'].includes(input.authType)||!['local','remote'].includes(input.location))fail('Choose a supported connection and sign-in type.');
 const name=text(input.name,'Connection name',80),url=text(input.url,'Service URL',2048);
 let parsed;try{parsed=new URL(url);}catch{fail('Enter a complete service URL.');}
 if(parsed.username||parsed.password||parsed.search||parsed.hash)fail('The service URL must not contain credentials, a query or a fragment.');
 const row={id:randomUUID(),name,url:parsed.href,kind:'mcp',location:input.location,authType:input.authType,status:'needs_check',tools:[],generation:1,updatedAt:stamp()};
 store.data.capabilityLibrary.connections.push(row);return row;
}
/** Independent MCP permissions are exact schema ceilings, not reusable names.
 * Only the first capture of a still-active legacy grant may record its current
 * discovered hash. A persisted ceiling without a pin cannot be upgraded here. */
export function exactLocalBinding(connection,binding,{captureLegacy=false}={}) {
 if(connection?.accountOwned||connection?.kind!=='mcp')return structuredClone(binding);
 const selected=(binding.tools||[]).filter(name=>{
  const current=connection.tools.find(tool=>tool.name===name);
  return typeof current?.schemaHash==='string'&&current.schemaHash&&(binding.schemaHashes?.[name]===current.schemaHash||captureLegacy&&binding.schemaHashes===undefined);
 });
 return {...structuredClone(binding),tools:selected,autoApprovedTools:(binding.autoApprovedTools||[]).filter(name=>selected.includes(name)&&name!=='gmail_send_message'&&!connection.tools.find(tool=>tool.name===name)?.requiresConfirmation),schemaHashes:Object.fromEntries(selected.map(name=>[name,connection.tools.find(tool=>tool.name===name).schemaHash]))};
}
export function replaceConnectionDiscovery(store,id,result) {
 const row=findConnection(store,id);const previous=new Map(row.tools.map(x=>[x.name,x.schemaHash]));
 const changed=JSON.stringify(row.tools.map(x=>[x.name,x.schemaHash]).sort())!==JSON.stringify(result.tools.map(x=>[x.name,x.schemaHash]).sort());
 row.tools=result.tools;row.checkedAt=result.checkedAt||stamp();row.status='connected';row.error=null;if(changed)row.generation++;
 const unchanged=new Set(row.tools.filter(tool=>previous.get(tool.name)===tool.schemaHash).map(tool=>tool.name));
 for(const agent of store.data.agents) {
  let changedGrant=false;
  for(const [bindings,ceiling] of [[agent.capabilities?.connections,false],[agent.localCapabilityCeilings,true]])for(const binding of bindings||[]){
   if(binding.id!==id)continue;
   const next=exactLocalBinding(row,{...binding,tools:(binding.tools||[]).filter(name=>unchanged.has(name)),autoApprovedTools:(binding.autoApprovedTools||[]).filter(name=>unchanged.has(name))},{captureLegacy:!ceiling});
   if(JSON.stringify(next)!==JSON.stringify(binding)){Object.assign(binding,next);changedGrant=true;}
  }
  if(changedGrant)agent.revision=(agent.revision||0)+1;
 }
 return row;
}
export function disconnectConnection(store,id) {
 const row=findConnection(store,id);if(['workspace','cards','history'].includes(row.kind))fail('Built-in connections are managed on each Agent.');
 row.status='disconnected';row.tools=[];row.generation++;row.updatedAt=stamp();row.error=null;return row;
}
export function setAgentCapabilities(store,id,input) {
 initializeCapabilities(store);const agent=store.require('agents',id);
 if(input.expectedRevision!==agent.revision)fail('This Agent setup changed. Reopen abilities before saving.',409);
 if(!Array.isArray(input.skills)||input.skills.length>16||!Array.isArray(input.connections)||input.connections.length>16)fail('Choose a bounded set of abilities.');
 const seenSkills=new Set(),seenConnections=new Set();
 const skills=input.skills.map(binding=>{
  if(seenSkills.has(binding.id))fail('Choose each Skill once.');seenSkills.add(binding.id);
  const skill=findSkill(store,binding.id);if(!skillVersion(skill,binding.version))fail('Choose an existing Skill version.');
  return {id:skill.id,version:binding.version,enabled:binding.enabled===true};
 });
 const connections=input.connections.map(binding=>{
  if(seenConnections.has(binding.id))fail('Choose each connection once.');seenConnections.add(binding.id);
  const row=findConnection(store,binding.id),tools=unique(binding.tools||[],100,'tools'),autoApprovedTools=unique(binding.autoApprovedTools||[],100,'automatic approvals');
  if(['claude','codex'].includes(agent.kind)&&row.kind==='workspace'&&tools.length)fail('Native file tools require Pi. Select service tools for this Agent.');
  if(tools.some(name=>!row.tools.some(tool=>tool.name===name)))fail('Choose tools actually discovered from this connection.');
  if(autoApprovedTools.some(name=>name==='gmail_send_message'||row.tools.find(tool=>tool.name===name)?.requiresConfirmation))fail('This tool always requires review.');
  if(autoApprovedTools.some(name=>!tools.includes(name)))fail('Automatic approval must use selected tools only.');
  if(row.kind==='workspace'&&autoApprovedTools.length)fail('File tool permissions belong to this workspace.');
  if(row.kind==='cards'){
   if(binding.scope!==undefined&&!['selected','library'].includes(binding.scope))fail('Choose a supported card scope.');
   if(autoApprovedTools.includes('tormie_collection_save'))fail('Collection saves always require review.');
   return {id:row.id,tools,autoApprovedTools,scope:binding.scope||'selected',allowCollectionSave:binding.allowCollectionSave===true&&tools.includes('tormie_collection_save')};
  }
  const localMCP=row.kind==='mcp'&&!row.accountOwned;
  if(localMCP&&tools.some(name=>typeof row.tools.find(tool=>tool.name===name)?.schemaHash!=='string'))fail('Review a discovered exact schema before granting this local tool.');
  if(localMCP&&binding.schemaHashes!==undefined&&tools.some(name=>binding.schemaHashes?.[name]!==row.tools.find(tool=>tool.name===name).schemaHash))fail('The reviewed local tool schema changed. Review it on this Mac before granting access.',409);
  return {id:row.id,tools,autoApprovedTools,...(localMCP?{schemaHashes:Object.fromEntries(tools.map(name=>[name,row.tools.find(tool=>tool.name===name).schemaHash]))}:{}),...(row.accountOwned?{grantRevision:binding.grantRevision}:{})};
 });
 const next={skills,connections},previousCeiling=JSON.stringify(agent.localCapabilityCeilings);
 if(agent.localCapabilityCeilings)agent.localCapabilityCeilings=structuredClone(connections.filter(binding=>{const row=findConnection(store,binding.id);return !row.accountOwned&&!['cards','history'].includes(row.kind);}));
 if(JSON.stringify(agent.capabilities)!==JSON.stringify(next)||previousCeiling!==JSON.stringify(agent.localCapabilityCeilings)) {agent.capabilities=next;agent.tools=connections.find(x=>x.id==='workspace-files')?.tools||[];agent.revision++;}
 return agent;
}
export function agentAbilities(store,agent) {
 const connections=(agent.capabilities?.connections||[]).map(binding=>{const row=findConnection(store,binding.id);return {id:row.id,name:row.name,kind:row.kind,status:row.status,location:row.location,tools:binding.tools,autoApprovedTools:binding.autoApprovedTools,scope:binding.scope,allowCollectionSave:binding.allowCollectionSave,availableTools:row.tools};});
 const skills=(agent.capabilities?.skills||[]).map(binding=>{
  const skill=findSkill(store,binding.id),version=skillVersion(skill,binding.version);let reason='';
  if(version.unavailable)reason='The imported Skill is unavailable. Import a new version.';
  for(const id of version.requires){const row=findConnection(store,id),grant=connections.find(x=>x.id===id);if(row.status!=='connected'||!grant?.tools.length){reason='Needs '+row.name+'. Choose a connection and its tools.';break;}}
  return {id:skill.id,kind:skill.kind,...version,latestVersion:skill.versions.at(-1).version,enabled:binding.enabled,status:reason?'needs_connection':'ready',reason};
 });
 return {skills,connections,status:skills.some(x=>x.enabled&&x.status!=='ready')?'needs_setup':'ready',appliedRevision:agent.revision};
}
export function publicLibrary(store) {
 initializeCapabilities(store);
 return {gmail:store.data.capabilityLibrary.gmail,accountStatus:store.data.capabilityLibrary.accountStatus,skills:store.data.capabilityLibrary.skills.map(skill=>({...skill.versions.at(-1),id:skill.id,kind:skill.kind,usedBy:store.data.agents.flatMap(agent=>(agent.capabilities?.skills||[]).filter(x=>x.id===skill.id&&x.enabled).map(x=>({id:agent.id,name:agent.name,version:x.version})))})),
 connections:store.data.capabilityLibrary.connections.map(({id,name,kind,url,location,authType,status,tools,checkedAt,error,generation,accountOwned,provider,account})=>({id,name,kind,url,location,authType,status,tools,checkedAt,error,generation,accountOwned,provider,account,usedBy:store.data.agents.filter(agent=>agent.capabilities?.connections.some(x=>x.id===id&&x.tools.length)).map(agent=>({id:agent.id,name:agent.name}))}))};
}
export function freezeCapabilities(store,agent) {
 const abilities=agentAbilities(store,agent);const blocked=abilities.skills.find(x=>x.enabled&&x.status!=='ready');if(blocked)fail(blocked.reason,409);
 const result=structuredClone(agent);const root=join(store.directory,'capability-files');
 mkdirSync(root,{recursive:true,mode:0o700});if(lstatSync(root).isSymbolicLink())fail('The Skill storage folder could not be verified.');
 const canonicalRoot=realpathSync(root),base=realpathSync(store.directory),rel=relative(base,canonicalRoot);if(rel.startsWith('..')||isAbsolute(rel))fail('The Skill storage folder could not be verified.');
 result.skillPaths=[];result.skills=[];
 for(const skill of abilities.skills.filter(x=>x.enabled)) {
  const directory=join(root,skill.id,'v'+skill.version);mkdirSync(directory,{recursive:true,mode:0o700});
  const canonical=realpathSync(directory),within=relative(canonicalRoot,canonical);if(within.startsWith('..')||isAbsolute(within))fail('This Skill version could not be verified.');
  const path=join(directory,'SKILL.md'),name=skill.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'personal-skill';
  const content='---\nname: '+JSON.stringify(name+'-'+skill.id.slice(0,8))+'\ndescription: '+JSON.stringify(skill.description||'Use this selected method when it helps the current task.')+'\n---\n\n'+skill.instructions+'\n';
  if(existsSync(path)){const info=lstatSync(path);if(info.isSymbolicLink()||!info.isFile()||info.nlink!==1||readFileSync(path,'utf8')!==content)fail('A saved Skill version changed. Import a new version before using it.');}
  else writeFileSync(path,content,{mode:0o600,flag:'wx'});
  result.skillPaths.push(path);result.skills.push(skill.name);
 }
 result.capabilitySnapshot={skills:abilities.skills.filter(x=>x.enabled).map(({id,name,version,requires,instructions,description,hash,resources,accountOwned})=>({id,name,version,requires,instructions,description,hash,resources,accountOwned})),connections:(agent.capabilities?.connections||[]).map(binding=>{const row=findConnection(store,binding.id);return {...structuredClone(binding),generation:row.generation,tools:binding.tools.map(name=>row.tools.find(x=>x.name===name)).filter(Boolean)};})};
 return result;
}

export function validateFrozenCapabilities(store, profile, agent) {
 if(!profile.capabilitySnapshot && profile.skillPaths?.length)fail('This earlier conversation predates versioned Skills. Start a new conversation with the current setup.',409);
 for(const binding of profile.capabilitySnapshot?.connections||[]){const connection=store.data.capabilityLibrary.connections.find(item=>item.id===binding.id);if(binding.id!=='workspace-files'&&binding.tools.length&&connection?.generation!==binding.generation)fail('A service connection changed. Start a new conversation with the current setup.',409);}
 for(const skill of profile.capabilitySnapshot?.skills||[])for(const id of skill.requires||[]) {
  const connection=store.data.capabilityLibrary.connections.find(item=>item.id===id);
  const frozen=profile.capabilitySnapshot.connections.find(item=>item.id===id);
  const grant=agent.capabilities?.connections.find(item=>item.id===id);
  if(!connection||connection.status!=='connected'||!frozen?.tools.length||!grant?.tools.length)fail('A required connection for '+skill.name+' is unavailable. Review this Agent’s abilities before another run.',409);
 }
}
