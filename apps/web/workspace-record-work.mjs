import { escapeHTML as esc, plainOriginal } from './api.mjs';

const active = status => ['pending', 'running', 'awaiting_approval'].includes(status);
const identifier = record => record.id || record.uuid;
const revision = record => Number(record.version || record.currentVersion || 1);
const excerpt = value => String(value || '').replace(/^#{1,6}\s+/gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
const sourceLabel = source => source.coordinate === 'derived_transcript' ? 'Transcript' : 'Original';
const labels = { pending: 'Waiting to start', running: 'Preparing response…', awaiting_approval: 'Needs your approval', complete: 'Response ready', failed: 'Response did not finish', cancelled: 'Cancelled' };

// Interpret only a small, inert Markdown subset. Original input is never passed
// through this renderer; generated links/HTML cannot execute or fetch assets.
export function resultMarkup(value) {
  const blocks = [], paragraph = [], items = [];
  const flushParagraph = () => { if (paragraph.length) blocks.push(`<p>${esc(paragraph.splice(0).join('\n'))}</p>`); };
  const flushList = () => { if (items.length) blocks.push(`<ul>${items.splice(0).map(item => `<li>${esc(item)}</li>`).join('')}</ul>`); };
  for (const line of String(value || '').split(/\r?\n/)) {
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) { flushParagraph(); flushList(); blocks.push(`<h${heading[1].length + 1}>${esc(heading[2])}</h${heading[1].length + 1}>`); }
    else if (/^[-*]\s+/.test(line)) { flushParagraph(); items.push(line.slice(2)); }
    else if (!line.trim()) { flushParagraph(); flushList(); }
    else { flushList(); paragraph.push(line); }
  }
  flushParagraph(); flushList();
  return blocks.join('');
}

export function mountRecordWork({ root, getState, request, isCurrent, onSource, onConversation, onPrepareReview, onRun, onNotice }) {
  const doc = root.ownerDocument;
  const controller = new AbortController(), { signal } = controller;
  const activity = new Map(), opened = new Set(), retryKeys = new Map();
  let disposed = false, refreshing = false, scope = '', generation = 0, unavailable = false;
  let returnFocus;
  const toolbar = root.querySelector('.card-feed-toolbar') || root.querySelector('.toolbar');
  const review = doc.createElement('button');
  review.type = 'button'; review.id = 'reviewRecords'; review.className = 'record-review-button'; review.textContent = 'Review records';
  toolbar?.insertBefore(review, toolbar.querySelector('#recordSearch') || toolbar.querySelector('.workspace-controls'));
  const recovery = doc.createElement('button');
  recovery.type = 'button'; recovery.className = 'record-work-recovery quiet-button'; recovery.textContent = 'Work status unavailable · Retry'; recovery.hidden = true;
  toolbar?.after(recovery);
  recovery.addEventListener('click', () => refresh(), { signal });
  const reader = doc.createElement('dialog');
  reader.className = 'record-result-dialog'; reader.setAttribute('aria-labelledby', 'recordResultTitle');
  const picker = doc.createElement('dialog');
  picker.className = 'record-review-dialog'; picker.setAttribute('aria-labelledby', 'recordReviewTitle');
  doc.body.append(reader, picker);

  function close(dialog) { dialog.close(); if (returnFocus?.isConnected && returnFocus.getClientRects().length) returnFocus.focus({ preventScroll: true }); }
  function present(dialog, trigger) { returnFocus = trigger || doc.activeElement; dialog.showModal(); }
  for (const modal of [reader, picker]) {
    modal.addEventListener('click', event => { if (event.target.closest('[data-work-close]')) close(modal); }, { signal });
    modal.addEventListener('cancel', () => { if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true }); }, { signal });
  }
  function entries() {
    const result = [...activity.values()];
    const known = new Set(result.map(entry => entry.message?.id).filter(Boolean));
    // Older services still expose saved, source-linked messages. They do not
    // acquire invented pending states or synthetic run IDs.
    for (const message of getState().messages || []) if (message.role === 'assistant' && message.sources?.length && !known.has(message.id)) {
      result.push({ run: { id: 'message-' + message.id, status: 'complete', kind: 'conversation', updated_at: message.created_at, agent_id: message.agent_id || 'tormie' }, sources: message.sources, message });
    }
    return result.sort((a, b) => Number(active(b.run.status)) - Number(active(a.run.status)) || String(b.run.updated_at || '').localeCompare(String(a.run.updated_at || '')));
  }
  function update() {
    if (disposed || !isCurrent()) return;
    const state = getState(), all = entries();
    review.disabled = !state.records?.length || !state.config?.capabilities?.ai;
    review.title = state.config?.capabilities?.ai ? 'Choose records for an unsent review draft' : 'AI replies are unavailable';
    recovery.hidden = !unavailable;
    for (const node of root.querySelectorAll('[data-record-work]')) {
      const id = node.dataset.recordWork, entry = all.find(item => item.sources.some(source => source.record_id === id));
      if (!entry) { node.replaceChildren(); delete node.dataset.workSignature; continue; }
      const record = state.records.find(item => identifier(item) === id), source = entry.sources.find(item => item.record_id === id);
      const { run, message } = entry, key = run.id;
      const stale = source.version !== revision(record);
      const signature = JSON.stringify([key, run.status, run.error, message?.text, source.version, stale, unavailable]);
      if (node.dataset.workSignature === signature) continue;
      const focused = node.contains(doc.activeElement) ? doc.activeElement.dataset.workAction || 'summary' : null;
      const body = message?.text || message?.content || '';
      const preview = excerpt(body.split('\n').filter(line => !/^#{1,6}\s/.test(line)).join('\n'));
      const multiple = entry.sources.length > 1;
      const ready = run.status === 'complete' && !!body;
      const status = unavailable && active(run.status) ? 'Status unavailable' : multiple && run.status === 'complete' ? 'Review ready' : multiple && run.status === 'running' ? 'Preparing review…' : labels[run.status] || 'Status unavailable';
      const attribution = entry.agent_name || (run.agent_id === 'tormie' || !run.agent_id ? 'Tormie' : 'Agent');
      const head = `<span class="record-work-author">${esc(attribution)}</span><span class="record-work-state">${esc(status)}</span>${stale ? `<span class="record-work-version">Based on version ${esc(source.version)}</span>` : ''}`;
      const retry = run.kind === 'feedback' && run.status === 'failed' && run.error?.retryable === true && !stale && !unavailable;
      node.innerHTML = ready
        ? `<details class="record-work" data-work-id="${esc(key)}" ${opened.has(key + ':' + id) ? 'open' : ''}><summary aria-label="View ${esc(attribution)} ${multiple ? 'review' : 'response'}"><span class="record-work-heading">${head}<span class="record-work-chevron" aria-hidden="true">⌄</span></span><span class="record-work-excerpt">${esc(preview)}${preview.length === 160 ? '…' : ''}</span></summary><div class="record-work-expanded"><div class="record-work-response">${resultMarkup(body)}</div><div class="record-work-actions"><button type="button" class="quiet-button" data-work-action="read" data-work-id="${esc(key)}">${multiple ? 'Read review' : 'Read response'}</button><button type="button" class="quiet-button" data-work-action="source" data-work-id="${esc(key)}" data-work-record="${esc(id)}">Open cited original</button></div></div></details>`
        : `<section class="record-work" data-work-id="${esc(key)}" aria-label="${esc(attribution)} work"><div class="record-work-heading">${head}</div>${run.error?.message ? `<p class="record-work-error">${esc(run.error.message)}</p>` : ''}${retry ? `<button type="button" class="quiet-button" data-work-action="retry" data-work-id="${esc(key)}" data-work-record="${esc(id)}">Retry response</button>` : ''}${run.status === 'awaiting_approval' ? `<button type="button" class="quiet-button" data-work-action="conversation" data-work-id="${esc(key)}">Review request</button>` : ''}</section>`;
      node.dataset.workSignature = signature;
      if (focused) (focused === 'summary' ? node.querySelector('summary') : node.querySelector(`[data-work-action="${focused}"]`))?.focus({ preventScroll: true });
    }
  }
  root.addEventListener('toggle', event => {
    const details = event.target.closest?.('details[data-work-id]');
    if (!details) return;
    const key = details.dataset.workId + ':' + details.closest('[data-record-work]').dataset.recordWork;
    if (details.open) opened.add(key); else opened.delete(key);
  }, { signal, capture: true });

  function read(entry, trigger) {
    if (!entry?.message) return;
    const message = entry.message, sources = message.sources || entry.sources;
    reader.innerHTML = `<header class="record-result-header"><div><p class="record-result-byline">${esc(entry.agent_name || 'Tormie')} response</p><h2 id="recordResultTitle">${sources.length > 1 ? 'Review of your records' : 'A response to your note'}</h2></div><button type="button" class="quiet-button" data-work-close>Close</button></header><div class="record-result-body">${resultMarkup(message.text || message.content)}</div><section class="record-result-sources"><h3>Sources</h3>${sources.map((source, index) => `<button type="button" class="record-result-source" data-reader-source="${index}"><span>${sourceLabel(source)} ${index + 1} · version ${esc(source.version)}${source.coordinate === 'derived_transcript' ? ' · derived from audio or video' : ''}</span><span>${esc(excerpt(source.quote || source.text || 'Open original'))}</span></button>`).join('')}</section><footer class="record-result-footer"><button type="button" class="record-review-button" data-reader-conversation>Open in conversation</button></footer>`;
    reader.querySelectorAll('[data-reader-source]').forEach(button => button.addEventListener('click', () => { const source = sources[Number(button.dataset.readerSource)]; close(reader); onSource(source.record_id, source.version); }, { signal }));
    reader.querySelector('[data-reader-conversation]')?.addEventListener('click', () => { close(reader); onConversation(entry); }, { signal });
    present(reader, trigger);
  }
  async function retry(entry, recordID, button) {
    if (button.disabled || !isCurrent()) return;
    const source = entry.sources.find(item => item.record_id === recordID);
    if (!source || entry.run.kind !== 'feedback' || entry.run.status !== 'failed' || entry.run.error?.retryable !== true) return;
    if (!retryKeys.has(entry.run.id)) retryKeys.set(entry.run.id, crypto.randomUUID());
    button.disabled = true;
    try {
      const result = await request('/records/' + encodeURIComponent(recordID) + '/feedback', { method: 'POST', body: { expected_version: source.version, ...(entry.sources.some(item => item.record_id === recordID && item.version === source.version && item.coordinate === 'derived_transcript') ? { include_transcript: true } : {}) }, idempotencyKey: retryKeys.get(entry.run.id) });
      if (!isCurrent() || disposed) return;
      if (!result.run?.id) throw new Error('The response request was not confirmed. Retry to check the same request.');
      activity.delete(entry.run.id);
      track(result.run, { kind: 'capture', recordId: recordID, sources: entry.sources.filter(item => item.record_id === recordID && item.version === source.version) });
      onRun(result.run, { kind: 'capture', recordId: recordID, sources: entry.sources.filter(item => item.record_id === recordID && item.version === source.version) });
    } catch (error) { if (isCurrent()) onNotice(error.message); }
    finally { if (button.isConnected) button.disabled = false; }
  }
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-work-action]');
    if (!button) return;
    const entry = entries().find(item => item.run.id === button.dataset.workId);
    if (!entry) return;
    if (button.dataset.workAction === 'read') read(entry, button);
    if (button.dataset.workAction === 'source') { const source = entry.sources.find(item => item.record_id === button.dataset.workRecord); if (source) onSource(source.record_id, source.version); }
    if (button.dataset.workAction === 'conversation') onConversation(entry);
    if (button.dataset.workAction === 'retry') retry(entry, button.dataset.workRecord, button);
  }, { signal });

  review.addEventListener('click', () => {
    const records = (getState().records || []).map(record => ({ ...record }));
    picker.innerHTML = `<header class="record-result-header"><div><h2 id="recordReviewTitle">Review your records</h2><p class="record-review-intro">Choose up to 8 records from this page. Nothing is sent until you send the draft.</p></div><button type="button" class="quiet-button" data-work-close>Close</button></header><form id="recordReviewForm"><div class="record-review-choices">${records.map((record, index) => `<label class="record-review-choice"><input type="checkbox" value="${index}"><span>${esc(excerpt(plainOriginal(record)) || 'Original attachment')}<small>${record.meta?.text_layer === 'derived_transcript' || (record.meta?.text_layer == null && record.meta?.source === 'ios' && record.kind === 'audio' && record.meta?.transcript?.derived) ? 'Derived transcript · ' : ''}Version ${esc(revision(record))}</small></span></label>`).join('')}</div><label for="reviewQuestion" class="record-review-question">What would you like to understand?</label><textarea id="reviewQuestion" rows="3" maxlength="2000">Review these records. Bring together recurring themes, separate observations from interpretations, and suggest one useful next step. Cite the original sources.</textarea><footer class="record-result-footer"><p id="reviewSelectionStatus" role="status">No records selected.</p><button type="submit" class="solid-button" id="prepareRecordReview" disabled>Prepare review</button></footer></form>`;
    const form = picker.querySelector('form'), submit = picker.querySelector('[type="submit"]'), status = picker.querySelector('#reviewSelectionStatus');
    function selection() { return [...picker.querySelectorAll('input:checked')].map(input => records[Number(input.value)]); }
    function check() {
      const selected = selection();
      const bytes = new TextEncoder().encode(selected.map(plainOriginal).join('')).length;
      const tooLarge = bytes > 24000;
      submit.disabled = !selected.length || selected.length > 8 || tooLarge || !picker.querySelector('textarea').value.trim();
      status.textContent = selected.length > 8 ? 'Choose up to 8 records.' : tooLarge ? 'These originals are long. Choose fewer records.' : `${selected.length} ${selected.length === 1 ? 'record' : 'records'} selected · not sent`;
    }
    form.addEventListener('input', check, { signal });
    form.addEventListener('submit', event => {
      event.preventDefault(); check();
      if (submit.disabled || !isCurrent()) return;
      const prompt = picker.querySelector('textarea').value;
      if (onPrepareReview(selection(), prompt) !== false) close(picker);
    }, { signal });
    present(picker, review);
  }, { signal });

  function track(run, origin = {}) {
    if (!run?.id || !isCurrent() || disposed) return;
    const prior = activity.get(run.id);
    const record = getState().records?.find(item => identifier(item) === origin.recordId);
    const sources = origin.sources || prior?.sources || (origin.recordId ? [{ record_id: origin.recordId, version: revision(record || {}) }] : []);
    if (!sources.length) return;
    activity.set(run.id, { ...prior, run: { kind: origin.kind === 'capture' ? 'feedback' : 'conversation', ...run }, sources });
    update();
  }
  async function refresh() {
    if (disposed || !isCurrent() || !getState().config?.capabilities?.record_activity) { update(); return; }
    const ids = (getState().records || []).map(identifier);
    const nextScope = ids.join(',');
    if (refreshing && nextScope === scope) return;
    scope = nextScope;
    const current = ++generation;
    if (!ids.length) { activity.clear(); unavailable = false; refreshing = false; update(); return; }
    refreshing = true;
    try {
      const result = await request('/record-activity?ids=' + encodeURIComponent(nextScope));
      if (!isCurrent() || disposed || current !== generation) return;
      activity.clear();
      for (const entry of result.activity || []) activity.set(entry.run.id, entry);
      unavailable = false; update();
    } catch { if (isCurrent() && !disposed && current === generation) { unavailable = true; update(); } }
    finally { if (current === generation) refreshing = false; }
  }
  update();
  return { update, refresh, track, read, dispose() { disposed = true; generation++; controller.abort(); for (const modal of [reader, picker]) { if (modal.open) modal.close(); modal.replaceChildren(); modal.remove(); } activity.clear(); opened.clear(); review.remove(); recovery.remove(); } };
}
