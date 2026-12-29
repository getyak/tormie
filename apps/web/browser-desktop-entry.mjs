import {pageSize} from './web-opening.mjs';
import {acknowledgeFirstRecord} from './account-onboarding.mjs';
import {derivedRecordBody} from './record-text-layer.mjs';
import {createDesktopApplication} from './desktop-application.mjs';
import {WorkspaceDrafts,identityKey,workspaceIdentity} from './workspace-drafts.mjs';
import {createPendingRecordEdits} from './pending-record-edits.mjs';
import {openShareStudio} from './share-studio.mjs';
import {noteDocument,conversationDocument} from './share-core.mjs';
import {createCaptionTransport} from './live-caption-host.mjs';
import {createLiveCaptionBridge} from './capture-media.mjs';

async function acquireComposer(){
 let id;try{id=sessionStorage.getItem('tormie.desktop.composer');}catch{}id||=crypto.randomUUID();
 for(;;){
  let release=()=>{};
  if(navigator.locks?.request){const claimed=await new Promise((resolve,reject)=>{navigator.locks.request('tormie.desktop.composer:'+id,{ifAvailable:true},async lock=>{if(!lock){resolve(false);return;}const held=new Promise(done=>release=done);resolve(true);await held;}).catch(reject);});if(!claimed){id=crypto.randomUUID();continue;}}
  try{sessionStorage.setItem('tormie.desktop.composer',id);}catch{}
  return {id,release};
 }
}
export async function mountBrowserDesktop({root,getIdentity,request,readLocalNotes,user,getConfig,onSignOut,onRecovery,onResume,onError,beforeMount=()=>true}){
 const bound=identityKey(workspaceIdentity(getIdentity())),current=()=>bound===identityKey(workspaceIdentity(getIdentity()));
 const ownedRequest=async(path,options={})=>{const identity=getIdentity();if(!current()||options.identity&&identityKey(workspaceIdentity(options.identity))!==bound)throw Error('The account changed.');const result=await request(path,{...options,expectedUserID:identity.userId});if(!current())throw Error('The account changed.');return result;};
 const drafts=new WorkspaceDrafts({getIdentity});let studio,desktopApp;
 const pendingEdits=createPendingRecordEdits({drafts,request:ownedRequest,getIdentity,onError,
  onChange:event=>{const app=desktopApp;if(!app)return;app.hostChanged?.();if(event?.type==='synced')void app.refresh?.().catch(()=>{});}});
 const share=document=>{if(!current())return;studio?.dispose();studio=openShareStudio({document,linkRequest:capabilities().reading_links?ownedRequest:null,ownerID:getIdentity().userId,isCurrent:current});};
 const capabilities=()=>getConfig().capabilities||{};
 // Retries and resumes need an increasing attempt on this bound desktop.
 const captionBridge=createLiveCaptionBridge({connect:createCaptionTransport({getIdentity})});
 const lease=await acquireComposer();if(!current()){lease.release();void drafts.close();throw Error('The account changed.');}
 if(!beforeMount()){pendingEdits.dispose();lease.release();void drafts.close();return null;}
 await pendingEdits.hydrate();
 if(!current()){pendingEdits.dispose();lease.release();void drafts.close();throw Error('The account changed.');}
 const app=createDesktopApplication({root,host:{source:'web',readLocalNotes,openingPageSize:pageSize,saveLocalEdit:pendingEdits.saveLocalEdit,pendingEdit:id=>pendingEdits.pendingEdit(id),
  prefetchNotes:!navigator.connection?.saveData && !/2g/.test(navigator.connection?.effectiveType),
  platformActions:navigator.geolocation?{getLocation:()=>new Promise((resolve,reject)=>{
   navigator.geolocation.getCurrentPosition(({coords,timestamp})=>resolve({
    latitude:coords.latitude,longitude:coords.longitude,accuracy:coords.accuracy,timestamp,precision:'full',
   }),reject,{timeout:10000,maximumAge:0});
  })}:undefined,
  editMedia:{getIdentity,drafts,request:ownedRequest,
   canSave:()=>capabilities().note_attachment_edits===true,
   canRemoveImages:()=>capabilities().note_image_removal===true},
  composerID:lease.id,getIdentity,request:ownedRequest,user,drafts,capabilities,onSignOut,onRecovery,onResume:async()=>{void pendingEdits.flush().catch(onError);return onResume?.();},onSaved:(receipt,item)=>{if(receipt?.record)void acknowledgeFirstRecord({request:ownedRequest,drafts,getIdentity},receipt,item||{kind:'record'}).catch(onError);},onError,captureDraftKeys:['desktop-inline-record'],
  isComposerActive:async id=>navigator.locks?.query?(await navigator.locks.query()).held.some(lock=>lock.name==='tormie.desktop.composer:'+id):false,
  assetURL:asset=>new URL('/api/v1/assets/'+encodeURIComponent(asset.id)+'?owner='+encodeURIComponent(getIdentity()?.userId||''),location.origin).href,
  recordURL:note=>{const url=new URL(location.pathname,location.origin);url.searchParams.set('record',note.id);url.searchParams.set('version',String(note.version));return url.href;},
  shareNote:(record,nearby)=>share(noteDocument(record.text,{derived:derivedRecordBody(record),record,nearby,captureContext:record.meta?.capture_context,assets:record.assets,tags:record.tags,date:record.captured_at||record.created_at})),
  shareMessages:(messages,selected)=>share(conversationDocument(messages,selected)),copyText:text=>navigator.clipboard.writeText(text),
  exportFile({blob,filename,isCurrent=()=>true}){if(!current()||!isCurrent())return;const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);},
  openExternal:url=>window.open(url,'_blank','noopener,noreferrer'),
  linkProvider(provider){if(!current()||!['apple','google'].includes(provider))return;const url=new URL('/api/v1/auth/'+provider+'/start',location.origin);url.searchParams.set('link','true');url.searchParams.set('owner',getIdentity().userId);location.assign(url);},
  liveCaptions:()=>getConfig().voice?.live_captions===true?{...captionBridge,enabled:true,leadFrames:getConfig().voice?.live_lead_frames}:null,
 }});
 desktopApp=app;
 void pendingEdits.flush().catch(onError);
 return {...app,dispose(){const retained=app.prepareClose().catch(()=>{});studio?.dispose();pendingEdits.dispose();app.dispose();lease.release();void retained.finally(()=>drafts.close());}};
}
