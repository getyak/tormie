import {modeChange,proactiveMarkup} from './account-onboarding.mjs';
import {presentation} from './interface-language.mjs';
import { escapeHTML as esc } from './api.mjs';

// The guide is account-owned service progress, separate from conversation messages.
// Its unsaved text lives only in this mounted tab. Ordinary chat never saves a note.
export function mountOnboarding({ root, progress, request, isCurrent, onView, onSaved, onMedia, onConnections, onProgress = () => {}, focusOnMount = true }) {
  let current = progress, disposed = false, busy = false, draft = '', mutation = null, acknowledged = null, progressMutation = null;
  const host = document.createElement('section');
  host.id = 'onboardingGuide'; host.className = 'onboarding-guide'; host.setAttribute('aria-label', 'Getting started with Tormie');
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
    host.innerHTML = `<div class="onboarding-author"><tormie-companion state="${saved ? 'saved' : 'wave'}"></tormie-companion><span>Tormie · Getting started</span><button type="button" class="quiet-button onboarding-skip" data-guide="skip">Skip for now</button></div>${saved ? `<h3>Your first note is saved.</h3><p>The original is in Records. We can return to it whenever you like.</p>${onConnections ? '<div class="onboarding-connection-card"><strong>Bring another service along</strong><p>Connect a service you already use. You choose its tools and when to run them.</p><button type="button" class="quiet-button" data-guide="connections">Connect a service</button><span class="muted">Optional · you can do this later in Account</span></div>' : ''}<div class="onboarding-actions"><button type="button" class="solid-button" data-guide="records">See your records</button><button type="button" class="quiet-button" data-guide="finish">Keep chatting</button></div>` : current.step === 'welcome' ? `<h3>A small place for your day.</h3><p>Leave a thought, a voice note, or a photo. I’ll keep the original, so we can return to it together.</p><div class="onboarding-actions"><button type="button" class="solid-button" data-guide="write">Write my first note</button><button type="button" class="quiet-button" data-guide="voice">Record my voice</button><button type="button" class="quiet-button" data-guide="photo">Add a photo</button></div><p class="onboarding-aside">You can also ask me a question below. Chatting and saving a record are separate.</p>` : `<h3>What would you like to keep?</h3><form id="firstRecordForm"><label for="firstRecordInput">Your first record</label><textarea id="firstRecordInput" rows="4" maxlength="100000" placeholder="A moment, a thought, something to return to…">${esc(draft)}</textarea><p class="onboarding-aside">Saves your original words. No AI response is requested.</p><button type="submit" class="solid-button">${acknowledged ? 'Continue with saved note' : 'Save my first note'}</button></form><div class="onboarding-actions"><button type="button" class="quiet-button" data-guide="voice">Use voice instead</button><button type="button" class="quiet-button" data-guide="photo">Add a photo instead</button></div>`}<p class="inline-error" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>`;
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
        if (!draft.trim()) throw new Error('Write something you would like to keep.');
        if (!mutation || mutation.text !== draft) mutation = { id: crypto.randomUUID(), key: crypto.randomUUID(), text: draft, captured_at: new Date().toISOString() };
        const result = await request('/records', { method: 'POST', idempotencyKey: mutation.key, body: { id: mutation.id, text: mutation.text, kind: 'text', ...(current.proactive?.enabled?{task_capture:'new'}:{}), captured_at: mutation.captured_at, meta: { source: 'web' } } });
        if (!valid()) return;
        if (result.record?.id !== mutation.id) throw new Error('The save was not confirmed. Your original words are still here.');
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
    try { await operation(); } catch (problem) { error = problem.status === 409 ? 'The guide changed on another device. The latest step is shown; try your action again.' : problem.message || 'The action was not confirmed. Try again.'; }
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
