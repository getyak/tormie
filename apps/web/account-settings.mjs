import {validatePrivacy} from './account-privacy.mjs';
import {accountSettingsMarkup,settingsSections} from './account-settings-view.mjs';
import { escapeHTML as esc } from './api.mjs';
import { workspaceIdentity, identityKey } from './workspace-drafts.mjs';
import {deviceName,validateDevices} from './account-devices.mjs';
import {createCapabilitySettings} from './capability-settings.mjs';

/** Passwords exist only in the submitted form/request. Provider authorization
 * and native completion are host-owned; this module never handles OAuth tokens. */
export function createAccountSettings({ root, request, getIdentity, drafts, linkProvider, onNavigate = () => {}, onClose, openExternal, embedded=false, onSignOut, deviceSettings, onDeviceTools }) {
  let identity = null, disposed = false, revision = 0, config = null, session = null, onboarding = null, busy = false, message = '', mutation = null, storage = drafts;
  let privacy=null,privacyLoading=false,privacyError='';
  let section='account',passwordOpen=false,guideOpen=false,loading=false,loadError='',guideReady=false;
  let devices=null,devicesLoading=false,devicesError='',confirmation=null,devicesVersion=0,lastDeviceAttempt=0,confirmationFocus='';
  const capabilitySettings=createCapabilitySettings({request:(path,extra)=>call(path,extra),getIdentity,openExternal});
  const options = () => ({ identity: structuredClone(identity), expectedUserID: identity?.userId, expectedOrigin: identity?.origin, expectedGeneration: identity?.generation });
  function clearSecrets(){root.querySelectorAll('input[type=password]').forEach(input=>{input.value='';});}
  function valid(token = revision) {
    if (disposed || token !== revision) return false;
    if (!identity || identityKey(identity) !== identityKey(workspaceIdentity(getIdentity()))) { revision++;clearSecrets(); root.replaceChildren(); root.textContent = 'Account changed. Reopen Account.'; return false; }
    return true;
  }
  const monitor = setInterval(() => { if (identity && !disposed&&valid()) updateDevice(); }, 500);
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
  function status(text) { message = text; const node = root.querySelector('[data-settings-status]'); if (node) node.textContent = text; }
  async function call(path, extra = {}, token = revision) {
    if (!valid(token)) throw new Error('Account changed. Reopen Account.');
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
      try { Promise.resolve(operation(e, node, token)).catch(error => { if (valid(token)) status(error.message || 'The action was not confirmed. Try again.'); }); }
      catch (error) { if (valid(token)) status(error.message || 'The action was not confirmed. Try again.'); }
    }));
  }
  async function act(operation) {
    if (busy || !valid()) return;
    const token = revision; busy = true; render();
    try { await operation(token); }
    catch (error) { if (valid(token)) status(error.message || 'The action was not confirmed. Try again.'); }
    finally { if (valid(token)) { busy = false; render(); } }
  }
  function canLink() {
    const native = linkProvider?.native === true || linkProvider?.mode === 'native';
    return typeof linkProvider === 'function' && config?.auth?.[native ? 'native_identity_linking' : 'identity_linking'] === true;
  }
  function render() {
    if (!valid()) return;
    root.hidden = false; root.classList.add('account-settings');
    const focus=root.contains(document.activeElement)?document.activeElement.id:null;
    const sameSection=root.querySelector('#as-nav-'+section)?.getAttribute('aria-current')==='page';
    const panelScroll=sameSection?(root.querySelector('.as-panel')?.scrollTop||0):0;
    const historyOpen=sameSection&&root.querySelector('.ad-history details')?.open;
    const user=session?.user,device=deviceSettings?.read();
    clearSecrets();root.innerHTML=accountSettingsMarkup({section,user,session,config,onboarding,busy,message,canLink:canLink(),embedded,hasSignOut:typeof onSignOut==='function',device,passwordOpen,guideOpen,hasDeviceTools:typeof onDeviceTools==='function',identity,loading,loadError,guideReady,devicesState:{data:devices,loading:devicesLoading,error:devicesError,confirmation,busy},privacyState:{data:privacy,loading:privacyLoading,error:privacyError,busy}});
    if(focus)root.querySelector('#'+CSS.escape(focus))?.focus({preventScroll:true});
    if(historyOpen&&root.querySelector('.ad-history details'))root.querySelector('.ad-history details').open=true;
    root.querySelector('.as-panel')?.scrollTo({top:panelScroll,behavior:'instant'});
    bind('[data-settings-section]','click',(_,node)=>{const next=node.dataset.settingsSection;if(busy||!settingsSections(device).some(([id])=>id===next))return;section=next;passwordOpen=false;guideOpen=false;confirmation=null;message='';render();root.querySelector('#as-nav-'+section)?.focus({preventScroll:true});if(section==='devices')void loadDevices();if(section==='privacy')void loadPrivacy();});
    bind('[data-privacy-refresh]','click',()=>loadPrivacy());
    bind('[data-privacy-form]','submit',(event,form)=>{event.preventDefault();if(!privacy||busy)return;const body={ai_processing:form.elements.ai.checked,voice_transcription:form.elements.voice.checked,disclosure_version:privacy.disclosure.version};return act(async token=>{const next=await call('/privacy',{method:'PUT',body},token);privacy=validatePrivacy(next,identity.userId);status('Processing permissions saved. No records were sent by this change.');});});
    bind('[data-account-delete-form]','submit',(event,form)=>{event.preventDefault();if(busy||form.elements.confirmation.value!=='DELETE')return;return act(async token=>{const result=await call('/auth/account',{method:'DELETE',body:{confirmation:'DELETE'}},token);if(result.deleted!==true)throw new Error('Account deletion was not confirmed.');status('Account deleted. All Tormie sessions and API tokens are revoked.');await onSignOut?.();});});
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
    bind('[data-settings-retry]','click',()=>open({section}));
    bind('[data-device-tools]','click',()=>onDeviceTools?.());
    bind('[data-capability-settings]','click',()=>capabilitySettings.open());
    bind('[data-settings-signout]','click',()=>onSignOut?.());
    const deviceContext=()=>({identity:structuredClone(identity),isCurrent:()=>valid()});
    bind('[data-device-language]','change',(_,node)=>act(async token=>{await deviceSettings.saveReplyLanguage(node.value,deviceContext());if(valid(token))status('Saved.');}));
    bind('[data-device-sync-now]','click',()=>act(async token=>{await deviceSettings.synchronize(deviceContext());if(valid(token))updateDevice();}));
    bind('[data-device-review]','click',()=>deviceSettings.review?.(deviceContext()));
    root.setAttribute('aria-busy', String(busy));
    if (busy) root.querySelectorAll('button:not([data-close-settings]),input,select').forEach(node => { node.disabled = true; });
    bind('[data-close-settings]', 'click', () => { root.querySelectorAll('input[type=password]').forEach(input => { input.value = ''; }); revision++; if(onClose)onClose();else root.hidden = true; });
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
  async function loadPrivacy(){
    if(!valid()||privacyLoading)return;const token=revision;privacyLoading=true;privacyError='';render();
    try{const next=await call('/privacy',{},token);if(valid(token))privacy=validatePrivacy(next,identity.userId);}
    catch(error){if(valid(token))privacyError=error.message||'Privacy settings could not be loaded.';}
    finally{if(valid(token)){privacyLoading=false;if(section==='privacy')render();}}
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
  async function open(detail={}) {
    if (disposed) return;
    identity = workspaceIdentity(getIdentity()); revision++; const token = revision;
    if (!identity) { root.replaceChildren(); root.textContent = 'Sign in to open Account.'; return; }
    privacy=null;privacyLoading=false;privacyError='';
    devicesVersion++;devices=null;devicesLoading=false;devicesError='';confirmation=null;
    section=settingsSections(deviceSettings).some(([id])=>id===(detail.section||section))?(detail.section||section):'account';passwordOpen=false;guideOpen=false;storage = drafts.forIdentity?.(identity) || drafts; busy = false; message = '';loadError='';loading=true;guideReady=false;session = null; config = null; onboarding = null; render();
    const [configuration,account,progress,retry]=await Promise.allSettled([call('/config',{},token),call('/auth/session',{},token),call('/onboarding',{},token),storage.read('account-settings-onboarding-request')]);
    if(!valid(token))return;
    const unavailable=[];
    if(configuration.status==='fulfilled')config=configuration.value;else unavailable.push('Sign-in configuration');
    if(account.status==='fulfilled'){
      try{
        const value=account.value;
        if(value.user?.id!==identity.userId||value.session?.realm&&new URL(value.session.realm).origin!==identity.origin)throw new Error('The service returned a different account or origin.');
        session=value;
      }catch{unavailable.push('Account details');}
    }else unavailable.push('Account details');
    if(progress.status==='fulfilled')onboarding=progress.value.onboarding;else unavailable.push('Getting started');
    guideReady=progress.status==='fulfilled'&&retry.status==='fulfilled';
    if(retry.status==='fulfilled')mutation=retry.value;else unavailable.push('Guide recovery');
    loading=false;loadError=unavailable.length?unavailable.join(', ')+' unavailable. You can retry without leaving Settings.':'';message=loadError;render();if(section==='devices'&&session?.user)await loadDevices();if(section==='privacy'&&session?.user)await loadPrivacy();
  }
  return { open, refresh: open, dispose() { if (disposed) return;capabilitySettings.dispose(); disposed = true; revision++; clearInterval(monitor);clearInterval(deviceMonitor);clearSecrets(); root.replaceChildren(); } };
}
