import {modeChange} from './account-onboarding.mjs';
import {mountPermissions} from './saved-permissions.mjs';
import {editProfile,readProfile,profileValue} from './account-profile.mjs';
import {settingText,presentation,saveLanguage} from './interface-language.mjs';
import {validatePrivacy} from './account-privacy.mjs';
import {noteCount,syncText,accountSettingsMarkup,settingsSections} from './account-settings-view.mjs';
import { workspaceIdentity, identityKey } from './workspace-drafts.mjs';
import {deviceName,validateDevices} from './account-devices.mjs';
import {createCapabilitySettings} from './capability-settings.mjs';
import {openProductFeedbackDialog} from './product-feedback.mjs';

const DEVELOPER_SCOPE = 'knowledge:read';
const DEVELOPER_DAYS = 90;
const DEVELOPER_DAY_CHOICES = [7, 30, 90, 365];
const CONNECTOR_DAYS = 30;
const tokenID = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
const agentRoomScopes = ['agentroom:connector'];
const matchesScopes = (actual, expected) => Array.isArray(actual) && actual.length === expected.length && expected.every(scope => actual.includes(scope));
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const newCliDevice = () => ({code:'',review:null,pending:'',message:'',error:false,approved:false});
const CLI_CODE_UNAVAILABLE = 'This code is invalid, expired, or already used. Check your terminal, or run tormie auth login again.';
function cliDeviceReview(result) {
  const {access,scopes,expires_at:expiresAt}=result||{};
  const expected=access==='read'?['records:read']:access==='write'?['records:read','records:write']:[];
  if (!expected.length || !Array.isArray(scopes) || scopes.length!==expected.length || !expected.every(scope=>scopes.includes(scope)) || !timestamp(expiresAt)) return null;
  return {access,scopes:expected,expiresAt};
}
function cliDeviceFailure(error,step) {
  if (error.status===404) return {message:CLI_CODE_UNAVAILABLE,reset:true};
  if (error.code==='cli_device_account_mismatch') return {message:'This code is for a different account. Sign in to the workspace selected in your terminal.',reset:true};
  if (error.status===401 || error.status===403 || ['user_context_mismatch','user_context_required','user_context_stale'].includes(error.code)) {
    return {message:'Sign in to the workspace you intend to connect, then review the code again.',reset:true};
  }
  if (error.status===429) return {message:'Too many attempts. Wait a moment and try again.'};
  return {message:step==='approve'
    ? 'The connection did not confirm approval. Check your terminal before trying again.'
    : 'Could not check the code. Check your connection and try again.'};
}
function developerTokenList(result) {
  if (!Array.isArray(result?.tokens)) throw new Error('Credentials could not be verified.');
  const parse = ({id,name,scopes,expires_at,created_at,last_used_at,revoked_at}, revoked) => {
    if (!tokenID(id) || typeof name !== 'string' || !Array.isArray(scopes) || !scopes.every(scope => typeof scope === 'string' && /^[a-z_][a-z_-]*:[a-z_]+$/.test(scope)) || (expires_at!==null && !timestamp(expires_at))) throw new Error('Credentials could not be verified.');
    if ((created_at!=null&&!timestamp(created_at))||(last_used_at!=null&&!timestamp(last_used_at))||
        (revoked?!timestamp(revoked_at):revoked_at!=null)) throw new Error('Credentials could not be verified.');
    return {id,name,scopes,expiresAt:expires_at,createdAt:created_at,lastUsedAt:last_used_at,revokedAt:revoked_at};
  };
  return [...result.tokens.map(item=>parse(item,false)),...(result.revoked??[]).map(item=>parse(item,true))];
}

/** Passwords exist only in the submitted form/request. Provider authorization
 * and native completion are host-owned. */
export function createAccountSettings({ accountEmail,onProfileChange,root, request, getIdentity, drafts, linkProvider, onNavigate = () => {}, onClose, openExternal, embedded=false, onSignOut, deviceSettings, onDeviceTools, onPlugins, capabilities, source, capturePreferences }) {
  let previousLanguage=null,profile=profileValue(),profileReady;
  const localEmail=()=>accountEmail?.()||'';

  let identity = null, disposed = false, revision = 0, config = null, session = null, onboarding = null, busy = false, message = '', messageKind = '', mutation = null, storage = drafts;
  let privacy=null,privacyDraft=null,privacyLoading=false,privacyError='',privacyReviewRequired=false,deleteOpen=false,deleteError='',navigationObserver=null;
  let section='account',passwordOpen=false,guideOpen=false,loading=false,loadError='',guideReady=false;
  let active=false,basicLoad=null,basicDirty=false,privacyLoad=null,privacyVersion=0;
  const resourceVersions=new Map(),basicErrors=new Map();
  let captureError='',automationRead=0;
  const emptyAutomation=()=>({filter:'',agents:[],items:[],loading:false,error:false,supported:false});
  let automation=emptyAutomation();
  async function loadAutomations(){
    if(!valid()||section!=='capture')return;
    const read=++automationRead, token=revision;
    const current=()=>valid(token)&&read===automationRead&&section==='capture';
    if(libraryAvailable()&&!libraryState.loading)void loadLibrary();
    const supported=(config?.capabilities??capabilities)?.scheduled_tasks===true;
    automation={...automation,supported,loading:supported,error:false};
    render();
    if(!supported)return;
    try{
      const {agents}=await call('/agents',{},token);
      if(!current())return;
      const roster=agents.filter(a=>a.id&&a.location!=='mac');
      const results=await Promise.allSettled(roster.map(async agent=>{
        const list=await call('/agents/'+encodeURIComponent(agent.id)+'/tasks',{},token);
        return [...list.tasks,...(list.schedules||[])].map(item=>({agent,item}));
      }));
      if(!current())return;
      const items=results.flatMap(result=>result.status==='fulfilled'?result.value:[]);
      items.sort((a,b)=>(a.item.next_run_at||'~').localeCompare(b.item.next_run_at||'~'));
      const all=new Map(agents.map(a=>[a.id,a]));
      for(const a of automation.agents)if(!all.has(a.id)&&a.location==='mac')all.set(a.id,a);
      automation={...automation,agents:[...all.values()],items,error:results.some(r=>r.status==='rejected')};
      if(!all.has(automation.filter))automation.filter='';
    }catch{if(current())automation.error=true;}
    finally{if(current()){automation.loading=false;renderBackground();}}
  }
  let libraryState={enabled:null,loading:false,error:''};
  const libraryAvailable=()=>config?.capabilities?.shared_library===true||(!config&&capabilities?.shared_library===true);
  const developerPage=source==='web'||source==='macos';
  const webCapability=name=>developerPage&&(config?.capabilities?.[name]===true||(!config&&capabilities?.[name]===true));
  const knowledgeCredentialAvailable=()=>webCapability('cli_knowledge_read');
  const connectorCredentialAvailable=()=>webCapability('external_note_actions');
  const connectorCredentialPurpose=()=>webCapability('connector_credentials_v1')?'connector':'agentroom';
  const cliDeviceAvailable=()=>webCapability('cli_device_login');
  const developerAvailable=()=>knowledgeCredentialAvailable()||connectorCredentialAvailable()||cliDeviceAvailable();
  let developerTokens=null,developerLoading=false,developerPending='',developerConfirmation=null,developerSecret='',developerFocus='';
  let developerCreate=false,developerDraft={name:'',capability:'',days:DEVELOPER_DAYS},developerError='';
  let cliDevice=newCliDevice();
  let devices=null,devicesLoading=false,devicesError='',confirmation=null,devicesVersion=0,lastDeviceAttempt=0,confirmationFocus='';
  const capabilitySettings=createCapabilitySettings({request:(path,extra)=>call(path,extra),getIdentity,openExternal});
  const options = () => ({ identity: structuredClone(identity), expectedUserID: identity?.userId, expectedOrigin: identity?.origin, expectedGeneration: identity?.generation });
  function clearSecrets(){root.querySelectorAll('input[type=password],[data-account-delete-form] input').forEach(input=>{input.value='';});}
  function clearDeveloperSecret(){
    developerSecret='';
    const field=root.querySelector('[data-developer-token]');
    if(field)field.value='';
  }
  function clearCliCodeField(){const field=root.querySelector('#as-cli-code');if(field)field.value='';}
  function clearCliDevice(){clearTimeout(cliDevice.refresh);clearCliCodeField();cliDevice=newCliDevice();}
  const clearPageSecret=()=>{
    const visible=developerSecret||cliDevice.code||cliDevice.review||cliDevice.pending||cliDevice.message;
    clearDeveloperSecret();clearCliDevice();
    if(visible&&!root.hidden&&section==='developer')render();
  };
  if(developerPage)window.addEventListener('pagehide',clearPageSecret);
  let feedbackSheet;
  function clearTransient(){
    feedbackSheet?.close();
    feedbackSheet?.remove();
    feedbackSheet = null;
    previousLanguage=null;privacyDraft=null;deleteOpen=false;deleteError='';developerConfirmation=null;clearDeveloperSecret();clearCliDevice();developerCreate=false;developerDraft={name:'',capability:'',days:DEVELOPER_DAYS};developerError='';navigationObserver?.disconnect();navigationObserver=null;}
  function privacyDirty(){return !!privacy&&!!privacyDraft&&privacyDraft.version===privacy.disclosure.version&&(privacyDraft.ai!==privacy.ai_processing||privacyDraft.voice!==privacy.voice_transcription||(privacyDraft.model??privacy.chat_model)!==privacy.chat_model);}
  function revealCategory(){
    const navigation=root.querySelector('.as-nav'),selected=root.querySelector('#as-nav-'+section);
    if(!navigation||!selected)return;
    const view=navigation.getBoundingClientRect(),item=selected.getBoundingClientRect();
    if(item.left<view.left+8)navigation.scrollLeft+=item.left-view.left-8;
    else if(item.right>view.right-8)navigation.scrollLeft+=item.right-view.right+8;
    if(item.top<view.top+6)navigation.scrollTop+=item.top-view.top-6;
    else if(item.bottom>view.bottom-6)navigation.scrollTop+=item.bottom-view.bottom+6;
  }
  function cancelDeletion(){if(busy)return;deleteOpen=false;deleteError='';render();root.querySelector('#as-delete-open')?.focus({preventScroll:true});}
  function valid(token = revision) {
    if (disposed || token !== revision) return false;
    if (!identity || identityKey(identity) !== identityKey(workspaceIdentity(getIdentity()))) { revision++;active=false;basicLoad=null;privacyLoad=null;privacyVersion++;session=config=onboarding=privacy=null;clearTransient();clearSecrets(); root.replaceChildren(); root.textContent = presentation(identity).t('prefs.accountChanged'); return false; }
    return true;
  }
  const monitor = setInterval(() => { if (active && !disposed&&valid()) updateDevice(); }, 500);
  const deviceMonitor=setInterval(()=>{if(identity&&!disposed&&!root.hidden&&section==='devices'&&!busy&&!confirmation&&!devicesLoading&&Date.now()-lastDeviceAttempt>=30000&&document.visibilityState!=='hidden'&&valid())void loadDevices(true);},1000);
  async function loadDevices(quiet=false) {
    if(!valid()||devicesLoading)return;
    const token=revision,version=++devicesVersion;lastDeviceAttempt=Date.now();devicesLoading=true;
    if(!quiet)render();
    try {const value=await call('/auth/devices',{},token);if(valid(token)&&version===devicesVersion){devices=validateDevices(value,identity.userId);devicesError='';}}
    catch(error){if(valid(token)&&version===devicesVersion)devicesError=error.status===404?'Device information is unavailable on this service version.':(error.message||'Devices could not be refreshed. Try again.');}
    finally{if(valid(token)&&version===devicesVersion){devicesLoading=false;if(section==='devices')render();}}
  }
  function cancelDeviceConfirmation(){const focus=confirmationFocus;confirmation=null;render();root.querySelector('#'+CSS.escape(focus))?.focus({preventScroll:true});}
  function updateDevice(){if(!deviceSettings||!valid())return;const {lang,t}=presentation(identity),value=deviceSettings.read();const total=root.querySelector('[data-device-total]');if(total&&Number.isFinite(value.total))total.textContent=noteCount(t,value.total,lang);const sync=root.querySelector('[data-device-sync]');if(sync)sync.textContent=syncText(t,value.syncLabel,lang)||t('prefs.statusUnavailable');const review=root.querySelector('[data-device-review]');if(review){review.hidden=!value.needsReview;review.textContent=noteCount(t,value.needsReview||0,lang,true);}const error=root.querySelector('[data-device-error]');if(error){error.textContent=value.error||'';error.hidden=!value.error;}}
  function status(text,kind='') { message=settingText(presentation(identity).t,text);messageKind=kind;const node=root.querySelector('[data-settings-status]');if(node){node.textContent=message;node.classList.toggle('as-error',kind==='error');} }
  function invalidateBasic(path){resourceVersions.set(path,(resourceVersions.get(path)||0)+1);basicDirty=true;}
  async function call(path, extra = {}, token = revision) {
    if (!valid(token)) throw new Error('Account changed. Reopen Account.');
    if(extra.method&&extra.method!=='GET'){
      const resource=path==='/auth/email/password'?'/auth/session':path==='/onboarding'?path:null;
      if(resource)invalidateBasic(resource);
      if(path==='/privacy'){privacyVersion++;privacyLoad=null;privacyLoading=false;}
    }
    const response = await request(path, { ...extra, ...options() });
    if (!valid(token)) throw new Error('Account changed. Reopen Account.');
    return response;
  }
  function bind(selector, event, operation) {
    const token=revision;
    root.querySelectorAll(selector).forEach(node => node.addEventListener(event, e => {
      if (!valid(token)) return;
      // Run immediately, before any paint, so form credentials are captured only
      // by the deliberate submit and never copied into retained UI state.
      try { Promise.resolve(operation(e, node, token)).catch(error => { if (valid(token)) status(error.message || 'The action was not confirmed. Try again.','error'); }); }
      catch (error) { if (valid(token)) status(error.message || 'The action was not confirmed. Try again.','error'); }
    }));
  }
  async function act(operation) {
    if (busy || !valid()) return;
    const token = revision; busy = true; render();
    try { await operation(token); }
    catch (error) { if (valid(token)) status(error.message || 'The action was not confirmed. Try again.','error'); }
    finally { if (valid(token)) { busy = false; render(); } }
  }
  function canLink() {
    const native = linkProvider?.native === true || linkProvider?.mode === 'native';
    return typeof linkProvider === 'function' && config?.auth?.[native ? 'native_identity_linking' : 'identity_linking'] === true;
  }
  function renderBackground(){
    // Independent reads must not replace a form the user has already started.
    if(root.querySelector('.ac-editor')||busy||passwordOpen||deleteOpen||(section==='privacy'&&privacyDirty())||confirmation||developerConfirmation||developerSecret||developerCreate||cliDevice.code||cliDevice.pending||[...root.querySelectorAll('input:not([type=checkbox]):not([type=radio])')].some(input=>input.value))return;
    render();
  }
  function render() {
    if (!valid()) return;
    root.hidden = false; root.classList.add('account-settings');
    const focus=root.contains(document.activeElement)?document.activeElement.id:null;
    const sameSection=root.querySelector('#as-nav-'+section)?.getAttribute('aria-current')==='page';
    const panelScroll=sameSection?(root.querySelector('.as-panel')?.scrollTop||0):0;
    const priorNav=sameSection&&root.querySelector('.as-nav');
    const createForm=sameSection&&developerCreate?root.querySelector('[data-developer-form]'):null;
    if(createForm){
      const checked=createForm.querySelector('input[name="capability"]:checked');
      developerDraft={name:createForm.elements.label?.value||'',capability:checked?.value||developerDraft.capability,days:createForm.elements.days?.value==='never'?'never':Number(createForm.elements.days?.value)||developerDraft.days,acknowledged:!!createForm.elements.acknowledged?.checked};
    }
    const navScroll=priorNav&&{left:priorNav.scrollLeft,top:priorNav.scrollTop};
    const historyOpen=sameSection&&root.querySelector('.ad-history details')?.open;
    const disclosureOpen=sameSection?[...root.querySelectorAll('details[data-settings-disclosure][open]')].map(node=>node.dataset.settingsDisclosure):[];
    const user=session?.user,device=deviceSettings?.read();
    const hasKeyboardShortcuts=source==='macos'&&!!window.webkit?.messageHandlers?.tormie;
    const previousCredential=root.querySelector('[data-developer-token]');
    if(previousCredential)previousCredential.value='';
    clearCliCodeField();clearSecrets();
    const {review,pending,message:cliMessage,error,approved}=cliDevice;
    if(section!=='general')previousLanguage=null;
    const {lang,t}=presentation(identity);
    root.lang=lang;
    const dialog=root.closest('[data-workspace-kind="settings"]');
    if(dialog){
      dialog.lang=lang;
      dialog.setAttribute('aria-label',t('nav.settings'));
      const title=dialog.querySelector('[data-workspace-title]');
      const closeButton=dialog.querySelector('[data-workspace-close]');
      if(title)title.textContent=t('nav.settings');
      if(closeButton){
        closeButton.textContent=t('settings.close');
        closeButton.setAttribute('aria-label',t('settings.closeWindow'));
      }
    }
    const saved=sameSection&&root.querySelector('[data-saved-permissions]');
    root.innerHTML=accountSettingsMarkup({profile,accountEmail:localEmail(),previousLanguage,hasPluginsPage:!!onPlugins,hasKeyboardShortcuts,captureState:capturePreferences?{value:capturePreferences.read(),options:capturePreferences.choices(),error:captureError,automation}:null,libraryAvailable:libraryAvailable(),libraryState,developerAvailable:developerAvailable(),developerState:{available:developerAvailable(),knowledgeAvailable:knowledgeCredentialAvailable(),connectorAvailable:connectorCredentialAvailable(),tokens:developerTokens,loading:developerLoading,pending:developerPending,issued:!!developerSecret,confirming:developerConfirmation,creating:developerCreate,draft:{...developerDraft},error:developerError,busy,cliDevice:cliDeviceAvailable()?{review,pending,message:cliMessage,error,approved}:null},section,user,session,config,onboarding,busy,message,messageKind,canLink:canLink(),embedded,hasSignOut:typeof onSignOut==='function',device,passwordOpen,guideOpen,hasDeviceTools:typeof onDeviceTools==='function',identity,loading,loadError,guideReady,devicesState:{data:devices,loading:devicesLoading,error:devicesError,confirmation,busy},privacyState:{data:privacy,draft:privacyDraft,loading:privacyLoading,error:privacyError,busy,dirty:privacyDirty(),reviewRequired:privacyReviewRequired},deletionState:deleteOpen?{busy,error:deleteError}:null});
    const permissions=root.querySelector('[data-saved-permissions]');
    if(permissions){
      const owner=revision;
      if(saved)permissions.replaceWith(saved);
      else void mountPermissions(permissions,(path,opts)=>call(path,opts,owner),t);
    }
    const credentialField=root.querySelector('[data-developer-token]');
    if(credentialField)credentialField.value=developerSecret;
    const cliCodeField=root.querySelector('#as-cli-code');
    if(cliCodeField)cliCodeField.value=cliDevice.code;
    const createDialog=root.querySelector('[data-developer-create-dialog]');
    if(createDialog&&developerCreate&&!createDialog.open)createDialog.showModal();
    if(focus)root.querySelector('#'+CSS.escape(focus))?.focus({preventScroll:true});
    if(createDialog?.open&&!createDialog.contains(document.activeElement))root.querySelector('#as-developer-name')?.focus({preventScroll:true});
    if(historyOpen&&root.querySelector('.ad-history details'))root.querySelector('.ad-history details').open=true;
    for(const id of disclosureOpen){const detail=root.querySelector('[data-settings-disclosure="'+CSS.escape(id)+'"]');if(detail)detail.open=true;}
    root.querySelector('.as-panel')?.scrollTo({top:panelScroll,behavior:'instant'});
    const navigation=root.querySelector('.as-nav'),selected=root.querySelector('#as-nav-'+section);
    navigationObserver?.disconnect();
    if(navigation&&selected){if(navScroll)navigation.scrollTo(navScroll);else revealCategory();let width=navigation.clientWidth,height=navigation.clientHeight;navigationObserver=new ResizeObserver(()=>{if(width!==navigation.clientWidth||height!==navigation.clientHeight){width=navigation.clientWidth;height=navigation.clientHeight;revealCategory();}});navigationObserver.observe(navigation);}
    bind('[data-settings-section]','click',(_,node)=>{const next=node.dataset.settingsSection;if(busy||!settingsSections(device,libraryAvailable(),developerAvailable(),!!capturePreferences,config?.capabilities?.action_permissions===true).some(([id])=>id===next))return;if(next!==section){clearDeveloperSecret();clearCliDevice();developerCreate=false;developerDraft={name:'',capability:'',days:DEVELOPER_DAYS};developerError='';}section=next;passwordOpen=false;guideOpen=false;confirmation=null;developerConfirmation=null;deleteOpen=false;deleteError='';message='';render();root.querySelector('#as-nav-'+section)?.focus({preventScroll:true});void loadSection();});
    if(hasKeyboardShortcuts)bind('[data-keyboard-settings]','click',()=>window.dispatchEvent(new Event('tormie-open-keyboard-shortcuts')));
    bind('[data-open-automations]','click',()=>root.querySelector('#as-nav-capture')?.click());
    bind('[data-auto-filter]','change',(_,node)=>{automation.filter=node.value;render();});
    bind('[data-auto-retry]','click',loadAutomations);
    bind('[data-auto-agent]','click',(_,node)=>{
      if(!busy)return onNavigate('agent',{agentID:node.dataset.autoAgent,tab:'tasks',taskID:node.dataset.autoTask});
    });
    bind('[data-auto-mode]','click',()=>act(async token=>{
      const mode=onboarding?.proactive;
      if(!mode)return;
      try{
        const result=await call('/onboarding',{method:'PUT',idempotencyKey:crypto.randomUUID(),
          body:{expected_version:onboarding.version,...modeChange(mode,{checked:!mode.enabled})}},token);
        onboarding=result.onboarding;
        status('Saved.');
      }catch(error){
        onboarding=(await call('/onboarding',{},token)).onboarding;
        throw error;
      }finally{if(valid(token))void loadAutomations();}
    }));
    bind('[data-capture-default]','change',(_,node)=>{
      const value=node.value;
      void act(async token=>{await capturePreferences.save(value);if(valid(token))status('Saved on this device.');});
    });
    bind('[data-edit-profile]','click',async(_,node,token)=>{
      const focusID=node.id;
      await profileReady;
      if(!valid(token)||section!=='account'||busy||root.querySelector('.ac-editor'))return;
      editProfile({root,profile,storage,userId:identity.userId,request:(path,extra)=>call(path,extra,token),t,fallback:(session?.user?.email||localEmail()).split('@')[0]||t('prefs.yourAccount'),
       valid:()=>valid(token),finish:(next,conflict)=>{
        if(conflict){status(t('profile.conflict'),'error');loadProfile();}
        if(next){profile=next;onProfileChange?.(next);}
        render();root.querySelector('#'+focusID)?.focus({preventScroll:true});
       }});
    });
    bindDeveloper();
    bindCliDevice();
    bind('[data-library-settings-retry]','click',()=>loadLibrary());
    const updateLibrary = field => act(async token=>{
      if(typeof libraryState.enabled!=='boolean'||!libraryAvailable())return;
      const next=!libraryState[field];
      const body={[field]:next};
      if(field==='enabled'&&next&&libraryState.organization){
        body.disclosure_version=libraryState.organization.disclosure_version;
      }
      try {
        const result=await call('/library/settings',{method:'PATCH',body},token);
        if(result[field]!==next)throw new Error('The Library setting was not confirmed.');
        libraryState={...libraryState,...result,loading:false,error:''};status('Saved.');
      } catch (error) {
        if(valid(token)){await loadLibrary();if(valid(token))status(error.message||'The change was not confirmed.','error');}
      }
    });
    bind('[data-library-organize]','click',()=>updateLibrary('enabled'));
    bind('[data-library-agent]','click',()=>updateLibrary('agent_read_enabled'));
    bind('[data-privacy-refresh]','click',()=>loadPrivacy());
    const editPermission=(_,node)=>{
      const form=node.form;if(!privacy||busy||privacyLoading||!form?.isConnected||!root.contains(form)||form.dataset.disclosureVersion!==privacy.disclosure.version)return;
      const draft=privacyDraft||{version:privacy.disclosure.version,ai:privacy.ai_processing,voice:privacy.voice_transcription,editedAi:false,editedVoice:false};
      if(node.name==='chat_model')draft.model=node.value;
      if(node.name==='ai'){draft.ai=node.checked;draft.editedAi=node.checked!==privacy.ai_processing;}
      if(node.name==='voice'){draft.voice=node.checked;draft.editedVoice=node.checked!==privacy.voice_transcription;}
      privacyDraft=draft;privacyReviewRequired=false;message='';
      const submit=form.querySelector('button[type=submit]');if(submit)submit.disabled=!privacyDirty();
      const dirty=form.querySelector('[data-privacy-dirty]');if(dirty)dirty.textContent=t(privacyDirty()?'prefs.unsavedChanges':'prefs.changesApplyToThisAccount');
      root.querySelector('.as-review-notice')?.remove();status('');
    };
    bind('[data-privacy-form] input','change',editPermission);
    bind('[data-privacy-form] select','change',editPermission);
    bind('[data-privacy-form]','submit',(event,form)=>{
      event.preventDefault();if(!privacy||busy||privacyLoading||!privacyDirty()||!form.isConnected||!root.contains(form)||form.dataset.disclosureVersion!==privacy.disclosure.version)return;
      const modelChanged=(privacyDraft.model??privacy.chat_model)!==privacy.chat_model;
      const aiChanged=privacyDraft.ai!==privacy.ai_processing;
      const voiceChanged=privacyDraft.voice!==privacy.voice_transcription;
      const body={
        ai_processing:privacyDraft.ai,voice_transcription:privacyDraft.voice,disclosure_version:privacyDraft.version,
        previous_ai_processing:privacy.ai_processing,previous_voice_transcription:privacy.voice_transcription,
        ...(modelChanged?{chat_model:privacyDraft.model,previous_chat_model:privacy.chat_model}:{}),
      };
      // Preserve an explicit multi-setting edit, but never carry an untouched
      // permission across a concurrent change from another device.
      if([aiChanged,voiceChanged,modelChanged].filter(Boolean).length===1){
        body[aiChanged?'ai_only':voiceChanged?'voice_only':'model_only']=true;
      }
      return act(async token=>{
        try{
          const next=validatePrivacy(await call('/privacy',{method:'PUT',body},token),identity.userId);
          if(next.disclosure.version!==body.disclosure_version){privacy=next;privacyDraft={version:next.disclosure.version,ai:next.ai_processing,voice:next.voice_transcription,editedAi:false,editedVoice:false};privacyReviewRequired=true;status('');return;}
          if((body.chat_model&&next.chat_model!==body.chat_model)||next.ai_processing!==body.ai_processing||next.voice_transcription!==body.voice_transcription)throw new Error('The service returned different processing permissions. Review your choices and try again.');
          privacy=next;privacyDraft={version:next.disclosure.version,ai:next.ai_processing,voice:next.voice_transcription,editedAi:false,editedVoice:false};privacyReviewRequired=false;
          status('Processing permissions saved. No records were sent by this change.');
        }catch(error){
          if(valid(token)&&error.status===409&&error.code==='privacy_disclosure_changed'){
            privacyDraft=null;privacy=null;privacyReviewRequired=true;await loadPrivacy();
            if(valid(token))status(privacy?'':'Privacy information changed. Retry privacy settings before saving.');
          }else{
            // A lost acknowledgement may have changed server permissions. Keep
            // explicit edits, but reread every untouched choice before retry.
            if(valid(token))await loadPrivacy();
            throw error;
          }
        }
      });
    });
    bind('[data-account-delete-open]','click',()=>{if(busy)return;deleteOpen=true;deleteError='';render();});
    bind('[data-account-delete-cancel]','click',cancelDeletion);
    bind('[data-account-delete-form] input','input',(_,input)=>{const submit=input.form?.querySelector('[data-account-delete-submit]');if(submit)submit.disabled=busy||input.value!=='DELETE';});
    bind('[data-account-delete-form]','submit',(event,form)=>{
      event.preventDefault();if(busy||!deleteOpen||!form.isConnected||!root.contains(form)||form.elements.confirmation.value!=='DELETE')return;
      form.elements.confirmation.value='';deleteError='';
      return act(async token=>{
        try{
          const result=await call('/auth/account',{method:'DELETE',body:{confirmation:'DELETE'}},token);
          if(result.deleted!==true)throw new Error('Account deletion was not confirmed.');
          const notice = t('prefs.deleted') +
            (result.originals_cleanup_pending === true ? t('prefs.cleanup') : '');
          status(notice);
          await onSignOut?.({accountDeleted:true,notice});
        }catch(error){if(valid(token))deleteError=error.message||'Account deletion was not confirmed. Try again.';throw error;}
      });
    });
    const deleteDialog=root.querySelector('[data-account-delete-dialog]');
    if(deleteDialog){deleteDialog.addEventListener('cancel',event=>{event.preventDefault();cancelDeletion();});deleteDialog.showModal();if(!busy)deleteDialog.querySelector('[data-account-delete-cancel]')?.focus();}
    bind('[data-devices-refresh]','click',()=>loadDevices());
    bind('[data-device-signout]','click',(_,node)=>{const value=devices?.devices.find(item=>item.id===node.dataset.deviceSignout&&!item.current);if(!value)return;confirmationFocus=node.id;confirmation={id:value.id,name:deviceName(value,presentation(identity).t)};render();});
    bind('[data-device-signout-others]','click',()=>{confirmationFocus='ad-signout-others';confirmation={others:true};render();});
    bind('[data-device-cancel]','click',cancelDeviceConfirmation);
    bind('[data-device-confirm]','click',()=>{const target=confirmation;if(!target)return;return act(async token=>{try{await call(target.others?'/auth/devices/sign-out-others':'/auth/devices/'+target.id,{method:target.others?'POST':'DELETE',...(target.others?{body:{}}:{})},token);}catch(error){confirmation=null;throw new Error(t('prefs.signOutFailed')+error.message);}if(!valid(token))return;confirmation=null;await loadDevices();if(valid(token)){status(target.others?'Other devices signed out. This device stays connected.':'Device signed out.');}});});
    const confirmationDialog=root.querySelector('.ad-confirm');
    if(confirmationDialog){confirmationDialog.addEventListener('cancel',event=>{event.preventDefault();if(!busy)cancelDeviceConfirmation();});confirmationDialog.showModal();if(!busy)root.querySelector('[data-device-cancel]')?.focus();}
    bind('[data-password-toggle]','click',()=>{passwordOpen=!passwordOpen;render();if(passwordOpen)root.querySelector('[name=password]')?.focus({preventScroll:true});});
    bind('[data-password-cancel]','click',()=>{passwordOpen=false;message='';render();root.querySelector('#as-password-toggle')?.focus({preventScroll:true});});
    bind('[data-guide-details]','toggle',(_,node)=>{guideOpen=node.open;});
    bind('[data-settings-retry]','click',()=>open({section,refresh:true}));
    bind('[data-device-tools]','click',()=>onDeviceTools?.());
    bind('[data-capability-settings]','click',()=>capabilitySettings.open());
    bind('[data-settings-signout]','click',()=>onSignOut?.());
    const deviceContext=()=>({identity:structuredClone(identity),isCurrent:()=>valid()});
    function switchLanguage(choice,undo=false){
      const prior=presentation(identity);
      try{saveLanguage(identity,choice);}
      catch{
        root.querySelector('#as-interface-language').value=prior.choice;
        status(prior.t('language.failed'),'error');
        return;
      }
      previousLanguage=undo?null:prior;
      message=messageKind='';
      render();
      root.querySelector('#as-interface-language')?.focus({preventScroll:true});
    }
    bind('#as-interface-language','change',(_,node)=>switchLanguage(node.value));
    bind('[data-language-undo]','click',()=>{if(previousLanguage)switchLanguage(previousLanguage.choice,true);});
    bind('[data-device-language]','change',(_,node)=>act(async token=>{await deviceSettings.saveReplyLanguage(node.value,deviceContext());if(valid(token))status('Saved.');}));
    bind('[data-device-sync-now]','click',()=>act(async token=>{await deviceSettings.synchronize(deviceContext());if(valid(token))updateDevice();}));
    bind('[data-device-review]','click',()=>deviceSettings.review?.(deviceContext()));
    root.setAttribute('aria-busy', String(busy));
    if (busy) root.querySelectorAll('button:not([data-close-settings]),input,select').forEach(node => { node.disabled = true; });
    bind('[data-close-settings]', 'click', () => { root.querySelectorAll('input[type=password]').forEach(input => { input.value = ''; }); clearTransient();active=false;basicLoad=null;privacyLoad=null;privacyVersion++;revision++; if(onClose)onClose();else root.hidden = true; });
    bind('[data-password-form]', 'submit', (event, form) => {
      event.preventDefault(); if (busy) return;
      const password = form.elements.password.value, confirmation = form.elements.confirmation.value;
      if (password !== confirmation) { status('The passwords do not match.'); return; }
      if (password.length < 6) { status('Use at least 6 characters for your password.'); return; }
      form.elements.password.value = ''; form.elements.confirmation.value = '';
      return act(async token => {
        const response = await call('/auth/email/password', { method: 'POST', body: { password }, idempotencyKey: crypto.randomUUID() }, token);
        if (!valid(token)) return;
        if (response.user?.id !== identity.userId) throw new Error('The password update was not confirmed for this account.');
        session = { ...session, user: response.user };passwordOpen=false;status('Password updated.');
      });
    });
    bind('[data-link-provider]', 'click', (_, node) => act(async token => {
      if (!canLink()) throw new Error('Sign-in linking is unavailable here.');
      const captured = options(), email = session.user.email;
      invalidateBasic('/auth/session');
      await linkProvider(node.dataset.linkProvider, { ...captured, email, isCurrent: () => valid(token) });
      if (!valid(token)) return;
      // Completion-only native and browser flows are verified by their host.
      // Read service identity again; never infer a successful link from opening.
      const updated = await call('/auth/session', {}, token);
      if (updated.user?.id !== identity.userId) throw new Error('The linked account identity was not confirmed.');
      session = updated; status('Sign-in methods refreshed from the service.');
    }));
    bind('[data-product-feedback]', 'click', (_,node) => {
      const captured = options();
      feedbackSheet = openProductFeedbackDialog({ owner: identity.userId, trigger: node, request: (path, extra = {}) => request(path, { ...extra, ...captured }) });
    });
    bind('[data-guide-import]', 'click', () => onNavigate('onboarding',{importNotes:true}));
    bind('[data-guide-continue]', 'click', () => { onNavigate('onboarding'); });
    bind('[data-guide-restart]', 'click', () => act(token => updateGuide({ restart: true }, token)));
    bind('[data-guide-skip]', 'click', () => act(token => updateGuide({ status: 'skipped', step: 'finish' }, token)));
  }
  function setDeveloperPending(name){
    developerPending=name;
    const key='tormie.web.developer-pending.'+identity.userId;
    try {if(name)sessionStorage.setItem(key,name);else sessionStorage.removeItem(key);}catch{}
  }
  async function readDeveloperTokens(token){
    const tokens=developerTokenList(await call('/tokens?history=1',{signal:AbortSignal.timeout(12000)},token));
    if(valid(token))developerTokens=tokens;
    return tokens;
  }
  async function loadDeveloperTokens(){
    if(!developerAvailable()||!valid()||!session?.user||busy||developerLoading)return;
    const token=revision;developerLoading=true;status('');render();
    try {await readDeveloperTokens(token);}
    catch {if(valid(token)){developerTokens=null;status('Credentials could not load. Refresh to try again.','error');}}
    finally {if(valid(token)){developerLoading=false;if(section==='developer')render();}}
  }
  function cancelDeveloperConfirmation(){
    if(busy)return;
    developerConfirmation=null;render();root.querySelector('#'+CSS.escape(developerFocus))?.focus({preventScroll:true});
  }
  function bindDeveloper(){
    if(section!=='developer'||!developerAvailable()||!session?.user)return;
    bind('[data-developer-refresh]','click',loadDeveloperTokens);
    bind('[data-developer-dismiss]','click',()=>{
      if(developerTokens===null||developerTokens.some(value=>!value.revokedAt&&value.name===developerPending))return;
      setDeveloperPending('');status('Pending attempt dismissed.');render();
    });
    bind('[data-developer-copy]','click',async(_,node,token)=>{
      const copyingToken=node.dataset.developerCopy==='token';
      const value=copyingToken?developerSecret:identity.userId;
      if(!value)return;
      try {await navigator.clipboard.writeText(value);if(valid(token))status(copyingToken?'Token copied.':'Workspace ID copied.');}
      catch {if(valid(token)){if(copyingToken)root.querySelector('[data-developer-token]')?.select();status(copyingToken?'Select and copy the token manually.':'Select and copy the workspace ID above.');}}
    });
    const closeDeveloperCreate=()=>{
      if(busy)return;
      developerCreate=false;developerError='';
      developerDraft={name:'',capability:'',days:DEVELOPER_DAYS};
      render();root.querySelector('#as-developer-new')?.focus({preventScroll:true});
    };
    bind('[data-developer-create-open]','click',()=>{
      if(busy||developerLoading||developerPending||developerSecret||developerTokens===null)return;
      if(!knowledgeCredentialAvailable()&&!connectorCredentialAvailable())return;
      developerError='';
      developerDraft={name:'',capability:knowledgeCredentialAvailable()?'knowledge':'connector',days:DEVELOPER_DAYS};
      developerCreate=true;render();
      const dialog=root.querySelector('[data-developer-create-dialog]');
      if(dialog&&!dialog.open)dialog.showModal();
      root.querySelector('#as-developer-name')?.focus({preventScroll:true});
    });
    bind('[data-developer-create-close]','click',closeDeveloperCreate);
    bind('input[name="capability"]','change',(_,node)=>{
      const capability=node.value;
      if(capability==='knowledge'&&!knowledgeCredentialAvailable()||capability==='connector'&&!connectorCredentialAvailable())return;
      developerDraft={...developerDraft,capability};
      const select=root.querySelector('#as-developer-days');
      const hint=root.querySelector('[data-developer-expiry-hint]');
      const max=capability==='connector'?CONNECTOR_DAYS:Math.max(...DEVELOPER_DAY_CHOICES);
      if(select){
        [...select.options].forEach(option=>{option.disabled=capability==='connector'&&(option.value==='never'||Number(option.value)>max);});
        if(select.value==='never'&&capability==='connector'||Number(select.value)>max)select.value=String(CONNECTOR_DAYS);
        developerDraft={...developerDraft,days:Number(select.value)||DEVELOPER_DAYS};
      }
      if(hint)hint.hidden=capability!=='connector';
      render();
    });
    bind('#as-developer-days','change',(_,node)=>{developerDraft={...developerDraft,days:node.value==='never'?'never':Number(node.value)||DEVELOPER_DAYS};render();});
    bind('[name=acknowledged]','change',(_,node)=>{developerDraft={...developerDraft,acknowledged:node.checked};root.querySelector('#as-developer-create').disabled=!node.checked;});
    bind('#as-developer-name','input',(_,node)=>{developerDraft={...developerDraft,name:node.value};});
    bind('[data-developer-renew]','click',(_,node)=>{
      if(busy||developerLoading||developerSecret||developerPending)return;
      const id=node.dataset.developerRenew;
      return act(async token=>{
        try {
          const created=await call(`/tokens/${id}/renew`,{method:'POST',body:{}},token);
          if(!tokenID(created.id)||typeof created.token!=='string'||!/^tmk_[\w-]{43}$/.test(created.token))throw new Error('Credential response was incomplete.');
          if(!valid(token))return;
          developerSecret=created.token;
          try { await readDeveloperTokens(token); } catch { developerTokens=null; }
          if(valid(token))status('Replacement credential created.');
        } catch {
          if(valid(token))status('Could not renew the credential. Check the credential list before trying again.','error');
        }
      });
    });
    bind('[data-developer-done]','click',()=>{clearDeveloperSecret();status('Store the token in your host before using it.');render();root.querySelector('#as-developer-new')?.focus({preventScroll:true});});
    bind('[data-developer-form]','submit',(event,form)=>{
      event.preventDefault();
      if(busy||developerLoading||developerPending||developerSecret||developerTokens===null)return;
      const capability=form.querySelector('input[name="capability"]:checked')?.value;
      if(capability!=='knowledge'&&capability!=='connector')return;
      if(capability==='knowledge'&&!knowledgeCredentialAvailable()||capability==='connector'&&!connectorCredentialAvailable())return;
      const scopes=capability==='connector'?agentRoomScopes:[DEVELOPER_SCOPE];
      const requested=Number(form.elements.days?.value);
      const permanent=capability==='knowledge'&&form.elements.days?.value==='never';
      if(permanent&&!form.elements.acknowledged?.checked)return;
      const days=DEVELOPER_DAY_CHOICES.includes(requested)?Math.min(requested,capability==='connector'?CONNECTOR_DAYS:365):DEVELOPER_DAYS;
      const label=form.elements.label.value.trim();
      if(!label||label.length>60){
        developerError='Enter a name for this terminal, MCP host or assistant.';
        render();root.querySelector('#as-developer-name')?.focus({preventScroll:true});return;
      }
      const name=label+' · '+crypto.randomUUID();
      developerError='';
      return act(async token=>{
        setDeveloperPending(name);
        try {
          const grant=capability==='connector'?{purpose:connectorCredentialPurpose()}:{scopes};
          const created=await call('/tokens',{method:'POST',body:{name,...grant,...(permanent?{never_expires:true,acknowledge_never_expires:true}:{expires_in_days:days})},signal:AbortSignal.timeout(12000)},token);
          if(!tokenID(created.id)||!matchesScopes(created.scopes,scopes)||(created.expires_at!==null&&!timestamp(created.expires_at))||typeof created.token!=='string'||!/^tmk_[\w-]{43}$/.test(created.token))throw new Error('Credential response was incomplete.');
          developerSecret=created.token;developerCreate=false;developerDraft={name:'',capability:'',days:DEVELOPER_DAYS};developerError='';setDeveloperPending('');
          const createdAt=timestamp(created.created_at)?created.created_at:null;
          developerTokens=[{id:created.id,name,scopes:created.scopes,createdAt,expiresAt:created.expires_at},...developerTokens.filter(value=>value.id!==created.id||value.revokedAt)];
          status(capability==='connector'?'Assistant connector credential created.':'Read-only credential created.');
        } catch(error) {
          if(!valid(token))return;
          if(error.status>=400&&error.status<500&&error.status!==408){
            setDeveloperPending('');
            developerError='The service declined this credential request. Check your sign-in and try again.';
            status(developerError,'error');return;
          }
          developerTokens=null;
          try {await readDeveloperTokens(token);}catch{}
          if(!valid(token))return;
          developerCreate=false;developerError='';
          status('Review the credential list before issuing a replacement.','error');
        }
      });
    });
    const createDialog=root.querySelector('[data-developer-create-dialog]');
    if(createDialog)createDialog.addEventListener('cancel',event=>{event.preventDefault();closeDeveloperCreate();});
    bind('[data-developer-revoke]','click',(_,node)=>{
      if(developerLoading||busy)return;
      developerConfirmation=developerTokens?.find(value=>!value.revokedAt&&value.id===node.dataset.developerRevoke);
      if(developerConfirmation){developerFocus=node.id;render();}
    });
    bind('[data-developer-cancel]','click',cancelDeveloperConfirmation);
    bind('[data-developer-confirm-revoke]','click',()=>{
      const target=developerConfirmation;
      if(!target)return;
      return act(async token=>{
        developerConfirmation=null;clearDeveloperSecret();developerTokens=null;
        try {await call('/tokens/'+target.id,{method:'DELETE',signal:AbortSignal.timeout(12000)},token);}catch{}
        if(!valid(token))return;
        try {await readDeveloperTokens(token);}catch{}
        if(!valid(token))return;
        if(developerTokens===null||developerTokens.some(value=>!value.revokedAt&&value.id===target.id)){status('Revocation was not confirmed. Refresh credentials to check access.','error');return;}
        if(target.name===developerPending)setDeveloperPending('');
        status('Credential revoked.');
      });
    });
    const confirmation=root.querySelector('[data-developer-confirm]');
    if(confirmation){confirmation.addEventListener('cancel',event=>{event.preventDefault();cancelDeveloperConfirmation();});confirmation.showModal();if(!busy)root.querySelector('[data-developer-cancel]')?.focus();}
  }
  function finishCliDevice(state,focus){
    state.pending='';render();root.querySelector(focus)?.focus();
  }
  async function submitCliDevice(step,state,token){
    const submittedCode=state.code;
    state.pending=step;state.message='';state.error=false;render();
    let focus='#as-cli-status';
    try {
      const result=await call('/auth/cli/device/'+step,{method:'POST',body:{user_code:submittedCode},signal:AbortSignal.timeout(12000)},token);
      if(state!==cliDevice||!valid(token))return;
      if(step==='inspect'){
        state.review=cliDeviceReview(result);
        if(!state.review||Date.parse(state.review.expiresAt)<=Date.now()){
          state.code='';state.review=null;state.error=true;state.message=CLI_CODE_UNAVAILABLE;
        }else focus='#as-cli-review-title';
      }else if(result?.approved===true){
        state.code='';state.review=null;state.approved=true;state.message='CLI sign-in approved. Return to your terminal.';
        // Approval alone is not issuance. The CLI claims the grant on its next poll.
        state.refresh=setTimeout(()=>{
          if(state===cliDevice&&valid(token)&&section==='developer'&&!developerConfirmation&&!developerSecret)void loadDeveloperTokens();
        },3000);
      }else{
        state.message='Approval was not confirmed. Check your terminal before trying again.';state.error=true;
      }
    } catch(error) {
      if(state!==cliDevice||!valid(token))return;
      const failure=cliDeviceFailure(error,step);
      state.message=failure.message;state.error=true;
      if(failure.reset){state.code='';state.review=null;}
    } finally {if(state===cliDevice&&valid(token))finishCliDevice(state,focus);}
  }
  function bindCliDevice(){
    if(section!=='developer'||!cliDeviceAvailable()||!session?.user)return;
    bind('[data-cli-again]','click',()=>{clearCliDevice();render();root.querySelector('#as-cli-code')?.focus();});
    bind('#as-cli-code','input',(_,field)=>{if(!cliDevice.pending&&root.contains(field))cliDevice.code=field.value;});
    bind('[data-cli-review-form]','submit',(event,form,token)=>{
      event.preventDefault();
      if(busy||cliDevice.pending||cliDevice.review||!root.contains(form))return;
      const code=form.querySelector('#as-cli-code').value.replace(/[\s-]/g,'');
      if(!/^[a-z0-9]{8}$/i.test(code)){
        cliDevice.message='Enter the eight characters shown in your terminal.';cliDevice.error=true;
        finishCliDevice(cliDevice,'#as-cli-code');return;
      }
      const normalized=code.toUpperCase();
      cliDevice.code=normalized.slice(0,4)+'-'+normalized.slice(4);
      return submitCliDevice('inspect',cliDevice,token);
    });
    bind('[data-cli-approve-form]','submit',(event,form,token)=>{
      event.preventDefault();
      if(busy||cliDevice.pending||!cliDevice.review||!root.contains(form))return;
      if(Date.parse(cliDevice.review.expiresAt)<=Date.now()){
        clearCliDevice();cliDevice.message=CLI_CODE_UNAVAILABLE;cliDevice.error=true;
        finishCliDevice(cliDevice,'#as-cli-status');return;
      }
      return submitCliDevice('approve',cliDevice,token);
    });
    bind('[data-cli-cancel]','click',()=>{if(!cliDevice.pending){clearCliDevice();finishCliDevice(cliDevice,'#as-cli-code');}});
  }
  async function loadLibrary(){
    if(!valid()||!libraryAvailable()||libraryState.loading)return;
    const token=revision;
    libraryState={enabled:null,loading:true,error:''};render();
    try {
      const result=await call('/library/settings',{},token);
      if(typeof result.enabled!=='boolean')throw new Error('Invalid Library setting.');
      if(valid(token))libraryState={enabled:result.enabled,agent_read_enabled:result.agent_read_enabled===true,
        organization:result.organization,loading:false,error:''};
    } catch {
      if(valid(token))libraryState={enabled:null,loading:false,error:'Library settings could not load.'};
    }
    if(valid(token)&&['library','capture'].includes(section))render();
  }
  function loadPrivacy(){
    if(!valid())return Promise.resolve();
    if(privacyLoad)return privacyLoad;
    const token=revision,version=++privacyVersion;privacyLoading=true;privacyError='';render();
    const current=()=>valid(token)&&version===privacyVersion;
    const pending=(async()=>{
      try{const next=validatePrivacy(await call('/privacy',{},token),identity.userId);if(current()){const draft=privacyDraft,sameVersion=draft?.version===next.disclosure.version;if(draft&&!sameVersion)privacyReviewRequired=true;privacyDraft={version:next.disclosure.version,ai:sameVersion&&draft.editedAi?draft.ai:next.ai_processing,voice:sameVersion&&draft.editedVoice?draft.voice:next.voice_transcription,editedAi:!!(sameVersion&&draft.editedAi&&draft.ai!==next.ai_processing),editedVoice:!!(sameVersion&&draft.editedVoice&&draft.voice!==next.voice_transcription)};privacy=next;}}
      catch(error){if(current()){privacy=null;privacyError=error.message||'Privacy settings could not be loaded.';}}
      finally{if(current()){privacyLoading=false;privacyLoad=null;if(section==='privacy')render();}}
    })();
    privacyLoad=pending;return pending;
  }
  async function updateGuide(input, token) {
    if(!guideReady)throw new Error('Guide recovery is unavailable. Retry account details before changing the guide.');
    const body = { expected_version: onboarding.version, ...input }, signature = JSON.stringify(body);
    if (mutation?.signature !== signature) { mutation = { signature, key: crypto.randomUUID() }; await storage.save('account-settings-onboarding-request', mutation); }
    if (!valid(token)) return;
    try {
      const response = await call('/onboarding', { method: 'PUT', body, idempotencyKey: mutation.key }, token);
      onboarding = response.onboarding; await storage.remove('account-settings-onboarding-request'); if (!valid(token)) return;
      mutation = null; status(input.restart ? 'Getting-started guide restarted.' : 'Getting-started guide skipped.');
      if (input.restart) onNavigate('onboarding');
    } catch (error) {
      if (error.status === 409 && valid(token)) { const response = await call('/onboarding', {}, token); onboarding = response.onboarding; mutation = null; await storage.remove('account-settings-onboarding-request'); if (valid(token)) status('The guide changed on another device. Latest progress is shown; try again.'); }
      else throw error;
    }
  }
  function loadSection(){
    if(section==='capture')return loadAutomations();
    if(section==='privacy')return loadPrivacy();
    if(section==='devices')return loadDevices();
    if(section==='library')return loadLibrary();
    if(section==='developer')return loadDeveloperTokens();
  }
  function loadBasics(preserve=false){
    const token=revision,load={session:null,pending:true};basicLoad=load;basicDirty=false;basicErrors.clear();
    loading=true;guideReady=false;
    if(!preserve){config=null;session=null;onboarding=null;}
    let progressReady=false,recoveryReady=false;
    const current=()=>valid(token)&&basicLoad===load;
    async function read(path,label,operation,apply){
      const version=(resourceVersions.get(path)||0)+1;resourceVersions.set(path,version);
      try{const value=await operation();if(current()&&resourceVersions.get(path)===version)apply(value);}
      catch{if(current()&&resourceVersions.get(path)===version){
        basicErrors.set(path,label);
        if(path==='/auth/session')session=null;
        if(path==='/config')config=null;
        if(path==='/onboarding')onboarding=null;
      }}
      finally{
        if(current()){
          if(path==='/auth/session')loading=false;
          guideReady=progressReady&&recoveryReady;
          const previous=loadError,{t,lang}=presentation(identity);
          const items=[...basicErrors.values()].map(label=>settingText(t,label)).join(lang==='en'?', ':'、');
          loadError=items?t('prefs.unavailableItems',{items}):'';
          if(!message||message===previous)status(loadError,loadError?'error':'');
          renderBackground();
        }
      }
    }
    const configuration=read('/config','Sign-in configuration',()=>call('/config',{},token),value=>{
      config=value;
      if(section==='capture'&&!automation.loading&&(!automation.supported||libraryAvailable()&&libraryState.enabled===null))void loadAutomations();
      if(section==='library'&&!libraryAvailable()||section==='developer'&&!developerAvailable()||section==='permissions'&&!config.capabilities?.action_permissions)section='account';
      if(section==='library'&&libraryState.enabled===null&&!libraryState.loading)void loadLibrary();
      if(section==='developer'&&developerTokens===null)void loadDeveloperTokens();
    });
    load.session=read('/auth/session','Account details',()=>call('/auth/session',{},token),value=>{
      if(value.user?.id!==identity.userId||value.session?.realm&&new URL(value.session.realm).origin!==identity.origin)throw new Error('The service returned a different account or origin.');
      session=value;
      if(section==='developer'&&developerTokens===null)void loadDeveloperTokens();
    });
    const progress=read('/onboarding','Getting started',()=>call('/onboarding',{},token),value=>{onboarding=value.onboarding;progressReady=true;});
    const recovery=read('guide-recovery','Guide recovery',()=>storage.read('account-settings-onboarding-request'),value=>{mutation=value;recoveryReady=true;});
    load.capture=capturePreferences?.ready.then(
      ()=>{if(current()&&section==='capture')renderBackground();},
      ()=>{if(current()){captureError='Capture settings could not be read. Reload to try again.';if(section==='capture')renderBackground();}},
    );
    // The optional resources finish independently; only the selected section's
    // identity and data are on the path to usable content.
    load.all=Promise.all([configuration,load.session,progress,recovery,load.capture]).finally(()=>{load.pending=false;});
    return load;
  }
  function loadProfile(){
    const owner=revision,previous=profile;
    const pending=readProfile(storage,path=>call(path,{},owner),identity.userId).then(value=>{
      if(!valid(owner)||pending!==profileReady||profile!==previous||root.querySelector('.ac-editor'))return;
      if(value.name===profile.name&&value.photo===profile.photo&&value.tone===profile.tone&&value.revision===profile.revision)return;
      profile=value;onProfileChange?.(value);renderBackground();
    });
    profileReady=pending;
  }
  function refreshProfile(){
    if(active&&valid()&&section==='account'&&!root.querySelector('.ac-editor'))loadProfile();
  }
  window.addEventListener('focus',refreshProfile);
  window.addEventListener('online',refreshProfile);
  async function open(detail={}) {
    if(disposed)return;
    const nextIdentity=workspaceIdentity(getIdentity());
    const reuse=active&&identity&&identityKey(identity)===identityKey(nextIdentity);
    if(!reuse){
      automation=emptyAutomation();automationRead++;
      clearTransient();clearSecrets();identity=nextIdentity;revision++;active=!!identity;basicLoad=null;captureError='';
      privacyVersion++;privacyLoad=null;privacy=null;privacyLoading=false;privacyError='';privacyReviewRequired=false;
      if(!identity){root.replaceChildren();root.textContent=presentation(identity).t('prefs.signInRequired');return;}
      libraryState={enabled:null,loading:false,error:''};
      devicesVersion++;devices=null;devicesLoading=false;devicesError='';confirmation=null;
      developerTokens=null;developerPending='';developerLoading=false;
      if(developerPage)try{const pending=sessionStorage.getItem('tormie.web.developer-pending.'+identity.userId);if(pending?.length<=99&&/ · [a-f0-9-]{36}$/.test(pending))developerPending=pending;}catch{}
      passwordOpen=false;guideOpen=false;busy=false;message='';messageKind='';loadError='';
      storage=drafts.forIdentity?.(identity)||drafts;
      profile=profileValue();
      loadProfile();
    }
    if(busy)return;
    if(detail.automationAgent){
      const agent=detail.automationAgent;
      automation={...emptyAutomation(),filter:agent.id,agents:[agent]};
    }
    const next=detail.section||section;
    const selected=settingsSections(deviceSettings,libraryAvailable()||next==='library',developerPage&&(developerAvailable()||next==='developer'),!!capturePreferences,config?.capabilities?.action_permissions===true).some(([id])=>id===next)?next:'account';
    const sectionChanged=selected!==section;
    if(sectionChanged){clearSecrets();passwordOpen=false;guideOpen=false;confirmation=null;deleteOpen=false;developerConfirmation=null;developerCreate=false;developerDraft={name:'',capability:'',days:DEVELOPER_DAYS};developerError='';clearDeveloperSecret();clearCliDevice();section=selected;message='';}
    const token=revision;
    const load=!basicLoad||detail.refresh||basicDirty||!basicLoad.pending?loadBasics(reuse&&!detail.refresh):basicLoad;
    if(!reuse||sectionChanged)render();else renderBackground();
    const sectionLoad=loadSection();
    await Promise.all([load.session,sectionLoad,section==='capture'?load.capture:undefined]);
    if(!valid(token))return;
  }
  return { open, refresh: (detail={})=>open({...detail,refresh:true}), viewState:()=>({section}), dispose() { if (disposed) return;capabilitySettings.dispose(); disposed = true; revision++; window.removeEventListener('focus',refreshProfile);window.removeEventListener('online',refreshProfile);clearInterval(monitor);clearInterval(deviceMonitor);if(developerPage)window.removeEventListener('pagehide',clearPageSecret);clearTransient();clearSecrets(); root.replaceChildren(); } };
}
