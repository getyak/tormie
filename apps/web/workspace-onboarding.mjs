import {modeChange,proactiveMarkup} from './account-onboarding.mjs';
import {presentation,activeTranslator} from './interface-language.mjs';
const say=(key,args)=>activeTranslator()(key,args);
import { escapeHTML as esc } from './api.mjs';

// The guide is account-owned service progress, separate from conversation messages.
// Its unsaved text lives only in this mounted tab. Ordinary chat never saves a note.
export function mountOnboarding({ root, progress, request, isCurrent, onView, onSaved, onMedia, onConnections, onProgress = () => {}, focusOnMount = true }) {
  let current = progress, disposed = false, busy = false, draft = '', mutation = null, acknowledged = null, progressMutation = null;
  const host = document.createElement('section');
  host.id = 'onboardingGuide'; host.className = 'onboarding-guide'; host.setAttribute('aria-label', say('onboarding.ariaLabel'));
  root.querySelector('#messageList').before(host);
  const valid = () => !disposed && isCurrent() && host.isConnected;
  function accept(value) { if (value && (!current || value.version >= current.version)) { current = value; onProgress(current); } }
  async function saveProgress(input) {
    const body = { expected_version: current.version, ...input }, identity = JSON.stringify(body);
    if (progressMutation?.identity !== identity) progressMutation = { identity, key: crypto.randomUUID() };
    try {
      const response = await request('/onboarding', { method: 'PUT', body, idempotencyKey: progressMutation.key });
      if (!valid()) return false;
      accept(response.onboarding); progressMutation = null;
      return true;
    } catch (error) {
      if (error.status === 409 && valid()) {
        const response = await request('/onboarding');
        if (valid()) { accept(response.onboarding); progressMutation = null; }
      }
      throw error;
    }
  }
  function render(error = '', focus = true) {
    if (!valid()) return;
    if (current.status !== 'active') { host.replaceChildren(); host.hidden = true; host.removeAttribute('id'); return; }
    host.id = 'onboardingGuide';
    host.hidden = false;
    const saved = !!current.first_record_id || !!acknowledged;
    host.innerHTML = `<div class="onboarding-author"><tormie-companion state="${saved ? 'saved' : 'wave'}"></tormie-companion><span>${say('onboarding.gettingStarted')}</span><button type="button" class="quiet-button onboarding-skip" data-guide="skip">${say('ios.guideSkip')}</button></div>${saved ? `<h3>${say('onboarding.firstSaved')}</h3><p>${say('onboarding.firstSavedBody')}</p>${onConnections ? `<div class="onboarding-connection-card"><strong>${say('onboarding.bringService')}</strong><p>${say('onboarding.connectServiceBody')}</p><button type="button" class="quiet-button" data-guide="connections">${say('onboarding.connectService')}</button><span class="muted">${say('onboarding.optionalLater')}</span></div>` : ''}<div class="onboarding-actions"><button type="button" class="solid-button" data-guide="records">${say('onboarding.seeRecords')}</button><button type="button" class="quiet-button" data-guide="finish">${say('ios.guideChat')}</button></div>` : current.step === 'welcome' ? `<h3>${say('onboarding.welcomeTitle')}</h3><p>${say('onboarding.welcomeBody')}</p><div class="onboarding-actions"><button type="button" class="solid-button" data-guide="write">${say('onboarding.writeFirst')}</button><button type="button" class="quiet-button" data-guide="voice">${say('onboarding.recordVoice')}</button><button type="button" class="quiet-button" data-guide="photo">${say('ios.guidePhoto')}</button></div><p class="onboarding-aside">${say('onboarding.asideChat')}</p>` : `<h3>${say('ios.whatKeep')}</h3><form id="firstRecordForm"><label for="firstRecordInput">${say('onboarding.firstRecord')}</label><textarea id="firstRecordInput" rows="4" maxlength="100000" placeholder="${say('onboarding.placeholder')}">${esc(draft)}</textarea><p class="onboarding-aside">${say('onboarding.savesOriginal')}</p><button type="submit" class="solid-button">${acknowledged ? say('onboarding.continueSaved') : say('onboarding.saveFirst')}</button></form><div class="onboarding-actions"><button type="button" class="quiet-button" data-guide="voice">${say('onboarding.useVoice')}</button><button type="button" class="quiet-button" data-guide="photo">${say('onboarding.addPhotoInstead')}</button></div>`}<p class="inline-error" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>`;
    if(current.proactive&&!saved){
      const wrapper=document.createElement('div');
      wrapper.className='account-settings';
      wrapper.innerHTML=proactiveMarkup(current,presentation(null).t,{busy});
      host.querySelector('.onboarding-author').after(wrapper);
      wrapper.querySelectorAll('[data-mode]').forEach(field=>field.onchange=()=>{
        const change=modeChange(current.proactive,field);
        void act(()=>saveProgress(change));
      });
    }
    host.querySelectorAll('button,textarea').forEach(node => { node.disabled = busy; });
    host.setAttribute('aria-busy', String(busy));
    host.querySelector('#firstRecordInput')?.addEventListener('input', event => { draft = event.target.value; });
    host.querySelector('#firstRecordForm')?.addEventListener('submit', event => { event.preventDefault(); act(async () => {
      if (!acknowledged) {
        if (!draft.trim()) throw new Error(say('onboarding.writeEmpty'));
        if (!mutation || mutation.text !== draft) mutation = { id: crypto.randomUUID(), key: crypto.randomUUID(), text: draft, captured_at: new Date().toISOString() };
        const result = await request('/records', { method: 'POST', idempotencyKey: mutation.key, body: { id: mutation.id, text: mutation.text, kind: 'text', ...(current.proactive?.enabled?{task_capture:'new'}:{}), captured_at: mutation.captured_at, meta: { source: 'web' } } });
        if (!valid()) return;
        if (result.record?.id !== mutation.id) throw new Error(say('onboarding.saveUnconfirmed'));
        acknowledged = result.record.id;
        onSaved();
      }
      await saveProgress({ first_record_id: acknowledged, step: 'connections' });
    }); });
    host.querySelectorAll('[data-guide]').forEach(button => button.onclick = () => act(async () => {
      const action = button.dataset.guide;
      if (action === 'write') { await saveProgress({ step: 'record' }); return; }
      if (action === 'voice' || action === 'photo') { await saveProgress({ step: 'record' }); if (valid() && current.status === 'active') onMedia(action); return; }
      if (action === 'connections') { await saveProgress({ step: 'connections' }); if (valid() && current.status === 'active') onConnections(); return; }
      await saveProgress({ status: action === 'skip' ? 'skipped' : 'completed', step: 'finish', ...(acknowledged ? { first_record_id: acknowledged } : {}) });
      if (valid() && action === 'records' && current.status === 'completed') onView('records');
    }));
    if (focus && !busy && !saved && current.step === 'record') host.querySelector('#firstRecordInput')?.focus({ preventScroll: true });
  }
  async function act(operation) {
    if (busy || !valid()) return;
    busy = true; render();
    let error = '';
    try { await operation(); } catch (problem) { error = problem.status === 409 ? say('onboarding.guideChanged') : problem.message || say('prefs.theActionWasNotConfirmedTry'); }
    finally { busy = false; render(error); }
  }
  render('', focusOnMount);
  if(current?.status==='active'&&current.proactive?.enabled&&!current.proactive.configured)
    void act(()=>saveProgress(modeChange(current.proactive)));
  return {
    async restart() { let opened = false; await act(async () => { await saveProgress({ restart: true }); if (valid()) { draft = ''; mutation = null; acknowledged = null; onView('chat'); opened = true; } }); return opened; },
    async recordSaved(id) { if (!valid() || current.status !== 'active' || current.first_record_id || busy) return; await act(async () => { acknowledged = id; await saveProgress({ first_record_id: id, step: 'connections' }); }); },
    dispose() { disposed = true; host.remove(); }
  };
}
