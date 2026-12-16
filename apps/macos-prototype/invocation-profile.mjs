import {fitHistory} from '../../packages/capabilities/context-history.mjs';
/** Refresh portable capabilities at a human-send boundary while preserving the
 * visible conversation, pinned personal instructions, source and draft state. */
const connectionSetupEnabled=profile=>profile?.connectionManagement===true&&profile.accountManifest?.mode!=='none';
const authority=profile=>JSON.stringify([profile?.accountManifest??profile?.capabilitySnapshot??null,connectionSetupEnabled(profile)]);

export function admittedEvidenceRuns(store,run){
 const ids=Array.isArray(run.contextRunIds)?new Set([...run.contextRunIds,run.id]):null;
 return (store.data.runs||[]).filter(item=>item.threadId===run.threadId&&(ids?ids.has(item.id):(item.runtimeGeneration||0)===(run.runtimeGeneration||0)));
}

export function admissibleInvocationMessages(thread,profile,{runs=[],excludeRunId,beforeRunId}={}){
 const byId=new Map(runs.map(run=>[run.id,run]));
 let withheld=false;const inadmissible=new Set();
 const end=beforeRunId?thread.messages.findIndex(message=>message.runId===beforeRunId):-1;
 return thread.messages.slice(thread.runtimeMessageStart||0,end<0?undefined:end).filter(message=>{
  if(message.runId===excludeRunId&&excludeRunId!==undefined)return false;
  const run=byId.get(message.runId);
  if(run?.cancelledBeforeDispatch)return false;
  // Later assistant prose can depend on an earlier tool result even when that
  // later run made no calls. Once evidence is inadmissible, omit that assistant
  // suffix from model replay. The visible conversation is never edited.
  const toolEvidence=run&&(run.toolRequests?.length||run.skillReads?.length||run.activity?.some(item=>item.toolName||['Reading context','Creating a file','Updating a file','Reading selected Skills','Using a connected service','Calculating with selected notes'].includes(item.label)));
  if(toolEvidence&&authority(run.profile)!==authority(profile)){
   withheld=true;inadmissible.add(run.id);
  }else if(Array.isArray(run?.contextRunIds)){
   // A later clean run has an explicit admission fence. Its reply no longer
   // derives from the excluded suffix and can be retained on subsequent sends.
   withheld=run.contextRunIds.some(id=>inadmissible.has(id));
   if(withheld)inadmissible.add(run.id);
  }else if(withheld&&run)inadmissible.add(run.id);
  return message.role!=='assistant'||!withheld;
 });
}

export function reusableInvocationProfile(thread,agent){
 if(agent.kind==='tormie'||agent.accountManifest||thread.agentRevision===agent.revision)return true;
 // Capability edits apply on the next send without creating a new conversation.
 // Preserve the existing new-conversation behavior for personal setup changes.
 return !!thread.profile&&['kind','name','workspace','instructions','model','provider','routing','tags'].every(key=>JSON.stringify(thread.profile[key])===JSON.stringify(agent[key]));
}

export function refreshInvocationProfile(thread,agent,{freeze,invalidate=()=>{},runs=[]}){
 if(agent.accountManifest&&JSON.stringify(thread.profile?.accountManifest)===JSON.stringify(agent.accountManifest)&&connectionSetupEnabled(thread.profile)===connectionSetupEnabled(agent))return false;
 const previous=thread.profile||agent;
 if(!agent.capabilities)return false;
 const candidate={...previous,revision:agent.revision,accountAgentID:agent.accountAgentID,accountManifest:structuredClone(agent.accountManifest),connectionManagement:connectionSetupEnabled(agent),capabilities:structuredClone(agent.capabilities),tools:structuredClone(agent.capabilities.connections?.find(binding=>binding.id==='workspace-files')?.tools||[])};
 const profile=freeze(candidate);
 if(authority(previous)===authority(profile)&&JSON.stringify(previous.tools||[])===JSON.stringify(profile.tools||[]))return false;
 invalidate();thread.profile=profile;thread.agentRevision=agent.revision;
 thread.capabilityRuntimeGeneration=(thread.capabilityRuntimeGeneration||0)+1;
 const eligible=admissibleInvocationMessages(thread,profile,{runs}).filter(message=>message.text?.trim()).map(({role,text})=>({role,text}));
 thread.capabilityHistory=fitHistory(eligible,rows=>Buffer.byteLength(JSON.stringify(rows))<=30000);
 thread.sessionFile=null;thread.sessionId=null;return true;
}
