export const localConnection=(agent,state={})=>agent?.kind==='pi'||!agent?.kind?state.host||{}:state.harnesses?.find(item=>item.kind===agent.kind)||{};

const working = new Set(['queued', 'starting', 'running', 'cancel_requested', 'awaiting_approval', 'waiting_for_agent']);
export function capabilityReadiness(agent){
 const manifest=agent?.accountManifest;
 if(!manifest)return agent?.accountCapabilitySelection?.status==='needs_registration'?'Account setup awaiting registration':agent?.accountCapabilitySelection?'Account tools not configured':'';
 if(manifest.mode==='none')return 'Conversation only';
 const tools=manifest.connections.reduce((count,item)=>count+item.tools.length,0),notes=manifest.connections.find(item=>item.id==='tormie-cards'&&item.tools.length);
 return (notes?'Notes: '+(notes.scope==='library'?'library':'selected')+' · ':'')+tools+' tools · '+manifest.skills.length+' Skills'+(manifest.unavailable?.length?' · Some unavailable':' · Setup received');
}

// A local connection check is not a successful model request. Keep the current
// connection, the latest attempt, and previous successful replies distinguishable.
export function agentReadiness(agent, host = {}, runs = []) {
  const all = runs.filter(run => run.agentId === agent.id);
  const own = all.filter(run => run.agentRevision === agent.revision);
  const latest = own.at(-1);
  const successful = own.filter(run => run.status === 'completed');
  const evidence = { replies: successful.length, lastSuccess: successful.at(-1)?.finishedAt || null };
  const inProgress = all.findLast(run => working.has(run.status));
  if (inProgress) return { ...evidence, text: inProgress.status === 'awaiting_approval' ? 'Needs your approval' : inProgress.status === 'cancel_requested' ? 'Stopping…' : inProgress.agentRevision !== agent.revision ? 'Working with earlier setup' : inProgress.status === 'queued' ? 'Waiting' : 'Working', tone: 'running' };
  if (!agent.enabled) return { ...evidence, text: 'Paused', tone: 'offline' };
  if (agent.kind === 'tormie') {
    if (agent.accountSetup?.status !== 'ready') return {...evidence,text:'Needs account connection',tone:'offline'};
    if (['failed','interrupted'].includes(latest?.status)) return {...evidence,text:'Last try needs attention',tone:'failed'};
    return {...evidence,text:successful.length?'Last reply succeeded':'Account connected',tone:successful.length?'sage':'offline'};
  }
  if (host.checking) return { ...evidence, text: 'Checking connection', tone: 'offline' };
  if (!host.connected) return { ...evidence, text: 'Needs connection', tone: 'offline' };
  if (['failed', 'interrupted'].includes(latest?.status)) return { ...evidence, text: 'Last try needs attention', tone: 'failed' };
  if (latest?.status === 'cancelled') return { ...evidence, text: 'Last try stopped', tone: 'offline' };
  return { ...evidence, text: successful.length ? 'Last reply succeeded' : 'Ready to try', tone: successful.length ? 'sage' : 'offline' };
}

export function harnessPresentation(candidate, host = {}) {
  if (candidate.kind === 'pi' && host.checking) return { text: 'Checking connection', detail: 'Your local sign-in stays on this Mac.' };
  if (candidate.kind === 'pi' && host.connected) return { text: 'Connection checked', detail: 'Create an Agent, then try one record.' };
  if(candidate.kind!=='pi'&&candidate.connected)return {text:'Sign-in checked',detail:'Ready to create an Agent and send a message.'};
  if (!candidate.installed) return { text: candidate.status === 'invalid' ? 'Check installation' : 'Not found', detail: 'Check again after setting it up on this Mac.' };
  if (candidate.status === 'probe_error') return { text: 'Found · needs checking', detail: 'The version check did not finish. No record was sent.' };
  return { text: 'Found on this Mac', detail: candidate.kind === 'pi' ? 'Check its connection before creating an Agent.' : candidate.connectionError||'Sign in to '+candidate.displayName+', then check again.' };
}
