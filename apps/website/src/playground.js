/** Site controls never inspect, serialize or send a visitor's example content. */
export function initPlayground(root, { onExample = () => {} } = {}) {
  if (!root) return { dispose() {} };
  const platforms = [...root.querySelectorAll('button[data-platform]')];
  const cases = [...root.querySelectorAll('[data-example]')];
  const frames = [...root.querySelectorAll('iframe')];
  const windowShell = root.querySelector('.product-window');
  const expand = root.querySelector('#expand-playground');
  const dialog = root.querySelector('#expanded-playground');
  let activePlatform = 'web', activeCase = 'walk', loaded = false;
  const listeners = [];
  const on = (target, name, callback) => { target.addEventListener(name, callback); listeners.push(() => target.removeEventListener(name, callback)); };
  function loadFrame(frame) {
    if (!frame.hasAttribute('src')) frame.src = `/playground/?platform=${frame.dataset.samplePlatform}&case=${activeCase}`;
  }
  function selectPlatform(platform) {
    activePlatform = platform;
    platforms.forEach(button => { const active = button.dataset.platform === platform; button.setAttribute('aria-selected', String(active)); button.tabIndex = active ? 0 : -1; });
    for (const frame of frames) {
      frame.hidden = frame.dataset.samplePlatform !== platform;
      if (!frame.hidden) loadFrame(frame);
    }
    windowShell.dataset.platform = platform;
    root.querySelector('#window-location').textContent = platform === 'web' ? 'Tormie for Web' : 'Tormie on Mac';
    root.querySelector('#platform-state').textContent = platform === 'web' ? 'Real Web client · sample session' : 'Local Mac preview · browser recreation';
    root.querySelector('#playground-hint').textContent = platform === 'web' ? 'Write a thought and save it. Open a note’s menu to reference its original in a conversation.' : 'Save a thought, then choose “Discuss with Tormie” to try a source-linked example analysis.';
  }
  function selectCase(key) {
    if (!['walk', 'read', 'make'].includes(key)) return;
    activeCase = key;
    cases.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.example === key)));
    for (const frame of frames) if (frame.hasAttribute('src')) frame.src = `/playground/?platform=${frame.dataset.samplePlatform}&case=${key}`;
    onExample(key);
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
  cases.forEach(button => on(button, 'click', () => selectCase(button.dataset.example)));
  on(root.querySelector('#reset-playground'), 'click', () => { frames.find(frame => frame.dataset.samplePlatform === activePlatform).src = `/playground/?platform=${activePlatform}&case=${activeCase}`; });
  on(expand, 'click', () => {
    if (dialog.matches(':modal')) { dialog.close(); return; }
    const scroll = window.scrollY;
    dialog.close();
    dialog.showModal();
    dialog.dataset.expanded = 'true';
    document.body.classList.add('playground-expanded');
    expand.setAttribute('aria-label', 'Close expanded playground');
    expand.setAttribute('aria-expanded', 'true');
    expand.focus();
    dialog.dataset.scroll = String(scroll);
  });
  on(dialog, 'close', () => {
    if (dialog.open) return;
    delete dialog.dataset.expanded;
    dialog.show();
    document.body.classList.remove('playground-expanded');
    expand.setAttribute('aria-label', 'Expand playground');
    expand.setAttribute('aria-expanded', 'false');
    window.scrollTo({ top: Number(dialog.dataset.scroll) || 0, behavior: 'instant' });
    expand.focus({ preventScroll: true });
  });
  // A dialog owns its embedded keyboard context; let Escape also work from it.
  on(window, 'message', event => {
    if (event.origin !== location.origin || !frames.some(frame => event.source === frame.contentWindow)) return;
    if (event.data?.type === 'tormie:sample-ready') { root.dataset.sampleReady = 'true'; }
    if (event.data?.type === 'tormie:sample-escape' && dialog.matches(':modal')) dialog.close();
  });
  const observer = new IntersectionObserver(entries => {
    if (loaded || !entries.some(entry => entry.isIntersecting)) return;
    loaded = true; selectPlatform(activePlatform); observer.disconnect();
  }, { rootMargin: '450px' });
  observer.observe(root);
  // Keep direct anchor entries usable, including browsers without scroll animation.
  on(window, 'hashchange', () => { if (location.hash === '#playground') { loaded = true; selectPlatform(activePlatform); } });
  return {
    selectCase,
    dispose() { observer.disconnect(); listeners.forEach(remove => remove()); },
  };
}
