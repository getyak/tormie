import { WorkspaceDelivery } from './workspace-delivery.mjs';
import { createCaptionTransport } from './live-caption-host.mjs';
import { acknowledgeFirstRecord } from './account-onboarding.mjs';
import { createLiveCaptionBridge } from './capture-media.mjs';
import { WorkspaceDrafts } from './workspace-drafts.mjs';
import { createPendingRecordEdits } from './pending-record-edits.mjs';
import { createDesktopWorkspace } from './desktop-workspace.mjs';
import { openShareStudio } from './share-studio.mjs';
import { noteDocument, conversationDocument } from './share-core.mjs';
import { derivedRecordBody } from './record-text-layer.mjs';

export function sharedWorkspaceAvailable(config={}){const c=config.capabilities||{};if(Object.hasOwn(c,'shared_workspace'))return c.shared_workspace===true;return config.auth?.identity_policy==='email-scoped-v1'&&c.agent_module===true&&c.agent_space===true&&c.identity_context===true&&c.record_tags===true;}

const stamp=value=>value?JSON.stringify([value.origin,value.userId,value.generation]):'';
export function createBrowserWorkspaceHost({getState,request:ownedRequest,onSaved,onQueued,onSignOut,onMoreSettings,onBrowseTags,onNotes,onError=()=>{}}) {
  const getIdentity=()=>{const state=getState();return state.user?{origin:location.origin,userId:state.user.id,generation:state.epoch}:null;};
  const request=async(path,options={})=>{
    const identity=getIdentity(),snapshot=stamp(identity),expected=options.identity;
    if(!identity||(expected&&stamp(expected)!==snapshot)||(options.expectedUserID&&options.expectedUserID!==identity.userId)||(options.expectedOrigin&&options.expectedOrigin!==identity.origin)||(options.expectedGeneration!==undefined&&options.expectedGeneration!==identity.generation))throw new Error('The account changed. Reopen your workspace.');
    const result=await ownedRequest(path,{...options,expectedUserID:identity.userId});
    if(snapshot!==stamp(getIdentity()))throw new Error('The account changed. Reopen your workspace.');
    return result;
  };
  const drafts=new WorkspaceDrafts({getIdentity});
  const pendingEdits=createPendingRecordEdits({drafts,request,getIdentity,onError,onChange:event=>{if(event?.type==='synced'){try{onSaved?.();}catch{}}}});
  let writingQueue=Promise.resolve(),writingRevision=0,writingLease=null;
  function keepWritingDraft(text){const owner=stamp(getIdentity()),token=++writingRevision,value={text,key:crypto.randomUUID()};writingLease={...value,owner};writingQueue=writingQueue.catch(()=>{}).then(async()=>{if(!owner||owner!==stamp(getIdentity())||token!==writingRevision)return;await drafts.save('desktop-inline-record',value);}).catch(onError);return writingQueue;}
  function writingDraftLease(text){return writingLease?.owner===stamp(getIdentity())&&(text===undefined||writingLease.text===text)?{...writingLease}:null;}
  function ownsWritingDraft(lease){return !!lease&&lease.owner===stamp(getIdentity())&&lease.owner===writingLease?.owner&&lease.key===writingLease?.key;}
  async function clearWritingDraft(lease){if(!ownsWritingDraft(lease))return;await writingQueue;if(!ownsWritingDraft(lease))return;const result=await drafts.remove('desktop-inline-record',{expectedKey:lease.key});if(ownsWritingDraft(lease)&&result?.removed)writingLease=null;return result;}
  const saved=(receipt,item)=>{onSaved?.(receipt,item);void acknowledgeFirstRecord({request,drafts,getIdentity},receipt,item).catch(onError);void backgroundDelivery.flush().catch(onError);};
  const backgroundDelivery=WorkspaceDelivery({drafts,request,getIdentity,onChange:event=>{if(event.type==='saved')saved(event.receipt,event.item);}});
  queueMicrotask(()=>{if(getIdentity())void backgroundDelivery.flush().catch(onError);});
  let studio=null,shareMonitor=null,shareRevision=0;
  const clearStudio=()=>{shareRevision++;clearInterval(shareMonitor);shareMonitor=null;const previous=studio;studio=null;previous?.dispose();};
  const share=document=>{clearStudio();const owner=stamp(getIdentity()),revision=shareRevision,isCurrent=()=>revision===shareRevision&&!!owner&&stamp(getIdentity())===owner;if(!isCurrent())return;studio=openShareStudio({document,linkRequest:getState().config?.capabilities?.reading_links?request:null,ownerID:getIdentity()?.userId,isCurrent,onClose:()=>{if(revision!==shareRevision)return;clearInterval(shareMonitor);shareMonitor=null;studio=null;}});shareMonitor=setInterval(()=>{if(!isCurrent())clearStudio();},100);return studio;};
  const sharing={
    shareNote:(record,nearby)=>share(noteDocument(String(record.text??''),{record,nearby,captureContext:record.meta?.capture_context,assets:record.assets,tags:record.tags,derived:derivedRecordBody(record),date:record.captured_at||record.created_at})),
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
  const availableCaptions=()=>getState().config?.voice?.live_captions===true?{...liveCaptions,enabled:true,leadFrames:getState().config.voice.live_lead_frames}:null;
  const desktop=createDesktopWorkspace({accountEmail:()=>getState()?.user?.email,request,getIdentity,drafts,sharing,saveLocalEdit:pendingEdits.saveLocalEdit,onSaved:saved,onQueued,onSignOut,onMoreSettings,onBrowseTags,onNotes,onError,linkProvider,source:'web',
    liveCaptions:()=>availableCaptions(),capabilities:()=>({...getState().config?.capabilities,liveCaptions:availableCaptions()}),openExternal:url=>window.open(url,'_blank','noopener,noreferrer')});
  return {
    voiceDrafts:drafts,
    keepWritingDraft,writingDraftLease,ownsWritingDraft,clearWritingDraft,
    async restoreWritingDraft(){const owner=stamp(getIdentity());if(!owner)return null;const value=await drafts.read('desktop-inline-record');if(owner!==stamp(getIdentity()))return null;if(value?.key)writingLease={...value,owner};return value;},
    async recoverCardDrafts(){const owner=stamp(getIdentity()),records=[];for(const key of await drafts.keys('account-record-edit:')){const id=key.slice('account-record-edit:'.length);if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id))continue;const value=await drafts.read(key);if(stamp(getIdentity())!==owner)throw new Error('The account changed.');if(typeof value?.text==='string'&&Number.isSafeInteger(value.expectedVersion)&&value.expectedVersion>0)records.push({id,text:value.text,version:value.expectedVersion,inlineUnavailable:true});}return records;},
    cardEdits:{read:key=>drafts.read(key),save:(key,value)=>drafts.save(key,value),remove:(key,options)=>drafts.remove(key,options)},
    open:(kind,detail)=>desktop.open(kind,detail),close:()=>desktop.close(),
    reference:source=>desktop.reference(source),
    shareNote:sharing.shareNote,shareMessages:sharing.shareMessages,
    async prepareBoundary(){await desktop.close();},
    async flush(){await backgroundDelivery.flush();await pendingEdits.flush();},
    async dispose(){backgroundDelivery.dispose();pendingEdits.dispose();writingRevision++;clearStudio();await desktop.dispose();await writingQueue;await drafts.close();},
  };
}
