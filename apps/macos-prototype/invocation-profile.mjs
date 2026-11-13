/** Refresh portable capabilities at a human-send boundary while preserving the
 * visible conversation, pinned personal instructions, source and draft state. */
export function admittedEvidenceRuns(store,run){
 const ids=Array.isArray(run.contextRunIds)?new Set([...run.contextRunIds,run.id]):null;
 return (store.data.runs||[]).filter(item=>item.threadId===run.threadId&&(ids?ids.has(item.id):(item.runtimeGeneration||0)===(run.runtimeGeneration||0)));
}

export function admissibleInvocationMessages(thread,profile,{runs=[],excludeRunId}={}){
 const byId=new Map(runs.map(run=>[run.id,run]));
 const authority=value=>JSON.stringify(value?.accountManifest??value?.capabilitySnapshot??null);
 let withheld=false;const inadmissible=new Set();
 return thread.messages.slice(thread.runtimeMessageStart||0).filter(message=>{
  if(message.runId===excludeRunId&&excludeRunId!==undefined)return false;
  const run=byId.get(message.runId);
  // Later assistant prose can depend on an earlier tool result even when that
  // later run made no calls. Once evidence is inadmissible, omit that assistant
  // suffix from model replay. The visible conversation is never edited.
  if(run&&(run.toolRequests?.length||run.skillReads?.length)&&authority(run.profile)!==authority(profile)){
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

export function refreshInvocationProfile(thread,agent,{freeze,invalidate=()=>{},runs=[]}){
 if(!agent.accountManifest||JSON.stringify(thread.profile?.accountManifest)===JSON.stringify(agent.accountManifest))return false;
 const previous=thread.profile||agent;
 const candidate={...previous,revision:agent.revision,accountAgentID:agent.accountAgentID,accountManifest:structuredClone(agent.accountManifest),capabilities:structuredClone(agent.capabilities)};
 const profile=freeze(candidate);
 invalidate();thread.profile=profile;thread.agentRevision=agent.revision;
 thread.capabilityRuntimeGeneration=(thread.capabilityRuntimeGeneration||0)+1;
 thread.capabilityHistory=admissibleInvocationMessages(thread,profile,{runs}).filter(message=>message.text?.trim()).slice(-20).map(({role,text})=>({role,text:Array.from(text).slice(0,1500).join('')}));
 while(Buffer.byteLength(JSON.stringify(thread.capabilityHistory))>30000)thread.capabilityHistory.shift();
 thread.sessionFile=null;thread.sessionId=null;return true;
}
