import {exactLocalBinding} from './capability-library.mjs';
const fail=message=>Object.assign(new Error(message),{status:409,code:'capability_selection_changed'});
const list=value=>Array.isArray(value)?value:[];
const signature=manifest=>JSON.stringify([manifest.agent_id,manifest.revision,manifest.setup_revision,manifest.mode,manifest.connections,manifest.skills,manifest.links]);
const runtimeSignature=(store,agent)=>JSON.stringify([agent.capabilities,list(agent.capabilities?.skills).map(binding=>{const version=store.data.capabilityLibrary.skills.find(skill=>skill.id===binding.id)?.versions.find(version=>version.version===binding.version);return [binding.id,binding.version,version?.requires];})]);

// Account connection IDs are opaque and may contain colons. Resolve the full
// selected identity first; a trailing tool qualifier is parsed only after that.
function projectedDependencies(requirements,connections){
 const ordered=[...connections].sort((a,b)=>b.id.length-a.id.length);
 return [...new Set(list(requirements).map(requirement=>{
  const id=typeof requirement==='string'?requirement:requirement?.connectionId??requirement?.connection_id;
  const connection=typeof requirement==='string'?ordered.find(row=>id===row.id||id.startsWith(row.id+':')):ordered.find(row=>row.id===id);
  if(!connection)throw fail('A selected Skill dependency is absent from the account capability manifest.');
  const localID=connection.location==='host'?connection.localConnectionId:connection.id;
  if(!localID)throw fail('A selected Skill dependency has no verified local binding.');
  return localID;
 }))];
}
/** Credential-free account projection. The shared service remains the authority;
 * host-local file grants and secrets never become account configuration. */
export class AccountCapabilities{
 constructor({account}){this.account=account;}
 supported(){return this.account.configuration?.capabilities?.unified_capabilities===true;}
 assert(store,epoch){if(this.account.status!=='signed_in'||this.account.store!==store||!this.account.current(epoch,store))throw fail('The account changed before capability setup could be verified.');}
 async request(store,epoch,path,input={}){this.assert(store,epoch);const result=await this.account.signedInRequest(path,input,epoch);this.assert(store,epoch);return result;}
 async refresh(store,epoch){
  this.assert(store,epoch);if(!this.supported())return;
  const {library}=await this.request(store,epoch,'capability-library');
  if(!library||!Array.isArray(library.connections)||!Array.isArray(library.skills)||!Array.isArray(library.agents))throw fail('The account capability library could not be verified.');
  store.data.accountCapabilities={status:'ready',library:structuredClone(library)};
  return library;
 }
 canonical(store,agent){
  if(agent.kind==='tormie')return 'tormie';
  const match=list(store.data.accountCapabilities?.library?.agents).find(item=>item.installation_id===store.data.agentInstallationID&&item.local_agent_id===agent.id);
  if(!match?.id)throw fail('This Agent must be registered with this Mac before account capabilities can be used.');
  return match.id;
 }
 async prepare(store,epoch,agent){
  this.assert(store,epoch);if(!this.supported())return;
  if(!store.data.accountCapabilities?.library)await this.refresh(store,epoch);
  const id=this.canonical(store,agent),selection=await this.request(store,epoch,'agents/'+encodeURIComponent(id)+'/capabilities');
  const manifest=selection.manifest;
  if(!manifest||manifest.agent_id!==id||!Array.isArray(manifest.connections)||!Array.isArray(manifest.skills))throw fail('The selected Agent capabilities could not be verified.');
  agent.accountAgentID=id;agent.accountCapabilitySelection={revision:selection.revision,mode:selection.mode};
  agent.connectionManagement=this.account.configuration?.capabilities?.connection_management===true&&manifest.mode!=='none';
  // Legacy local grants stay local until the owner explicitly saves an account
  // selection. Merely opening the shared setup must not erase or widen them.
  if(selection.revision===0&&agent.kind!=='tormie')return manifest;
  if(manifest.skills.some(skill=>skill.ready===false))throw fail('A selected Skill has missing tools, resources or a supported runner. Review Connections & Skills.');
  const before=signature(agent.accountManifest||{}),runtimeBefore=runtimeSignature(store,agent);this.project(store,agent,manifest);
  if(before!==signature(manifest)||runtimeBefore!==runtimeSignature(store,agent))agent.revision=(agent.revision||0)+1;
  return manifest;
 }
 project(store,agent,manifest){
  const library=store.data.capabilityLibrary;
  const selectedIDs=new Set(manifest.connections.map(connection=>connection.id));
  const localIDs=new Set(library.connections.filter(connection=>!connection.accountOwned&&!['cards','history'].includes(connection.kind)).map(connection=>connection.id));
  agent.localCapabilityCeilings??=list(agent.capabilities?.connections).filter(binding=>localIDs.has(binding.id)).map(binding=>exactLocalBinding(library.connections.find(row=>row.id===binding.id),binding,{captureLegacy:true}));
  const selectedLocalIDs=new Set(manifest.connections.filter(connection=>connection.location==='host').map(connection=>connection.localConnectionId));
  const local=manifest.mode==='none'?[]:list(agent.localCapabilityCeilings).filter(binding=>localIDs.has(binding.id)&&!selectedIDs.has(binding.id)&&!selectedLocalIDs.has(binding.id)).map(binding=>exactLocalBinding(library.connections.find(row=>row.id===binding.id),binding));
  const bindings=manifest.connections.map(connection=>{
   if(connection.location==='host'){
    if(!connection.tools.length)return null;
    const row=library.connections.find(item=>item.id===connection.localConnectionId&&!item.accountOwned&&item.kind==='mcp'&&item.location==='local');
    const ceiling=agent.localCapabilityCeilings.find(item=>item.id===connection.localConnectionId);
    if(connection.installation_id!==store.data.agentInstallationID||connection.executionReady!==true||row?.status!=='connected'||connection.tools.some(tool=>!ceiling?.tools.includes(tool.name)||ceiling.schemaHashes?.[tool.name]!==tool.schemaHash||!row.tools.some(current=>current.name===tool.name&&current.schemaHash===tool.schemaHash)))throw fail('Review this Mac’s local connection permission before using the account selection.');
    return {id:row.id,tools:connection.tools.map(tool=>tool.name),autoApprovedTools:[],schemaHashes:Object.fromEntries(connection.tools.map(tool=>[tool.name,tool.schemaHash]))};
   }
   const available=list(store.data.accountCapabilities?.library?.connections).find(item=>item.id===connection.id);
   const row={...structuredClone(connection),tools:structuredClone(available?.tools||connection.tools),accountManaged:true,accountOwned:!['tormie-cards','account-conversations'].includes(connection.id),kind:connection.id==='tormie-cards'?'cards':connection.id==='account-conversations'?'history':connection.kind||'mcp'};
   const index=library.connections.findIndex(item=>item.id===row.id);if(index<0)library.connections.push(row);else library.connections[index]=row;
   return {id:row.id,tools:connection.tools.map(tool=>tool.name),autoApprovedTools:list(row.autoApprovedTools),...(row.scope?{scope:typeof row.scope==='string'?row.scope:row.scope.kind}:{}),allowCollectionSave:row.allowCollectionSave===true,...(row.grantRevision!==undefined?{grantRevision:row.grantRevision}:{})};
  }).filter(Boolean);
  for(const skill of manifest.skills){
   let item=library.skills.find(row=>row.id===skill.id);if(!item){item={id:skill.id,kind:'instruction',accountOwned:true,versions:[]};library.skills.push(item);}
   const existing=item.versions.find(row=>row.version===skill.version);
   if(existing&&existing.hash&&existing.hash!==skill.hash)throw fail('A selected Skill version changed unexpectedly.');
   const requires=projectedDependencies(skill.requires,manifest.connections);
   if(existing){existing.requires=requires;existing.accountRequires=structuredClone(list(skill.requires));existing.accountOwned=true;}
   else item.versions.push({...structuredClone(skill),accountOwned:true,accountRequires:structuredClone(list(skill.requires)),requires});
  }
  const hostSkills=manifest.mode==='none'?[]:list(agent.capabilities?.skills).filter(binding=>!library.skills.find(item=>item.id===binding.id)?.accountOwned);
  agent.capabilities={connections:[...local,...bindings],skills:[...hostSkills,...manifest.skills.map(skill=>({id:skill.id,version:skill.version,enabled:true}))]};
  agent.accountManifest=structuredClone(manifest);
  if(agent.kind==='tormie')agent.accountToolsAvailable=agent.accountToolsAvailable===true||manifest.skills.length>0||manifest.connections.some(connection=>connection.tools.length>0);
 }
 async validate(store,epoch,run){
  this.assert(store,epoch);const frozen=run.profile?.accountManifest;if(!frozen)return;
  const agent=store.data.agents.find(item=>item.id===run.agentId);
  if(!agent?.enabled||this.canonical(store,agent)!==frozen.agent_id)throw fail('This Agent account or permission changed.');
  const result=await this.request(store,epoch,'agents/'+encodeURIComponent(frozen.agent_id)+'/capabilities/validate',{method:'POST',body:{manifest:frozen}});
  if(result.valid!==true)throw fail('The account capability selection changed during this request.');
 }
 async listSkills(store,epoch,run){await this.validate(store,epoch,run);const manifest=run.profile?.accountManifest;return {skills:list(manifest?.skills).map(({instructions,...metadata})=>({...metadata,requires:projectedDependencies(metadata.requires,list(manifest?.connections))}))};}
 async readSkill(store,epoch,run,input){
  await this.validate(store,epoch,run);
  const frozen=run.profile?.accountManifest,skill=list(frozen?.skills).find(item=>item.id===(input.skillId||input.id)&&item.version===input.version);
  if(!skill)throw fail('This Skill version was not selected for this invocation.');
  const result=await this.request(store,epoch,'agents/'+encodeURIComponent(frozen.agent_id)+'/skills/read',{method:'POST',body:{id:skill.id,version:skill.version,hash:skill.hash,manifest:frozen,...Object.fromEntries(['path','offset','limit'].filter(key=>input[key]!==undefined).map(key=>[key,input[key]]))}});
  await this.validate(store,epoch,run);return result.result??result;
 }
}
