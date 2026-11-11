import './story.css';
import { storyNote, storyOriginal, storyPrior, buildStoryPlan } from './story-data.mjs';

const esc = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const check = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7"/></svg>';
const mark = '<img src="/assets/companion-small.webp" width="30" height="30" alt="">';
const scenery = type => `<svg viewBox="0 0 100 70" aria-hidden="true">${{
  light: '<path fill="#dbe2c9" d="M0 0h100v70H0z"/><path fill="#a7b78f" d="M0 0h48v70H0z"/><path fill="#6a8061" d="M15 12h26v58H15z"/><path fill="#f4e9b7" d="m41 39 48 31H41z"/><path fill="#f8f1d4" d="M20 17h15v30H20z"/><path fill="none" stroke="#566d50" d="M0 59h100"/>',
  cafe: '<path fill="#e6ddc7" d="M0 0h100v70H0z"/><path fill="#8f9f7f" d="M14 11h72v59H14z"/><path fill="#e9e8d7" d="M21 19h29v38H21z"/><path fill="#435e4a" d="M56 19h23v51H56z"/><path fill="#637c5d" d="M7 8h86v10H7z"/><path fill="#b4bf9e" d="M21 25h29v2H21z"/><path stroke="#e9dfc6" stroke-width="2" d="M72 45v8"/>',
  river: '<path fill="#e5e8d7" d="M0 0h100v70H0z"/><circle cx="77" cy="18" r="7" fill="#eee3b8"/><path fill="#b2c1a3" d="m0 35 22-10 24 10 28-9 26 12v32H0z"/><path fill="#788e78" d="M0 44h100v26H0z"/><path fill="#cbd3bd" d="m34 45 6 25h30L59 45z"/><path stroke="#e5e8d7" stroke-width="1.4" d="M43 52h17m-15 8h18"/>',
}[type]}</svg>`;

export async function mountStory(params) {
  document.body.className = 'story-preview';
  document.body.dataset.platform = params.get('platform') === 'mac' ? 'mac' : 'web';
  document.body.innerHTML = `<main class="story-app" aria-label="Tormie interactive Agent case">
    <div class="story-top"><div class="story-brand">${mark}<strong>Tormie</strong></div><button type="button" class="story-disclosure" popovertarget="story-disclosure">Illustrative run <span aria-hidden="true">ⓘ</span></button><div id="story-disclosure" popover>Fictional notes and an authored Agent example. Source reads and the downloadable draft run in this browser. No model or private account is accessed.</div></div>
    <section class="story-original-panel" aria-label="Original thought"><div class="story-note-head"><span>Today, 9:41</span><span class="story-save-state" id="story-save-state"></span></div><article class="story-original-card"><div class="story-note-mark" aria-hidden="true">↳</div><p class="story-note-content">${esc(storyNote)}</p><div class="story-note-actions"><button type="button" id="story-save" aria-label="Save the example thought"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 16V4m-5 5 5-5 5 5"/></svg></button></div></article><div class="story-earlier"><span>Earlier, in your words</span>${storyPrior.map((source, i) => `<button type="button" class="story-earlier-note" data-story-source="${i + 1}"><span>${source.date}</span><p>${esc(source.text)}</p><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3H3v10h10V9M9 2h5v5M7 9l7-7"/></svg></button>`).join('')}</div></section>
    <section class="story-agent-panel" aria-label="Agent work and result"><div id="story-agent-content"></div></section>
    <dialog id="story-source-dialog" aria-labelledby="story-source-title"><header><span id="story-source-date"></span><button type="button" id="story-close-source" aria-label="Close original">×</button></header><h2 id="story-source-title"></h2><p id="story-source-text"></p><small>Original · version 1</small></dialog>
    <dialog id="story-draft-dialog" aria-labelledby="story-draft-title"><header><h2 id="story-draft-title">Slow mornings</h2><button type="button" id="story-close-draft" aria-label="Close draft">×</button></header><label class="sr-only" for="story-draft-text">Edit the photo essay draft</label><textarea id="story-draft-text" spellcheck="false"></textarea><div class="story-draft-actions"><button type="button" id="story-keep-draft">Keep draft</button></div></dialog>
  </main>`;
  const $ = selector => document.querySelector(selector);
  const allSources = [storyOriginal, ...storyPrior];
  let stage = 0, playing = false, active = true, pausedByMotion = false, timer = null, deadline = 0, remaining = 4000, epoch = 0, compact = false, plan;
  const editedDrafts = new Map();
  const durations = [4200, 4300, 4600];
  const notify = () => parent.postMessage({ type: 'tormie:story-state', stage, playing }, location.origin);
  const request = async (path, options) => { const response = await fetch('/api/v1' + path, options); if (!response.ok) throw new Error('This example could not open.'); return response.json(); };
  const ensureOriginal = () => request('/records', { method: 'POST', headers: { 'Idempotency-Key': 'story-original-v1' }, body: JSON.stringify({ id: storyOriginal.id, text: storyNote }) });
  function source(index) {
    const item = allSources[index];
    $('#story-source-title').textContent = item.title; $('#story-source-text').textContent = item.text; $('#story-source-date').textContent = item.date;
    $('#story-source-dialog').showModal();
  }
  function wireSources(root = document) { root.querySelectorAll('[data-story-source]').forEach(button => button.onclick = () => { pause(); source(Number(button.dataset.storySource)); }); }
  function pause() {
    if (timer) { remaining = Math.max(0, deadline - performance.now()); clearTimeout(timer); timer = null; }
    playing = false; document.body.dataset.playing = 'false'; notify();
  }
  function schedule() {
    if (!playing || !active || pausedByMotion || document.hidden || stage === 3 || timer) return;
    deadline = performance.now() + remaining;
    timer = setTimeout(async () => { timer = null; if (!playing) return; await showStage(stage + 1); if (stage === 3) pause(); else schedule(); }, remaining);
  }
  function play() {
    if (pausedByMotion) return;
    if (stage === 3) { showStage(0).then(() => { playing = true; document.body.dataset.playing = 'true'; schedule(); notify(); }); return; }
    playing = true; document.body.dataset.playing = 'true'; schedule(); notify();
  }
  function renderResult() {
    plan = buildStoryPlan(allSources, compact);
    $('#story-agent-content').innerHTML = `<div class="story-agent-author">${mark}<div><strong>Tormie</strong><span>Shaped from your originals</span></div><span class="story-finished">${check}Ready</span></div><div class="story-result"><div class="story-result-top"><span>A photo essay</span><span class="story-source-count"><button type="button" data-story-sources>3 originals ↗</button></span><button type="button" id="story-smaller" class="story-followup">${compact ? '3-photo version' : '10-min version'}</button></div><h1>${plan.title}</h1><p class="story-result-subtitle">${plan.subtitle}</p><div class="story-shots">${plan.shots.map((shot, i) => `<button type="button" class="story-shot" data-shot="${i}" aria-expanded="false"><div class="story-shot-art">${scenery(shot.scene)}</div><div><span>0${i + 1}</span><strong>${shot.title}</strong><p>${shot.text}</p></div></button>`).join('')}</div><p class="story-constraint">${plan.constraint}<button type="button" data-story-source="2" aria-label="Read the original project constraints">↗</button></p><div class="story-file"><span class="story-file-icon" aria-hidden="true">▤</span><div><strong>slow-mornings.md</strong><span id="story-file-meta">${editedDrafts.has(compact) ? 'Edited draft' : 'Editable outline'}</span></div><button type="button" id="story-edit" aria-label="Edit the outline">Edit</button><button type="button" id="story-download" aria-label="Download the outline"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v10m-4-4 4 4 4-4M4 14v3h12v-3"/></svg></button></div></div>`;
    wireSources($('#story-agent-content'));
    document.querySelector('[data-story-sources]').onclick = () => { pause(); showStage(1); };
    document.querySelectorAll('[data-shot]').forEach(button => button.onclick = () => { pause(); const expanded = button.getAttribute('aria-expanded') === 'true'; button.setAttribute('aria-expanded', String(!expanded)); });
    $('#story-smaller').onclick = () => { pause(); compact = !compact; renderResult(); $('#story-smaller').focus(); };
    $('#story-edit').onclick = () => { pause(); $('#story-draft-text').value = editedDrafts.get(compact) ?? plan.markdown; $('#story-draft-dialog').showModal(); };
    $('#story-download').onclick = () => {
      pause(); const url = URL.createObjectURL(new Blob([editedDrafts.get(compact) ?? plan.markdown], { type: 'text/markdown' }));
      const link = document.createElement('a'); link.href = url; link.download = 'slow-mornings.md'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
  }
  async function showStage(next) {
    const current = ++epoch;
    clearTimeout(timer); timer = null;
    stage = Math.max(0, Math.min(3, Number(next) || 0));
    remaining = durations[stage] || 0;
    if (stage > 0) await ensureOriginal();
    if (current !== epoch) return;
    if (stage > 1) {
      await Promise.all(allSources.map(item => request(`/records/${item.id}?version=1`)));
      if (current !== epoch) return;
    }
    document.body.dataset.chapter = String(stage);
    $('#story-save-state').innerHTML = stage ? `${check}Saved` : '';
    $('#story-save').hidden = stage > 0;
    const area = $('#story-agent-content');
    if (stage === 0) area.innerHTML = `<div class="story-waiting">${mark}</div>`;
    if (stage === 1) {
      area.innerHTML = `<div class="story-agent-author">${mark}<div><strong>Tormie</strong><span>With the originals you chose</span></div></div><p class="story-request">Turn these thoughts into a photo essay I can finish this weekend.</p><div class="story-source-stack">${allSources.map((item, i) => `<button type="button" data-story-source="${i}" style="--source-index:${i}"><span>0${i + 1}</span><div><strong>${item.title}</strong><p>${esc(item.text)}</p></div><span aria-hidden="true">↗</span></button>`).join('')}</div><div class="story-source-thread" aria-hidden="true"><i></i><i></i><i></i></div>`;
      wireSources(area);
    }
    if (stage === 2) {
      area.innerHTML = `<div class="story-agent-author">${mark}<div><strong>Tormie</strong><span>Following the thread</span></div></div><div class="story-activity"><div style="--activity-index:0"><span class="story-activity-dot">${check}</span><div><strong>Read three originals</strong><p>The new idea, the walk, the small-project rule.</p><button type="button" data-story-source="0">Original thought ↗</button></div></div><div style="--activity-index:1"><span class="story-activity-dot">${check}</span><div><strong>Kept your constraints</strong><p>Three photographs. Your phone. No pressure to post.</p><button type="button" data-story-source="2">Your own words ↗</button></div></div><div style="--activity-index:2"><span class="story-activity-dot">${check}</span><div><strong>Gave the idea a shape</strong><p>Doorway light. A café opening. The quiet river.</p></div></div></div><div class="story-draft-peek"><span>slow-mornings.md</span><i></i><i></i><i></i></div>`;
      wireSources(area);
    }
    if (stage === 3) { renderResult(); playing = false; }
    notify();
  }
  $('#story-save').onclick = () => { pause(); showStage(1); };
  $('#story-close-source').onclick = () => $('#story-source-dialog').close();
  $('#story-close-draft').onclick = () => $('#story-draft-dialog').close();
  $('#story-keep-draft').onclick = () => { editedDrafts.set(compact, $('#story-draft-text').value); $('#story-file-meta').textContent = 'Edited draft'; $('#story-draft-dialog').close(); };
  wireSources();
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== location.origin) return;
    const data = event.data;
    if (data?.type === 'tormie:story-command') {
      if (data.action === 'play') play();
      if (data.action === 'pause') pause();
      if (data.action === 'seek') { pause(); showStage(data.stage); }
      if (data.action === 'active') { active = !!data.active; if (!active) pause(); }
      if (data.action === 'motion') { pausedByMotion = !!data.paused; if (pausedByMotion) { pause(); showStage(3); } }
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  window.addEventListener('pagehide', () => { pause(); epoch++; });
  await showStage(Number(params.get('chapter')) || 0);
  parent.postMessage({ type: 'tormie:sample-ready' }, location.origin);
}
