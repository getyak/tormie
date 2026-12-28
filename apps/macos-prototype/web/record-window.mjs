import {createVoicePlayer,voiceDuration} from './voice-player.mjs';
import {desktopCard,desktopMarkdown} from './desktop-view.mjs';
import {createInlineCardEditor} from './desktop-inline-editor.mjs';
import {icon} from './desktop-icons.mjs';
import {escapeHTML} from './api.mjs';
import {writingAnchor} from './writing-editor.mjs';
import { derivedRecordBody, readableNoteText } from './record-text-layer.mjs';
import { createMacWorkspaceHost } from './shared-workspace-host.mjs';
const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
const recordID=params.get('record'),version=Number(params.get('version')),workspaceKey=params.get('workspace'),generation=Number(params.get('epoch')),native=params.get('native')==='1';
const players=[],requests=new Map();let account=null,record=null,retired=false,floating=false,monitor=null;
const owner=()=>JSON.stringify([account?.workspaceKey,account?.generation]);
const current=()=>!retired&&account?.workspaceKey===workspaceKey&&account?.generation===generation;
function nativeRequest(kind,payload={}){
 if(!current()||!window.webkit?.messageHandlers?.tormie)return Promise.resolve({cancelled:true});
 const id=crypto.randomUUID(),identity=owner();return new Promise(resolve=>{requests.set(id,{resolve,identity});window.webkit.messageHandlers.tormie.postMessage({id,kind,workspaceKey,generation,...payload});});
}
window.addEventListener('tormie-native-result',event=>{const pending=requests.get(event.detail.id);requests.delete(event.detail.id);if(pending)pending.resolve(current()&&pending.identity===owner()?event.detail:{cancelled:true});});
window.addEventListener('tormie-record-window-state',event=>{floating=!!event.detail?.floating;$('float').setAttribute('aria-pressed',String(floating));});
const host=createMacWorkspaceHost({getState:()=>({account,workspaceKey}),nativeRequest:native?nativeRequest:undefined,onSaved:()=>{$('notice').textContent='Saved. This window shows the earlier version.';},onError:error=>{$('notice').textContent=error.message;}});
const desktop=host.desktopHost();
let earlier=false,pending=null,checking=false,intent,receipt;
async function saveLocalEdit(id,payload){
 const result=await desktop.saveLocalEdit(id,payload);
 receipt=payload.receipt;
 return result;
}
const inline=createInlineCardEditor({
 getIdentity:()=>current()?owner():null,
 getRecord:id=>id===recordID?record:null,
 storage:()=>host.cardEdits,editMedia:()=>({...desktop.editMedia,saveLocalEdit}),noteToolsHost:desktop,
 liveFormatting:true,iconSave:true,icon,escape:escapeHTML,onChange:renderCard,
 async saveRecord(id,payload){
  const signature=JSON.stringify(payload);
  if(intent?.signature!==signature)intent={signature,receipt:crypto.randomUUID()};
  const result=await saveLocalEdit(id,{...payload,receipt:intent.receipt});
  if(result.record?.id!==id||(result.record.pendingEdit?.text??result.record.text)!==payload.text)
   throw Error('The local edit could not be confirmed. Your draft is kept.');
  intent=null;
  return result.record;
 },
 onSaved(saved){
  if(!current())return;
  pending=saved.pendingEdit??saved;
  if(pending&&record)record={...record,pendingEdit:pending};
  $('notice').textContent='Saved on this Mac. Waiting to sync.';
  renderCard();
  void checkSavedVersion();
 }
});

function renderCard(){
 const editing=inline.isEditing(recordID);
 const stamp=record.captured_at||record.created_at||record.createdAt;
 const text=pending?.text??readableNoteText(record);
 inline.beforeRender();
 $('card').innerHTML=desktopCard({
  id:recordID,timestamp:stamp,label:'Note',stampTitle:stamp?new Date(stamp).toLocaleString():'',
  writing:editing?'':desktopMarkdown(text,{id:recordID,tags:record.tags||[],interactiveTags:false}),
  editor:editing?inline.markup(recordID):null
 });
 const body=$('card').querySelector('.record-body');
 if(body){
  body.id='original';
  body.setAttribute('aria-label',pending?'Saved edit':derivedRecordBody(record)?'Derived transcript':'Original note');
  if(!pending)body.setAttribute('aria-describedby','provenance');
 }
 inline.attach($('card'));
}

// A queued edit may be offline. Never share its preview as the old original
// or move an exact-version window to a different edit made on another device.
async function checkSavedVersion(){
 if(!current()||!pending||!receipt||checking||inline.isEditing(recordID))return;
 checking=true;
 try{
  const status=await api('records/'+recordID+'/card?version='+version+'&editReceipt='+encodeURIComponent(receipt));
  if(status.pending)return;
  receipt=null;
  if(!status.confirmed){
   $('notice').textContent='Review this edit in Notes before continuing.';
   return;
  }
  if(native){
   const result=await nativeRequest('openRecordWindow',{recordID,version:version+1,floating,afterEdit:true});
   if(result?.error)$('notice').textContent='Saved. Open the updated card in Notes.';
  }else{
   params.set('version',String(version+1));
   location.replace(location.pathname+'?'+params);
  }
 }catch{/* The saved preview remains visible while the helper reconnects. */}
 finally{checking=false;}
}

function edit(point){
 if(!record||inline.isEditing(recordID))return;
 if(account.status!=='signed_in')throw Error('Sign in to edit this account note.');
 if(earlier)throw Error('Open the latest version in Notes to edit it.');
 const range=point?document.caretRangeFromPoint?.(point.clientX,point.clientY):document.getSelection()?.rangeCount?document.getSelection().getRangeAt(0):null;
 return inline.start(pending?{...record,pendingEdit:pending}:record,0,writingAnchor($('original'),range));
}
$('card').addEventListener('dblclick',event=>{
 if(!event.target.closest('.record-body')||event.target.closest('a,button,input,textarea,[contenteditable],audio,video,summary'))return;
 event.preventDefault();
 void run(()=>edit(event));
});
async function retire(){if(retired)return;retired=true;for(const player of players)player.dispose();clearInterval(monitor);inline.reset();$('card').replaceChildren();$('original-files').replaceChildren();$('provenance').textContent='';$('source-kind').textContent='';$('notice').textContent='The workspace changed. Reopen this note in your current workspace.';document.querySelectorAll('header button:not(#close)').forEach(button=>button.disabled=true);for(const pending of requests.values())pending.resolve({cancelled:true});requests.clear();await host.dispose();}
async function api(path){const response=await fetch('/api/'+path,{credentials:'same-origin',headers:{'X-Tormie-Prototype':'1','X-Tormie-Workspace':workspaceKey,'X-Tormie-Epoch':String(generation)}});const body=await response.json();if(!response.ok)throw new Error(body.error||'This saved version is unavailable.');if(!current())throw new Error('The workspace changed.');return body;}
async function run(work){try{if(current())await work();}catch(error){if(current())$('notice').textContent=error.message;}}
$('share').onclick=()=>run(()=>{
 if(pending||inline.isEditing(recordID))throw Error('Finish saving before sharing this note.');
 return host.shareNote(record);
});
$('edit').onclick=()=>run(()=>edit());
$('inspect').onclick=()=>run(()=>{if(account.status!=='signed_in')throw new Error('Open this note’s menu in the main window to inspect saved versions.');return host.open('records',{source:{record_id:record.id,version:record.version,quote:record.text,purpose:'reference'}});});
$('float').hidden=!native;$('float').onclick=()=>run(async()=>{const result=await nativeRequest('setRecordFloating',{floating:!floating});if(result?.error)throw new Error(result.error);if(result?.ok){floating=!!result.floating;$('float').setAttribute('aria-pressed',String(floating));}});
$('close').onclick=()=>native?void nativeRequest('closeRecordWindow'):window.close();
for(const control of document.querySelectorAll('header button:not(#close)'))control.disabled=true;
try{
 if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(recordID||'')||!Number.isSafeInteger(version)||version<1||!workspaceKey||!Number.isSafeInteger(generation)||generation<0)throw new Error('Choose a saved note version.');
 const status=await fetch('/api/account/status',{credentials:'same-origin'}).then(response=>response.json());account=status.account;if(!current()){await retire();}else{
  const result=await api('records/'+recordID+'/card?version='+version);record=result.record;
  if(record.id!==recordID||record.version!==version)throw new Error('This exact saved version is unavailable.');
  const derived=derivedRecordBody(record);
  $('source-kind').textContent=[derived && 'Transcript',record.synthetic && 'Synthetic example'].filter(Boolean).join(' · ');
  $('provenance').textContent=(derived?'Derived transcript':'Original note')+' · Version '+version+(record.synthetic?' · Synthetic example':'');
  earlier=result.latestVersion>version;
  $('notice').textContent=earlier?'Viewing an earlier version.':'';
  renderCard();
  for(const asset of record.assets||[]){
   if(!/^[a-f\d-]{36}$/i.test(asset.id||''))continue;
   // This window keeps one exact saved version, so each original is confirmed against that version.
   const query=new URLSearchParams({workspace:workspaceKey,epoch:generation,record:recordID,version:String(version)}),url='/api/account/assets/'+encodeURIComponent(asset.id)+'?'+query,type=asset.mime_type||asset.mimeType||'',container=document.createElement('div'),label=document.createElement('p');label.textContent=asset.filename||'Original file';container.append(label);
   // The service derives a WebP preview for HEIC too, which no browser renders from the original bytes.
   const heic=/^image\/hei[cf]$/i.test(type)&&account.capabilities?.image_previews===true;
   if(heic||/^image\/(?:png|jpeg|gif|webp|avif|bmp)$/.test(type)){
    const image=document.createElement('img');image.alt=asset.filename||'Original image';image.decoding='async';
    if(heic){const previewQuery=new URLSearchParams(query);previewQuery.set('size','1600');
     image.onerror=()=>{image.remove();const note=document.createElement('p');note.setAttribute('role','status');note.textContent='Preview unavailable. Download the original to view this photo.';container.insertBefore(note,download);};
     image.src='/api/account/assets/'+encodeURIComponent(asset.id)+'/preview?'+previewQuery;}
    else image.src=url;
    container.append(image);
   }
   else if(type.startsWith('audio/')){
    const player=createVoicePlayer({asset,durationHint:voiceDuration(record,asset),waveformEnabled:false,
     isCurrent:current,loadAudio:()=>url});
    players.push(player);container.append(player.element);
   }
   else if(type.startsWith('video/')){const media=document.createElement('video');media.controls=true;media.preload='none';media.setAttribute('aria-label',asset.filename||'Original recording');media.src=url;container.append(media);}
   const download=document.createElement('button');download.type='button';download.textContent='Download original';download.onclick=()=>run(async()=>{const response=await fetch(url,{credentials:'same-origin'});if(!response.ok)throw new Error('This original file is unavailable.');const blob=await response.blob();if(current())await host.exportFile({blob,filename:asset.filename||'original',isCurrent:current});});container.append(download);$('original-files').append(container);
  }
  // Module dependencies can finish after WebKit's didFinish notification.
  // Read the actual level once our result listener is installed.
  if(native){const state=await nativeRequest('getRecordWindowState',record.assets?.length?{}:{readingHeight:$('app').offsetHeight});if(current()&&state?.ok){floating=!!state.floating;$('float').setAttribute('aria-pressed',String(floating));}}
  if(!current())throw new Error('The workspace changed.');
  for(const control of document.querySelectorAll('header button'))control.disabled=false;
  monitor=setInterval(async()=>{try{const next=await fetch('/api/account/status',{credentials:'same-origin'}).then(response=>response.json());if(next.account?.workspaceKey!==workspaceKey||next.account?.generation!==generation)await retire();else await checkSavedVersion();}catch{/* A temporary connection failure retains this selected source. */}},1500);
 }
}catch(error){$('notice').textContent=error.message;}
window.addEventListener('pagehide',()=>{void retire();},{once:true});
