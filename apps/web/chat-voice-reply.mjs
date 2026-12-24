// Chat voice replies. The account asset loads only when someone presses play;
// nothing downloads or decodes with the message page.
import {activeTranslator} from './interface-language.mjs';
const langText=(key,args={})=>activeTranslator()(key,args);
const clock=value=>{const seconds=Math.max(0,Math.floor(Number.isFinite(value)?value:0));return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');};
const ICON_PLAY='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 5.8v12.4L18.6 12z"/></svg>';
const ICON_PAUSE='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 5.5h3.2v13H7.5zm5.8 0h3.2v13h-3.2z"/></svg>';
let active=null;
const mounted=new Set();
function waveHeights(seed){
 let hash=2166136261;
 for(const char of String(seed||''))hash=Math.imul(hash^char.codePointAt(0),16777619)>>>0;
 return Array.from({length:26},(_,index)=>0.28+(((hash>>>(index%24))^(index*2654435761))>>>0)%68/100);
}
export function createVoiceReplyPlayer({reply,loadAudio,isCurrent=()=>true,onDispose=()=>{}}={}){
 if(!reply||typeof reply.asset_id!=='string'||typeof loadAudio!=='function')return null;
 const element=document.createElement('section');element.className='chat-voice-reply';element.dataset.assetId=reply.asset_id;
 element.setAttribute('role','group');element.setAttribute('aria-label',langText('chat.voiceReply'));
 const button=document.createElement('button');button.type='button';button.className='voice-reply-play';button.setAttribute('aria-label',langText('chat.voiceReplyPlay'));button.innerHTML=ICON_PLAY;
 const wave=document.createElement('span');wave.className='voice-reply-wave';wave.setAttribute('role','slider');wave.setAttribute('aria-label',langText('chat.voiceReplyPosition'));wave.setAttribute('aria-valuemin','0');wave.setAttribute('aria-valuemax','0');wave.setAttribute('aria-valuenow','0');wave.setAttribute('aria-disabled','true');wave.tabIndex=-1;
 const bars=waveHeights(reply.asset_id).map((height,index)=>{const bar=document.createElement('i');bar.style.setProperty('--h',Math.round(height*100)+'%');bar.dataset.bar=String(index);wave.append(bar);return bar;});
 const time=document.createElement('span');time.className='voice-reply-time';time.textContent='0:00';
 const status=document.createElement('span');status.className='voice-reply-status';status.setAttribute('role','status');
 const audio=document.createElement('audio');audio.preload='metadata';audio.setAttribute('aria-label',langText('chat.voiceReplyAudio'));audio.hidden=true;
 element.append(button,wave,time,audio,status);
 let duration=Number.isFinite(reply.duration_seconds)&&reply.duration_seconds>0?reply.duration_seconds:0;
 let loading=null,url=null,disposed=false,failed=false;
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
  button.setAttribute('aria-label',langText(paused?'chat.voiceReplyPlay':'chat.voiceReplyPause'));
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
   audio.src=url;audio.load();
  }).catch(error=>{failed=true;if(owned())setStatus(langText('chat.voiceReplyUnavailable'));throw error;}).finally(()=>{loading=null;if(owned())update();});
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
  }catch{if(owned()&&failed)setStatus(langText('chat.voiceReplyUnavailable'));}
  if(owned())update();
 }
 button.onclick=()=>{void toggle();};
 audio.addEventListener('play',()=>{if(active&&active!==audio)active.pause();active=audio;update();});
 audio.addEventListener('pause',()=>{if(active===audio)active=null;update();});
 audio.addEventListener('ended',()=>{if(active===audio)active=null;update();});
 audio.addEventListener('timeupdate',update);
 const syncDuration=()=>{if(Number.isFinite(audio.duration)&&audio.duration>0){duration=audio.duration;update();}};
 audio.addEventListener('loadedmetadata',syncDuration);audio.addEventListener('durationchange',syncDuration);
 audio.addEventListener('error',()=>{if(!owned()||!audio.getAttribute('src'))return;setStatus(langText('chat.voiceReplyCouldNotPlay'));});
 const seek=(fraction,{play=true}={})=>{
  if(!owned()||duration<=0||!audio.getAttribute('src'))return;
  const target=Math.min(duration,Math.max(0,fraction*duration));
  audio.currentTime=target;update();
  if(play&&audio.paused)void audio.play().catch(()=>{});
 };
 wave.addEventListener('click',event=>{
  if(duration<=0||!audio.getAttribute('src'))return;
  const rect=wave.getBoundingClientRect();
  if(!rect.width)return;
  seek((event.clientX-rect.left)/rect.width);
 });
 wave.addEventListener('keydown',event=>{
  if(duration<=0||!audio.getAttribute('src'))return;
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
   audio.pause();audio.removeAttribute('src');try{audio.load();}catch{}
   if(url&&onDispose)onDispose(url);
   if(url?.startsWith('blob:'))URL.revokeObjectURL(url);
  }};
 mounted.add(player);update();
 return player;
}
/** Release players whose message rows were replaced so detached audio stops. */
export function pruneVoiceReplyPlayers(root){
 for(const player of [...mounted])if(!root.contains(player.element))player.dispose();
}
export function disposeVoiceReplyPlayers(){for(const player of [...mounted])player.dispose();}
