(() => {
  'use strict';

  const descriptions = {
    idle: { title: 'Idle', description: 'Here, with room for a thought.', label: 'Tormie, sitting quietly' },
    wave: { title: 'Wave', description: 'A small hello. No need to hurry.', label: 'Tormie, raising a paw in welcome' },
    listening: { title: 'Listening', description: 'An attentive pose. No microphone is on.', label: 'Tormie, listening attentively' },
    thinking: { title: 'Thinking', description: 'A moment to consider. No model is running.', label: 'Tormie, considering a thought' },
    saved: { title: 'Saved', description: 'A brief acknowledgement. Nothing is saved here.', label: 'Tormie, acknowledging a saved thought' },
    rest: { title: 'Rest', description: 'Quiet is a complete state, too.', label: 'Tormie, resting' },
    photo: { title: 'Photo', description: 'A place for what you saw.', label: 'Tormie, holding a photograph' }
  };

  const companion = document.getElementById('mainCompanion');
  const stateButtons = [...document.querySelectorAll('[data-state]')];
  const playButton = document.getElementById('playOnce');
  const loopButton = document.getElementById('loopMotion');
  const pauseButton = document.getElementById('pauseMotion');
  const motionStatus = document.getElementById('motionStatus');
  const motionNote = document.getElementById('motionNote');
  const announcement = document.getElementById('previewAnnouncement');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let currentState = 'idle';
  let playbackTimer;
  let playbackFrame;

  function stopMotion(announce = false) {
    window.clearTimeout(playbackTimer);
    window.cancelAnimationFrame(playbackFrame);
    companion.setAttribute('motion', 'none');
    loopButton.setAttribute('aria-pressed', 'false');
    pauseButton.disabled = true;
    motionStatus.textContent = reducedMotion.matches ? 'Reduced motion' : 'Still';
    if (announce) announcement.textContent = 'Motion paused.';
  }

  function selectState(state, announce = true) {
    if (!Object.hasOwn(descriptions, state)) return;
    stopMotion();
    currentState = state;
    const { title, description, label } = descriptions[state];
    companion.setAttribute('state', state);
    companion.setAttribute('label', label);
    document.getElementById('stateTitle').textContent = title;
    document.getElementById('stateDescription').textContent = description;
    document.getElementById('stateAssetLink').href = `/design/assets/tormie/${state}.png`;
    stateButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.state === state)));
    if (announce) announcement.textContent = `${title}. ${description}`;
  }

  function playMotion(mode) {
    stopMotion();
    if (reducedMotion.matches || document.hidden) return;
    playbackFrame = window.requestAnimationFrame(() => {
      if (mode === 'once' && typeof companion.play === 'function') companion.play();
      else companion.setAttribute('motion', mode);
      loopButton.setAttribute('aria-pressed', String(mode === 'loop'));
      pauseButton.disabled = false;
      motionStatus.textContent = mode === 'loop' ? 'Looping' : 'Playing once';
      announcement.textContent = `${descriptions[currentState].title} motion ${mode === 'loop' ? 'looping. Use Pause to stop.' : 'playing once.'}`;
      if (mode === 'once') playbackTimer = window.setTimeout(() => stopMotion(), 3000);
    });
  }

  stateButtons.forEach(button => button.addEventListener('click', () => selectState(button.dataset.state)));
  playButton.addEventListener('click', () => playMotion('once'));
  loopButton.addEventListener('click', () => {
    if (loopButton.getAttribute('aria-pressed') === 'true') stopMotion(true);
    else playMotion('loop');
  });
  pauseButton.addEventListener('click', () => stopMotion(true));
  companion.addEventListener('animationend', () => {
    if (companion.getAttribute('motion') === 'once') stopMotion();
  });

  function syncMotionPreference() {
    stopMotion();
    playButton.disabled = reducedMotion.matches;
    loopButton.disabled = reducedMotion.matches;
    motionNote.textContent = reducedMotion.matches
      ? 'Reduced motion is on. All expressions remain available as still images.'
      : 'Motion starts only when you play it.';
  }

  reducedMotion.addEventListener('change', syncMotionPreference);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopMotion();
  });
  syncMotionPreference();

  const sceneTabs = [...document.querySelectorAll('[role="tab"][data-scene]')];
  const scenePanels = [...document.querySelectorAll('.scene-panel')];

  function selectScene(name, focus = false) {
    const selected = sceneTabs.find(tab => tab.dataset.scene === name);
    if (!selected) return;
    sceneTabs.forEach(tab => {
      const active = tab === selected;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    scenePanels.forEach(panel => { panel.hidden = panel.id !== selected.getAttribute('aria-controls'); });
    if (focus) selected.focus();
  }

  sceneTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectScene(tab.dataset.scene));
    tab.addEventListener('keydown', event => {
      let next;
      if (event.key === 'ArrowRight') next = (index + 1) % sceneTabs.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + sceneTabs.length) % sceneTabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = sceneTabs.length - 1;
      else return;
      event.preventDefault();
      selectScene(sceneTabs[next].dataset.scene, true);
    });
  });

  document.getElementById('previewFirstNote').addEventListener('click', () => selectScene('original', true));

  document.querySelectorAll('.source-trigger').forEach(button => {
    button.addEventListener('click', () => document.getElementById('sourceDialog').showModal());
  });
  document.getElementById('openAttachment').addEventListener('click', () => document.getElementById('attachmentDialog').showModal());
  document.querySelectorAll('[data-close-dialog]').forEach(button => {
    button.addEventListener('click', () => button.closest('dialog').close());
  });
  document.querySelectorAll('.preview-dialog').forEach(dialog => {
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
    });
  });

  const editButton = document.getElementById('editInterpretation');
  const correctionForm = document.getElementById('correctionForm');
  const correctionInput = document.getElementById('correctionInput');
  const interpretationText = document.getElementById('interpretationText');
  const correctionStatus = document.getElementById('correctionStatus');

  editButton.addEventListener('click', () => {
    correctionInput.value = interpretationText.textContent;
    correctionInput.setCustomValidity('');
    correctionStatus.hidden = true;
    correctionForm.hidden = false;
    editButton.hidden = true;
    correctionInput.focus();
  });

  function closeCorrection() {
    correctionForm.hidden = true;
    editButton.hidden = false;
    editButton.focus();
  }

  document.getElementById('cancelCorrection').addEventListener('click', closeCorrection);
  correctionForm.addEventListener('submit', event => {
    event.preventDefault();
    const revised = correctionInput.value.trim();
    if (!revised) {
      correctionInput.setCustomValidity('Write an interpretation, or choose Cancel.');
      correctionInput.reportValidity();
      return;
    }
    interpretationText.textContent = revised;
    closeCorrection();
    correctionStatus.textContent = 'Changed in this preview. Original version 1 is unchanged.';
    correctionStatus.hidden = false;
  });
  correctionInput.addEventListener('input', () => correctionInput.setCustomValidity(''));
})();
