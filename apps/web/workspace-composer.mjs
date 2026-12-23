// Presentation-only controls. Saving, sending and provider dispatch stay with the workspace.
import {activeTranslator} from './interface-language.mjs';
const say=(key,args)=>activeTranslator()(key,args);
export function formatFileSize(bytes) {
  const size = Number(bytes);
  if (!Number.isFinite(size) || size < 0) return say('composer.sizeUnknown');
  if (size < 1024) return say(size === 1 ? 'composer.bytesOne' : 'composer.bytesMany', { count: size.toLocaleString('en') });
  const units = ['KB', 'MB', 'GB', 'TB'];
  const unit = Math.min(Math.floor(Math.log(size) / Math.log(1024)) - 1, units.length - 1);
  return `${(size / (1024 ** (unit + 1))).toLocaleString('en', { maximumFractionDigits: 1 })} ${units[unit]}`;
}

export function mountComposerControls({ state, getVoiceBlob = () => null, getRecorder = () => null, getSelectedMedia = () => [] }) {
  const capture = document.getElementById('captureInput');
  const message = document.getElementById('chatInput');
  const captureArea = capture?.closest('.capture');
  const messageArea = message?.closest('.chat-input-wrap');
  const captureForm = capture?.closest('form');
  const sharedDesktop=!!captureForm?.closest('.desktop-surface');
  const save = document.getElementById('saveCapture');
  const send = document.getElementById('sendButton');
  const preference = document.getElementById('askAfterSave');
  const preferenceLabel = preference?.closest('label');
  const voiceButton = document.getElementById('voiceButton');
  const addFiles = document.getElementById('addFiles');
  const cleanups = [];
  let disposed = false;
  let wantsFeedback = preference?.checked ?? false;

  function listen(node, event, handler) {
    if (!node) return;
    node.addEventListener(event, handler);
    cleanups.push(() => node.removeEventListener(event, handler));
  }
  function attribute(node, name, value) {
    if (!node) return;
    const previous = node.getAttribute(name);
    node.setAttribute(name, value);
    cleanups.push(() => previous === null ? node.removeAttribute(name) : node.setAttribute(name, previous));
  }
  function className(node, value) {
    if (!node || node.classList.contains(value)) return;
    node.classList.add(value);
    cleanups.push(() => node.classList.remove(value));
  }
  function describe(node, id) {
    const descriptions = new Set((node?.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    descriptions.add(id);
    attribute(node, 'aria-describedby', [...descriptions].join(' '));
  }
  attribute(capture, 'aria-keyshortcuts', 'Meta+Enter Control+Enter');
  attribute(message, 'aria-keyshortcuts', 'Enter Meta+Enter Control+Enter');
  attribute(message, 'title', say('composer.sendHint'));
  attribute(capture, 'rows', '3');
  attribute(message, 'rows', '1');
  if(!sharedDesktop)className(captureArea,'card-composer');
  // Keep this legacy hook for the finite, reserved companion feedback slot.
  if(!sharedDesktop)className(captureArea,'quiet-composer');
  if(!sharedDesktop)className(captureForm,'card-capture-form');
  if(!sharedDesktop)className(captureForm,'quiet-capture-form');
  className(messageArea, 'quiet-message');
  if(!sharedDesktop)className(voiceButton,'composer-mic');
  attribute(voiceButton, 'aria-label', say('capture.recordVoice'));
  attribute(voiceButton, 'title', say('capture.recordVoice'));
  attribute(addFiles, 'aria-label', say('capture.addFiles'));
  attribute(addFiles, 'title', say('capture.addFiles'));
  if (addFiles&&!sharedDesktop) {
    const oldLabel = addFiles.textContent;
    addFiles.textContent = say('ios.attachFiles');
    cleanups.push(() => { addFiles.textContent = oldLabel; });
  }

  let preferenceNote, feedback, draftArea, preferenceText;
  const captureControls = captureForm?.querySelector('.capture-controls');
  if (captureForm && captureControls && capture&&!sharedDesktop) {
    // Keep the editable originals in their own scroll surface. The action area
    // below it always retains both a typed draft's AI scope and its Save action.
    draftArea = document.createElement('div');
    draftArea.className = 'composer-draft-area';
    const actions = document.createElement('div');
    actions.className = 'composer-actions';
    captureForm.append(draftArea, actions);
    cleanups.push(() => { draftArea.remove(); actions.remove(); });
    function move(node, target) {
      if (!node) return;
      const marker = document.createComment('composer original position');
      node.before(marker);
      target.append(node);
      cleanups.push(() => {
        // Exact positions survive intervening nodes and restore in reverse order.
        if (marker.parentNode) marker.replaceWith(node);
      });
    }
    for (const node of [capture, ...['voicePreview', 'attachmentPreview', 'captureStatus'].map(id => document.getElementById(id))]) move(node, draftArea);
    move(captureControls, actions);
  }
  if(sharedDesktop&&preferenceLabel){
    preferenceNote=document.createElement('span');preferenceNote.id='aiPreferenceNote';preferenceNote.className='composer-preference-note';preferenceLabel.after(preferenceNote);describe(preference,preferenceNote.id);cleanups.push(()=>preferenceNote.remove());
  }
  if (preferenceLabel && captureForm&&!sharedDesktop) {
    // Move the existing checkbox, never recreate it: its choice survives every
    // focus, media and view transition while scope stays beside typed drafts.
    const parent = preferenceLabel.parentNode;
    const next = preferenceLabel.nextSibling;
    const oldContents = [...preferenceLabel.childNodes];
    feedback = document.createElement('div');
    feedback.className = 'composer-feedback';
    preferenceText = document.createTextNode(' ' + say('composer.briefReply'));
    preferenceLabel.replaceChildren(preference, preferenceText);
    preferenceNote = document.createElement('p');
    preferenceNote.id = 'aiPreferenceNote';
    preferenceNote.className = 'composer-preference-note';
    feedback.append(preferenceLabel, preferenceNote);
    const actions = captureForm.querySelector('.composer-actions');
    if (actions) actions.prepend(feedback);
    else captureForm.append(feedback);
    cleanups.push(() => {
      preferenceLabel.replaceChildren(...oldContents);
      if (next?.parentNode === parent) parent.insertBefore(preferenceLabel, next);
      else parent.append(preferenceLabel);
      feedback.remove();
    });
    describe(preference, preferenceNote.id);
  }

  function update() {
    if (disposed) return;
    const hasText = !!capture?.value.trim();
    const hasOriginal = !!getVoiceBlob() || !!getSelectedMedia()?.length;
    const recorderState = getRecorder()?.state;
    const recording = recorderState === 'recording' || recorderState === 'paused';
    const pending = recorderState === 'pending';
    const captureBusy = !!state.saving || !!state.transcribing || recording || pending;
    const captureFocused = document.activeElement === capture || (captureArea?.dataset.expanded === 'true' && captureArea.contains(document.activeElement));
    const captureExpanded = hasText || hasOriginal || captureBusy || captureFocused;
    const hasMessage = !!message?.value.trim() || !!state.chatAttachmentCount;
    const messageFocused = document.activeElement === message || (messageArea?.dataset.expanded === 'true' && messageArea.contains(document.activeElement));
    // A selected reference is already an active conversation draft. Keep its
    // controls stationary while WebKit moves focus off the textarea on press.
    const messageExpanded = hasMessage || !!state.contexts?.length || !!state.sending || messageFocused;
    if (captureArea) captureArea.dataset.expanded = String(captureExpanded);
    if (messageArea) messageArea.dataset.expanded = String(messageExpanded);
    if (save) {
      save.disabled = (!hasText && !hasOriginal) || captureBusy;
      // A visible but disabled action makes the card's purpose clear without
      // offering an empty save or moving toolbar targets when focus changes.
      save.hidden = false;
    }
    if (send) {
      send.disabled = !hasMessage || !!state.sending;
      send.hidden = false;
    }
    if (preference) {
      const available = !!state.config?.capabilities?.ai;
      preference.disabled = !available || !!state.saving;
      // Capability changes never silently reverse a person's explicit opt-out.
      preference.checked = available && wantsFeedback;
      if(feedback)feedback.hidden=!hasText;
      if(sharedDesktop&&preferenceLabel)preferenceLabel.hidden=!hasText;
      if (preferenceNote) {
        preferenceNote.textContent = available
          ? say('composer.typedOnly')
          : say('composer.aiUnavailable');
        preferenceNote.dataset.available = String(available);preferenceNote.dataset.hasOriginal=String(hasOriginal);
      }
    }
    // Keep media stable while its current original is being committed or transcribed.
    const mediaBusy = !!state.saving || !!state.transcribing;
    for (const id of ['addFiles', 'attachmentInput']) {
      const control = document.getElementById(id);
      if (control) control.disabled = mediaBusy;
    }
    if (voiceButton) {
      voiceButton.disabled = mediaBusy && !recording;
      voiceButton.title = pending ? say('composer.cancelMic') : recording ? say('composer.stopRecording') : say('capture.recordVoice');
      voiceButton.setAttribute('aria-label', voiceButton.title);
      voiceButton.dataset.recording = String(recording);
    }
    const discard = document.getElementById('discardVoice');
    if (discard) discard.disabled = mediaBusy;
    document.querySelectorAll('#attachmentPreview [data-remove-file]').forEach(control => { control.disabled = mediaBusy; });
  }

  listen(capture, 'input', () => { if (draftArea) draftArea.scrollTop = 0; update(); });
  listen(capture, 'focus', () => { if (draftArea) draftArea.scrollTop = 0; });
  listen(message, 'input', update);
  for (const area of [captureArea, messageArea]) {
    listen(area, 'focusin', update);
    listen(area, 'focusout', event => { if (!area.contains(event.relatedTarget)) update(); });
  }
  listen(preference, 'change', () => { wantsFeedback = preference.checked; update(); });
  const relabel = () => {
    if (disposed) return;
    message?.setAttribute('title', say('composer.sendHint'));
    voiceButton?.setAttribute('aria-label', say('capture.recordVoice'));
    addFiles?.setAttribute('aria-label', say('capture.addFiles'));
    addFiles?.setAttribute('title', say('capture.addFiles'));
    if (addFiles && !sharedDesktop) addFiles.textContent = say('ios.attachFiles');
    if (preferenceText) preferenceText.textContent = ' ' + say('composer.briefReply');
    update();
  };
  window.addEventListener('tormie-interface-change', relabel);
  cleanups.push(() => window.removeEventListener('tormie-interface-change', relabel));
  update();
  return {
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      cleanups.reverse().forEach(cleanup => cleanup());
    },
  };
}
