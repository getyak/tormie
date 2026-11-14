import {createHash} from 'node:crypto';
import {connectionManagementDefinitions} from '../../packages/capabilities/connection-management.mjs';

export const CONNECTION_MANAGEMENT_ID='tormie-connection-setup';
export function connectionManagementConnection(profile){
 if(profile?.connectionManagement!==true||profile.accountManifest?.mode==='none')return null;
 return {id:CONNECTION_MANAGEMENT_ID,name:'Tormie connection setup',kind:'connection-management',status:'connected',generation:1,autoApprovedTools:[],tools:connectionManagementDefinitions.map(definition=>({...definition,schemaHash:createHash('sha256').update(JSON.stringify(definition.inputSchema)).digest('hex')}))};
}
/** These operations only discover metadata or save a human review request.
 * The account service owns setup, credentials and independent Agent grants. */
export async function invokeConnectionManagement({account,capabilities,store,epoch,run,input}){
 const profile=run.profile,connection=connectionManagementConnection(profile);
 if(!connection?.tools.some(tool=>tool.name===input.name)||account.configuration?.capabilities?.connection_management!==true)throw new Error('Connection setup is unavailable for this Agent.');
 const identity=profile.accountManifest?.agent_id||profile.accountAgentID;
 if(!identity)throw new Error('This Agent has no verified account identity.');
 await capabilities.validate(store,epoch,run);
 const args=input.arguments;
 let result;
 if(input.name==='tormie_connections_catalog'){
  if(Object.keys(args).length)throw new Error('Catalog discovery takes no arguments.');
  result=await capabilities.request(store,epoch,'connection-tools/catalog');
 }else if(input.name==='tormie_connections_list'){
  if(Object.keys(args).some(key=>!['query','connection_id','offset','limit'].includes(key)))throw new Error('Use the advertised connection query fields.');
  result=await capabilities.request(store,epoch,'connection-tools?'+new URLSearchParams({agent_id:identity,...args}));
 }else if(input.name==='tormie_connection_propose'){
  if(Object.keys(args).some(key=>!['preset_id','name','url','auth_type'].includes(key)))throw new Error('Use only the advertised connection setup fields.');
  result=await capabilities.request(store,epoch,'connection-requests',{method:'POST',receipt:'mac-setup:'+run.id+':'+input.requestId,body:{...args,agent_id:identity}});
 }else{
  if(Object.keys(args).some(key=>key!=='id')||typeof args.id!=='string'||!/^[-0-9a-f]{36}$/i.test(args.id))throw new Error('Provide the saved connection request identifier.');
  result=await capabilities.request(store,epoch,'connection-requests/'+encodeURIComponent(args.id));
  if(result.request?.agent_id!==identity)throw new Error('This request belongs to another Agent.');
 }
 await capabilities.validate(store,epoch,run);
 return {content:[{type:'text',text:JSON.stringify(result)}]};
}
