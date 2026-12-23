import {publicAsset} from './shell-styles.mjs';
import { chatAttachment as attachmentTile } from './chat-attachment.mjs';
import { icon } from './desktop-icons.mjs';
import { createCaptureEditor } from './writing-editor.mjs';
import { createCaptureMedia, createLiveCaptionBridge, reviewableVoiceNote } from './capture-media.mjs';
import { WorkspaceDrafts, workspaceIdentity, identityKey } from './workspace-drafts.mjs';
import { WorkspaceDelivery } from './workspace-delivery.mjs';
import { presentation } from './interface-language.mjs';

let editorRuntime;
const node = (tag, text, properties = {}) => Object.assign(document.createElement(tag), { textContent: text, ...properties });
const locationURL = (latitude, longitude) => `https://maps.apple.com/?ll=${latitude},${longitude}`;
function stylesheet(href) {
  href=publicAsset(href);
  if (document.querySelector('link[data-bundled-styles~="'+href.slice(1)+'"][media="all"]')) return;
  if ([...document.querySelectorAll('link[rel=stylesheet]')].some(link => link.getAttribute('href') === href)) return;
  document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href }));
}
export function loadEditor() {
  for (const href of ['/writing-editor.css', '/capture-media.css', '/capture-workspace.css', '/vendor/vditor/dist/index.css']) stylesheet(href);
  if (window.Vditor && window.Lute && window.VditorI18n) return Promise.resolve();
  editorRuntime ||= (async () => {
    const scripts = [['Vditor','/vendor/vditor/dist/index.min.js'], ['Lute','/vendor/vditor/dist/js/lute/lute.min.js'], ['VditorI18n','/vendor/vditor/dist/js/i18n/en_US.js']];
    await Promise.all(scripts.map(([name,src]) => {
      if (window[name]) return;
      return new Promise((resolve,reject) => {
        const script=document.createElement('script');
        script.async=false; script.fetchPriority='low'; script.src=publicAsset(src);
        script.onload=()=>{
          // Vditor checks this id before fetching its 3.7 MB parser a second time.
          if(name==='Lute' && window.Lute)script.id='vditorLuteScript';
          resolve();
        };
        script.onerror=reject; document.head.append(script);
      });
    }));
  })().catch(() => { /* The source editor remains available when the pinned local runtime cannot load. */ });
  return editorRuntime;
}

/** Shared Notes composer. request and drafts must be pinned to the host account.
 * open({text}) adopts the current quick draft; open() otherwise recovers its own.
 * A queued receipt means durable local originals. onSaved means API acknowledgement.
 */
export function createCaptureWorkspace({ root, request, getIdentity, drafts, sharing, embedded = false, readPastedImage, onSaved = () => {}, onQueued = () => {}, onOriginal, onClose, source = 'web', draftKey = 'note-capture', annotationSource = null, followUp = false, heading = null, getLocation, liveCaptions, capabilities = {} } = {}) {
  const t = (key, args = {}) => presentation(getIdentity()).t(key, args);
  const headingText = () => heading || t('notes.new');
  if (!root?.replaceChildren || typeof request !== 'function' || typeof getIdentity !== 'function') throw new TypeError('Note capture requires a root and account transport.');
  if (typeof draftKey !== 'string' || !draftKey) throw new TypeError('Note capture requires a draft key.');
  if (annotationSource !== null) {
    if (!annotationSource || typeof annotationSource !== 'object' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(annotationSource.record_id) || !Number.isSafeInteger(annotationSource.version) || annotationSource.version < 1 || typeof annotationSource.quote !== 'string' || annotationSource.purpose !== 'annotation') throw new TypeError('Choose an exact saved source for this annotation.');
    annotationSource = Object.freeze({record_id: annotationSource.record_id, version: annotationSource.version, quote: annotationSource.quote, purpose: 'annotation'});
  }
  const TEXT_DRAFT = `${draftKey}-text`, MEDIA_DRAFT = `${draftKey}-media`;
  drafts ||= new WorkspaceDrafts({ getIdentity });
  let identity = null, epoch = 0, disposed = false, initialized = false, text = '', revision = 0, pending = [], saving = false, locating = false;
  let editor, media, delivery, textWrites = Promise.resolve(), restoreTask = null, editorReady = false, sourceMode = true, mediaState = {};
  let captureContext = {}, startedAt = new Date().toISOString(), submission = null;
  const currentIdentity = () => workspaceIdentity(getIdentity());
  const owns = (bound, generation = epoch) => !disposed && generation === epoch && identityKey(bound) === identityKey(currentIdentity());
  const owner = () => identity ? { key: identityKey(identity), generation: epoch } : null;
  const pinned = bound => drafts.forIdentity?.(bound) || drafts;
  const panel = node('section', '', { className: 'capture-workspace', hidden: true });
  panel.setAttribute('aria-label', headingText());
  const button = (label, action, name = label) => { const result = node('button', label, {type:'button'}); result.setAttribute('aria-label', name); result.onclick = action; return result; };
  if (!embedded) {
    const header = node('header');
    header.append(node('h2',headingText()));
    const close = button(t('settings.close'), async () => { close.disabled=true;try{await prepareClose();if(onClose)await onClose();else panel.hidden=true;}catch{announce(t('capture.keepOpen'));}finally{close.disabled=false;} }, t('capture.closeEditor')); header.append(close);
    panel.append(header);
  }
  const tools = node('div', '', { className: 'capture-workspace-tools' }); tools.setAttribute('aria-label',t('capture.formatting'));
  const slot = node('div');
  const toggle = button(t('notes.markdown'), () => {
    editor?.toggleSource();
    // Live display may normalize whitespace. Restore the exact authored source
    // when entering source mode without treating a view change as an edit.
    if (sourceMode && editor) { const anchor = node('div'); slot.append(anchor); editor.mount(anchor, owner(), text); }
  }, t('capture.showSource'));
  for (const [label, kind] of [[t('capture.bold'),'bold'],[t('capture.heading'),'heading'],[t('capture.list'),'list'],[t('capture.task'),'task'],[t('capture.quote'),'quote'],[t('capture.code'),'code'],[t('capture.table'),'table'],[t('capture.tag'),'tag']]) tools.append(button(label, () => { if (!identity) return; editor.insert(kind); authored(); }));
  tools.append(toggle);
  const mediaRoot = node('div'), actions = node('div','',{className:'capture-workspace-actions'});
  const live = node('div', '', { className: 'capture-live-words', tabIndex: 0, hidden: true });
  live.dataset.captureLiveWords = '';
  live.setAttribute('role', 'region');
  live.setAttribute('aria-label', t('chat.liveTranscript'));
  const location = button(t('capture.location'), addLocation, t('capture.addLocation'));
  const mediaTools = node('div', '', { className: 'capture-media-tools' });
  const captionTools = node('div', '', { className: 'capture-workspace-captions' });
  const feedback = node('input','',{type:'checkbox'}), feedbackLabel=node('label'); feedbackLabel.append(feedback,document.createTextNode(' '+t('capture.brief')));
  const save = button(t('capture.save'), submit, t('capture.saveNote')); save.className='capture-workspace-save';
  if (annotationSource) feedbackLabel.hidden = true;
  actions.append(mediaTools,location,feedbackLabel,save);
  const status = node('p','',{className:'capture-workspace-status'}); status.setAttribute('role','status');
  const queueRoot = node('div','',{className:'capture-workspace-pending'});
  if(annotationSource&&followUp){
    const original=node('blockquote',annotationSource.quote.slice(0,420)||t('capture.savedAttachment'));
    original.className='followup-original';
    const formatting=node('details');
    formatting.append(node('summary',t('capture.formattingLabel')),tools);
    panel.append(original,formatting);
    save.textContent=t('capture.save');save.setAttribute('aria-label',t('capture.saveFollowUp'));
  }else panel.append(tools);
  panel.append(slot,live,mediaRoot,actions,captionTools,status,queueRoot); root.replaceChildren(panel);

  function announce(value) { if (!disposed) status.textContent=value; }
  function controls() {
    const valid = !!identity && owns(identity) && initialized;
    slot.inert=!valid;mediaRoot.inert=!valid;
    save.disabled = !valid || saving || !!mediaState.recording || !!mediaState.pendingPermission || !!mediaState.pendingPaste;
    location.disabled = !valid || locating; mediaTools.inert = captionTools.inert = !valid || saving;
    feedback.disabled = !valid; for(const control of tools.querySelectorAll('button')) control.disabled=!valid;
    toggle.disabled=!valid || !editorReady;
    toggle.textContent = editorReady ? sourceMode ? t('capture.liveFormatting') : t('notes.markdown') : t('notes.markdown');
    toggle.setAttribute('aria-label', sourceMode && editorReady ? t('capture.showLive') : t('capture.showSource'));
  }
  function persistText() {
    const bound=identity, value={version:1,text,captureContext,startedAt,submission,updatedAt:new Date().toISOString()};
    if (!bound) return Promise.resolve();
    const task=textWrites.catch(()=>{}).then(()=>pinned(bound).save(TEXT_DRAFT,value)); textWrites=task;
    task.catch(()=>{if(owns(bound))announce(t('capture.draftUnconfirmed'));}); return task;
  }
  function authored() { if (!identity || !owns(identity)) return; const value=editor?.read(); if(typeof value!=='string')return; text=value; revision++; persistText(); }
  function mountEditor() {
    const placeholder=node('div'); if(editor) editor.dispose();
    slot.replaceChildren(placeholder);
    editor=createCaptureEditor({owner,change:()=>{},authored:()=>authored(),save:submit,inputID:'note-capture-'+crypto.randomUUID(),accessibilityName:t('capture.editorName'),sourceAccessibilityName:t('capture.editorName')+' '+t('notes.markdown'),placeholder:t('capture.placeholder'),modeChanged:(isSource,ready)=>{sourceMode=isSource;editorReady=ready;controls();}});
    editor.mount(placeholder,owner(),text);
  }
  function renderQueue() {
    queueRoot.replaceChildren(); const notes=pending.filter(item=>item.kind==='record'&&item.status!=='withdrawn'); if(!notes.length)return;
    queueRoot.append(node('p',t(notes.length===1?'capture.pendingOne':'capture.pendingMany',{count:notes.length})));
    const retry=button(t('capture.retryPending'),()=>{delivery.flush().catch(error=>announce(error.message));}); queueRoot.append(retry);
    for(const item of notes.filter(value=>value.stage==='transcription_review'&&value.status!=='withdrawn')){
      const row=node('div');row.append(node('p',item.error?.message||t('capture.originalSavedReview')));
      if(onOriginal)row.append(button(t('capture.reviewSaved'),()=>onOriginal({record_id:item.id,version:item.reviewVersion||item.transcriptionBody?.expected_version})));
      row.append(button(t('capture.cancelBrief'),async()=>{await delivery.withdraw(item.id);await updateQueue();}));queueRoot.append(row);
    }
  }
  let queueRevision = 0;
  async function updateQueue(bound = identity, generation = epoch, items) {
    const ticket = ++queueRevision;
    try {
      items ??= await delivery.list();
      if (owns(bound, generation) && ticket === queueRevision) { pending = items; renderQueue(); }
    } catch (error) { if (owns(bound, generation) && ticket === queueRevision) announce(error.message); }
  }
  function initialize(bound) {
    epoch++; identity=bound; initialized=false; restoreTask=null; revision++; text=''; captureContext={}; submission=null; startedAt=new Date().toISOString(); pending=[]; saving=false; locating=false; feedback.checked=false; mediaState={};
    editor?.dispose(); media?.dispose(); delivery?.dispose(); editor=null; media=null; delivery=null; queueRoot.replaceChildren();
    slot.replaceChildren();
    if(!bound){announce(t('capture.signIn'));controls();return;}
    const generation=epoch;
    const bridge=liveCaptions?.connect ? createLiveCaptionBridge(liveCaptions) : liveCaptions;
    const captureVoice = { root: live, available: () => capabilities.voice_jobs === true &&
      (capabilities.voice === true || (typeof bridge === 'function' ? bridge() : bridge)?.enabled === true) };
    media=createCaptureMedia({
      request,getIdentity,drafts,readPastedImage,draftKey:MEDIA_DRAFT,
      deferTranscription:capabilities.voice_jobs===true,liveCaptions:bridge,captureVoice,exportFile:sharing?.exportFile,
      attachmentTile,toolbar:{root:mediaTools,captionRoot:captionTools,noteTools:true,icon},
      onChange:(_items,state)=>{if(owns(bound,generation)){mediaState=state;controls();}}
    });
    media.mount(mediaRoot);
    media.bindInput(slot,{canReceive:()=>initialized&&!saving&&owns(bound,generation)});
    delivery=WorkspaceDelivery({request,getIdentity,drafts,onChange:event=>{
      if(!owns(bound,generation))return;
      if(event.type==='saved' && event.item?.kind==='record'){announce(t('capture.account'));onSaved(event.receipt,event.item);}
      if(event.type==='failed' && event.item?.kind==='record')announce(event.item.error?.message || t('capture.deliveryFailed'));
      void updateQueue(bound, generation, event.type === 'change' ? event.items : undefined);
    }});
    mountEditor(); announce('');controls();
  }
  async function restore() {
    if(restoreTask)return restoreTask;
    const bound=identity,generation=epoch,atRevision=revision;
    restoreTask=(async()=>{
      try {
        const [value]=await Promise.all([pinned(bound).read(TEXT_DRAFT),media.restore(),loadEditor()]);
        if(!owns(bound,generation))return;
        if(revision===atRevision){text=typeof value?.text==='string'?value.text:'';captureContext=value?.captureContext||{};startedAt=value?.startedAt||startedAt;submission=value?.submission||null;if(submission){if(annotationSource){if(JSON.stringify(submission.body?.meta?.annotation_source)!==JSON.stringify(annotationSource))throw new Error(t('capture.retainedOtherSource'));submission.askFeedback=false;}submission.targetRevision=text===submission.body.text?revision:-1;}mountEditor();}
        initialized=true;controls();await updateQueue(bound,generation);
      }catch(error){if(owns(bound,generation))announce(error.message || t('capture.recoverFailed'));}
    })();return restoreTask;
  }
  async function open(options={}) {
    if(disposed)return;
    panel.hidden=false;
    const next=currentIdentity(); if(identityKey(next)!==identityKey(identity) || !editor && next)initialize(next);
    if(!next){announce(t('capture.signIn'));return;}
    await restore(); if(!owns(next))return;
    const incoming=typeof options.text==='string'?options.text:'';
    if(incoming&&!text){text=incoming;revision++;mountEditor();await persistText();}
    else if(incoming&&text!==incoming)announce(t('capture.quickNoteKept'));
    editor?.focus();
  }
  async function refresh() { if(disposed)return;const next=currentIdentity();if(identityKey(next)!==identityKey(identity))initialize(next);if(identity&&!initialized)await restore();else if(identity)await updateQueue(); }
  async function addLocation() {
    if(!identity || !owns(identity) || locating)return;
    const bound=identity,generation=epoch;locating=true;controls();
    try {
      const result=getLocation ? await getLocation({identity:{...bound}}) : await new Promise((resolve,reject)=>navigator.geolocation ? navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:false,timeout:15000,maximumAge:0}) : reject(new Error()));
      if(!owns(bound,generation))return;
      const coords=result?.coords||result,latitude=Number(coords?.latitude),longitude=Number(coords?.longitude);
      if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180)throw new Error();
      const timestamp=new Date(result?.timestamp||Date.now()).toISOString(),label=latitude.toFixed(6)+', '+longitude.toFixed(6);
      // Insert into the current draft only after permission and identity succeed.
      const insertion='\n[Location: '+label+']('+locationURL(latitude,longitude)+')\n';
      if(Number.isFinite(coords.accuracy)&&coords.accuracy>=0)captureContext={...captureContext,location:{latitude,longitude,horizontal_accuracy_meters:coords.accuracy,captured_at:timestamp,precision:result?.precision==='reduced'?'reduced':'full',source:'device_one_shot'}};
      editor.insertText(insertion);authored();announce(t('capture.locationAdded'));
    }catch{if(owns(bound,generation))announce(t('capture.locationFailed'));}
    finally{if(owns(bound,generation)){locating=false;controls();}}
  }
  async function submit() {
    if(saving||!identity||!owns(identity)||mediaState.recording||mediaState.pendingPermission||mediaState.pendingPaste)return;
    const bound=identity,generation=epoch,currentMedia=media.attachments();
    if(!submission&&!text.trim()&&!currentMedia.length){announce(t('capture.empty'));return;}
    saving=true;controls();announce(t('capture.saving'));let receipt;
    if(!submission) {
      const kind=text.trim()?'text':currentMedia.length===1 ? currentMedia[0].mime.startsWith('audio/')?'audio':currentMedia[0].mime.startsWith('image/')?'image':currentMedia[0].mime.startsWith('video/')?'video':'file':'file';
      const meta={source};
      if(annotationSource)meta.annotation_source=annotationSource;
      if (capabilities.capture_context) {
        const {location, ...context} = captureContext;
        // Keep the located sample available to a draft's Redo. Include it in
        // the saved record only while its link is present in the authored text.
        if (location && text.includes(`](${locationURL(location.latitude, location.longitude)})`)) context.location = location;
        meta.capture_context = {format:'markdown',writing_started_at:startedAt,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,locale:navigator.language,...context};
      }
      submission={body:{id:crypto.randomUUID(),text,kind,meta,...(capabilities.proactive_mode&&!annotationSource&&(!currentMedia.length||reviewableVoiceNote(currentMedia))?{task_capture:feedback.checked&&text.trim()?'digest':'new'}:{}),captured_at:new Date().toISOString()},key:crypto.randomUUID(),media:currentMedia,askFeedback:!annotationSource&&!!text.trim()&&feedback.checked,targetRevision:revision};
    }
    const frozen=submission,submittedText=frozen.body.text,submittedRevision=frozen.targetRevision,originals=frozen.media;
    try {
      // Freeze caller-owned identity locally before enqueue. An uncertain clear
      // or reload retries this same original rather than creating another note.
      await persistText();if(!owns(bound,generation))return;
      receipt=await delivery.enqueueRecord(frozen);
      if(!owns(bound,generation))return;
      // Only the frozen submitted content is cleared after the durable receipt.
      if(revision===submittedRevision&&text===submittedText){media.dismissSelectionError();text='';revision++;captureContext={};startedAt=new Date().toISOString();mountEditor();}
      if(originals.length)await media.removeMany(originals.map(original=>original.id));
      if(!owns(bound,generation))return;
      submission=null;await persistText();if(!owns(bound,generation))return;
      const item={id:receipt.id,key:receipt.key,kind:'record',owner:bound,body:frozen.body,media:originals,status:receipt.status};
      announce(t('capture.local'));onQueued(receipt,item);
      if(owns(bound,generation))void delivery.flush().catch(error=>{if(owns(bound,generation))announce(error.message);});
    }catch(error){if(owns(bound,generation))announce(receipt?t('capture.draftNotCleared'):error.message || t('capture.noteUnconfirmed'));}
    finally{if(owns(bound,generation)){saving=false;controls();}}
  }
  function dispose(){if(disposed)return;disposed=true;epoch++;editor?.dispose();media?.dispose();delivery?.dispose();panel.remove();}
  async function prepareClose(){
    await media?.stopRecording();
    let storageError;
    try { await media?.settle(); } catch (error) { storageError=error; }
    if(identity&&owns(identity)&&media?.attachments().some(item=>!item.durable)){
      throw new Error(t('capture.originalUnconfirmed'));
    }
    if(storageError)throw storageError;
    await textWrites;
  }
  controls();return {open,refresh,dispose,prepareClose};
}
