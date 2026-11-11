/** One authored case. The embedded example owns its local originals and outcome. */
export function initPlayground(root, { onExample = () => {}, paused = false } = {}) {
  if (!root) return { dispose() {}, setPaused() {} };
  const platforms = [...root.querySelectorAll('button[data-platform]')];
  const chapters = [...root.querySelectorAll('[data-story-chapter]')];
  const frames = [...root.querySelectorAll('iframe')];
  const shell = root.querySelector('.product-window');
  const expand = root.querySelector('#expand-playground');
  const dialog = root.querySelector('#expanded-playground');
  const playButton = root.querySelector('#play-story');
  const listeners = [];
  const pending = new Map();
  let platform = 'web', stage = paused ? 3 : 0, playing = false, visible = false, started = false, motionPaused = paused;
  const on = (target, name, fn) => { target.addEventListener(name, fn); listeners.push(() => target.removeEventListener(name, fn)); };
  const currentFrame = () => frames.find(frame => frame.dataset.samplePlatform === platform);
  function command(action, extra = {}, frame = currentFrame()) {
    if (frame?.dataset.ready === 'true') frame.contentWindow.postMessage({ type: 'tormie:story-command', action, ...extra }, location.origin);
  }
  function paint() {
    playButton.disabled = motionPaused;
    chapters.forEach(button => {
      const selected = Number(button.dataset.storyChapter) === stage;
      button.setAttribute('aria-current', selected ? 'step' : 'false');
      button.dataset.complete = String(Number(button.dataset.storyChapter) < stage);
    });
    playButton.dataset.playing = String(playing);
    playButton.setAttribute('aria-label', playing ? 'Pause the case' : stage === 3 ? 'Replay the case' : 'Play the case');
    playButton.title = playing ? 'Pause' : stage === 3 ? 'Replay' : 'Play';
    root.dataset.storyStage = String(stage);
  }
  function load(frame) {
    if (!frame.hasAttribute('src')) frame.src = `/playground/?story=1&platform=${frame.dataset.samplePlatform}&chapter=${stage}`;
  }
  function selectPlatform(next) {
    command('pause');
    platform = next;
    platforms.forEach(button => { const selected = button.dataset.platform === platform; button.setAttribute('aria-selected', String(selected)); button.tabIndex = selected ? 0 : -1; });
    frames.forEach(frame => { frame.hidden = frame.dataset.samplePlatform !== platform; });
    shell.dataset.platform = platform;
    root.querySelector('#window-location').textContent = platform === 'web' ? 'Tormie for Web' : 'Tormie on Mac';
    const frame = currentFrame();
    if (frame.dataset.ready !== 'true') pending.set(frame, { stage, play: false });
    load(frame);
    command('seek', { stage });
    playing = false; paint();
  }
  function seek(next) {
    started = true; stage = next; playing = false;
    if (currentFrame().dataset.ready !== 'true') pending.set(currentFrame(), { stage, play: false });
    load(currentFrame()); command('seek', { stage }); paint();
  }
  platforms.forEach((button, index) => {
    on(button, 'click', () => selectPlatform(button.dataset.platform));
    on(button, 'keydown', event => {
      let target;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') target = platforms[(index + 1) % platforms.length];
      if (event.key === 'Home') target = platforms[0];
      if (event.key === 'End') target = platforms.at(-1);
      if (target) { event.preventDefault(); target.focus(); selectPlatform(target.dataset.platform); }
    });
  });
  chapters.forEach(button => on(button, 'click', () => seek(Number(button.dataset.storyChapter))));
  on(playButton, 'click', () => {
    started = true;
    if (motionPaused) return;
    if (currentFrame().dataset.ready !== 'true') {
      playing = !playing;
      pending.set(currentFrame(), { stage, play: playing });
      load(currentFrame()); paint();
    } else command(playing ? 'pause' : 'play');
  });
  on(root.querySelector('#reset-playground'), 'click', () => { seek(0); if (!motionPaused) command('play'); });
  const inertStates = new Map();
  let previousMinHeight = '';
  const expanded = () => dialog.dataset.expanded === 'true';
  function closeExpanded() {
    if (!expanded()) return;
    delete dialog.dataset.expanded;
    dialog.setAttribute('role', 'region'); dialog.removeAttribute('aria-modal');
    document.body.classList.remove('playground-expanded');
    root.style.minHeight = previousMinHeight;
    inertStates.forEach((value, node) => { node.inert = value; }); inertStates.clear();
    expand.setAttribute('aria-label', 'Expand case'); expand.setAttribute('aria-expanded', 'false');
    window.scrollTo({ top: Number(dialog.dataset.scroll) || 0, behavior: 'instant' }); expand.focus({ preventScroll: true });
  }
  on(expand, 'click', () => {
    if (expanded()) { closeExpanded(); return; }
    dialog.dataset.scroll = String(window.scrollY);
    previousMinHeight = root.style.minHeight;
    root.style.minHeight = `${root.getBoundingClientRect().height}px`;
    const outside = [...document.querySelectorAll('body > header, body > footer, body > .skip-link, #main > section')].filter(node => node !== root);
    outside.push(root.querySelector('.playground-intro'));
    outside.filter(Boolean).forEach(node => { inertStates.set(node, node.inert); node.inert = true; });
    dialog.dataset.expanded = 'true'; dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true');
    document.body.classList.add('playground-expanded');
    expand.setAttribute('aria-label', 'Close expanded case'); expand.setAttribute('aria-expanded', 'true'); expand.focus();
  });
  on(document, 'keydown', event => {
    if (!expanded()) return;
    if (event.key === 'Escape') { event.preventDefault(); closeExpanded(); return; }
    if (event.key !== 'Tab') return;
    const targets = [...dialog.querySelectorAll('button:not(:disabled), iframe:not([hidden]), [href]')].filter(node => node.getClientRects().length);
    const first = targets[0], last = targets.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
  on(document, 'focusin', event => { if (expanded() && !dialog.contains(event.target)) expand.focus(); });
  on(document, 'pointerdown', event => { if (expanded() && !dialog.contains(event.target)) { event.preventDefault(); closeExpanded(); } });
  on(window, 'message', event => {
    if (event.origin !== location.origin) return;
    const frame = frames.find(item => event.source === item.contentWindow);
    if (!frame) return;
    if (event.data?.type === 'tormie:sample-escape' && expanded()) closeExpanded();
    if (event.data?.type === 'tormie:sample-ready') {
      frame.dataset.ready = 'true';
      command('motion', { paused: motionPaused }, frame);
      const intent = pending.get(frame);
      pending.delete(frame);
      if (intent) {
        command('seek', { stage: intent.stage }, frame);
        if (intent.play && frame === currentFrame() && visible && !motionPaused) command('play', {}, frame);
      } else if (frame === currentFrame() && visible && !started && !motionPaused) { started = true; command('play'); }
    }
    if (event.data?.type === 'tormie:story-state' && frame === currentFrame() && Number.isInteger(event.data.stage) && event.data.stage >= 0 && event.data.stage <= 3) {
      if (frame.dataset.ready !== 'true' && pending.has(frame)) return;
      stage = event.data.stage; playing = event.data.playing === true; paint();
    }
  });
  const loadObserver = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { load(currentFrame()); loadObserver.disconnect(); } }, { rootMargin: '400px' });
  loadObserver.observe(root);
  const viewObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (!visible) command('pause');
    else if (!started && !motionPaused) { load(currentFrame()); if (currentFrame().dataset.ready === 'true') { started = true; command('play'); } }
  }, { threshold: .3 });
  viewObserver.observe(shell);
  paint();
  return {
    selectCase(key) { seek(({ walk: 0, read: 1, make: 3 })[key] ?? 0); onExample(key); },
    setPaused(value) { motionPaused = Boolean(value); frames.forEach(frame => command('motion', { paused: motionPaused }, frame)); if (motionPaused) { stage = 3; playing = false; paint(); } },
    dispose() { closeExpanded(); command('pause'); loadObserver.disconnect(); viewObserver.disconnect(); listeners.forEach(remove => remove()); },
  };
}
