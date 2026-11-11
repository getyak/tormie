import './mac.css';
import { exampleFor, seedRecords } from './examples.mjs';

const escape = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${{
  notes: '<rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h6M9 12h6M9 16h4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  arrow: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  source: '<path d="M8 4H4v16h16v-4M13 3h8v8M11 13 21 3"/>',
  close: '<path d="m6 6 12 12M6 18 12 6"/>',
}[name] || ''}</svg>`;

export function mountMacPreview(key) {
  const example = exampleFor(key), notes = seedRecords(key, 'sample');
  let selected = notes[0], query = '', discussionTrigger;
  const discussions = new Map();
  const discussionKey = () => `${selected.id}:${selected.version}`;
  document.body.className = 'mac-sample';
  document.querySelector('#sample-banner').textContent = 'Local Mac preview · browser recreation · synthetic notes · scripted replies';
  const app = document.querySelector('#application');
  app.innerHTML = `
    <aside class="mac-sidebar"><div class="mac-brand"><img src="/assets/companion-small.webp" alt="" width="32" height="32"><strong>Tormie</strong></div>
      <p class="mac-space-name">Your little space</p>
      <button class="mac-nav selected" id="mac-notes">${icon('notes')}All notes</button>
      <div class="mac-agent-label">A companion to think with</div>
      <button class="mac-nav" id="mac-agent"><img src="/assets/companion-small.webp" alt="" width="25" height="25">Tormie<span class="mac-agent-dot"></span></button>
      <div class="mac-sidebar-bottom"><span class="mac-avatar">S</span><div>Sample workspace<small>On this device</small></div></div>
    </aside>
    <main class="mac-main"><header class="mac-toolbar"><h1>All notes</h1><label class="mac-search">${icon('search')}<input type="search" id="mac-search" placeholder="Search notes" aria-label="Search sample Mac notes"></label></header>
      <div class="mac-feed"><form id="mac-capture" class="mac-composer"><label for="mac-input" class="sr-only">Write a sample note</label><textarea id="mac-input" rows="3" maxlength="5000" placeholder="Leave a thought…"></textarea><div class="mac-composer-bottom"><span>Your words, with a little room to breathe.</span><button id="mac-save" type="submit" disabled aria-label="Save sample note">${icon('arrow')}</button></div></form>
      <p id="mac-status" class="mac-status" role="status"></p><div id="mac-records"></div><p class="mac-feed-end">A few fictional moments. A real place to try things.</p></div>
    </main>
    <aside class="mac-discussion" hidden aria-label="Sample Agent discussion"><header><div><img src="/assets/companion-small.webp" width="28" height="28" alt=""><strong>With Tormie</strong></div><button id="mac-close-chat" aria-label="Close sample discussion">${icon('close')}</button></header><div class="mac-discussion-body"><span class="mac-label">Original · version 1</span><button class="mac-selected-source" id="mac-selected-source"></button><p class="mac-discussion-hint">Invite a companion into this thought.<br>Your original stays as you wrote it.</p><button class="mac-analyze" id="mac-analyze">Try example analysis</button><div id="mac-answer"></div></div><footer>Scripted interaction. No model or local files accessed.</footer></aside>
    <dialog id="mac-original"><header><strong>Original note</strong><button id="mac-close-source" aria-label="Close original note">${icon('close')}</button></header><p id="mac-original-text"></p><small>Version 1 · unchanged original</small></dialog>`;
  const $ = s => app.querySelector(s);
  const showSource = (record = selected) => { $('#mac-original-text').textContent = record.text; $('#mac-original').showModal(); };
  function openDiscussion(record = selected) {
    if (!$('.mac-discussion').contains(document.activeElement)) discussionTrigger = document.activeElement;
    selected = record;
    $('#mac-selected-source').textContent = record.text;
    paintDiscussion();
    $('.mac-discussion').hidden = false; app.classList.add('mac-with-discussion');
    ($('#mac-correction-text') || (!$('#mac-analyze').hidden ? $('#mac-analyze') : $('#mac-close-chat'))).focus();
  }
  function closeDiscussion() {
    $('.mac-discussion').hidden = true; app.classList.remove('mac-with-discussion');
    if (discussionTrigger?.isConnected) discussionTrigger.focus();
  }
  function paintDiscussion() {
    const thread = discussions.get(discussionKey());
    $('#mac-answer').replaceChildren();
    $('#mac-analyze').hidden = !!thread;
    if (!thread) return;
    if (thread.draft !== undefined) { paintCorrectionForm(thread); return; }
    if (thread.correction !== undefined) {
      const label = document.createElement('strong'); label.textContent = 'Your corrected interpretation';
      const p = document.createElement('p'); p.textContent = thread.correction;
      const small = document.createElement('small'); small.textContent = 'Kept in this example session. The original is unchanged.';
      const edit = document.createElement('button'); edit.className = 'mac-source-link'; edit.textContent = 'Edit this correction';
      edit.onclick = () => { thread.draft = thread.correction; paintCorrectionForm(thread); $('#mac-correction-text').focus(); };
      $('#mac-answer').append(label, p, small, edit);
      return;
    }
    $('#mac-answer').innerHTML = `<div class="mac-answer-author"><img src="/assets/companion-small.webp" width="27" height="27" alt=""><strong>Tormie <span>Scripted example</span></strong></div><p>${escape(thread.answer)}</p><button class="mac-source-link" id="mac-answer-source">1 original · version 1</button><button class="mac-source-link" id="mac-correct">Correct this interpretation</button>`;
    $('#mac-answer-source').onclick = () => showSource();
    $('#mac-correct').onclick = () => { thread.draft = thread.answer; paintCorrectionForm(thread); $('#mac-correction-text').focus(); };
  }
  function paintCorrectionForm(thread) {
    $('#mac-answer').innerHTML = `<form id="mac-correction"><label for="mac-correction-text">Your interpretation</label><textarea id="mac-correction-text" rows="6" maxlength="1000" required></textarea><button type="submit" class="mac-analyze">Keep this correction</button></form>`;
    const input = $('#mac-correction-text');
    input.value = thread.draft;
    input.oninput = () => { thread.draft = input.value; input.setCustomValidity(''); };
    $('#mac-correction').onsubmit = event => {
      event.preventDefault();
      const corrected = input.value.trim();
      if (!corrected) { input.setCustomValidity('Add your interpretation before keeping it.'); input.reportValidity(); return; }
      thread.correction = corrected; delete thread.draft;
      paintDiscussion(); $('#mac-close-chat').focus();
    };
  }
  function render() {
    const matching = notes.filter(note => note.text.toLowerCase().includes(query.toLowerCase()));
    $('#mac-records').innerHTML = matching.length ? matching.map(note => `<article class="mac-record" data-mac-record="${escape(note.id)}"><header><time datetime="${note.captured_at}">${new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(note.captured_at))}</time><button type="button" data-mac-source="${note.id}" aria-label="Inspect original note">${icon('source')}</button></header><p>${escape(note.text)}</p><button type="button" class="mac-discuss" data-mac-discuss="${note.id}">Discuss with Tormie</button></article>`).join('') : '<p class="mac-empty">No matching notes. Try another phrase.</p>';
    for (const button of app.querySelectorAll('[data-mac-discuss]')) button.onclick = () => openDiscussion(notes.find(note => note.id === button.dataset.macDiscuss));
    for (const button of app.querySelectorAll('[data-mac-source]')) button.onclick = () => showSource(notes.find(note => note.id === button.dataset.macSource));
  }
  $('#mac-selected-source').onclick = () => showSource();
  $('#mac-close-source').onclick = () => $('#mac-original').close();
  $('#mac-original').addEventListener('click', event => { if (event.target === $('#mac-original')) { const box = event.target.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) event.target.close(); } });
  $('#mac-close-chat').onclick = closeDiscussion;
  $('#mac-notes').onclick = () => { closeDiscussion(); query = ''; $('#mac-search').value = ''; render(); $('#mac-input').focus(); };
  $('#mac-agent').onclick = () => openDiscussion();
  $('#mac-search').oninput = event => { query = event.target.value; render(); };
  $('#mac-input').oninput = () => { $('#mac-save').disabled = !$('#mac-input').value.trim(); };
  $('#mac-capture').onsubmit = event => {
    event.preventDefault();
    const value = $('#mac-input').value;
    if (!value.trim()) return;
    if (notes.length >= 50) { $('#mac-status').textContent = 'This example is full. Reset the example to start again.'; return; }
    notes.unshift({ id: crypto.randomUUID(), text: value, version: 1, captured_at: new Date().toISOString() });
    $('#mac-input').value = ''; $('#mac-save').disabled = true;
    query = ''; $('#mac-search').value = ''; render();
    $('#mac-status').textContent = 'Saved in this example session. Reloading starts fresh.';
    $('#mac-input').focus();
  };
  $('#mac-input').onkeydown = event => { if (!event.isComposing && (event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); $('#mac-capture').requestSubmit(); } };
  $('#mac-analyze').onclick = () => {
    const answer = selected.meta?.source === 'website-synthetic-example' ? example.answer : 'In the app, your chosen Agent can help you return to this thought. This public preview uses a fixed example and does not interpret what you type.';
    discussions.set(discussionKey(), { answer });
    paintDiscussion();
    $('#mac-answer-source').focus();
  };
  render();
  parent.postMessage({ type: 'tormie:sample-ready' }, location.origin);
}
