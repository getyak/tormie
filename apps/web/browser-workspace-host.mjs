import { createCaptionTransport } from './live-caption-host.mjs';
import { acknowledgeFirstRecord } from './account-onboarding.mjs';
import { createLiveCaptionBridge } from './capture-media.mjs';
import { WorkspaceDrafts } from './workspace-drafts.mjs';
import { createDesktopWorkspace } from './desktop-workspace.mjs';
import { openShareStudio } from './share-studio.mjs';
import { noteDocument, conversationDocument } from './share-core.mjs';

const stamp=value=>value?JSON.stringify([value.origin,value.userId,value.generation]):'';
export function createBrowserWorkspaceHost({getState,request:ownedRequest,onSaved,onQueued,onSignOut,onMoreSettings,onError=()=>{}}) {
  const getIdentity=()=>{const state=getState();return state.user?{origin:location.origin,userId:state.user.id,generation:state.epoch}:null;};
  const request=async(path,options={})=>{
    const identity=getIdentity(),snapshot=stamp(identity),expected=options.identity;
    if(!identity||(expected&&stamp(expected)!==snapshot)||(options.expectedUserID&&options.expectedUserID!==identity.userId)||(options.expectedOrigin&&options.expectedOrigin!==identity.origin)||(options.expectedGeneration!==undefined&&options.expectedGeneration!==identity.generation))throw new Error('The account changed. Reopen your workspace.');
    const result=await ownedRequest(path,{...options,expectedUserID:identity.userId});
    if(snapshot!==stamp(getIdentity()))throw new Error('The account changed. Reopen your workspace.');
    return result;
  };
  const drafts=new WorkspaceDrafts({getIdentity});
  const saved=(receipt,item)=>{onSaved?.(receipt,item);void acknowledgeFirstRecord({request,drafts,getIdentity},receipt,item).catch(onError);};
  let studio=null,shareMonitor=null,shareRevision=0;
  const clearStudio=()=>{shareRevision++;clearInterval(shareMonitor);shareMonitor=null;const previous=studio;studio=null;previous?.dispose();};
  const share=document=>{clearStudio();const owner=stamp(getIdentity()),revision=shareRevision,isCurrent=()=>revision===shareRevision&&!!owner&&stamp(getIdentity())===owner;if(!isCurrent())return;studio=openShareStudio({document,isCurrent,onClose:()=>{if(revision!==shareRevision)return;clearInterval(shareMonitor);shareMonitor=null;studio=null;}});shareMonitor=setInterval(()=>{if(!isCurrent())clearStudio();},100);return studio;};
  const sharing={
    shareNote:record=>share(noteDocument(String(record.text??''),{derived:record.meta?.text_layer==='derived_transcript'||(record.meta?.source==='ios'&&record.kind==='audio'&&record.meta?.transcript?.derived===true),date:record.captured_at||record.created_at})),
    shareMessages:(messages,selected)=>share(conversationDocument(messages,selected)),
    copyText:async text=>navigator.clipboard.writeText(text),
    async exportFile({blob,filename,isCurrent=()=>true}){if(!isCurrent())return;const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);},
  };
  const linkProvider=async(provider,{identity=getIdentity(),isCurrent=()=>true}={})=>{
    if(!['apple','google'].includes(provider)||stamp(identity)!==stamp(getIdentity())||!isCurrent())throw new Error('The account changed.');
    const url=new URL('/api/v1/auth/'+provider+'/start',location.origin);url.searchParams.set('link','true');url.searchParams.set('owner',identity.userId);
    location.assign(url.href);
  };
  const liveCaptions=createLiveCaptionBridge({connect:createCaptionTransport({getIdentity})});
  const availableCaptions=()=>getState().config?.voice?.live_captions===true?{...liveCaptions,enabled:true}:null;
  const desktop=createDesktopWorkspace({request,getIdentity,drafts,sharing,onSaved:saved,onQueued,onSignOut,onMoreSettings,onError,linkProvider,source:'web',
    liveCaptions:()=>availableCaptions(),capabilities:()=>({...getState().config?.capabilities,liveCaptions:availableCaptions()}),openExternal:url=>window.open(url,'_blank','noopener,noreferrer')});
  return {
    open:(kind,detail)=>desktop.open(kind,detail),
    async reference(source){const identity=structuredClone(getIdentity());if(!identity)return;const conversation=await desktop.open('conversation');if(stamp(identity)===stamp(getIdentity()))await conversation?.reference(source,{identity});},
    shareNote:sharing.shareNote,shareMessages:sharing.shareMessages,
    async prepareBoundary(){await desktop.close();},
    async flush(){const {WorkspaceDelivery}=await import('./workspace-delivery.mjs');const delivery=new WorkspaceDelivery({drafts,request,getIdentity,onChange:event=>{if(event.type==='saved')saved(event.receipt,event.item);}});try{await delivery.flush();}finally{delivery.dispose();}},
    async dispose(){clearStudio();await desktop.dispose();await drafts.close();},
  };
}
