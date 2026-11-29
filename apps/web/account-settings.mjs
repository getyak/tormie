import {validatePrivacy} from './account-privacy.mjs';
import {accountSettingsMarkup,settingsSections} from './account-settings-view.mjs';
import { escapeHTML as esc } from './api.mjs';
import { workspaceIdentity, identityKey } from './workspace-drafts.mjs';
import {deviceName,validateDevices} from './account-devices.mjs';
import {createCapabilitySettings} from './capability-settings.mjs';

const DEVELOPER_SCOPE = 'knowledge:read';
const DEVELOPER_DAYS = 30;
const tokenID = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
const developerScopes = value => Array.isArray(value) && value.length === 1 && value[0] === DEVELOPER_SCOPE;
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const newCliDevice = () => ({code:'',review:null,pending:'',message:'',error:false,approved:false});
const CLI_CODE_UNAVAILABLE = 'This code is invalid, expired, or already used. Check your terminal, or run tormie-native auth login again.';
function cliDeviceReview(result) {
  const {access,scopes,expires_at:expiresAt}=result||{};
  const expected=access==='read'?['records:read']:access==='write'?['records:read','records:write']:[];
  if (!expected.length || !Array.isArray(scopes) || scopes.length!==expected.length || !expected.every(scope=>scopes.includes(scope)) || !timestamp(expiresAt)) return null;
  return {access,scopes:expected,expiresAt};
}
function cliDeviceFailure(error,step) {
  if (error.status===404) return {message:CLI_CODE_UNAVAILABLE,reset:true};
  if (error.status===401 || error.status===403 || ['cli_device_account_mismatch','user_context_mismatch','user_context_required','user_context_stale'].includes(error.code)) {
    return {message:'Sign in to the workspace you intend to connect, then review the code again.',reset:true};
  }
  if (error.status===429) return {message:'Too many attempts. Wait a moment and try again.'};
  return {message:step==='approve'
    ? 'The connection did not confirm approval. Check your terminal before trying again.'
    : 'Could not check the code. Check your connection and try again.'};
}
function developerTokenList(result) {
  if (!Array.isArray(result?.tokens)) throw new Error('Credentials could not be verified.');
  return result.tokens.map(({id,name,scopes,expires_at}) => {
    if (!tokenID(id) || typeof name !== 'string' || !Array.isArray(scopes) || !scopes.every(scope => typeof scope === 'string' && /^[a-z_]+:[a-z_]+$/.test(scope)) || !timestamp(expires_at)) throw new Error('Credentials could not be verified.');
    return {id,name,scopes,expiresAt:expires_at};
  });
}

const A2A_GRANTS='/a2a/grants';
function a2aGrant(value) {
  const {id,agent_id,agent_name,name,created_at,expires_at}=value||{};
  if(typeof id!=='string'||!/^[\w-]{1,64}$/.test(id)||![agent_id,agent_name,name].every(field=>typeof field==='string'&&field)||
    !timestamp(created_at)||!timestamp(expires_at))throw new Error('Incomplete grant.');
  return {id,agent_id,agent_name,name,created_at,expires_at};
}
function a2aCardURL(value) {
  if(typeof value!=='string')return '';
  const card=/^(https?):\/\/([^/@?#\s\\]+)\/\.well-known\/agent-card\.json$/.exec(value);
  if(!card||card[0]!==value)return '';
  const [,protocol,authority]=card;
  if(protocol==='http'&&!/^(localhost|127\.0\.0\.1)(:[0-9]+)?$/.test(authority))return '';
  try {return new URL(value).href;} catch {return '';}
}

/** Passwords exist only in the submitted form/request. Provider authorization
 * and native completion are host-owned. */
export function createAccountSettings({ root, request, getIdentity, drafts, linkProvider, onNavigate = () => {}, onClose, openExternal, embedded=false, onSignOut, deviceSettings, onDeviceTools, capabilities, source, capturePreferences }) {
  let identity = null, disposed = false, revision = 0, config = null, session = null, onboarding = null, busy = false, message = '', messageKind = '', mutation = null, storage = drafts;
  let privacy=null,privacyDraft=null,privacyLoading=false,privacyError='',privacyReviewRequired=false,deleteOpen=false,deleteError='',navigationObserver=null;
  let section='account',passwordOpen=false,guideOpen=false,loading=false,loadError='',guideReady=false;
  let active=false,basicLoad=null,basicDirty=false,privacyLoad=null,privacyVersion=0;
  const resourceVersions=new Map(),basicErrors=new Map();
  let captureError='';
  let libraryState={enabled:null,loading:false,error:''};
  const libraryAvailable=()=>config?.capabilities?.shared_library===true||(!config&&capabilities?.shared_library===true);
  const webCapability=name=>source==='web'&&(config?.capabilities?.[name]===true||(!config&&capabilities?.[name]===true));
  const developerTokenAvailable=()=>webCapability('cli_knowledge_read');
  const cliDeviceAvailable=()=>webCapability('cli_device_login');
  const a2aAvailable=()=>webCapability('a2a_gateway');
  const developerAvailable=()=>developerTokenAvailable()||cliDeviceAvailable()||a2aAvailable();
  let developerTokens=null,developerLoading=false,developerPending='',developerConfirmation=null,developerSecret='',developerFocus='';
  let cliDevice=newCliDevice();
  let a2aState=null;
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
  function clearCliDevice(){clearCliCodeField();cliDevice=newCliDevice();}
  function clearA2ASecret(){
    if(a2aState)a2aState.issued=null;
    const field=root.querySelector('[data-a2a-token]');
    if(field)field.value='';
  }
  function clearA2A(){clearA2ASecret();a2aState=null;}
  const clearPageSecret=()=>{
    const visible=developerSecret||cliDevice.code||cliDevice.review||cliDevice.pending||cliDevice.message||a2aState;
    clearDeveloperSecret();clearCliDevice();clearA2A();
    if(visible&&!root.hidden&&section==='developer')render();
  };
  const restoreA2A=event=>{if(event.persisted&&active&&section==='developer')void loadA2A();};
  if(source==='web'){
    window.addEventListener('pagehide',clearPageSecret);
    window.addEventListener('pageshow',restoreA2A);
  }
  function clearTransient(){privacyDraft=null;deleteOpen=false;deleteError='';developerConfirmation=null;clearDeveloperSecret();clearCliDevice();clearA2A();navigationObserver?.disconnect();navigationObserver=null;}
  function privacyDirty(){return !!privacy&&!!privacyDraft&&privacyDraft.version===privacy.disclosure.version&&(privacyDraft.ai!==privacy.ai_processing||privacyDraft.voice!==privacy.voice_transcription);}
  function revealCategory(){const navigation=root.querySelector('.as-nav'),selected=root.querySelector('#as-nav-'+section);if(!navigation||!selected)return;const view=navigation.getBoundingClientRect(),item=selected.getBoundingClientRect();if(item.left<view.left+12)navigation.scrollLeft+=item.left-view.left-12;else if(item.right>view.right-12)navigation.scrollLeft+=item.right-view.right+12;}
  function cancelDeletion(){if(busy)return;deleteOpen=false;deleteError='';render();root.querySelector('#as-delete-open')?.focus({preventScroll:true});}
  function valid(token = revision) {
    if (disposed || token !== revision) return false;
    if (!identity || identityKey(identity) !== identityKey(workspaceIdentity(getIdentity()))) { revision++;active=false;basicLoad=null;privacyLoad=null;privacyVersion++;session=config=onboarding=privacy=null;clearTransient();clearSecrets(); root.replaceChildren(); root.textContent = 'Account changed. Reopen Account.'; return false; }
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
  function updateDevice(){if(!deviceSettings||!valid())return;const value=deviceSettings.read();const total=root.querySelector('[data-device-total]');if(total&&Number.isFinite(value.total))total.textContent=Number(value.total).toLocaleString()+(value.total===1?' note':' notes');const sync=root.querySelector('[data-device-sync]');if(sync)sync.textContent=value.syncLabel||'Status unavailable';const review=root.querySelector('[data-device-review]');if(review){review.hidden=!value.needsReview;review.textContent='Review '+Number(value.needsReview||0)+(value.needsReview===1?' note':' notes');}const error=root.querySelector('[data-device-error]');if(error){error.textContent=value.error||'';error.hidden=!value.error;}}
  function status(text,kind='') { message=text;messageKind=kind;const node=root.querySelector('[data-settings-status]');if(node){node.textContent=text;node.classList.toggle('as-error',kind==='error');} }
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
    if(busy||passwordOpen||deleteOpen||(section==='privacy'&&privacyDirty())||confirmation||developerConfirmation||developerSecret||cliDevice.code||cliDevice.pending||a2aState?.pending||a2aState?.confirming||[...root.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([readonly])')].some(input=>input.value)||a2aState?.issued)return;
    render();
  }
  function render() {
    if (!valid()) return;
    root.hidden = false; root.classList.add('account-settings');
    const focus=root.contains(document.activeElement)?document.activeElement.id:null;
    const sameSection=root.querySelector('#as-nav-'+section)?.getAttribute('aria-current')==='page';
    const panelScroll=sameSection?(root.querySelector('.as-panel')?.scrollTop||0):0;
    const navScroll=sameSection?(root.querySelector('.as-nav')?.scrollLeft||0):null;
    const historyOpen=sameSection&&root.querySelector('.ad-history details')?.open;
    const disclosureOpen=sameSection?[...root.querySelectorAll('details[data-settings-disclosure][open]')].map(node=>node.dataset.settingsDisclosure):[];
    const user=session?.user,device=deviceSettings?.read();
    const previousCredential=root.querySelector('[data-developer-token]');
    if(previousCredential)previousCredential.value='';
    const previousA2AToken=root.querySelector('[data-a2a-token]');
    if(previousA2AToken)previousA2AToken.value='';
    clearCliCodeField();clearSecrets();
    const {review,pending,message:cliMessage,error,approved}=cliDevice;
    const developerState={available:developerTokenAvailable(),tokens:developerTokens,loading:developerLoading,pending:developerPending,
      issued:!!developerSecret,confirming:developerConfirmation,cliDevice:cliDeviceAvailable()?{review,pending,message:cliMessage,error,approved}:null,
      a2aAvailable:a2aAvailable(),a2aState:a2aState&&{...a2aState,issued:!!a2aState.issued}};
    root.innerHTML=accountSettingsMarkup({captureState:capturePreferences?{value:capturePreferences.read(),options:capturePreferences.choices(),error:captureError}:null,libraryAvailable:libraryAvailable(),libraryState,developerAvailable:developerAvailable(),developerState,section,user,session,config,onboarding,busy,message,messageKind,canLink:canLink(),embedded,hasSignOut:typeof onSignOut==='function',device,passwordOpen,guideOpen,hasDeviceTools:typeof onDeviceTools==='function',identity,loading,loadError,guideReady,devicesState:{data:devices,loading:devicesLoading,error:devicesError,confirmation,busy},privacyState:{data:privacy,draft:privacyDraft,loading:privacyLoading,error:privacyError,busy,dirty:privacyDirty(),reviewRequired:privacyReviewRequired},deletionState:deleteOpen?{busy,error:deleteError}:null});
    const credentialField=root.querySelector('[data-developer-token]');
    if(credentialField)credentialField.value=developerSecret;
    const a2aTokenField=root.querySelector('[data-a2a-token]');
    if(a2aTokenField)a2aTokenField.value=a2aState?.issued?.token||'';
    const cliCodeField=root.querySelector('#as-cli-code');
    if(cliCodeField)cliCodeField.value=cliDevice.code;
    if(focus)root.querySelector('#'+CSS.escape(focus))?.focus({preventScroll:true});
    if(historyOpen&&root.querySelector('.ad-history details'))root.querySelector('.ad-history details').open=true;
    for(const id of disclosureOpen){const detail=root.querySelector('[data-settings-disclosure="'+CSS.escape(id)+'"]');if(detail)detail.open=true;}
    root.querySelector('.as-panel')?.scrollTo({top:panelScroll,behavior:'instant'});
    const navigation=root.querySelector('.as-nav'),selected=root.querySelector('#as-nav-'+section);
    navigationObserver?.disconnect();
    if(navigation&&selected){if(navScroll!==null)navigation.scrollLeft=navScroll;else revealCategory();let width=navigation.clientWidth,height=navigation.clientHeight;navigationObserver=new ResizeObserver(()=>{if(width!==navigation.clientWidth||height!==navigation.clientHeight){width=navigation.clientWidth;height=navigation.clientHeight;revealCategory();}});navigationObserver.observe(navigation);}
    bind('[data-settings-section]','click',(_,node)=>{const next=node.dataset.settingsSection;if(busy||!settingsSections(device,libraryAvailable(),developerAvailable(),!!capturePreferences).some(([id])=>id===next))return;if(next!==section){clearDeveloperSecret();clearCliDevice();clearA2A();}section=next;passwordOpen=false;guideOpen=false;confirmation=null;developerConfirmation=null;deleteOpen=false;deleteError='';message='';render();root.querySelector('#as-nav-'+section)?.focus({preventScroll:true});void loadSection();});
    bind('[data-capture-default]','change',(_,node)=>{
      const value=node.value;
      void act(async token=>{await capturePreferences.save(value);if(valid(token))status('Saved on this device.');});
    });
    bindDeveloper();
    bindCliDevice();
    bindA2A();
    bind('[data-library-settings-retry]','click',()=>loadLibrary());
    const updateLibrary = field => act(async token=>{
      if(typeof libraryState.enabled!=='boolean'||!libraryAvailable())return;
      const next=!libraryState[field];
      try {
        const result=await call('/library/settings',{method:'PATCH',body:{[field]:next}},token);
        if(result[field]!==next)throw new Error('The Library setting was not confirmed.');
        libraryState={...libraryState,...result,loading:false,error:''};status('Saved.');
      } catch {
        if(valid(token)){await loadLibrary();if(valid(token))status('The change was not confirmed.','error');}
      }
    });
    bind('[data-library-organize]','click',()=>updateLibrary('enabled'));
    bind('[data-library-agent]','click',()=>updateLibrary('agent_read_enabled'));
    bind('[data-privacy-refresh]','click',()=>loadPrivacy());
    bind('[data-privacy-form] input','change',(_,node)=>{
      const form=node.form;if(!privacy||busy||privacyLoading||!form?.isConnected||!root.contains(form)||form.dataset.disclosureVersion!==privacy.disclosure.version)return;
      const draft=privacyDraft||{version:privacy.disclosure.version,ai:privacy.ai_processing,voice:privacy.voice_transcription,editedAi:false,editedVoice:false};
      if(node.name==='ai'){draft.ai=node.checked;draft.editedAi=node.checked!==privacy.ai_processing;}
      if(node.name==='voice'){draft.voice=node.checked;draft.editedVoice=node.checked!==privacy.voice_transcription;}
      privacyDraft=draft;privacyReviewRequired=false;message='';
      const submit=form.querySelector('button[type=submit]');if(submit)submit.disabled=!privacyDirty();
      const dirty=form.querySelector('[data-privacy-dirty]');if(dirty)dirty.textContent=privacyDirty()?'Unsaved changes':'Changes apply to this account.';
      root.querySelector('.as-review-notice')?.remove();status('');
    });
    bind('[data-privacy-form]','submit',(event,form)=>{
      event.preventDefault();if(!privacy||busy||privacyLoading||!privacyDirty()||!form.isConnected||!root.contains(form)||form.dataset.disclosureVersion!==privacy.disclosure.version)return;
      const body={ai_processing:privacyDraft.ai,voice_transcription:privacyDraft.voice,disclosure_version:privacyDraft.version};
      return act(async token=>{
        try{
          const next=validatePrivacy(await call('/privacy',{method:'PUT',body},token),identity.userId);
          if(next.disclosure.version!==body.disclosure_version){privacy=next;privacyDraft={version:next.disclosure.version,ai:next.ai_processing,voice:next.voice_transcription,editedAi:false,editedVoice:false};privacyReviewRequired=true;status('');return;}
          if(next.ai_processing!==body.ai_processing||next.voice_transcription!==body.voice_transcription)throw new Error('The service returned different processing permissions. Review your choices and try again.');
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
          status('Account deleted. All Tormie sessions and API tokens are revoked.');await onSignOut?.();
        }catch(error){if(valid(token))deleteError=error.message||'Account deletion was not confirmed. Try again.';throw error;}
      });
    });
    const deleteDialog=root.querySelector('[data-account-delete-dialog]');
    if(deleteDialog){deleteDialog.addEventListener('cancel',event=>{event.preventDefault();cancelDeletion();});deleteDialog.showModal();if(!busy)deleteDialog.querySelector('[data-account-delete-cancel]')?.focus();}
    bind('[data-devices-refresh]','click',()=>loadDevices());
    bind('[data-device-signout]','click',(_,node)=>{const value=devices?.devices.find(item=>item.id===node.dataset.deviceSignout&&!item.current);if(!value)return;confirmationFocus=node.id;confirmation={id:value.id,name:deviceName(value)};render();});
    bind('[data-device-signout-others]','click',()=>{confirmationFocus='ad-signout-others';confirmation={others:true};render();});
    bind('[data-device-cancel]','click',cancelDeviceConfirmation);
    bind('[data-device-confirm]','click',()=>{const target=confirmation;if(!target)return;return act(async token=>{try{await call(target.others?'/auth/devices/sign-out-others':'/auth/devices/'+target.id,{method:target.others?'POST':'DELETE',...(target.others?{body:{}}:{})},token);}catch(error){confirmation=null;throw new Error('Sign-out was not confirmed. Refresh devices before trying again. '+error.message);}if(!valid(token))return;confirmation=null;await loadDevices();if(valid(token)){status(target.others?'Other devices signed out. This device stays connected.':'Device signed out.');}});});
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
    const tokens=developerTokenList(await call('/tokens',{signal:AbortSignal.timeout(12000)},token));
    if(valid(token))developerTokens=tokens;
    return tokens;
  }
  async function loadDeveloperTokens(){
    if(!developerTokenAvailable()||!valid()||!session?.user||busy||developerLoading)return;
    const token=revision;developerLoading=true;developerTokens=null;status('');render();
    try {await readDeveloperTokens(token);}
    catch {if(valid(token))status('Credentials could not load. Refresh to try again.','error');}
    finally {if(valid(token)){developerLoading=false;if(section==='developer')render();}}
  }
  function cancelDeveloperConfirmation(){
    if(busy)return;
    developerConfirmation=null;render();root.querySelector('#'+CSS.escape(developerFocus))?.focus({preventScroll:true});
  }
  function bindDeveloper(){
    if(section!=='developer'||!developerTokenAvailable()||!session?.user)return;
    bind('[data-developer-refresh]','click',loadDeveloperTokens);
    bind('[data-developer-dismiss]','click',()=>{
      if(developerTokens===null||developerTokens.some(value=>value.name===developerPending))return;
      setDeveloperPending('');status('Pending attempt dismissed.');render();
    });
    bind('[data-developer-copy]','click',async(_,node,token)=>{
      const copyingToken=node.dataset.developerCopy==='token';
      const value=copyingToken?developerSecret:identity.userId;
      if(!value)return;
      try {await navigator.clipboard.writeText(value);if(valid(token))status(copyingToken?'Token copied.':'Workspace ID copied.');}
      catch {if(valid(token)){if(copyingToken)root.querySelector('[data-developer-token]')?.select();status(copyingToken?'Select and copy the token manually.':'Select and copy the workspace ID above.');}}
    });
    bind('[data-developer-done]','click',()=>{clearDeveloperSecret();status('Store the token in your host before using it.');render();root.querySelector('#as-developer-name')?.focus({preventScroll:true});});
    bind('[data-developer-form]','submit',(event,form)=>{
      event.preventDefault();
      if(busy||developerLoading||developerPending||developerSecret||developerTokens===null)return;
      const label=form.elements.label.value.trim();
      if(!label||label.length>60){status('Enter a name for this terminal or MCP host.','error');return;}
      const name=label+' · '+crypto.randomUUID();
      return act(async token=>{
        setDeveloperPending(name);
        try {
          const created=await call('/tokens',{method:'POST',body:{name,scopes:[DEVELOPER_SCOPE],expires_in_days:DEVELOPER_DAYS},signal:AbortSignal.timeout(12000)},token);
          if(!tokenID(created.id)||!developerScopes(created.scopes)||!timestamp(created.expires_at)||typeof created.token!=='string'||!/^tmk_[\w-]{43}$/.test(created.token))throw new Error('Credential response was incomplete.');
          developerSecret=created.token;setDeveloperPending('');
          developerTokens=[{id:created.id,name,scopes:created.scopes,expiresAt:created.expires_at},...developerTokens.filter(value=>value.id!==created.id)];
          status('Read-only credential created.');
        } catch(error) {
          if(!valid(token))return;
          if(error.status>=400&&error.status<500&&error.status!==408){setDeveloperPending('');status('The service declined this credential request. Check your sign-in and try again.','error');return;}
          developerTokens=null;
          try {await readDeveloperTokens(token);}catch{}
          if(valid(token))status('Review the credential list before issuing a replacement.','error');
        }
      });
    });
    bind('[data-developer-revoke]','click',(_,node)=>{
      developerConfirmation=developerTokens?.find(value=>value.id===node.dataset.developerRevoke);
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
        if(developerTokens===null||developerTokens.some(value=>value.id===target.id)){status('Revocation was not confirmed. Refresh credentials to check access.','error');return;}
        if(target.name===developerPending)setDeveloperPending('');
        status('Credential revoked.');
      });
    });
    const confirmation=root.querySelector('[data-developer-confirm]');
    if(confirmation){confirmation.addEventListener('cancel',event=>{event.preventDefault();cancelDeveloperConfirmation();});confirmation.showModal();if(!busy)root.querySelector('[data-developer-cancel]')?.focus();}
  }
  const currentA2A=(state,token)=>state===a2aState&&section==='developer'&&a2aAvailable()&&valid(token);
  async function readA2AGrants(state,token) {
    const result=await call(A2A_GRANTS,{signal:AbortSignal.timeout(12000)},token);
    if(!currentA2A(state,token))return;
    if(!Array.isArray(result?.grants))throw new Error('Incomplete grants.');
    state.grants=result.grants.map(a2aGrant);
    state.cardURL=a2aCardURL(result.agent_card_url);
  }
  async function loadA2A(refresh=false) {
    if(!a2aAvailable()||!valid()||!session?.user||section!=='developer')return;
    if(a2aState&&(!refresh||a2aState.loading||a2aState.pending))return;
    const state=a2aState??={agents:[],grants:null,cardURL:'',count:null,agentID:''},token=revision;
    state.loading=true;state.message='';state.error=false;render();
    const read=path=>call(path,{signal:AbortSignal.timeout(12000)},token);
    const [agents,count,grants]=await Promise.allSettled([read('/agents'),read('/records/share-stats'),readA2AGrants(state,token)]);
    if(!currentA2A(state,token))return;
    const roster=agents.value?.agents;
    state.agents=(Array.isArray(roster)?roster:[]).filter(agent=>
      typeof agent?.id==='string'&&typeof agent.name==='string'&&agent.location!=='mac');
    if(!state.attempt&&!state.agents.some(agent=>agent.id===state.agentID))state.agentID='';
    state.count=Number.isSafeInteger(count.value?.total)&&count.value.total>=0?count.value.total:null;
    if(grants.status==='rejected'){state.grants=null;state.cardURL='';}
    state.error=!Array.isArray(roster)||state.count===null||state.grants===null||!state.cardURL;
    if(state.error)state.message='Some AgentRoom access details are unavailable. Refresh to try again.';
    else if(!state.agents.length)state.message='Create a Tormie Agent before issuing a grant.';
    state.loading=false;
    render();
  }
  async function issueA2AGrant(state,token) {
    if(busy||state.loading||state.pending||state.issued||!state.agentID)return;
    if(!state.attempt&&(!state.cardURL||state.count===null||state.grants===null||!state.agents.some(agent=>agent.id===state.agentID)))return;
    const attempt=state.attempt??={agentID:state.agentID,key:crypto.randomUUID()};
    state.pending='create';state.message='';state.error=false;render();
    try {
      const result=await call(A2A_GRANTS,{method:'POST',body:{agent_id:attempt.agentID,name:'AgentRoom'},
        idempotencyKey:attempt.key,signal:AbortSignal.timeout(12000)},token);
      if(!currentA2A(state,token))return;
      const grant=a2aGrant(result?.grant),cardURL=a2aCardURL(result.agent_card_url);
      if(grant.agent_id!==attempt.agentID||!cardURL||
        !(result.token===null||typeof result.token==='string'&&/^[a-z0-9._~+/-]+={0,2}$/i.test(result.token)))throw new Error('Incomplete grant.');
      state.grants=[grant,...(state.grants||[]).filter(item=>item.id!==grant.id)];
      state.cardURL=cardURL;state.attempt=null;
      if(result.token)state.issued={id:grant.id,token:result.token};
      else {
        state.error=true;
        state.message='This grant already exists. To get a new token, revoke the grant and create a replacement.';
      }
    } catch(error) {
      if(!currentA2A(state,token))return;
      state.error=true;
      if(error.status>=400&&error.status<500&&![408,429].includes(error.status)){
        state.attempt=null;state.message='The service declined this grant. Refresh AgentRoom access and try again.';
      }else state.message='Grant creation could not be confirmed. Retry to check the same request.';
    } finally {
      if(currentA2A(state,token)){
        state.pending='';render();
        root.querySelector(state.issued?'#as-a2a-copy-token':'#as-a2a-status')?.focus();
      }
    }
  }
  async function revokeA2AGrant(state,token) {
    const target=state.confirming;
    if(!target||busy||state.pending||state.loading)return;
    state.confirming=null;state.pending='revoke';state.message='';state.error=false;render();
    let confirmed=false;
    try {confirmed=(await call(A2A_GRANTS+'/'+encodeURIComponent(target.id),{method:'DELETE',signal:AbortSignal.timeout(12000)},token))?.ok===true;}
    catch {}
    if(!currentA2A(state,token))return;
    if(!confirmed){
      try {await readA2AGrants(state,token);confirmed=state.grants?.every(grant=>grant.id!==target.id);}
      catch {}
    }
    if(!currentA2A(state,token))return;
    if(confirmed){
      state.grants=state.grants.filter(grant=>grant.id!==target.id);
      if(state.issued?.id===target.id)clearA2ASecret();
    }
    state.pending='';state.error=!confirmed;
    state.message=confirmed?'AgentRoom grant revoked.':'Revocation could not be confirmed. Refresh AgentRoom access to check.';
    render();root.querySelector('#as-a2a-status')?.focus();
  }
  function bindA2A(){
    const state=a2aState;
    if(section!=='developer'||!a2aAvailable()||!state)return;
    bind('[data-a2a-refresh]','click',()=>loadA2A(true));
    bind('[data-a2a-agent]','change',(_,node)=>{if(!node.disabled){state.agentID=node.value;render();}});
    bind('[data-a2a-form]','submit',(event,_,token)=>{event.preventDefault();return issueA2AGrant(state,token);});
    bind('[data-a2a-copy]','click',async(_,node,token)=>{
      const copyingToken=node.dataset.a2aCopy==='token',value=copyingToken?state.issued?.token:state.cardURL;
      if(!value)return;
      try {await navigator.clipboard.writeText(value);if(currentA2A(state,token))state.message=copyingToken?'Token copied.':'Agent Card URL copied.';}
      catch {
        if(!currentA2A(state,token))return;
        const field=root.querySelector(copyingToken?'#as-a2a-token':'#as-a2a-url');
        field?.focus();field?.select();
        state.message=copyingToken?'Copy the selected token.':'Copy the selected address.';
      }
      if(currentA2A(state,token)){
        const status=root.querySelector('#as-a2a-status');
        status.textContent=state.message;status.classList.remove('as-error');state.error=false;
      }
    });
    bind('[data-a2a-done]','click',()=>{clearA2ASecret();state.message='';state.error=false;render();root.querySelector('#as-a2a-agent')?.focus();});
    bind('[data-a2a-revoke]','click',(_,node)=>{
      state.confirming=state.grants?.find(grant=>grant.id===node.dataset.a2aRevoke);render();
    });
    function cancel(){
      const id=state.confirming?.id;
      state.confirming=null;render();root.querySelector('#as-a2a-revoke-'+CSS.escape(id))?.focus();
    }
    bind('[data-a2a-cancel]','click',cancel);
    bind('[data-a2a-confirm-revoke]','click',(_,__,token)=>revokeA2AGrant(state,token));
    const confirmation=root.querySelector('[data-a2a-confirm]');
    if(confirmation){
      confirmation.addEventListener('cancel',event=>{event.preventDefault();cancel();});
      confirmation.showModal();
      root.querySelector('[data-a2a-cancel]')?.focus();
    }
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
      if(valid(token))libraryState={enabled:result.enabled,agent_read_enabled:result.agent_read_enabled===true,loading:false,error:''};
    } catch {
      if(valid(token))libraryState={enabled:null,loading:false,error:'Library settings could not load.'};
    }
    if(valid(token)&&section==='library')render();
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
    if(section==='privacy')return loadPrivacy();
    if(section==='devices')return loadDevices();
    if(section==='library')return loadLibrary();
    if(section==='developer')return Promise.all([loadDeveloperTokens(),loadA2A()]);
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
          const previous=loadError;loadError=basicErrors.size?[...basicErrors.values()].join(', ')+' unavailable. You can retry without leaving Settings.':'';
          if(!message||message===previous)status(loadError,loadError?'error':'');
          renderBackground();
        }
      }
    }
    const configuration=read('/config','Sign-in configuration',()=>call('/config',{},token),value=>{
      config=value;
      if(!a2aAvailable())clearA2A();
      if(section==='library'&&!libraryAvailable()||section==='developer'&&!developerAvailable())section='account';
      if(section==='library'&&libraryState.enabled===null&&!libraryState.loading)void loadLibrary();
      if(section==='developer'&&developerTokens===null)void loadDeveloperTokens();
      if(section==='developer')void loadA2A();
    });
    load.session=read('/auth/session','Account details',()=>call('/auth/session',{},token),value=>{
      if(value.user?.id!==identity.userId||value.session?.realm&&new URL(value.session.realm).origin!==identity.origin)throw new Error('The service returned a different account or origin.');
      session=value;
      if(section==='developer'&&developerTokens===null)void loadDeveloperTokens();
      if(section==='developer')void loadA2A();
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
  async function open(detail={}) {
    if(disposed)return;
    const nextIdentity=workspaceIdentity(getIdentity());
    const reuse=active&&identity&&identityKey(identity)===identityKey(nextIdentity);
    if(!reuse){
      clearTransient();clearSecrets();identity=nextIdentity;revision++;active=!!identity;basicLoad=null;captureError='';
      privacyVersion++;privacyLoad=null;privacy=null;privacyLoading=false;privacyError='';privacyReviewRequired=false;
      if(!identity){root.replaceChildren();root.textContent='Sign in to open Account.';return;}
      libraryState={enabled:null,loading:false,error:''};
      devicesVersion++;devices=null;devicesLoading=false;devicesError='';confirmation=null;
      developerTokens=null;developerPending='';developerLoading=false;
      if(source==='web')try{const pending=sessionStorage.getItem('tormie.web.developer-pending.'+identity.userId);if(pending?.length<=99&&/ · [a-f0-9-]{36}$/.test(pending))developerPending=pending;}catch{}
      passwordOpen=false;guideOpen=false;busy=false;message='';messageKind='';loadError='';
      storage=drafts.forIdentity?.(identity)||drafts;
    }
    if(busy)return;
    const next=detail.section||section;
    const selected=settingsSections(deviceSettings,libraryAvailable()||next==='library',source==='web'&&(developerAvailable()||next==='developer'),!!capturePreferences).some(([id])=>id===next)?next:'account';
    const sectionChanged=selected!==section;
    if(sectionChanged){clearSecrets();passwordOpen=false;guideOpen=false;confirmation=null;deleteOpen=false;developerConfirmation=null;clearDeveloperSecret();clearCliDevice();clearA2A();section=selected;message='';}
    const token=revision;
    const load=!basicLoad||detail.refresh||basicDirty||!basicLoad.pending?loadBasics(reuse&&!detail.refresh):basicLoad;
    if(!reuse||sectionChanged)render();else renderBackground();
    const sectionLoad=loadSection();
    await Promise.all([load.session,sectionLoad,section==='capture'?load.capture:undefined]);
    if(!valid(token))return;
  }
  return { open, refresh: (detail={})=>open({...detail,refresh:true}), dispose() { if (disposed) return;capabilitySettings.dispose(); disposed = true; revision++; clearInterval(monitor);clearInterval(deviceMonitor);if(source==='web'){window.removeEventListener('pagehide',clearPageSecret);window.removeEventListener('pageshow',restoreA2A);}clearTransient();clearSecrets(); root.replaceChildren(); } };
}
