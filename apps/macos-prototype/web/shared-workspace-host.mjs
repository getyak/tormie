import {localConnection} from './agent-readiness.mjs';
import { WorkspaceDelivery } from './workspace-delivery.mjs';
import {createMacDeviceSettings} from './device-settings.mjs';
import { createCaptionTransport } from './live-caption-host.mjs';
import { acknowledgeFirstRecord } from './account-onboarding.mjs';
import { createLiveCaptionBridge } from './capture-media.mjs';
import { WorkspaceDrafts } from './workspace-drafts.mjs';
import { createMacRequest, createMacCalendarReader, createMacDraftAdapter, createMacDeviceRequest, createMacNoteReader, createMacLocalNoteReader, createMacOriginalReader, createMacLibraryReader, createMacNoteEditor, createMacChatReader } from './host-adapters.mjs';
import { createDesktopWorkspace } from './desktop-workspace.mjs';
import { createMacSharing } from './sharing.mjs';
import { createInlineNoteMedia } from '/inline-note-media.mjs';

const stamp=value=>value?JSON.stringify([value.origin,value.userId,value.generation,value.workspaceKey]):'';
// The native preview uses installed dictation assets. It has no network
// fallback and the raw PCM never enters the service or draft transports.
export function deviceCaptionTransport({getIdentity, nativeRequest}) {
  return async ({identity,signal,onEvent}) => {
    const stream=crypto.randomUUID();
    const current=()=>!signal.aborted && stamp(identity)===stamp(getIdentity());
    let ended=false, inflight=0;
    const request=(operation,extra={})=>nativeRequest('deviceCaptions',{operation,stream,...extra});
    const stop=()=>{
      if(ended)return;
      ended=true;
      if(stamp(identity)===stamp(getIdentity()))void request('stop').catch(()=>{});
    };
    const reply=await request('start');
    if(!reply?.ok||!current()){stop();throw Error('On-device transcription is unavailable.');}
    onEvent({type:'ready'});
    return {
      sendPCM(bytes){
        if(!current()||ended||inflight>=12)throw Error('On-device transcription paused.');
        inflight++;
        void request('audio',{pcm:btoa(String.fromCharCode(...new Uint8Array(bytes)))}).then(value=>{
          if(ended||!current())return;
          if(!value?.ok)onEvent({type:'error'});
          else if(value.text)onEvent({type:'caption',text:value.text});
        }).catch(()=>{if(!ended&&current())onEvent({type:'error'});}).finally(()=>{inflight--;});
      },
      drainsFinal:true,
      finish(){
        if(!current()||ended)return;
        void request('finish').then(value=>{
          if(ended||!current())return;
          ended=true;
          onEvent({type:'caption',text:value?.text,final:true});
        }).catch(stop);
      },
      cancel:stop,
    };
  };
}

export function createMacWorkspaceHost({getState,nativeRequest,hasConversationDirectory,getCardMount,onCapture,onLocalWork,onSaved=()=>{},onQueued=()=>{},onMediaChange=()=>{},onSignOut,onMoreSettings,onBrowseTags,onDeviceState=()=>{},onDeviceReview=()=>{},onError=()=>{}}) {
  const getIdentity=()=>{const account=getState()?.account;return account?.status==='signed_in'&&account.userId?{origin:account.origin,userId:account.userId,generation:account.generation,workspaceKey:account.workspaceKey}:null;};
  const request=createMacRequest({getIdentity});
  const readLocalNotes=createMacLocalNoteReader({getIdentity});
  const readLocalOriginal=createMacOriginalReader({getIdentity});
  const saveLocalEdit=createMacNoteEditor({getIdentity});
  const readLocalChat=createMacChatReader({getIdentity});
  const draftAdapter=createMacDraftAdapter({getIdentity});
  const drafts=new WorkspaceDrafts({getIdentity,adapter:draftAdapter});
  const saved=(receipt,item)=>{onSaved(receipt,item);void acknowledgeFirstRecord({request,drafts,getIdentity},receipt,item).catch(onError);void backgroundDelivery.flush().catch(onError);};
  const backgroundDelivery=WorkspaceDelivery({drafts,request,getIdentity,onChange:event=>{if(event.type==='saved')saved(event.receipt,event.item);}});
  const readPastedImage = nativeRequest && (async reference => {
    const {filename, mime, base64, error} = await nativeRequest('readPastedWeChatImage', {reference}) || {};
    if (!base64 || !mime || !filename) throw Error(error || 'Could not paste this image. Copy it again, or attach the saved file.');
    const decoded=atob(base64), bytes=new Uint8Array(decoded.length);
    for(let index=0;index<decoded.length;index++)bytes[index]=decoded.charCodeAt(index);
    return new File([bytes],filename,{type:mime});
  });
  const editMedia = {getIdentity,drafts,request,readPastedImage,saveLocalEdit,canSave:()=>getState()?.account?.capabilities?.note_attachment_edits===true,
    canRemoveImages:()=>getState()?.account?.capabilities?.note_image_removal===true};
  const inlineMedia=createInlineNoteMedia({getIdentity,drafts,request,readPastedImage,delivery:backgroundDelivery,onChange:onMediaChange,onQueued,onError});
  let deliveryRefresh=null,nextDeliveryRefresh=0;
  function refreshDelivery(){
    if(deliveryRefresh||Date.now()<nextDeliveryRefresh)return deliveryRefresh||Promise.resolve(false);
    nextDeliveryRefresh=Date.now()+4000;
    deliveryRefresh=backgroundDelivery.flush().finally(()=>{deliveryRefresh=null;});
    return deliveryRefresh;
  }
  queueMicrotask(()=>{if(getIdentity())void refreshDelivery().catch(onError);});
  const sharing=createMacSharing({loadStats:options=>request("/records/share-stats",options),getIdentity:()=>getIdentity()||{origin:location.origin,accountId:getState()?.workspaceKey||'demo',generation:getState()?.account?.generation},nativeRequest});
  const external=async url=>{if(nativeRequest){const result=await nativeRequest('openExternal',{url});if(result?.error)throw new Error(result.error);}else window.open(url,'_blank','noopener,noreferrer');};
  const linkProvider=async(provider,{identity=getIdentity(),isCurrent=()=>true}={})=>{
    if(!nativeRequest)throw new Error('Open the Mac app to link this sign-in method.');
    const snapshot=stamp(identity),ensure=()=>{if(snapshot!==stamp(getIdentity())||!isCurrent())throw new Error('Linking was cancelled. Your current account is kept.');};
    ensure();
    const result=await request('/auth/link/native',{method:'POST',body:{provider},idempotencyKey:crypto.randomUUID(),identity});
    ensure();
    const callback=await nativeRequest('oauth',{url:result.url});
    ensure();
    if(callback?.cancelled||!callback?.code)throw new Error('Linking was cancelled. Your current account is kept.');
    const completed=await request('/auth/link/native/complete',{method:'POST',body:{code:callback.code},identity});
    ensure();
    await onSaved(completed);ensure();
    return completed;
  };
  linkProvider.native=true;
  const checkedNative=async(kind,payload)=>{
    const identity=payload.identity||getIdentity();if(stamp(identity)!==stamp(getIdentity())||payload.isCurrent?.()===false)return;
    const {identity:_,isCurrent,...nativePayload}=payload;
    const result=await nativeRequest(kind,nativePayload);if(result?.error)throw new Error(result.error);if(result?.cancelled)throw new Error('The account changed before this action finished.');return result;
  };
  const liveCaptions=createLiveCaptionBridge({connect:createCaptionTransport({getIdentity,path:'/api/live-captions'})});
  const device=window.tormieDeviceCaptions&&nativeRequest
    ? createLiveCaptionBridge({connect:deviceCaptionTransport({getIdentity,nativeRequest})}) : null;
  const availableCaptions=()=>getState()?.account?.configuration?.voice?.live_captions===true
    ? {...liveCaptions,device,leadFrames:getState().account.configuration.voice.live_lead_frames} : device ? {enabled:false,device} : null;
  const deviceSettings=createMacDeviceSettings({getState,getIdentity,request:createMacDeviceRequest({getIdentity}),onState:onDeviceState,onReview:async(result,identity)=>{await desktop.close();if(stamp(identity)===stamp(getIdentity()))onDeviceReview(result);}});
  const assetURL = (asset, record) => {
    const identity = getIdentity();
    const query = new URLSearchParams({ workspace: identity?.workspaceKey || '', epoch: identity?.generation ?? '' });
    if (record?.id && !record.pendingSync && record.syncState !== 'pending'
      && Number.isSafeInteger(record.version) && record.version > 0) {
      query.set('record', record.id);
      if (getState()?.account?.capabilities?.exact_record_versions === true) query.set('version', record.version);
    }
    return '/api/account/assets/' + encodeURIComponent(asset.id) + '?' + query;
  };
  const desktop=createDesktopWorkspace({openCalendar:nativeRequest?payload=>checkedNative('openCalendar',payload):undefined,accountEmail:()=>getState()?.account?.email,hostNavigation:true,hasConversationDirectory,getCardMount,request,assetURL,readLocalOriginal,saveLocalEdit,readLocalChat,getIdentity,drafts,sharing,deviceSettings,readPastedImage,onSaved:saved,onQueued,onSignOut,onMoreSettings,onBrowseTags,onError,linkProvider,source:'macos',openExternal:external,
    getLocation:nativeRequest?async()=>{const result=await checkedNative('location',{});if(!Number.isFinite(result?.latitude)||!Number.isFinite(result?.longitude))throw new Error('Location could not be read. Your draft is kept.');return result;}:undefined,
    scheduleReminder:nativeRequest?payload=>checkedNative('scheduleReminder',{identity:payload.identity,isCurrent:payload.isCurrent,reminderId:payload.id,recordID:payload.source.record_id,version:payload.source.version,at:payload.at,sound:payload.sound===true,requestPermission:payload.requestPermission===true}):undefined,
    cancelReminder:nativeRequest?payload=>checkedNative('cancelReminder',{identity:payload.identity,isCurrent:payload.isCurrent,reminderId:payload.id}):undefined,
    liveCaptions:()=>availableCaptions(),capabilities:()=>({...getState()?.account?.capabilities,liveCaptions:availableCaptions()}),
  });
  let writingQueue=Promise.resolve(),revision=0;
  function keepWritingDraft(text,envelope){
    const identity=getIdentity();if(!identity)return Promise.resolve();
    const token=++revision,value={text,envelope};
    writingQueue=writingQueue.catch(()=>{}).then(async()=>{if(stamp(identity)!==stamp(getIdentity())||token!==revision)return;await drafts.save('mac-inline-record',value);}).catch(onError);
    return writingQueue;
  }
  const editQueues=new Map();
  const editAction=(key,operation)=>{const identity=stamp(getIdentity());const pending=(editQueues.get(key)||Promise.resolve()).catch(()=>{}).then(()=>{if(!identity||identity!==stamp(getIdentity()))throw new Error('The account changed. Reopen this edit.');return operation();});editQueues.set(key,pending);return pending;};
  const cardEdits={read:key=>editAction(key,()=>drafts.read(key)),save:(key,value)=>editAction(key,()=>drafts.save(key,value)),remove:(key,options)=>editAction(key,()=>draftAdapter.remove(drafts.context(key).key,options))};
  return {
    desktopHost(){return {source:'macos',prefetchNotes:true,
      async loadSidebarPreferences(){
        if(!nativeRequest||!window.tormieSidebarPreferences)return;
        const identity=getIdentity();
        // A missing bridge reply must not strand the workspace on its opening screen.
        let timer;
        const saved=await Promise.race([
          checkedNative('sidebarPreferences',{identity}),
          new Promise(resolve=>{timer=setTimeout(resolve,2000);})
        ]).catch(()=>null).finally(()=>clearTimeout(timer));
        return {
          geometry:saved?.geometry?.width!=null?saved.geometry:undefined,
          navigation:saved?.navigation?.order?saved.navigation:undefined,
          canImport:saved?.ok===true,
          save(change){
            if(stamp(identity)!==stamp(getIdentity()))return;
            void checkedNative('sidebarPreferences',{identity,...change}).then(result=>{
              if(!result?.ok)throw Error('The sidebar layout could not be saved.');
            }).catch(error=>{if(stamp(identity)===stamp(getIdentity()))onError(error);});
          }
        };
      },
      discussionWindow:nativeRequest ? detail=>nativeRequest('discussionWindow',detail) : undefined,
      getIdentity,request,readPastedImage,editMedia,readNotes:createMacNoteReader({getIdentity,request,readLocal:readLocalNotes}),readLocalNotes,readLocalOriginal,saveLocalEdit,readLocalChat,pendingEdit:id=>getState()?.pendingNoteEdits?.[id],readLocalLibrary:createMacLibraryReader({getIdentity}),drafts,user:{email:getState()?.account?.email},capabilities:()=>({...getState()?.account?.capabilities,liveCaptions:availableCaptions()}),captureDraftKeys:['mac-inline-record'],receivingRules:true,captureSubmit:onCapture,
      readLocalCalendar:createMacCalendarReader({getIdentity}),
      calendarRevision:()=>[getState()?.recordsRevision,!!getState()?.account?.lastSyncedAt].join('/'),
      notesSyncState:()=>getState()?.account,
      syncNotes:()=>createMacDeviceRequest({getIdentity})('account/sync',{method:'POST',body:{wait:true},signal:AbortSignal.timeout(20_000)}),
      localAgentShortcuts:()=>{
        const state=getState();
        return (state?.agents||[]).filter(agent=>agent.kind!=='tormie'&&agent.enabled&&localConnection(agent,state).connected)
          .map(({id,name,kind})=>({id,name,kind,local:true}));
      },
      captureAgents:()=>getState()?.agents.map(agent=>({...agent,enabled:!!agent.enabled&&(agent.kind==='tormie'?agent.accountSetup?.status==='ready':!!localConnection(agent,getState()).connected),location:agent.kind==='tormie'?'cloud':'mac'}))||[],
      pendingRecords:()=>(getState()?.records||[]).filter(record=>record.syncState==='pending').map(record=>({...record,captured_at:record.createdAt,pendingSync:true})),
      async workForNotes(ids){let shared={work:[]};try{shared=await request('/record-work?record_ids='+ids.join(','));}catch(error){if(error.status&&error.status<500)throw error;}const state=getState(),local=[];for(const thread of state.threads||[]){if(!ids.includes(thread.recordId))continue;const run=state.runs?.findLast(run=>run.threadId===thread.id);if(!run||run.remoteRunId&&shared.work?.some(work=>work.run_id===run.remoteRunId))continue;const agent=state.agents.find(agent=>agent.id===thread.agentId);local.push({record_id:thread.recordId,version:thread.recordVersion,coordinate:thread.sourceLayer||'original_text',run_id:run.id,agent_id:agent?.id,agent_kind:agent?.kind,agent_name:agent?.name||'Agent',kind:'feedback',status:run.status==='completed'?'complete':run.status,text:run.text||thread.messages?.filter(message=>message.role==='assistant'&&message.runId===run.id).at(-1)?.text||'',scope:'local',thread_id:thread.id});}return {work:[...(shared.work||[]),...local]};},
      inspectLocalWork:onLocalWork,
      initialPins:Object.fromEntries((getState()?.records||[]).filter(record=>record.pinned).map(record=>[record.id,true])),
      shareNote:sharing.shareNote,shareMessages:sharing.shareMessages,copyText:text=>navigator.clipboard.writeText(text),exportFile:sharing.exportFile,openExternal:external,linkProvider,deviceSettings,
      onSaved:()=>onSaved(),
      onResume:refreshDelivery,
      assetURL,
      recordURL:record=>{const origin=getIdentity()?.origin,url=new URL('/',origin);url.searchParams.set('record',record.id);url.searchParams.set('version',String(record.version));return url.href;},
      liveCaptions:()=>availableCaptions(),platformActions:nativeRequest?{
        openCalendar:payload=>checkedNative('openCalendar',payload),
        openRecordWindow:(record,floating)=>checkedNative('openRecordWindow',{recordID:record.id,version:record.version,floating}),
        scheduleReminder:payload=>checkedNative('scheduleReminder',{identity:payload.identity,isCurrent:payload.isCurrent,reminderId:payload.id,recordID:payload.source.record_id,version:payload.source.version,at:payload.at,sound:payload.sound===true,requestPermission:payload.requestPermission===true}),
        cancelReminder:payload=>checkedNative('cancelReminder',{identity:payload.identity,isCurrent:payload.isCurrent,reminderId:payload.id}),
        getLocation:async payload=>{const result=await checkedNative('location',payload);if(!Number.isFinite(result?.latitude)||!Number.isFinite(result?.longitude))throw Error('Location could not be read.');return result;},
      }:undefined};},
    cardEdits,voiceDrafts:drafts,voiceRequest:request,inlineMedia,editMedia,
    open:(kind,detail)=>desktop.open(kind,detail),
    reference:source=>desktop.reference(source),
    close:()=>desktop.close(),
    readSelection:()=>drafts.read('mac-conversation-selection'),
    saveSelection:value=>drafts.save('mac-conversation-selection',value),
    recordWork:ids=>request('/record-work?record_ids='+ids.join(','),{identity:getIdentity()}),
    listConversations:params=>request('/conversations?'+new URLSearchParams(params),{identity:getIdentity()}),
    exportFile:options=>sharing.exportFile(options),
    shareNote:record=>sharing.shareNote(record),shareMessages:(messages,selected)=>sharing.shareMessages(messages,selected),
    keepWritingDraft,
    async restoreWritingDraft(){const identity=stamp(getIdentity());if(!identity)return null;const value=await drafts.read('mac-inline-record');return identity===stamp(getIdentity())?value:null;},
    async flush(){await backgroundDelivery.flush();},
    async prepareBoundary(){await inlineMedia.prepareClose();await desktop.close();await writingQueue;await Promise.allSettled([...editQueues.values()]);},
    async dispose(){
      try{await inlineMedia.prepareClose();}
      finally{
        inlineMedia.dispose();backgroundDelivery.dispose();revision++;sharing.dispose();
        try{await desktop.dispose();await writingQueue;await Promise.allSettled([...editQueues.values()]);}
        finally{await drafts.close();}
      }
    },
  };
}
