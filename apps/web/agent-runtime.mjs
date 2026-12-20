import {escapeHTML as esc} from './api.mjs';
import {validatePrivacy} from './account-privacy.mjs';
import {icon} from './desktop-icons.mjs';

const display = value => ({deepseek:'DeepSeek',openai:'OpenAI',openrouter:'OpenRouter','deepseek-flash':'DeepSeek Flash'})[value] || value;
const label = model => model.model==='deepseek-flash' ? display(model.model) : model.label;
const row = (title,value,hint='') => `<div class="aw-route"><div><strong>${esc(title)}</strong>${hint?`<small>${esc(hint)}</small>`:''}</div><span>${esc(value)}</span></div>`;

// Only built-in conversations and feedback follow the account's chat preference.
export function fixedRuntime(runtime,host){
 const model=runtime.model && display(runtime.model);
 return row('Model',model||'Not reported',display(runtime.provider)||'')+
  row('Runs on',host,runtime.last_seen_at?'Last seen '+new Date(runtime.last_seen_at).toLocaleString():'');
}

export function createChatModelControl({request,owner,current,mount}){
 let privacy=null,choice='',error='',saving=false,read=0,receipt='';
 const models=()=>privacy?.disclosure.ai.chat_models;
 const selected=()=>models()?.find(model=>model.id===privacy.chat_model);
 function markup(runtime){
  if(!privacy)return error?`<div class="aw-route" role="alert">${esc(error)}<button type="button" data-model-retry>Check model</button></div>`
   :'<div class="aw-route" role="status">Checking the chat model…</div>';
  if(!models()?.length)return fixedRuntime(runtime,'Tormie service');
  const picked=models().find(item=>item.id===choice);
  const options=models().map(model=>`<option value="${esc(model.id)}" ${model.id===(choice||privacy.chat_model)?'selected':''}>${esc(label(model))}</option>`).join('');
  return `<div class="aw-route aw-chat-route"><div><strong>Chat model</strong><small>Chat and note insights on all devices</small></div>
   <label class="aw-model-choice"><select aria-label="Chat model" ${saving?'disabled':''}>${options}</select>${icon('down',15)}</label></div>
   ${!privacy.ai_processing?'<p class="aw-model-notice">AI replies are off. Review AI access in Settings → Privacy.</p>':''}
   ${picked?`<div class="aw-model-confirm"><p>Switch from ${esc(label(selected()))} to ${esc(label(picked))} on all devices? This stops active replies. The new provider can receive previous messages and tool results.</p>
    <div class="aw-actions"><button type="button" data-model-cancel ${saving?'disabled':''}>Cancel</button>
    <button type="button" data-model-save ${saving?'disabled':''}>${saving?'Switching…':'Switch model'}</button></div></div>`:''}
   ${receipt?`<p class="aw-model-notice" role="status">${esc(receipt)}</p>`:''}
   ${row(runtime.web_search?'Web search and other AI':'Other AI features',display(runtime.model)||'Not reported')}`;
 }
 function paint(focus){
  if(!current())return;
  const container=mount();
  if(!container)return;
  container.innerHTML=markup(current());
  if(focus)container.querySelector('select,button')?.focus({preventScroll:true});
 }
 function checked(value){
  const data=validatePrivacy(value,owner);
  const list=data.disclosure.ai.chat_models;
  if((data.chat_model!=null||list!=null)&&(!Array.isArray(list)||!list.some(m=>m.id===data.chat_model)||
     !list.every(m=>m.id&&m.label&&m.model)))throw Error('Unknown model');
  return data;
 }
 async function load(focus=false){
  if(!current()||saving)return;
  const attempt=++read;
  error=receipt=choice='';privacy=null;paint();
  try{
   const data=checked(await request('/privacy'));
   if(attempt!==read||!current())return;
   privacy=data;
  }catch{
   if(attempt!==read||!current())return;
   error='Could not verify the chat model.';
  }
  paint(focus);
 }
 async function save(){
  if(!current()||saving||!choice||!privacy)return;
  const next=choice;
  saving=true;paint();
  try{
   const fresh=checked(await request('/privacy'));
   if(!current())return;
   if(fresh.chat_model!==privacy.chat_model||fresh.disclosure.version!==privacy.disclosure.version||
      fresh.ai_processing!==privacy.ai_processing||fresh.voice_transcription!==privacy.voice_transcription){
    throw Error('Settings changed');
   }
   const result=checked(await request('/privacy',{method:'PUT',idempotencyKey:crypto.randomUUID(),body:{
    model_only:true,chat_model:next,previous_chat_model:privacy.chat_model,
    disclosure_version:privacy.disclosure.version,ai_processing:privacy.ai_processing,voice_transcription:privacy.voice_transcription
   }}));
   if(result.chat_model!==next)throw Error('Unconfirmed switch');
   privacy=result;receipt='Chat model updated on all devices.';
  }catch{
   privacy=null;error='Switch not confirmed. Check the current model again.';
  }finally{
   saving=false;choice='';paint(true);
  }
 }
 function bind(){
  const container=mount();
  if(!container)return;
  container.onchange=event=>{
   if(!current()||saving||!privacy||!event.target.matches('select'))return;
   choice=event.target.value===privacy.chat_model?'':event.target.value;
   receipt='';paint(true);
  };
  container.onclick=event=>{
   if(!current()||saving)return;
   if(event.target.closest('[data-model-retry]'))void load(true);
   if(event.target.closest('[data-model-cancel]')){choice='';paint(true);}
   if(event.target.closest('[data-model-save]'))void save();
  };
 }
 return {load,markup,bind};
}
