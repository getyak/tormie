import { noteMarkdown } from './markdown.mjs';
import { createMacWorkspaceHost } from './shared-workspace-host.mjs';
const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
const recordID=params.get('record'),version=Number(params.get('version')),workspaceKey=params.get('workspace'),generation=Number(params.get('epoch')),native=params.get('native')==='1';
const requests=new Map();let account=null,record=null,retired=false,floating=false,monitor=null;
const owner=()=>JSON.stringify([account?.workspaceKey,account?.generation]);
const current=()=>!retired&&account?.workspaceKey===workspaceKey&&account?.generation===generation;
function nativeRequest(kind,payload={}){
 if(!current()||!window.webkit?.messageHandlers?.tormie)return Promise.resolve({cancelled:true});
 const id=crypto.randomUUID(),identity=owner();return new Promise(resolve=>{requests.set(id,{resolve,identity});window.webkit.messageHandlers.tormie.postMessage({id,kind,workspaceKey,generation,...payload});});
}
window.addEventListener('tormie-native-result',event=>{const pending=requests.get(event.detail.id);requests.delete(event.detail.id);if(pending)pending.resolve(current()&&pending.identity===owner()?event.detail:{cancelled:true});});
window.addEventListener('tormie-record-window-state',event=>{floating=!!event.detail?.floating;$('float').setAttribute('aria-pressed',String(floating));});
const host=createMacWorkspaceHost({getState:()=>({account,workspaceKey}),nativeRequest:native?nativeRequest:undefined,onSaved:()=>{$('notice').textContent='Your change was saved. This window keeps the selected original version.';},onError:error=>{$('notice').textContent=error.message;}});
async function retire(){if(retired)return;retired=true;clearInterval(monitor);$('original').replaceChildren();$('original-files').replaceChildren();$('provenance').textContent='';$('notice').textContent='The workspace changed. Reopen this note in your current workspace.';document.querySelectorAll('header button:not(#close)').forEach(button=>button.disabled=true);for(const pending of requests.values())pending.resolve({cancelled:true});requests.clear();await host.dispose();}
async function api(path){const response=await fetch('/api/'+path,{credentials:'same-origin',headers:{'X-Tormie-Prototype':'1','X-Tormie-Workspace':workspaceKey,'X-Tormie-Epoch':String(generation)}});const body=await response.json();if(!response.ok)throw new Error(body.error||'This saved version is unavailable.');if(!current())throw new Error('The workspace changed.');return body;}
async function run(work){try{if(current())await work();}catch(error){if(current())$('notice').textContent=error.message;}}
$('share').onclick=()=>run(()=>host.shareNote(record));
$('edit').onclick=()=>run(()=>{if(account.status!=='signed_in')throw new Error('Sign in to edit this account note.');return host.open('records',{source:{record_id:record.id,version:record.version,quote:record.text,purpose:'reference'},edit:true});});
$('inspect').onclick=()=>run(()=>{if(account.status!=='signed_in')throw new Error('Open this note’s menu in the main window to inspect saved versions.');return host.open('records',{source:{record_id:record.id,version:record.version,quote:record.text,purpose:'reference'}});});
$('float').hidden=!native;$('float').onclick=()=>run(async()=>{const result=await nativeRequest('setRecordFloating',{floating:!floating});if(result?.error)throw new Error(result.error);if(result?.ok){floating=!!result.floating;$('float').setAttribute('aria-pressed',String(floating));}});
$('close').onclick=()=>native?void nativeRequest('closeRecordWindow'):window.close();
for(const control of document.querySelectorAll('header button:not(#close)'))control.disabled=true;
try{
 if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(recordID||'')||!Number.isSafeInteger(version)||version<1||!workspaceKey||!Number.isSafeInteger(generation)||generation<0)throw new Error('Choose a saved note version.');
 const status=await fetch('/api/account/status',{credentials:'same-origin'}).then(response=>response.json());account=status.account;if(!current()){await retire();}else{
  const result=await api('records/'+recordID+'/card?version='+version);record=result.record;
  if(record.id!==recordID||record.version!==version)throw new Error('This exact saved version is unavailable.');
  const meta=record.meta||{},derived=meta.text_layer==='derived_transcript'||record.derivedTranscript===true||(meta.text_layer==null&&meta.source==='ios'&&record.kind==='audio'&&meta.transcript?.derived===true);
  $('provenance').textContent=(derived?'Derived transcript':'Original note')+' · Version '+version+(record.synthetic?' · Synthetic example':'');$('original').setAttribute('aria-label',derived?'Derived transcript':'Original note');$('original').innerHTML=noteMarkdown(record.text);$('notice').textContent=result.latestVersion>version?'A newer version exists. This window keeps version '+version+'.':'';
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
   else if(/^(?:audio|video)\//.test(type)){const media=document.createElement(type.startsWith('audio/')?'audio':'video');media.controls=true;media.preload='none';media.setAttribute('aria-label',asset.filename||'Original recording');media.src=url;container.append(media);}
   const download=document.createElement('button');download.type='button';download.textContent='Download original';download.onclick=()=>run(async()=>{const response=await fetch(url,{credentials:'same-origin'});if(!response.ok)throw new Error('This original file is unavailable.');const blob=await response.blob();if(current())await host.exportFile({blob,filename:asset.filename||'original',isCurrent:current});});container.append(download);$('original-files').append(container);
  }
  // Module dependencies can finish after WebKit's didFinish notification.
  // Read the actual level once our result listener is installed.
  if(native){const state=await nativeRequest('getRecordWindowState');if(current()&&state?.ok){floating=!!state.floating;$('float').setAttribute('aria-pressed',String(floating));}}
  if(!current())throw new Error('The workspace changed.');
  for(const control of document.querySelectorAll('header button'))control.disabled=false;
  monitor=setInterval(async()=>{try{const next=await fetch('/api/account/status',{credentials:'same-origin'}).then(response=>response.json());if(next.account?.workspaceKey!==workspaceKey||next.account?.generation!==generation)await retire();}catch{/* A temporary connection failure retains this selected source. */}},1500);
 }
}catch(error){$('notice').textContent=error.message;}
window.addEventListener('pagehide',()=>{void retire();},{once:true});
