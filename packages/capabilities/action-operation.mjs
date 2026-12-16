import {createHash} from 'node:crypto';

const sha=value=>createHash('sha256').update(value).digest('hex');

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value==='object')
    return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
  return value;
}

// Additional reasons to ask every time. Neither a benign name nor a
// read-only hint grants permission. Unclassified tools still need a grant.
export function requiresSingleApproval(tool) {
  if(tool?.annotations?.destructiveHint===true)return true;
  const name=String(tool?.name||'').replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase();
  return /(^|[._-])(send|publish|delete|purge|drop|charge|pay|purchase|transfer|refund|withdraw)([._-]|$)/.test(name);
}

// Caller supplies a resolved connection and a pinned contract. Never trust
// target names or read-only hints from a connector as an authorization boundary.
export function operation(input,request,{host=null,external=false,once=false}={}) {
  const {connection_id,tool,generation,schema_hash,grant_revision,service}=request;
  const note=connection_id==='tormie-note-review'&&tool==='tormie_create_note';
  const collection=['tormie_cards','tormie-cards'].includes(connection_id)&&tool==='tormie_collection_save';
  const effect=note?'create_note':collection?'save_collection':external?'invoke_mcp':'internal';
  const agent=input.agent_id||'tormie';
  const contract={agent,host,connection:collection?'tormie-cards':connection_id,tool,effect,generation,schema_hash,grant_revision};
  const exact=sha(JSON.stringify([contract,canonical(request.arguments)]));
  const key=note?sha(JSON.stringify(contract)):exact;
  const choices=!schema_hash||!Number.isSafeInteger(generation)||effect==='internal'||once||requiresSingleApproval({name:tool})
    ? ['once'] : note?['once','always']:['once','task','always'];
  return {key,exact,agent,service,tool,effect,host,connection:contract.connection,choices};
}

// Approval reuses exactly matching arguments inside one task. The host
// still checks live grants and dispatch receipts immediately before the call.
export function taskDecision(requests,op) {
  const matching=requests.filter(request=>request.action_digest===op.exact);
  if(matching.some(request=>['denied','declined'].includes(request.status)))return 'declined';
  if(op.choices.includes('task')&&matching.some(request=>request.permission==='task'&&
    ['approved','dispatching','complete','completed'].includes(request.status)))return 'task';
  return 'ask';
}
