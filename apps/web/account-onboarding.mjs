import { escapeHTML as esc } from './api.mjs';
import { identityKey, workspaceIdentity } from './workspace-drafts.mjs';

// Only a confirmed record receipt advances the guide. Chat never saves a record.
export async function acknowledgeFirstRecord({request,drafts,getIdentity}, receipt, item) {
  const identity=workspaceIdentity(getIdentity());
  if(!identity||item?.kind!=='record'||!receipt?.record?.id)return;
  const storage=drafts.forIdentity?.(identity)||drafts;
  const options={identity,expectedUserID:identity.userId,expectedOrigin:identity.origin,expectedGeneration:identity.generation};
  const {onboarding}=await request('/onboarding',options);
  if(identityKey(identity)!==identityKey(workspaceIdentity(getIdentity()))||onboarding.status!=='active'||onboarding.step!=='record'||onboarding.first_record_id)return;
  const key='account-guide-first-record',previous=await storage.read(key);
  const body={expected_version:onboarding.version,first_record_id:receipt.record.id,step:'connections'};
  const mutation=previous?.body?.expected_version===body.expected_version?previous:{body,key:crypto.randomUUID()};
  await storage.save(key,mutation);
  await request('/onboarding',{...options,method:'PUT',body:mutation.body,idempotencyKey:mutation.key});
  await storage.remove(key);
}

export function createAccountOnboarding({root,request,getIdentity,drafts,onNavigate=()=>{}}) {
  let identity=null,storage=drafts,progress=null,disposed=false,revision=0,busy=false,message='';
  const valid=(token=revision)=>!disposed&&token===revision&&identityKey(identity)===identityKey(workspaceIdentity(getIdentity()));
  const options=()=>({identity,expectedUserID:identity.userId,expectedOrigin:identity.origin,expectedGeneration:identity.generation});
  function render(){
    if(!valid())return;
    root.className='account-settings';
    root.innerHTML='<h2>Getting started</h2>'+(progress?progress.status!=='active'?'<p>Your guide is finished. You can restart it in Account.</p><button data-guide="settings">Open account</button>':progress.first_record_id?'<p>Your first note is saved. Its original is available in Records.</p><button data-guide="connections">Connect a service</button><button data-guide="records">See your records</button><button data-guide="finish">Keep chatting</button>':'<p>Keep a thought, a voice note or a photo. Your original stays separate from the conversation.</p><p>The note editor keeps an unfinished draft on this device. Saving and asking for an AI response are separate actions.</p><button data-guide="capture">Write or record my first note</button>':'<p>Opening your guide…</p>')+(progress?.status==='active'?'<button data-guide="skip">Skip for now</button>':'')+'<p role="status">'+esc(message)+'</p>';
    root.querySelectorAll('button').forEach(button=>{button.disabled=busy;button.addEventListener('click',()=>act(button.dataset.guide));});
  }
  async function update(input,token){
    const body={expected_version:progress.version,...input},signature=JSON.stringify(body),key='account-guide-progress';
    let mutation=await storage.read(key);
    if(mutation?.signature!==signature){mutation={signature,body,key:crypto.randomUUID()};await storage.save(key,mutation);}
    if(!valid(token))return;
    const result=await request('/onboarding',{...options(),method:'PUT',body:mutation.body,idempotencyKey:mutation.key});
    if(!valid(token))return;
    progress=result.onboarding;await storage.remove(key);
  }
  async function act(action){
    if(busy||!valid())return;
    const token=revision;busy=true;message='';render();
    try{
      if(action==='capture'){await update({step:'record'},token);if(valid(token))onNavigate('capture');}
      else if(action==='connections'){await update({step:'connections'},token);if(valid(token))onNavigate('agent',{tab:'connections'});}
      else if(action==='settings')onNavigate('settings');
      else{await update({status:action==='skip'?'skipped':'completed',step:'finish'},token);if(valid(token))onNavigate(action==='records'?'records':'conversation',action==='records'?{record:progress.first_record_id}:{});}
    }catch(error){if(valid(token)){message=error.status===409?'Your guide changed on another device. The latest progress is shown; try again.':error.message;try{const result=await request('/onboarding',options());if(valid(token))progress=result.onboarding;}catch{}}}
    finally{if(valid(token)){busy=false;render();}}
  }
  return {async open(){identity=workspaceIdentity(getIdentity());storage=drafts.forIdentity?.(identity)||drafts;const token=++revision;progress=null;message='';render();try{const result=await request('/onboarding',options());if(valid(token)){progress=result.onboarding;render();}}catch(error){if(valid(token)){message=error.message;render();}}},dispose(){disposed=true;revision++;root.replaceChildren();}};
}
