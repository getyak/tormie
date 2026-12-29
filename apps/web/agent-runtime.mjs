import {escapeHTML as esc} from './api.mjs';
import {validatePrivacy} from './account-privacy.mjs';
import {icon} from './desktop-icons.mjs';
import {activeTranslator} from './interface-language.mjs';

const tr=(key,args={})=>activeTranslator()(key,args);

const display = value => ({deepseek:'DeepSeek',openai:'OpenAI',openrouter:'OpenRouter','deepseek-flash':'DeepSeek Flash'})[value] || value;
const label = model => model.model==='deepseek-flash' ? display(model.model) : model.label;
const depthLabel = value => value==='xhigh'?'Extra High':value.charAt(0).toUpperCase()+value.slice(1);
const effortFor = (settings,depth) => settings.chat_thinking_efforts?.[depth] ?? depth;
const row = (title,value,hint='') => `<div class="aw-route"><div><strong>${esc(title)}</strong>${hint?`<small>${esc(hint)}</small>`:''}</div><span>${esc(value)}</span></div>`;

// Only built-in conversations and feedback follow the account's chat preference.
export function fixedRuntime(runtime,host){
 const model=runtime.model && display(runtime.model);
 return row(tr('agent.model'),model||tr('agent.notReported'),display(runtime.provider)||'')+
  row(tr('agent.runsOn'),host,runtime.last_seen_at?tr('agent.lastSeen',{date:new Date(runtime.last_seen_at).toLocaleString()}):'');
}

export function createChatModelControl({request,owner,current,mount}){
 let privacy=null,choice='',depthChoice='',error='',depthError='',saving=false,read=0,receipt='';
 const models=()=>privacy?.disclosure.ai.chat_models;
 const selected=()=>models()?.find(model=>model.id===privacy.chat_model);
 function markup(runtime){
  if(!privacy)return error?`<div class="aw-route" role="alert">${esc(error)}<button type="button" data-model-retry>${esc(tr('agent.checkModel'))}</button></div>`
   :'<div class="aw-route" role="status">'+esc(tr('agent.checkingModel'))+'</div>';
  if(!models()?.length)return fixedRuntime(runtime,tr('agent.tormieService'));
  const picked=models().find(item=>item.id===choice);
  const options=models().map(model=>`<option value="${esc(model.id)}" ${model.id===(choice||privacy.chat_model)?'selected':''}>${esc(label(model))}</option>`).join('');
  const depths=privacy.chat_thinking_options;
  const depthSelected=depthChoice||privacy.chat_thinking;
  const thinking=privacy.chat_thinking&&Array.isArray(depths)&&depths.length?`<div class="aw-route aw-thinking-route"><div><strong>${esc(tr('agent.thinkingDepth'))}</strong><small>${esc(tr('agent.thinkingDepthHint'))}</small></div>
   <label class="aw-model-choice"><select data-thinking-depth aria-label="${esc(tr('agent.thinkingDepth'))}" ${saving||choice?'disabled':''}>${depths.map(depth=>`<option value="${esc(depth)}" ${depth===depthSelected?'selected':''}>${esc(depthLabel(effortFor(privacy,depth)))}</option>`).join('')}</select>${icon('down',15)}</label></div>`:'';
  return `<div class="aw-route aw-chat-route"><div><strong>${esc(tr('agent.chatModel'))}</strong><small>${esc(tr('agent.chatModelHint'))}</small></div>
   <label class="aw-model-choice"><select aria-label="${esc(tr('agent.chatModel'))}" ${saving?'disabled':''}>${options}</select>${icon('down',15)}</label></div>
   ${thinking}
   ${!privacy.ai_processing?'<p class="aw-model-notice">'+esc(tr('agent.aiOff'))+'</p>':''}
   ${picked?`<div class="aw-model-confirm"><p>${esc(tr('agent.switchModelTitle',{from:label(selected()),to:label(picked)}))}</p>
    <div class="aw-actions"><button type="button" data-model-cancel ${saving?'disabled':''}>${esc(tr('auth.cancel'))}</button>
    <button type="button" data-model-save ${saving?'disabled':''}>${esc(saving?tr('agent.switching'):tr('agent.switchModel'))}</button></div></div>`:''}
   ${receipt?`<p class="aw-model-notice" role="status">${esc(receipt)}</p>`:''}
   ${depthError?`<p class="aw-model-notice" role="alert">${esc(depthError)}</p>`:''}
   ${row(runtime.web_search?tr('agent.webSearchOtherAI'):tr('agent.otherAIFeatures'),display(runtime.model)||tr('agent.notReported'))}`;
 }
 function paint(focus){
  if(!current())return;
  const container=mount();
  if(!container)return;
  container.innerHTML=markup(current());
  if(focus){
   const target=typeof focus==='string'?container.querySelector(focus):container.querySelector('select,button');
   target?.focus({preventScroll:true});
  }
 }
 function checked(value){
  const data=validatePrivacy(value,owner);
  const list=data.disclosure.ai.chat_models;
  if((data.chat_model!=null||list!=null)&&(!Array.isArray(list)||!list.some(m=>m.id===data.chat_model)||
     !list.every(m=>m.id&&m.label&&m.model)))throw Error(tr('agent.unknownModel'));
  const depths=data.chat_thinking_options;
  if((data.chat_thinking!=null||depths!=null)&&(!Array.isArray(depths)||!depths.length||
     !depths.every(depth=>typeof depth==='string'&&depth)||!depths.includes(data.chat_thinking)))throw Error(tr('agent.unknownThinkingDepth'));
  const efforts=data.chat_thinking_efforts;
  if(efforts!=null&&(!depths||!depths.every(depth=>Object.hasOwn(efforts,depth)&&
     typeof efforts[depth]==='string'&&efforts[depth])))throw Error(tr('agent.unknownThinkingDepth'));
  return data;
 }
 async function load(focus=false){
  if(!current()||saving)return;
  const attempt=++read;
  error=receipt=choice=depthChoice=depthError='';privacy=null;paint();
  try{
   const data=checked(await request('/privacy'));
   if(attempt!==read||!current())return;
   privacy=data;
  }catch{
   if(attempt!==read||!current())return;
   error=tr('agent.modelVerifyFailed');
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
   if(fresh.chat_model!==privacy.chat_model||fresh.chat_thinking!==privacy.chat_thinking||
      fresh.disclosure.version!==privacy.disclosure.version||
      fresh.ai_processing!==privacy.ai_processing||fresh.voice_transcription!==privacy.voice_transcription){
    throw Error(tr('agent.settingsChanged'));
   }
   const result=checked(await request('/privacy',{method:'PUT',idempotencyKey:crypto.randomUUID(),body:{
    model_only:true,chat_model:next,previous_chat_model:privacy.chat_model,
    disclosure_version:privacy.disclosure.version,ai_processing:privacy.ai_processing,voice_transcription:privacy.voice_transcription
   }}));
   if(result.chat_model!==next)throw Error(tr('agent.unconfirmedSwitch'));
   privacy=result;receipt=tr('agent.chatModelUpdated');depthError='';
  }catch{
   privacy=null;error=tr('agent.switchNotConfirmed');
  }finally{
   saving=false;choice='';paint(true);
  }
 }
 async function saveDepth(next){
  if(!current()||saving||!privacy)return;
  saving=true;depthError='';receipt='';paint();
  try{
   const fresh=checked(await request('/privacy'));
   if(!current())return;
   if(fresh.chat_thinking!==privacy.chat_thinking||fresh.chat_model!==privacy.chat_model||
      fresh.disclosure.version!==privacy.disclosure.version||
      fresh.ai_processing!==privacy.ai_processing||fresh.voice_transcription!==privacy.voice_transcription||
      fresh.chat_thinking_options?.join(',')!==privacy.chat_thinking_options?.join(',')||
      privacy.chat_thinking_options.some(depth=>effortFor(fresh,depth)!==effortFor(privacy,depth))){
    throw Error(tr('agent.settingsChanged'));
   }
   const result=checked(await request('/privacy',{method:'PUT',idempotencyKey:crypto.randomUUID(),body:{
    thinking_only:true,chat_thinking:next,previous_chat_thinking:privacy.chat_thinking,previous_chat_model:privacy.chat_model,
    disclosure_version:privacy.disclosure.version,ai_processing:privacy.ai_processing,voice_transcription:privacy.voice_transcription
   }}));
   if(result.chat_model!==privacy.chat_model||result.chat_thinking!==next||
      effortFor(result,next)!==effortFor(privacy,next))throw Error(tr('agent.unconfirmedChange'));
   privacy=result;receipt=tr('agent.depthUpdated');
  }catch{
   try{
    const latest=checked(await request('/privacy'));
    if(current()){privacy=latest;depthError=tr('agent.depthNotUpdated');}
   }catch{
    if(current()){privacy=null;error=tr('agent.modelVerifyFailed');}
   }
  }finally{
   saving=false;depthChoice='';paint('[data-thinking-depth]');
  }
 }
 function bind(){
  const container=mount();
  if(!container)return;
  container.onchange=event=>{
   if(!current()||saving||!privacy||!event.target.matches('select'))return;
   if(event.target.matches('[data-thinking-depth]')){
    const next=event.target.value;
    receipt='';depthError='';
    if(next===privacy.chat_thinking){depthChoice='';paint('[data-thinking-depth]');return;}
    depthChoice=next;
    void saveDepth(next);
    return;
   }
   choice=event.target.value===privacy.chat_model?'':event.target.value;
   receipt='';depthError='';paint(true);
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
