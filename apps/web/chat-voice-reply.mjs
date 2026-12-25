// Chat voice bubbles. The account asset loads only when someone presses play;
// nothing downloads or decodes with the message page.
import {activeTranslator} from './interface-language.mjs';
const langText=(key,args={})=>activeTranslator()(key,args);
const clock=value=>{const seconds=Math.max(0,Math.floor(Number.isFinite(value)?value:0));return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');};
const ICON_PLAY='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 5.8v12.4L18.6 12z"/></svg>';
const ICON_PAUSE='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 5.5h3.2v13H7.5zm5.8 0h3.2v13h-3.2z"/></svg>';
const ICON_MORE='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18.5" cy="12" r="1.7"/></svg>';
const LABELS={
 reply:{group:'chat.voiceReply',play:'chat.voiceReplyPlay',pause:'chat.voiceReplyPause',position:'chat.voiceReplyPosition',audio:'chat.voiceReplyAudio',unavailable:'chat.voiceReplyUnavailable',couldNotPlay:'chat.voiceReplyCouldNotPlay',options:'chat.voiceReplyOptions'},
 message:{group:'chat.voiceMessage',play:'chat.voiceMessagePlay',pause:'chat.voiceMessagePause',position:'chat.voiceMessagePosition',audio:'chat.voiceMessageAudio',unavailable:'chat.voiceMessageUnavailable',couldNotPlay:'chat.voiceMessageCouldNotPlay',options:'chat.voiceMessageOptions'},
};
let active=null;
const mounted=new Set();
function waveHeights(seed){
 let hash=2166136261;
 for(const char of String(seed||''))hash=Math.imul(hash^char.codePointAt(0),16777619)>>>0;
 return Array.from({length:26},(_,index)=>0.28+(((hash>>>(index%24))^(index*2654435761))>>>0)%68/100);
}
export function createVoiceReplyPlayer({reply,loadAudio,isCurrent=()=>true,onDispose=()=>{},variant='reply'}={}){
 if(!reply||typeof reply.asset_id!=='string'||typeof loadAudio!=='function')return null;
 const labels=LABELS[variant]||LABELS.reply;
 const element=document.createElement('section');element.className='chat-voice-reply'+(variant==='message'?' chat-voice-message':'');element.dataset.assetId=reply.asset_id;element.dataset.voiceVariant=variant;
 element.setAttribute('role','group');element.setAttribute('aria-label',langText(labels.group));
 const button=document.createElement('button');button.type='button';button.className='voice-reply-play';button.setAttribute('aria-label',langText(labels.play));button.innerHTML=ICON_PLAY;
 const wave=document.createElement('span');wave.className='voice-reply-wave';wave.setAttribute('role','slider');wave.setAttribute('aria-label',langText(labels.position));wave.setAttribute('aria-valuemin','0');wave.setAttribute('aria-valuemax','0');wave.setAttribute('aria-valuenow','0');wave.setAttribute('aria-disabled','true');wave.tabIndex=-1;
 const bars=waveHeights(reply.asset_id).map((height,index)=>{const bar=document.createElement('i');bar.style.setProperty('--h',Math.round(height*100)+'%');bar.dataset.bar=String(index);wave.append(bar);return bar;});
 const time=document.createElement('span');time.className='voice-reply-time';time.textContent='0:00';
 const more=document.createElement('button');more.type='button';more.className='voice-reply-more';more.setAttribute('aria-haspopup','menu');more.setAttribute('aria-expanded','false');more.setAttribute('aria-label',langText(labels.options));more.innerHTML=ICON_MORE;
 const menu=document.createElement('div');menu.className='voice-reply-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label',langText('chat.voiceSpeed'));menu.hidden=true;
 const menuTitle=document.createElement('span');menuTitle.className='voice-reply-menu-title';menuTitle.setAttribute('aria-hidden','true');menuTitle.textContent=langText('chat.voiceSpeed');menu.append(menuTitle);
 const status=document.createElement('span');status.className='voice-reply-status';status.setAttribute('role','status');
 const audio=document.createElement('audio');audio.preload='metadata';audio.setAttribute('aria-label',langText(labels.audio));audio.hidden=true;
 const SPEEDS=[1,1.5,2];
 let speed=1;
 const closeMenu=(restoreFocus=false)=>{if(menu.hidden)return;menu.hidden=true;more.setAttribute('aria-expanded','false');if(restoreFocus)more.focus({preventScroll:true});};
 const speedOptions=SPEEDS.map(rate=>{
  const option=document.createElement('button');option.type='button';option.className='voice-reply-speed';option.dataset.rate=String(rate);option.textContent=rate+'\u00d7';
  option.setAttribute('role','menuitemradio');option.setAttribute('aria-checked',String(rate===speed));option.setAttribute('aria-label',langText('chat.voiceSpeedOption',{rate}));
  option.onclick=()=>{speed=rate;audio.playbackRate=rate;audio.defaultPlaybackRate=rate;for(const entry of speedOptions)entry.setAttribute('aria-checked',String(Number(entry.dataset.rate)===rate));closeMenu(true);};
  menu.append(option);return option;
 });
 element.append(button,wave,time,more,menu,audio,status);
 let duration=Number.isFinite(reply.duration_seconds)&&reply.duration_seconds>0?reply.duration_seconds:0;
 let loading=null,url=null,disposed=false,failed=false,drag=null,moved=false;
 const owned=()=>!disposed&&isCurrent();
 const setStatus=message=>{status.textContent=message||'';status.hidden=!message;};
 function update(){
  if(disposed)return;
  const current=Number.isFinite(audio.currentTime)?audio.currentTime:0;
  const fraction=duration>0?Math.min(1,Math.max(0,current/duration)):0;
  for(const bar of bars)bar.classList.toggle('is-played',Number(bar.dataset.bar)+0.5<=fraction*bars.length);
  wave.style.setProperty('--progress',(fraction*100).toFixed(2)+'%');
  const paused=audio.paused;
  element.dataset.state=paused?(audio.ended?'ended':'paused'):'playing';
  button.innerHTML=paused?ICON_PLAY:ICON_PAUSE;
  button.setAttribute('aria-label',langText(paused?labels.play:labels.pause));
  button.disabled=!!loading;
  time.textContent=duration>0?(current>0&&!paused?clock(current)+' / '+clock(duration):clock(duration)):'0:00';
  wave.setAttribute('aria-disabled',String(duration<=0));
  wave.tabIndex=duration>0?0:-1;
  wave.setAttribute('aria-valuemax',String(Math.round(duration)));
  wave.setAttribute('aria-valuenow',String(Math.round(current)));
  wave.setAttribute('aria-valuetext',duration>0?langText('desktop.audioProgress',{current:clock(current),total:clock(duration)}):langText('desktop.durationUnavailable'));
 }
 function loadedAudio(){
  if(audio.getAttribute('src'))return Promise.resolve();
  if(loading)return loading;
  setStatus('');
  failed=false;
  loading=Promise.resolve().then(()=>loadAudio()).then(result=>{
   if(!owned()){if(result?.dispose)result.dispose();else if(typeof result==='string'&&result.startsWith('blob:'))URL.revokeObjectURL(result);return;}
   if(!result)throw new Error('unavailable');
   url=typeof result==='string'?result:result.url;
   if(!url)throw new Error('unavailable');
   audio.src=url;audio.playbackRate=speed;audio.defaultPlaybackRate=speed;audio.load();
  }).catch(error=>{failed=true;if(owned())setStatus(langText(labels.unavailable));throw error;}).finally(()=>{loading=null;if(owned())update();});
  update();
  return loading;
 }
 async function toggle(){
  if(!owned()||loading)return;
  if(!audio.paused){audio.pause();return;}
  try{
   await loadedAudio();if(!owned())return;
   if(audio.ended)audio.currentTime=0;
   await audio.play();
  }catch{if(owned()&&failed)setStatus(langText(labels.unavailable));}
  if(owned())update();
 }
 button.onclick=()=>{closeMenu();void toggle();};
 more.onclick=()=>{
  if(!menu.hidden){closeMenu();return;}
  menu.hidden=false;more.setAttribute('aria-expanded','true');
  speedOptions.find(option=>option.getAttribute('aria-checked')==='true')?.focus({preventScroll:true});
 };
 menu.addEventListener('keydown',event=>{
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  event.preventDefault();
  const index=speedOptions.indexOf(document.activeElement);
  const next=event.key==='Home'?0:event.key==='End'?speedOptions.length-1:(index+(event.key==='ArrowDown'?1:-1)+speedOptions.length)%speedOptions.length;
  speedOptions[next]?.focus({preventScroll:true});
 });
 const onDocumentPointer=event=>{if(!menu.hidden&&!element.contains(event.target))closeMenu();};
 const onElementKey=event=>{if(event.key==='Escape'&&!menu.hidden){event.preventDefault();event.stopPropagation();closeMenu(true);}};
 document.addEventListener('pointerdown',onDocumentPointer);
 element.addEventListener('keydown',onElementKey);
 audio.addEventListener('play',()=>{if(active&&active!==audio)active.pause();active=audio;update();});
 audio.addEventListener('pause',()=>{if(active===audio)active=null;update();});
 audio.addEventListener('ended',()=>{if(active===audio)active=null;update();});
 audio.addEventListener('timeupdate',update);
 const syncDuration=()=>{if(Number.isFinite(audio.duration)&&audio.duration>0){duration=audio.duration;update();}};
 audio.addEventListener('loadedmetadata',syncDuration);audio.addEventListener('durationchange',syncDuration);
 audio.addEventListener('error',()=>{if(!owned()||!audio.getAttribute('src'))return;setStatus(langText(labels.couldNotPlay));});
 const seek=(fraction,{play=true}={})=>{
  if(!owned()||duration<=0||!audio.getAttribute('src'))return;
  const target=Math.min(duration,Math.max(0,fraction*duration));
  audio.currentTime=target;update();
  if(play&&audio.paused)void audio.play().catch(()=>{});
 };
 const fractionAt=event=>{const rect=wave.getBoundingClientRect();return rect.width?Math.min(1,Math.max(0,(event.clientX-rect.left)/rect.width)):0;};
 const ready=()=>duration>0&&!!audio.getAttribute('src');
 wave.addEventListener('click',event=>{
  if(moved){moved=false;return;}
  if(!ready())return;
  const fraction=fractionAt(event);
  if(Number.isFinite(fraction))seek(fraction);
 });
 // A horizontal drag previews its target and plays from the released position.
 // Vertical scroll and cancelled gestures never seek.
 wave.addEventListener('pointerdown',event=>{
  if(event.button!==0||!ready())return;
  drag={id:event.pointerId,x:event.clientX};moved=false;
  try{wave.setPointerCapture(event.pointerId);}catch{}
 });
 wave.addEventListener('pointermove',event=>{
  if(!drag||drag.id!==event.pointerId)return;
  if(Math.abs(event.clientX-drag.x)>3)moved=true;
  if(moved){event.preventDefault();wave.style.setProperty('--preview',(fractionAt(event)*100).toFixed(2)+'%');}
 });
 const finishDrag=event=>{
  if(!drag||drag.id!==event.pointerId)return;
  const wasMoved=moved;drag=null;wave.style.removeProperty('--preview');
  if(!wasMoved)return;
  moved=false;
  if(event.type==='pointerup'){event.preventDefault();seek(fractionAt(event));}
 };
 wave.addEventListener('pointerup',finishDrag);
 wave.addEventListener('pointercancel',event=>{if(!drag||drag.id!==event.pointerId)return;drag=null;moved=false;wave.style.removeProperty('--preview');});
 wave.addEventListener('keydown',event=>{
  if(!ready())return;
  const moves={ArrowLeft:-5,ArrowDown:-5,ArrowRight:5,ArrowUp:5,PageDown:-30,PageUp:30};
  if(Object.hasOwn(moves,event.key)||['Home','End'].includes(event.key)){
   event.preventDefault();
   const current=Number.isFinite(audio.currentTime)?audio.currentTime:0;
   seek((event.key==='Home'?0:event.key==='End'?duration:Math.min(duration,Math.max(0,current+moves[event.key])))/duration,{play:false});
  }else if(event.key===' '||event.key==='Enter'){event.preventDefault();void toggle();}
 });
 const player={element,audio,update,
  dispose(){
   if(disposed)return;disposed=true;mounted.delete(player);
   if(active===audio)active=null;
   document.removeEventListener('pointerdown',onDocumentPointer);element.removeEventListener('keydown',onElementKey);
   drag=null;wave.style.removeProperty('--preview');
   audio.pause();audio.removeAttribute('src');try{audio.load();}catch{}
   if(url&&onDispose)onDispose(url);
   if(url?.startsWith('blob:'))URL.revokeObjectURL(url);
  }};
 mounted.add(player);update();
 return player;
}
/** Release players whose message rows were replaced so detached audio stops. */
export function pruneVoiceReplyPlayers(...roots){
 for(const player of [...mounted])if(!roots.some(root=>root?.contains(player.element)))player.dispose();
}
export function disposeVoiceReplyPlayers(){for(const player of [...mounted])player.dispose();}
