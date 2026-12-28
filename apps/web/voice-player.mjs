import {derivedRecordBody,spokenParagraphs,observedSource,guardUnstampedSource,mergeRecordProgress,visibleVoiceJob} from './record-text-layer.mjs';
import {activeTranslator} from './interface-language.mjs';
const langText=(key,args={})=>activeTranslator()(key,args);
// Shared Web/WebKit voice controls. Rendering never decodes or downloads originals.
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
const clock=value=>{const seconds=Math.max(0,Math.floor(value||0));return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');};
const owner=value=>JSON.stringify(value||null);
let activeAudio=null,playIntent=0;
export function pauseVoicePlayback(){playIntent++;activeAudio?.pause();}
const audioAssets=record=>[...new Map((record.assets||[]).filter(asset=>asset&&typeof asset==='object'&&/^(audio|video)\//.test(String(asset.mime_type||asset.mimeType||''))).map(asset=>[asset.id,asset])).values()];
export function voiceDuration(record,asset){
 return asset.duration_seconds||(audioAssets(record).length===1?record.meta?.audio_duration_seconds:0);
}
export function voiceRecordMarkup(record,{matchLocalOriginals=false}={}){
 const transcript=!derivedRecordBody(record)&&typeof record.meta?.transcript?.text==='string'?record.meta.transcript.text:'';
 const slots=new Map();
 for(const asset of audioAssets(record)){
  // The service deduplicates originals by hash and filename within the account.
  const key=matchLocalOriginals&&asset.sha256&&asset.filename?JSON.stringify([asset.sha256,asset.filename]):asset.id;
  if(!slots.has(key))slots.set(key,asset);
 }
 return (transcript?'<section class="voice-transcript" aria-label="'+esc(langText('capture.derivedTranscript'))+'"><span class="voice-layer">'+esc(langText('desktop.transcript'))+'</span><div>'+esc(spokenParagraphs(transcript,record.meta.transcript))+'</div></section>':'')+[...slots].map(([key,asset])=>'<div data-voice-slot="'+esc(record.id+'/'+key)+'" data-voice-record="'+esc(record.id)+'" data-voice-asset="'+esc(asset.id)+'"></div>').join('');
}
export function voiceStateLabel(job){
 if(job?.status==='failed'&&job.error?.code==='voice_no_speech'){
  return langText(job.asset_ids?.length>1?'ios.voiceOneUnclear':'ios.voiceNoSpeech');
 }
 const key={queued:'desktop.transcriptionQueued',processing:'desktop.transcribing',complete:'',failed:'desktop.transcriptionIncomplete',needs_review:'desktop.transcriptReview'}[job?.status];
 return key?langText(key):'';
}

const nodeKey=node=>node.nodeType===1?(node.hasAttribute('data-inline-editor')?'inline:'+node.dataset.inlineEditor:node.hasAttribute('data-inline-slot')?'inline:'+node.dataset.inlineSlot:node.classList.contains('capture-editor')?'id:capture-slot':node.id?'id:'+node.id:node.hasAttribute('data-record')?'record:'+node.dataset.record:node.hasAttribute('data-voice-slot')?'voice:'+node.dataset.voiceSlot:node.hasAttribute('data-asset')?'asset:'+node.dataset.asset:''):'';
function patchChildren(current,next){
 const old=[...current.childNodes],keyed=new Map(old.map(node=>[nodeKey(node),node]).filter(([id])=>id));let cursor=current.firstChild;
 for(const fresh of [...next.childNodes]){
  const id=nodeKey(fresh);let node=id?keyed.get(id):cursor&&!nodeKey(cursor)&&cursor.nodeType===fresh.nodeType&&cursor.nodeName===fresh.nodeName?cursor:null;
  if(!node||node.nodeName!==fresh.nodeName){node=fresh;current.insertBefore(node,cursor);}else{
   if(node!==cursor)current.insertBefore(node,cursor);
   if(node.nodeType===3){if(node.nodeValue!==fresh.nodeValue)node.nodeValue=fresh.nodeValue;}
   else if(node.nodeType===1)patchElement(node,fresh);
  }
  cursor=node.nextSibling;
 }
 while(cursor){const next=cursor.nextSibling;cursor.remove();cursor=next;}
}
function patchElement(node,fresh){
 if(node.classList.contains('capture-editor')||node.hasAttribute('data-inline-editor'))return;
 if((node.matches('textarea')||node.matches('input')&&fresh.hasAttribute('value'))&&node.value!==fresh.value)node.value=fresh.value;
 if(node.matches('select')&&node.value!==fresh.value)node.value=fresh.value;
 for(const attr of [...node.attributes])if(!fresh.hasAttribute(attr.name))node.removeAttribute(attr.name);
 for(const attr of [...fresh.attributes])if(node.getAttribute(attr.name)!==attr.value)node.setAttribute(attr.name,attr.value);
 if(!node.matches('[data-voice-slot],[data-desktop-mount]')&&!node.matches('textarea,input,[contenteditable=true]')&&!node.isEqualNode(fresh))patchChildren(node,fresh);
}
/** Patch in place so playing media never leave their connected ancestors. */
export function reconcileVoiceDOM(root,markup){
 const template=root.ownerDocument.createElement('template');template.innerHTML=markup;
 patchChildren(root,template.content);
}
/** Patch one mounted element against its own markup. Returns the element the caller should keep. */
export function reconcileVoiceNode(node,markup){
 const template=node.ownerDocument.createElement('template');template.innerHTML=markup;
 const fresh=template.content.firstElementChild;
 if(!fresh||fresh.nodeName!==node.nodeName)return {node:fresh||null};
 patchElement(node,fresh);
 return {node};
}

export function createVoicePlayer({asset,request,loadAudio,localURL,localPeaks,compact=!!localURL,audio=document.createElement('audio'),isCurrent=()=>true,observe=true,waveformEnabled=true,durationHint=0}={}){
 const element=document.createElement('div');element.className=compact?'voice-player':'voice-player voice-saved';
 element.innerHTML='<div class="voice-controls"><button type="button" class="voice-play" aria-label="'+esc(langText('desktop.playOriginalAudio'))+'">▶</button><div class="voice-timeline" role="slider" aria-label="'+esc(langText('desktop.audioPosition'))+'" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" aria-disabled="true" tabindex="-1"><canvas class="voice-wave-unplayed" aria-hidden="true"></canvas><canvas class="voice-wave-played" aria-hidden="true"></canvas><span class="voice-hoverhead" aria-hidden="true" hidden></span><span class="voice-playhead" aria-hidden="true"></span><output class="voice-preview" hidden></output></div><span class="voice-time'+(compact?'':' voice-time-full')+'">—:—</span></div><p class="voice-media-status" role="status"></p><button type="button" class="voice-wave-retry" hidden>'+esc(langText('desktop.retryWaveform'))+'</button>';
 audio.controls=false;audio.hidden=true;audio.preload='none';audio.setAttribute('aria-label',langText('ios.attachOriginalAudio'));element.append(audio);
 const button=element.querySelector('.voice-play'),slider=element.querySelector('[role=slider]'),canvas=element.querySelector('canvas'),head=element.querySelector('.voice-playhead'),time=element.querySelector('.voice-time'),preview=element.querySelector('output'),status=element.querySelector('[role=status]'),hoverhead=element.querySelector('.voice-hoverhead'),waveRetry=element.querySelector('.voice-wave-retry');
 const playbackStatus=document.createElement('p');
 playbackStatus.className='voice-media-status';playbackStatus.setAttribute('role','status');element.append(playbackStatus);
 if(!compact){
  const speed=document.createElement('button'),rates=[1,1.25,1.5,2];
  speed.type='button';speed.className='voice-speed';speed.title=langText('chat.voiceSpeed');
  function setRate(rate){
   audio.defaultPlaybackRate=audio.playbackRate=rate;
   speed.textContent=rate+'×';
   speed.setAttribute('aria-label',langText('chat.voiceSpeedOption',{rate}));
   speed.toggleAttribute('data-adjusted',rate!==1);
  }
  speed.onclick=()=>setRate(rates[(rates.indexOf(audio.playbackRate)+1)%rates.length]);
  setRate(1);time.after(speed);
 }
 let lastPositionPaint='',waveform=null,duration=Number.isFinite(durationHint)&&durationHint>0?durationHint:0,visible=false,disposed=false,loading=localURL?Promise.resolve():null,gesture=null,timer=null,frame=null,requestController=null,waveAttempts=0,mediaDuration=0,pending=0;
 const valid=()=>!disposed&&isCurrent();
 function position(){return Number.isFinite(audio.currentTime)?audio.currentTime:0;}
 function update(){
  if(!valid()||document.hidden)return;
  const current=position(),signature=JSON.stringify([Math.floor(current),duration,audio.paused]);
  const progress=clamp(current/(duration||1),0,1)*100+'%';
  head.style.left=progress;
  element.style.setProperty('--voice-progress',progress);
  if(signature===lastPositionPaint)return;
  lastPositionPaint=signature;
  slider.setAttribute('aria-valuemax',String(duration));
  slider.setAttribute('aria-valuenow',String(Math.min(duration,Math.floor(current))));
  slider.setAttribute('aria-valuetext',duration>0?langText('desktop.audioProgress',{current:clock(current),total:clock(duration)}):langText('desktop.durationUnavailable'));
  slider.setAttribute('aria-disabled',String(duration<=0));
  slider.tabIndex=duration>0?0:-1;
  head.hidden=duration<=0;
  time.textContent=duration>0?(compact?clock(audio.paused&&!current?duration:current):clock(current)+' / '+clock(duration)):'—:—';
  button.textContent=audio.paused?'▶':'Ⅱ';
  button.toggleAttribute('data-playing',!audio.paused);
  button.setAttribute('aria-label',audio.paused?langText('desktop.playOriginalAudio'):langText('desktop.pauseOriginalAudio'));
 }
 function draw(){
  if(!waveform||!valid()||document.hidden)return;const width=Math.max(1,Math.floor(slider.clientWidth)),scale=Math.min(devicePixelRatio||1,2);
  for(const layer of [canvas,element.querySelector('.voice-wave-played')]){
   const color=getComputedStyle(layer).color;
   layer.width=width*scale;layer.height=24*scale;const ctx=layer.getContext('2d');if(!ctx)continue;ctx.scale(scale,scale);ctx.clearRect(0,0,width,24);ctx.fillStyle=color;const bins=waveform.peaks;
   // Preserve the loudest sample in each column, even on a narrow card.
   const count=Math.min(bins.length,Math.max(1,Math.floor(width/4))),step=width/count;
   for(let i=0;i<count;i++){
    const from=Math.floor(i*bins.length/count),to=Math.floor((i+1)*bins.length/count);
    const h=Math.max(2,Math.max(...bins.slice(from,to))*23);
    ctx.beginPath();ctx.roundRect((i+.5)*step-1.2,12-h/2,2.4,h,1.2);ctx.fill();
   }
  }update();
 }
 async function loadWave(){
  if(!valid()||!request||!waveformEnabled||requestController||!waveRetry.hidden)return;
  const controller=requestController=new AbortController();
  try{
   const {waveform:value}=await request('/assets/'+encodeURIComponent(asset.id)+'/waveform',{signal:controller.signal});
   if(!valid()||controller.signal.aborted)return;
   if(value?.status==='queued'||value?.status==='processing'){
    status.textContent=langText('desktop.preparingWaveform');
    if(visible&&waveAttempts++<30)timer=setTimeout(()=>{timer=null;void loadWave();},2000);
    else{status.textContent=langText('desktop.waveformPending');waveRetry.hidden=false;}
    return;
   }
   if(value?.status!=='complete'||!Number.isFinite(value.duration_seconds)||value.duration_seconds<=0||!Array.isArray(value.peaks)||!value.peaks.length||value.peaks.length>256||value.peaks.some(n=>!Number.isFinite(n)||n<0||n>1))throw new Error();
   waveform=value;
   duration=mediaDuration||value.duration_seconds;
   status.textContent='';
   waveRetry.hidden=true;
   slider.dataset.waveform='complete';
   draw();
  }catch{
   if(valid()&&!controller.signal.aborted){
    status.textContent=langText('desktop.waveformUnavailable');
    waveRetry.hidden=false;
   }
  }finally{if(requestController===controller)requestController=null;}
 }
 waveRetry.onclick=()=>{waveAttempts=0;waveRetry.hidden=true;status.textContent=langText('desktop.preparingWaveform');void loadWave();};
 function setWaveformEnabled(enabled){
  if(waveformEnabled===enabled)return;
  waveformEnabled=enabled;
  if(!enabled){
   requestController?.abort();requestController=null;clearTimeout(timer);timer=null;
   waveAttempts=0;status.textContent='';waveRetry.hidden=true;
  }else if(visible&&!document.hidden&&!waveform)void loadWave();
 }
 async function ready(){if(!loading)loading=Promise.resolve().then(loadAudio).then(url=>{if(!valid()){if(url?.startsWith('blob:'))URL.revokeObjectURL(url);return;}if(url)audio.src=url;}).catch(error=>{loading=null;throw error;});await loading;}
 async function seek(value){
  if(!valid())return;
  const intent=++playIntent;
  pending=intent;button.setAttribute('aria-busy','true');playbackStatus.textContent='';
  try{
   await ready();
   if(!valid()||intent!==playIntent)return;
   const target=clamp(value,0,duration||audio.duration||0);
   if(audio.readyState===0&&audio.networkState!==audio.NETWORK_LOADING)audio.load();
   audio.currentTime=target;update();
   await audio.play();
  }catch{
   if(valid()&&intent===playIntent)playbackStatus.textContent=langText('desktop.audioDidNotPlay');
  }finally{
   if(pending===intent){pending=0;button.removeAttribute('aria-busy');}
  }
 }
 button.onclick=()=>{
  if(!valid())return;
  if(!audio.paused||pending&&pending===playIntent){
   playIntent++;pending=0;button.removeAttribute('aria-busy');audio.pause();update();return;
  }
  void seek(audio.ended?0:position());
 };
 audio.addEventListener('play',()=>{if(activeAudio&&activeAudio!==audio)activeAudio.pause();activeAudio=audio;update();animate();});audio.addEventListener('pause',()=>{if(activeAudio===audio)activeAudio=null;cancelAnimationFrame(frame);frame=null;update();});audio.addEventListener('timeupdate',update);audio.addEventListener('ended',update);const updateDuration=()=>{if(Number.isFinite(audio.duration)&&audio.duration>0){duration=mediaDuration=audio.duration;update();}};
 audio.addEventListener('loadedmetadata',updateDuration);if(localURL)audio.addEventListener('durationchange',updateDuration);audio.addEventListener('error',()=>{if(!valid())return;playbackStatus.textContent=langText('desktop.audioCouldNotPlay');
  if(!localURL){if(audio.src.startsWith('blob:'))URL.revokeObjectURL(audio.src);audio.removeAttribute('src');loading=null;}});
 function animate(){if(frame!==null||!visible||document.hidden||audio.paused||!valid())return;frame=requestAnimationFrame(()=>{frame=null;if(!visible||document.hidden||audio.paused||!valid())return;update();animate();});}
 function fractionAt(event){
  const rect=slider.getBoundingClientRect();
  return clamp((event.clientX-rect.left)/Math.max(1,rect.width),0,1);
 }
 function showPreview(event){
  if(duration<=0){preview.hidden=true;hoverhead.hidden=true;return;}
  const fraction=fractionAt(event);
  preview.hidden=false;
  hoverhead.hidden=false;
  preview.style.left='clamp(2ch, '+fraction*100+'%, 100% - 2ch)';
  hoverhead.style.left=fraction*100+'%';
  preview.textContent=clock(fraction*duration);
 }
 slider.addEventListener('pointerdown',event=>{if(event.button!==0||duration<=0||gesture)return;showPreview(event);gesture={id:event.pointerId,x:event.clientX,y:event.clientY,horizontal:false,cancelled:false};try{slider.setPointerCapture?.(event.pointerId);}catch{}});
 slider.addEventListener('pointermove',event=>{if(!gesture){if(event.pointerType==='touch')return;showPreview(event);return;}if(event.pointerId!==gesture.id)return;const dx=Math.abs(event.clientX-gesture.x),dy=Math.abs(event.clientY-gesture.y);if(!gesture.horizontal&&dy>8&&dy>dx){gesture.cancelled=true;preview.hidden=hoverhead.hidden=true;return;}if(dx>8&&dx>dy&&!gesture.cancelled){gesture.horizontal=true;}if(gesture.horizontal){event.preventDefault();showPreview(event);}});
 slider.addEventListener('pointerup',event=>{if(gesture?.id!==event.pointerId)return;const saved=gesture;gesture=null;preview.hidden=true;hoverhead.hidden=true;if(saved.cancelled)return;void seek(fractionAt(event)*duration);});
 slider.addEventListener('pointercancel',()=>{gesture=null;preview.hidden=true;hoverhead.hidden=true;});slider.addEventListener('lostpointercapture',()=>{gesture=null;preview.hidden=true;hoverhead.hidden=true;});slider.addEventListener('pointerleave',()=>{if(!gesture){preview.hidden=true;hoverhead.hidden=true;}});
 slider.addEventListener('keydown',event=>{if(event.key==='Escape'&&gesture){gesture=null;preview.hidden=hoverhead.hidden=true;event.stopPropagation();return;}if(duration<=0)return;const moves={ArrowLeft:-5,ArrowDown:-5,ArrowRight:5,ArrowUp:5,PageDown:-30,PageUp:30};if(Object.hasOwn(moves,event.key)||['Home','End'].includes(event.key)){event.preventDefault();event.stopPropagation();void seek(event.key==='Home'?0:event.key==='End'?duration:position()+moves[event.key]);}else if(event.key===' '||event.key==='Enter'){event.preventDefault();event.stopPropagation();if(!event.repeat)button.click();}});
 const scheme=matchMedia('(prefers-color-scheme: dark)');scheme.addEventListener('change',draw);
 const resize=new ResizeObserver(draw);resize.observe(slider);const theme=new MutationObserver(draw);theme.observe(document.documentElement,{attributes:true,attributeFilter:['class','style','data-theme']});
 const observer=observe&&globalThis.IntersectionObserver?new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;if(visible&&!document.hidden&&!waveform&&!timer)void loadWave();if(visible)animate();else{cancelAnimationFrame(frame);frame=null;clearTimeout(timer);timer=null;}},{rootMargin:'160px'}):null;
 if(observer)observer.observe(element);else{visible=true;void loadWave();}
 const visibility=()=>{if(document.hidden){cancelAnimationFrame(frame);frame=null;clearTimeout(timer);timer=null;}else if(visible){if(waveform)draw();else void loadWave();update();animate();}};document.addEventListener('visibilitychange',visibility);
 if(localURL){
  audio.preload='metadata';audio.src=localURL;
  if(Array.isArray(localPeaks)&&localPeaks.length&&localPeaks.length<=512&&localPeaks.every(n=>Number.isFinite(n)&&n>=0&&n<=1)){
   waveform={peaks:localPeaks};
   slider.dataset.waveform='local';
  }
 }
 update();
 return {element,audio,update,setWaveformEnabled,
  setAsset(value,hint){
   asset=value;
   if(!mediaDuration&&!waveform&&Number.isFinite(hint)&&hint>0)duration=hint;
  },
  dispose(){
   if(disposed)return;
   disposed=true;requestController?.abort();observer?.disconnect();resize.disconnect();theme.disconnect();
   scheme.removeEventListener('change',draw);document.removeEventListener('visibilitychange',visibility);
   clearTimeout(timer);cancelAnimationFrame(frame);audio.pause();
   if(!localURL&&audio.src?.startsWith('blob:'))URL.revokeObjectURL(audio.src);
   audio.removeAttribute('src');
  }
 };
}

export function createVoiceRecords({request,getIdentity,capabilities=()=>({}),loadAudio,onRecord=()=>{},onTranscriptReview,drafts,onError=()=>{}}){
 const entries=new Map(),waveCache=new Map();let identity=null,disposed=false;
 const outside=event=>{for(const entry of entries.values())if(entry.options?.open&&!entry.options.contains(event.target))entry.options.open=false;};document.addEventListener('pointerdown',outside);
 const cachedRequest=async(path,options)=>{const key=identity+path;if(waveCache.has(key))return waveCache.get(key);const response=await request(path,options);if(response.waveform?.status==='complete'){if(waveCache.size>=128)waveCache.delete(waveCache.keys().next().value);waveCache.set(key,response);}return response;};
 const current=bound=>!disposed&&bound===owner(getIdentity());
 function receive(entry, records, incoming) {
  const index=records.findIndex(item=>item.id===incoming.id);
  entry.record=mergeRecordProgress(entry.record,mergeRecordProgress(records[index],incoming));
  if(index>=0)records[index]=entry.record;
  onRecord(entry.record);
 }
 async function openTranscriptEditor(entry,actions,options,root,records,bound){
  if(!current(bound)||actions.querySelector('form'))return;
  options.open=false;
  const saved=structuredClone(entry.record),storage=drafts?.forIdentity?.(getIdentity())||drafts,storageKey='voice-transcript-edit:'+saved.id;
  let draft;
  try{draft=await storage?.read(storageKey)||{text:saved.meta.transcript.text,expected_version:saved.version,baseline_text:saved.text,key:crypto.randomUUID()};}
  catch(error){if(current(bound)){entry.error=langText('desktop.transcriptDraftOpenFailed');sync(root,records);onError(error);}return;}
  if(!current(bound))return;
  if(typeof draft.text!=='string'||!Number.isSafeInteger(draft.expected_version)||!draft.key){entry.error=langText('desktop.transcriptDraftUnverified');sync(root,records);return;}
  if(draft.expected_version!==saved.version)draft.conflict=true;
  if(draft.baseline_text===undefined&&draft.expected_version===saved.version)draft.baseline_text=saved.text;
  const form=document.createElement('form');form.className='voice-transcript-editor';
  form.innerHTML='<label>'+esc(langText('desktop.transcriptDraft'))+'<textarea aria-label="'+esc(langText('desktop.transcriptText'))+'" rows="4"></textarea></label><button type="submit">'+esc(langText('desktop.saveTranscript'))+'</button><button type="button" data-review-latest hidden>'+esc(langText('desktop.reviewLatest'))+'</button><button type="button" data-discard-transcript>'+esc(langText('desktop.discardTranscript'))+'</button><button type="button" data-cancel-edit>'+esc(langText('desktop.cancel'))+'</button><section class="voice-transcript-comparison" hidden></section><span role="status"></span>';
  const input=form.querySelector('textarea'),submit=form.querySelector('[type=submit]'),message=form.querySelector('[role=status]'),reviewButton=form.querySelector('[data-review-latest]'),comparison=form.querySelector('section');
  input.value=draft.text;let writes=Promise.resolve(),submittedText=null,saving=false,latest=null;
  const controls=()=>{submit.disabled=saving||!!draft.conflict;input.disabled=saving;reviewButton.hidden=!draft.conflict;reviewButton.disabled=saving;};
  const persistDraft=()=>{const snapshot=structuredClone(draft);writes=writes.catch(()=>{}).then(()=>storage?.save(storageKey,snapshot));void writes.catch(()=>{if(current(bound))message.textContent=langText('desktop.transcriptDraftUnconfirmed');});return writes;};
  input.oninput=()=>{if(submittedText!==null&&input.value!==submittedText)draft.key=crypto.randomUUID();draft.text=input.value;persistDraft();};
  form.querySelector('[data-cancel-edit]').onclick=async()=>{await writes.catch(()=>{});if(current(bound)){form.remove();sync(root,records);}};
  form.querySelector('[data-discard-transcript]').onclick=async()=>{try{await writes;await storage?.remove(storageKey,{expectedKey:draft.key});if(current(bound)){form.remove();sync(root,records);}}catch{if(current(bound))message.textContent=langText('desktop.retainedDraftRemoveFailed');}};
  async function save(){
   if(saving||draft.conflict||!current(bound))return;
   saving=true;submittedText=draft.text;const sent=structuredClone(draft);controls();
   try{
    await writes;await storage?.save(storageKey,sent);if(!current(bound))return;
    const result=await request('/records/'+encodeURIComponent(saved.id),{method:'PATCH',body:{expected_version:sent.expected_version,transcript_text:sent.text},idempotencyKey:sent.key});if(!current(bound))return;
    if(result.record?.id!==saved.id||result.record.version!==sent.expected_version+1||result.record.text!==sent.baseline_text||result.record.meta?.transcript?.text!==sent.text)throw new Error(langText('desktop.transcriptCorrectionUnconfirmed'));
    await storage?.remove(storageKey,{expectedKey:sent.key});if(!current(bound))return;
    form.remove();receive(entry,records,result.record);sync(root,records);
   }catch(error){
    if(current(bound)){
     if(error.status===409){draft.conflict=true;latest=null;comparison.hidden=true;await persistDraft().catch(()=>{});message.textContent=langText('desktop.savedVersionChanged');}
     else message.textContent=langText('desktop.transcriptSaveUnconfirmed');
    }
   }finally{if(current(bound)){saving=false;controls();}}
  }
  form.onsubmit=event=>{event.preventDefault();void save();};
  reviewButton.onclick=async()=>{
   if(saving||!current(bound))return;saving=true;controls();
   try{
    await writes;const result=await request('/records/'+encodeURIComponent(saved.id));if(!current(bound))return;
    if(result.record?.id!==saved.id||!Number.isSafeInteger(result.record.version)||result.record.version<draft.expected_version)throw new Error(langText('desktop.latestUnconfirmed'));
    latest=structuredClone(result.record);comparison.replaceChildren();comparison.hidden=false;
    for(const [label,text] of [[langText('desktop.latestTranscript',{n:latest.version}),latest.meta?.transcript?.text||langText('desktop.noAttachedTranscript')],[langText('desktop.latestCaption'),latest.text||'']]){const heading=document.createElement('h4'),body=document.createElement('pre');heading.textContent=label;body.textContent=text;comparison.append(heading,body);}
    const apply=document.createElement('button');apply.type='button';apply.textContent=langText('desktop.saveDraftNewVersion');apply.disabled=typeof latest.meta?.transcript?.text!=='string';
    apply.onclick=()=>{if(saving||!latest||!current(bound))return;draft.expected_version=latest.version;draft.baseline_text=latest.text;draft.key=crypto.randomUUID();draft.conflict=false;comparison.hidden=true;controls();void save();};comparison.append(apply);
    receive(entry,records,latest);message.textContent=langText('desktop.draftUnchangedReview');
   }catch{if(current(bound))message.textContent=langText('desktop.latestLoadFailed');}
   finally{if(current(bound)){saving=false;controls();}}
  };
  if(draft.conflict)message.textContent=langText('desktop.retainedDraftNeedsReview');
  actions.hidden=false;actions.append(form);controls();input.focus();
 }
 function sync(root,records){
  const bound=owner(getIdentity());if(bound!==identity){for(const entry of entries.values())entry.player.dispose();entries.clear();waveCache.clear();identity=bound;}
  const values=typeof capabilities==='function'?capabilities():capabilities;
  const active=new Set();
  const byId=new Map(records.map(item=>[item.id,item]));
  for(const slot of root.querySelectorAll('[data-voice-slot]')){
   let record=byId.get(slot.dataset.voiceRecord);const asset=record&&audioAssets(record).find(item=>item.id===slot.dataset.voiceAsset);if(!asset)continue;
   const key=slot.dataset.voiceSlot;active.add(key);let entry=entries.get(key);
   if(!entry){
    entry={record,asset,busy:false,key:null,localAudio:asset.localAudio};
    entry.player=createVoicePlayer({asset,request:cachedRequest,
     waveformEnabled:!entry.localAudio&&values.voice_waveforms===true,
     durationHint:voiceDuration(record,asset),
     loadAudio:()=>entry.localAudio?URL.createObjectURL(entry.localAudio):loadAudio(entry.asset,entry.record),
     isCurrent:()=>current(bound)});
    entries.set(key,entry);
   }
   record=mergeRecordProgress(entry.record,record);
   entry.record=record;entry.asset=asset;entry.localAudio=asset.localAudio;entry.player.setAsset(asset,voiceDuration(record,asset));
   if(slot.firstChild!==entry.player.element)slot.replaceChildren(entry.player.element);
   if(asset.localAudio){entry.player.update();continue;}
   let options=entry.player.element.querySelector('.voice-options');
   if(!options){options=document.createElement('details');options.className='voice-options';options.innerHTML='<summary role="button" aria-expanded="false" aria-label="'+esc(langText('capture.audioOptions'))+'" title="'+esc(langText('capture.audioOptions'))+'">⋯</summary><div class="voice-options-actions"></div>';options.addEventListener('toggle',()=>{
     options.querySelector('summary').setAttribute('aria-expanded',String(options.open));
     if(!options.open)return;
     const {top,bottom}=options.getBoundingClientRect();
     const spaceBelow=window.innerHeight-bottom;
     options.toggleAttribute('data-above',top>spaceBelow&&spaceBelow<optionActions.offsetHeight+8);
    });
    options.addEventListener('keydown',event=>{if(event.key==='Escape'&&options.open){event.preventDefault();event.stopPropagation();options.open=false;options.querySelector('summary').focus();}});entry.player.element.querySelector('.voice-controls').append(options);}
   entry.options=options;
   const optionActions=options.querySelector('.voice-options-actions');
   let actions=entry.player.element.querySelector('.voice-processing');if(!actions){actions=document.createElement('div');actions.className='voice-processing';actions.innerHTML='<span role="status"></span><button type="button"></button><pre hidden></pre>';entry.player.element.append(actions);}
   let sourceLabel=entry.player.element.querySelector('.voice-source-label');if(!sourceLabel){sourceLabel=document.createElement('span');sourceLabel.className='voice-source-label voice-layer';entry.player.element.prepend(sourceLabel);}sourceLabel.hidden=audioAssets(record).length<2;sourceLabel.textContent=asset.filename||langText('ios.originalRecording');entry.player.element.setAttribute('role','group');entry.player.element.setAttribute('aria-label',langText('desktop.originalRecordingNamed',{name:asset.filename||'audio'}));
   const job=visibleVoiceJob(record),label=actions.querySelector('span'),action=entry.action||actions.querySelector('button'),review=entry.review||actions.querySelector('pre');entry.action=action;entry.review=review;
   const jobSelected=!job?false:job.asset_ids?job.asset_ids.includes(asset.id):job.asset_id?job.asset_id===asset.id:audioAssets(record).length===1;
   const hasTranscript=!!record.meta?.transcripts?.[asset.id]||record.meta?.transcript?.original_asset_id===asset.id||audioAssets(record).length===1&&(!!record.meta?.transcript||derivedRecordBody(record));
   const reviewing=jobSelected&&job?.status==='needs_review'&&job.asset_ids?.length===1;
   const running=jobSelected&&job?.review_only&&['queued','processing'].includes(job.status);
   const sidebar=values.transcript_chat===true&&onTranscriptReview&&
    (hasTranscript||reviewing)&&!(jobSelected&&job?.status==='needs_review'&&!reviewing);
   const secondary=sidebar||jobSelected&&job?.status==='needs_review'||!['failed','queued','processing'].includes(job?.status)&&(hasTranscript||jobSelected&&job?.status==='complete');
   if(action.parentNode!==(secondary?optionActions:actions))(secondary?optionActions:actions).append(action);if(review.parentNode!==optionActions)optionActions.append(review);options.hidden=!secondary&&!record.meta?.transcript;label.textContent=(jobSelected?voiceStateLabel(job):['queued','processing'].includes(job?.status)?langText('desktop.anotherTranscribing'):'')||entry.error||'';review.hidden=!jobSelected||job?.status!=='needs_review'||!job.result_text;review.textContent=jobSelected&&job?.status==='needs_review'?(job.asset_ids?.length>1?langText('desktop.proposedTranscript')+'\n':'')+(job.result_text||''):'';
   action.textContent=jobSelected&&job?.status==='failed'?langText('desktop.retryTranscription'):hasTranscript||jobSelected&&job?.status==='needs_review'?langText('desktop.transcribeAgain'):langText('desktop.transcribe');action.disabled=entry.busy||['queued','processing'].includes(job?.status);action.hidden=['queued','processing'].includes(job?.status)||values.voice_jobs!==true&&asset.id!==audioAssets(record)[0]?.id||values.voice_jobs!==true&&(values.voice!==true||!!record.text&&!derivedRecordBody(record));
   if(sidebar){
    review.hidden=true;review.textContent='';
    if(reviewing||running){
     label.textContent='';
     action.textContent=running?langText('desktop.viewTranscription'):langText('desktop.reviewInTormie');
     action.disabled=false;action.hidden=false;
    }
    if(record.pendingEdit||record.pendingSync)action.disabled=true;
   }
   action.onclick=async()=>{
    if(sidebar&&current(bound)){
     options.open=false;
     onTranscriptReview(record,{assetID:asset.id,key:crypto.randomUUID(),version:record.version,updatedAt:record.updated_at,
      onRecord:saved=>{if(current(bound)&&saved.id===record.id)onRecord(saved);}});
     return;
    }
    if(entry.busy||!current(bound))return;entry.busy=true;entry.error='';sync(root,records);const saved=structuredClone(entry.record),storage=drafts?.forIdentity?.(getIdentity())||drafts,storageKey='voice-job:'+saved.id+':'+asset.id;try{
    let intent=await storage?.read(storageKey);if(!current(bound))return;
    if(!intent){intent={expected_version:saved.version,...observedSource(saved),asset_id:asset.id,key:crypto.randomUUID()};await storage?.save(storageKey,intent);}entry.key=intent.key;
    const result=await request('/records/'+encodeURIComponent(saved.id)+(values.voice_jobs===true?'/transcription':'/transcript'),{method:'POST',...guardUnstampedSource(intent),body:{expected_version:intent.expected_version,...observedSource({updated_at:intent.expected_updated_at}),asset_id:intent.asset_id},idempotencyKey:intent.key});if(!current(bound))return;
    if(result.record?.id!==saved.id||result.record.version<intent.expected_version||values.voice_jobs===true&&!result.job?.id)throw new Error(langText('desktop.transcriptionUnconfirmed'));
    await storage?.remove(storageKey);if(!current(bound))return;entry.key=null;receive(entry,records,result.record);
   }catch(error){if(current(bound)){entry.error=error.status===409?langText('desktop.transcriptionConflict'):langText('desktop.transcriptionDidNotFinish');if(error.status===409)await storage?.remove(storageKey);onError(error);}}finally{if(current(bound)){entry.busy=false;sync(root,records);}}};
   let editAction=optionActions.querySelector('[data-edit-transcript]');
   const attached=asset.id===audioAssets(record)[0]?.id&&values.voice_jobs===true&&!derivedRecordBody(record)&&typeof record.meta?.transcript?.text==='string';
   if(attached&&!editAction){
    editAction=document.createElement('button');editAction.type='button';editAction.dataset.editTranscript='';editAction.textContent=langText('desktop.editTranscript');optionActions.append(editAction);
    editAction.onclick=()=>openTranscriptEditor(entry,actions,options,root,records,bound);
   }else if(editAction)editAction.hidden=!attached;
   options.hidden=(!secondary||action.hidden)&&!attached&&review.hidden;
   actions.hidden=!label.textContent&&secondary&&!actions.querySelector('form');
   entry.player.setWaveformEnabled(values.voice_waveforms===true);entry.player.update();
  }
  for(const [key,entry] of entries)if(!active.has(key)){entry.player.dispose();entries.delete(key);}
 }
 function reset(){for(const entry of entries.values())entry.player.dispose();entries.clear();waveCache.clear();identity=null;}
 return {sync,reset,dispose(){disposed=true;document.removeEventListener('pointerdown',outside);reset();}};
}
