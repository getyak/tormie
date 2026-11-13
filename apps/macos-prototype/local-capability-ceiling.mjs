import {setAgentCapabilities} from './capability-library.mjs';
const localRow=row=>row&&!row.accountOwned&&!['cards','history'].includes(row.kind);
/** A device ceiling is distinct from portable account selection. This narrow
 * writer cannot edit cloud grants or inherited setup. */
export function setLocalCapabilityCeiling(store,agentId,input){
 const agent=store.require('agents',agentId);
 if(!Array.isArray(input.connections)||input.connections.some(binding=>!localRow(store.data.capabilityLibrary.connections.find(row=>row.id===binding.id))))throw Object.assign(new Error('Choose only capabilities stored on this Mac.'),{status:400});
 const account=(agent.capabilities?.connections||[]).filter(binding=>!localRow(store.data.capabilityLibrary.connections.find(row=>row.id===binding.id)));
 return setAgentCapabilities(store,agentId,{expectedRevision:input.expectedRevision,skills:agent.capabilities?.skills||[],connections:[...account,...input.connections]});
}
