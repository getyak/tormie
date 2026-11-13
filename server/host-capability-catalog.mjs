import {fail,sha} from './store.mjs';
import {canonicalJSON} from './connection-catalog.mjs';
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const allowed=(value,keys)=>object(value)&&Object.keys(value).every(key=>keys.includes(key));
const id=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(value);
const invalid=()=>fail(400,'invalid_host_capabilities','Publish only bounded capability names and hashes. Local URLs, paths, commands and credentials stay on the Mac.');
/** An authenticated host deliberately publishes this metadata. It is never
 * converted into executable account tools or an acknowledgment of a grant. */
export function hostCapabilityCatalog(value,previous){
 if(!allowed(value,['revision','hash','connections'])||!Number.isSafeInteger(value.revision)||value.revision<1||!hash(value.hash)||!Array.isArray(value.connections)||value.connections.length>40)invalid();
 const ids=new Set();
 const connections=value.connections.map(connection=>{
  if(!allowed(connection,['id','name','catalogHash','status','tools'])||!id(connection.id)||ids.has(connection.id)||typeof connection.name!=='string'||!connection.name.trim()||Buffer.byteLength(connection.name)>120||/[\/\\:\x00-\x1f\x7f]/.test(connection.name)||!hash(connection.catalogHash)||!['connected','unavailable'].includes(connection.status)||!Array.isArray(connection.tools)||connection.tools.length>100)invalid();
  ids.add(connection.id);const names=new Set();
  const tools=connection.tools.map(tool=>{
   if(!allowed(tool,['name','schemaHash','requiresConfirmation'])||!id(tool.name)||names.has(tool.name)||!hash(tool.schemaHash)||typeof tool.requiresConfirmation!=='boolean')invalid();
   names.add(tool.name);return {name:tool.name,schemaHash:tool.schemaHash,requiresConfirmation:tool.requiresConfirmation,metadataOnly:true};
  });
  return {id:connection.id,name:connection.name.trim(),catalogHash:connection.catalogHash,status:connection.status,tools};
 });
 const result={revision:value.revision,hash:value.hash,connections};
 // Stored metadata includes metadataOnly flags; compare the normalized result,
 // rather than trusting a caller's self-reported catalog hash as an attestation.
 if(previous&&(result.revision<previous.revision||result.revision===previous.revision&&canonicalJSON(result)!==canonicalJSON(previous)))fail(409,'host_catalog_conflict','This host capability catalog revision changed. Publish a newer exact revision.');
 return result;
}
export function hostCapabilityDescriptors({user,installation,host,hostStatus,catalog}){
 return catalog.connections.map(connection=>({
  id:'host-local:'+sha(user+'\0'+installation+'\0'+connection.id).slice(0,40),
  name:connection.name,kind:'host-local',location:'host',installation_id:installation,
  localConnectionId:connection.id,host_id:host.id,host_name:host.name,hostStatus,catalogStatus:connection.status,
  catalogHash:connection.catalogHash,hostCatalogHash:catalog.hash,hostCatalogRevision:catalog.revision,generation:catalog.revision,
  metadataOnly:true,executionReady:false,status:'unavailable',unavailableReason:'requires_mac',
  tools:connection.tools
 }));
}
