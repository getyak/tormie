import {createHash} from 'node:crypto';
import {requiresReview} from './account-connections.mjs';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const safeId=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(value);
/** Publish discovery metadata, never local endpoint, schema body or credentials.
 * Execution still requires an exact account selection and a live host ceiling. */
export function hostCapabilityPublication(store,{displayName=value=>value}={}){
 const rows=store.data.capabilityLibrary?.connections;if(!Array.isArray(rows))return undefined;
 const connections=rows.filter(row=>row.kind==='mcp'&&row.location==='local'&&!row.accountOwned&&safeId(row.id)).slice(0,40).map(row=>{
  const name=Array.from(String(displayName(row.name||'Local service')).replace(/[\/\\:\x00-\x1f\x7f]/g,' ')).slice(0,60).join('').trim()||'Local service';
  const tools=(row.tools||[]).filter(tool=>safeId(tool.name)&&/^[a-f0-9]{64}$/.test(tool.schemaHash)).slice(0,100).map(tool=>({name:tool.name,schemaHash:tool.schemaHash,requiresConfirmation:requiresReview(tool)}));
  return {id:row.id,name,catalogHash:hash(tools),status:row.status==='connected'?'connected':'unavailable',tools};
 }).sort((a,b)=>a.id.localeCompare(b.id));
 const catalogHash=hash(connections),previous=store.data.hostCapabilityPublication;
 const revision=previous?.hash===catalogHash?previous.revision:(previous?.revision||0)+1;
 store.data.hostCapabilityPublication={hash:catalogHash,revision};
 return {hash:catalogHash,revision,connections};
}
