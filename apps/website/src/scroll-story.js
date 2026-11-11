import { creativeSources, creativeReply, creativeCaptions, buildCreativePackage, galleryMarkup, landscape, escapeHTML as esc } from './creative-package.mjs';

const companion = '<img src="/assets/companion-small.webp" width="34" height="34" alt="">';
const flow = '<svg class="context-flow" viewBox="0 0 600 160" preserveAspectRatio="none" aria-hidden="true"><path d="M100 0C100 100 300 30 300 155M300 0v155M500 0C500 100 300 30 300 155"/></svg>';
const titles = ['A thought lands', 'Earlier notes resurface', 'One clear context', 'A reply with a starting point', 'A handoff to ChatGPT', 'A little gallery with Codex'];

function note(source, index, extra = '') {
  return `<article class="scroll-note ${extra}" data-source="${index}"><div class="scroll-note-date">${esc(source.date)}<span>Original</span></div><p>${esc(source.text)}</p></article>`;
}

function scenes() {
  return [
    `<div class="capture-sheet"><div class="capture-window-label">A thought on the way home</div><div class="capture-original"><span class="capture-fold" aria-hidden="true">↳</span><p data-input-copy aria-label="${esc(creativeSources[0].text)}">${esc(creativeSources[0].text)}</p><span class="input-caret" aria-hidden="true"></span></div><div class="capture-receipt"><span>✓</span>Saved. Still your words.</div></div>`,
    `<div class="notes-association"><div class="association-current">${note(creativeSources[0], 0)}</div><div class="association-earlier">${note(creativeSources[1], 1)}${note(creativeSources[2], 2)}</div><svg class="association-lines" viewBox="0 0 600 400" preserveAspectRatio="none" aria-hidden="true"><path d="M255 200C330 200 260 85 350 85M255 200C330 200 260 315 350 315"/></svg></div>`,
    `<div class="context-assembly"><div class="context-clips"><span>The new idea</span><span>The walk</span><span>The small-project rule</span></div>${flow}<div class="context-packet"><div class="context-packet-top"><span>Selected context</span><span>3 originals · v1</span></div><h3>Slow mornings</h3><dl><div><dt>The idea</dt><dd>A small photo essay for the weekend.</dd></div><div><dt>The thread</dt><dd>Doorway light. A café opening. The river.</dd></div><div><dt>Your limits</dt><dd>Three photos. Your phone. One morning.</dd></div><div><dt>What stays yours</dt><dd>The originals, and the choice to share.</dd></div></dl></div></div>`,
    `<div class="grounded-reply"><div class="scroll-agent-heading">${companion}<div><strong>Tormie</strong><span>From your own words</span></div></div><p class="reply-prose">${esc(creativeReply)}</p><div class="reply-source-strip"><span>The idea</span><span>The walk</span><span>Keep it small</span></div><div class="reply-outline">${creativeCaptions.map((caption, i) => `<div><span class="outline-art">${landscape(caption.scene)}</span><span>0${i + 1}</span><strong>${esc(caption.title)}</strong></div>`).join('')}</div></div>`,
    `<div class="handoff-scene"><div class="handoff-context"><span class="handoff-label">The context goes with it</span><div class="mini-context"><span>01</span><strong>Your three originals</strong><p>Exact words. Selected versions.</p></div><div class="mini-context"><span>02</span><strong>The small-project rule</strong><p>Three photos, on your terms.</p></div><div class="mini-context"><span>03</span><strong>Tormie’s outline</strong><p>A beginning, a gesture, a quiet ending.</p></div></div><div class="handoff-arrow" aria-hidden="true">⟶</div><div class="chatgpt-copy"><div class="external-agent-title"><span class="external-agent-mark" aria-hidden="true">✳</span><strong>ChatGPT</strong><span>Caption example</span></div>${creativeCaptions.map((caption, i) => `<div class="caption-draft" style="--caption-index:${i}"><span>0${i + 1}</span><p>“${esc(caption.text)}”</p></div>`).join('')}</div></div>`,
    `<div class="codex-scene"><div class="external-agent-title"><span class="codex-mark" aria-hidden="true">⌁</span><strong>Codex</strong><span>Gallery example</span></div><div class="codex-inputs"><span>Original context</span><i>+</i><span>Outline</span><i>+</i><span>Captions</span></div><div class="gallery-browser"><div class="gallery-browser-bar"><span aria-hidden="true"><i></i><i></i><i></i></span><span>slow-mornings.html</span><span aria-hidden="true">↗</span></div>${galleryMarkup()}</div><a class="gallery-download" href="#" download="slow-mornings.html">Keep the gallery<span aria-hidden="true">↓</span></a></div>`,
  ];
}

/** All scenes are reachable through ordinary document scroll, including mobile. */
export function mountScrollStory(root, { paused = false, onExample = () => {} } = {}) {
  if (!root) return { setPaused() {}, selectCase() {}, dispose() {} };
  const steps = [...root.querySelectorAll('[data-scroll-step]')];
  const viewport = root.querySelector('.scroll-viewport');
  const sceneHTML = scenes();
  const panels = steps.map((step, index) => {
    const panel = document.createElement('div'); panel.className = `scroll-scene scroll-scene-${index}`; panel.dataset.scene = String(index); panel.innerHTML = sceneHTML[index];
    step.append(panel); return panel;
  });
  const pkg = buildCreativePackage();
  const galleryURL = URL.createObjectURL(new Blob([pkg.html], { type: 'text/html' }));
  const download = root.querySelector('.gallery-download');
  download.href = galleryURL; steps[5].querySelector('.scroll-copy').append(download);
  const alternatives = [creativeSources[0].text, creativeSources.slice(1).map(source => source.text).join('\n\n'), 'Selected context: the idea, the walk and the small-project rule. Three photos, your phone, one morning.', creativeReply, creativeCaptions.map(caption => caption.text).join('\n\n'), 'Codex handoff example: the selected originals, outline and captions become the standalone Slow mornings gallery.'];
  steps.forEach((step, index) => { const text = document.createElement('p'); text.className = 'scroll-text-alt'; text.textContent = alternatives[index]; step.querySelector('.scroll-copy').append(text); });
  let quiet = paused, desktop = false, frame = 0, active = -1, disposed = false;
  // Short windows use the full reading layout instead of clipping a fixed scene.
  const media = matchMedia('(min-width: 1000px) and (min-height: 680px)');
  const listeners = [];
  const on = (target, name, callback) => { target.addEventListener(name, callback, { passive: true }); listeners.push(() => target.removeEventListener(name, callback)); };
  function layout() {
    desktop = media.matches && !quiet;
    root.classList.toggle('scroll-story-sticky', desktop);
    root.classList.toggle('scroll-story-static', !desktop);
    panels.forEach((panel, index) => {
      (desktop ? viewport : steps[index]).append(panel);
      panel.style.cssText = ''; panel.inert = false; panel.removeAttribute('aria-hidden');
    });
    viewport.parentElement.hidden = !desktop;
    viewport.setAttribute('aria-hidden', String(desktop));
    active = -1; request();
  }
  function update() {
    frame = 0;
    if (disposed) return;
    const height = innerHeight, center = height * .5;
    const rects = steps.map(step => step.getBoundingClientRect());
    let position = 0;
    for (let index = 0; index < rects.length - 1; index++) {
      const from = rects[index].top + rects[index].height / 2, to = rects[index + 1].top + rects[index + 1].height / 2;
      if (center >= from) position = index + Math.min(1, (center - from) / Math.max(1, to - from));
    }
    position = Math.max(0, Math.min(5, position));
    const selected = desktop ? Math.round(position) : rects.reduce((best, rect, index) => Math.abs(rect.top + Math.min(rect.height, height) / 2 - center) < Math.abs(rects[best].top + Math.min(rects[best].height, height) / 2 - center) ? index : best, 0);
    root.dataset.scrollStage = String(selected);
    steps.forEach((step, index) => step.classList.toggle('scroll-step-current', selected === index));
    if (selected !== active) {
      active = selected;
      root.querySelector('.scroll-scene-label').textContent = titles[selected];
      onExample(selected < 2 ? 'walk' : selected < 4 ? 'read' : 'make');
    }
    if (!desktop) {
      root.querySelector('[data-input-copy]').textContent = creativeSources[0].text;
      return;
    }
    panels.forEach((panel, index) => {
      const distance = position - index, opacity = selected === index ? 1 : 0;
      panel.style.opacity = String(opacity);
      panel.style.transform = `translate3d(${distance * -30}px,${Math.abs(distance) * 12}px,0) scale(${1 - Math.min(1, Math.abs(distance)) * .035})`;
      panel.style.visibility = opacity > 0 ? 'visible' : 'hidden';
      panel.inert = true; panel.setAttribute('aria-hidden', 'true');
    });
    const inputProgress = Math.max(0, Math.min(1, (height * .82 - rects[0].top) / (height * .68)));
    const words = creativeSources[0].text.split(' ');
    root.querySelector('[data-input-copy]').textContent = words.slice(0, Math.max(1, Math.round(inputProgress * words.length))).join(' ');
    root.style.setProperty('--input-progress', String(inputProgress));
    root.style.setProperty('--connection-progress', String(Math.max(0, Math.min(1, position - .5))));
    root.style.setProperty('--assembly-progress', String(Math.max(0, Math.min(1, position - 1.1))));
    root.style.setProperty('--caption-progress', String(Math.max(0, Math.min(1, position - 3.25))));
  }
  function request() { if (!frame && !disposed) frame = requestAnimationFrame(update); }
  on(window, 'scroll', request); on(window, 'resize', layout); on(media, 'change', layout);
  layout();
  return {
    setPaused(value) { quiet = Boolean(value); layout(); },
    selectCase(key) { steps[({ walk: 0, read: 2, make: 5 })[key] ?? 0].scrollIntoView({ block: 'center', behavior: quiet ? 'instant' : 'smooth' }); },
    dispose() { disposed = true; cancelAnimationFrame(frame); listeners.forEach(remove => remove()); URL.revokeObjectURL(galleryURL); },
  };
}
