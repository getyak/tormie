import { escapeHTML as esc, plainOriginal } from './api.mjs';
import { markdown } from './workspace-markdown.mjs';
import { createCardCitations } from './card-citations.mjs';
import { citationFromHref } from './card-citation-core.mjs';
import { collectInspectedSources, collectMessageCitationSources } from './insight-sources.mjs';
import { readCitationSource } from './card-citation-read.mjs';
import { derivedRecordBody } from './record-text-layer.mjs';
import { activeTranslator } from './interface-language.mjs';

const active = status => ['pending', 'running', 'awaiting_approval'].includes(status);
const identifier = record => record.id || record.uuid;
const revision = record => Number(record.version || record.currentVersion || 1);
const excerpt = value => String(value || '').replace(/^#{1,6}\s+/gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
const sourceLabel = (source, tr) => source.coordinate === 'derived_transcript' ? tr('view.transcript') : tr('record.sourceOriginal');

// Reuse the safe generated-reply renderer, with the reader's title above it.
export function resultMarkup(value, { sources = [] } = {}) {
  return markdown(value, { sources }).replace(/<(\/?)(h)([1-5])(?=>)/g, (_, close, tag, level) => `<${close}${tag}${Number(level) + 1}`);
}

export function mountRecordWork({ root, getState, getActivityRecords = () => getState().records || [], request, isCurrent, onSource, onConversation, onPrepareReview, onRun, onNotice }) {
  const doc = root.ownerDocument;
  const tr = (key, args = {}) => activeTranslator()(key, args);
  const controller = new AbortController(), { signal } = controller;
  const activity = new Map(), opened = new Set(), retryKeys = new Map();
  let disposed = false, refreshing = false, scope = '', generation = 0, unavailable = false;
  let returnFocus, readerEntry = null;
  const toolbar = root.querySelector('.card-feed-toolbar') || root.querySelector('.toolbar');
  const review = doc.createElement('button');
  review.type = 'button'; review.id = 'reviewRecords'; review.className = 'record-review-button'; review.textContent = tr('record.reviewRecords');
  toolbar?.insertBefore(review, toolbar.querySelector('#recordSearch') || toolbar.querySelector('.workspace-controls'));
  const recovery = doc.createElement('button');
  recovery.type = 'button'; recovery.className = 'record-work-recovery quiet-button'; recovery.textContent = tr('record.unavailableRetry'); recovery.hidden = true;
  toolbar?.after(recovery);
  recovery.addEventListener('click', () => refresh(), { signal });
  const reader = doc.createElement('dialog');
  reader.className = 'record-result-dialog'; reader.setAttribute('aria-labelledby', 'recordResultTitle');
  const picker = doc.createElement('dialog');
  picker.className = 'record-review-dialog'; picker.setAttribute('aria-labelledby', 'recordReviewTitle');
  doc.body.append(reader, picker);

  const sourcesFor = entry => entry?.message ? collectMessageCitationSources(entry.message, entry?.run?.tool_requests || []) : collectInspectedSources(entry?.sources || [], entry?.run?.tool_requests || []);
  const citationOwner = () => {
    const state = getState();
    return !disposed && isCurrent() && state.user ? JSON.stringify([state.user.id, state.epoch]) : null;
  };
  const citationOptions = {
    getOwner: citationOwner,
    resolveSource: anchor => {
      const entry = reader.contains(anchor) ? readerEntry : entries().find(item => item.run.id === anchor.closest('[data-work-id]')?.dataset.workId);
      return citationFromHref(anchor.getAttribute('href'), sourcesFor(entry));
    },
    loadSource: async (source, options) => {
      const owner = citationOwner();
      if (!owner) throw new Error(tr('record.accountChanged'));
      const result = await readCitationSource(request, source, { ...options, expectedUserID: getState().user.id });
      if (owner !== citationOwner()) throw new Error(tr('record.accountChanged'));
      return result;
    },
    onOpenSource: source => {
      if (!citationOwner()) return;
      if (reader.open) close(reader);
      const owner=citationOwner();Promise.resolve().then(()=>{if(owner===citationOwner())return onSource(source.record_id, source.version, source);}).catch(error => { if (owner===citationOwner()) onNotice(error.message); });
    }
  };
  const citations = createCardCitations({ ...citationOptions, root });
  const readerCitations = createCardCitations({ ...citationOptions, root: reader });

  function close(dialog) { if (dialog === reader) { readerCitations.reset(); readerEntry = null; } dialog.close(); if (returnFocus?.isConnected && returnFocus.getClientRects().length) returnFocus.focus({ preventScroll: true }); }
  function present(dialog, trigger) { returnFocus = trigger || doc.activeElement; dialog.showModal(); }
  for (const modal of [reader, picker]) {
    modal.addEventListener('click', event => { if (event.target.closest('[data-work-close]')) close(modal); }, { signal });
    modal.addEventListener('cancel', () => { if (modal === reader) { readerCitations.reset(); readerEntry = null; } if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true }); }, { signal });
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
    review.title = tr(state.config?.capabilities?.ai ? 'record.chooseRecordsHint' : 'record.aiUnavailable');
    recovery.hidden = !unavailable;
    for (const node of root.querySelectorAll('[data-record-work]')) {
      const id = node.dataset.recordWork, entry = all.find(item => item.sources.some(source => source.record_id === id));
      if (!entry) { node.replaceChildren(); delete node.dataset.workSignature; continue; }
      const record = state.records.find(item => identifier(item) === id), source = entry.sources.find(item => item.record_id === id);
      const { run, message } = entry, key = run.id;
      const stale = source.version !== revision(record);
      const signature = JSON.stringify([key, run.status, run.error, message?.text, source.version, stale, unavailable, sourcesFor(entry)]);
      if (node.dataset.workSignature === signature) continue;
      const focused = node.contains(doc.activeElement) ? doc.activeElement.dataset.workAction || 'summary' : null;
      const body = message?.text || message?.content || '';
      const preview = excerpt(body.split('\n').filter(line => !/^#{1,6}\s/.test(line)).join('\n'));
      const multiple = entry.sources.length > 1;
      const ready = run.status === 'complete' && !!body;
      const labels = { pending: tr('record.statusPending'), running: tr('record.statusRunning'), awaiting_approval: tr('record.statusAwaiting'), complete: tr('record.statusReady'), failed: tr('record.statusFailed'), cancelled: tr('chat.toolCancelled') };
      const status = unavailable && active(run.status) ? tr('chat.statusUnavailable') : multiple && run.status === 'complete' ? tr('record.reviewReady') : multiple && run.status === 'running' ? tr('record.preparingReview') : labels[run.status] || tr('chat.statusUnavailable');
      const attribution = entry.agent_name || (run.agent_id === 'tormie' || !run.agent_id ? 'Tormie' : 'Agent');
      const head = `<span class="record-work-author">${esc(attribution)}</span><span class="record-work-state">${esc(status)}</span>${stale ? `<span class="record-work-version">${esc(tr('record.basedOnVersion', { version: String(source.version) }))}</span>` : ''}`;
      const retry = run.kind === 'feedback' && run.status === 'failed' && run.error?.retryable === true && !stale && !unavailable;
      node.innerHTML = ready
        ? `<details class="record-work" data-work-id="${esc(key)}" ${opened.has(key + ':' + id) ? 'open' : ''}><summary aria-label="${esc(tr(multiple ? 'record.viewReview' : 'record.viewResponse', { agent: attribution }))}"><span class="record-work-heading">${head}<span class="record-work-chevron" aria-hidden="true">⌄</span></span><span class="record-work-excerpt">${esc(preview)}${preview.length === 160 ? '…' : ''}</span></summary><div class="record-work-expanded"><div class="record-work-response">${resultMarkup(body,{sources:sourcesFor(entry)})}</div><div class="record-work-actions"><button type="button" class="quiet-button" data-work-action="read" data-work-id="${esc(key)}">${esc(tr(multiple ? 'record.readReview' : 'record.readResponse'))}</button><button type="button" class="quiet-button" data-work-action="source" data-work-id="${esc(key)}" data-work-record="${esc(id)}">${esc(tr('record.openCited'))}</button></div></div></details>`
        : `<section class="record-work" data-work-id="${esc(key)}" aria-label="${esc(tr('record.workAria', { agent: attribution }))}"><div class="record-work-heading">${head}</div>${run.error?.message ? `<p class="record-work-error">${esc(run.error.message)}</p>` : ''}${retry ? `<button type="button" class="quiet-button" data-work-action="retry" data-work-id="${esc(key)}" data-work-record="${esc(id)}">${esc(tr('record.retryResponse'))}</button>` : ''}${run.status === 'awaiting_approval' ? `<button type="button" class="quiet-button" data-work-action="conversation" data-work-id="${esc(key)}">${esc(tr('record.reviewRequest'))}</button>` : ''}</section>`;
      node.dataset.workSignature = signature;
      if (focused) (focused === 'summary' ? node.querySelector('summary') : node.querySelector(`[data-work-action="${focused}"]`))?.focus({ preventScroll: true });
    }
    citations.reconcile();readerCitations.reconcile();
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
    citations.reset();readerCitations.reset();readerEntry = entry;
    reader.innerHTML = `<header class="record-result-header"><div><p class="record-result-byline">${esc(tr('record.agentResponse', { agent: entry.agent_name || 'Tormie' }))}</p><h2 id="recordResultTitle">${esc(tr(sources.length > 1 ? 'record.reviewOfRecords' : 'record.responseToNote'))}</h2></div><button type="button" class="quiet-button" data-work-close>${esc(tr('settings.close'))}</button></header><div class="record-result-body">${resultMarkup(message.text || message.content,{sources:sourcesFor(entry)})}</div><section class="record-result-sources"><h3>${esc(tr('chat.sources'))}</h3>${sources.map((source, index) => `<button type="button" class="record-result-source" data-reader-source="${index}"><span>${esc(tr('record.sourceEntry', { source: sourceLabel(source, tr), index: index + 1, version: String(source.version) }))}${source.coordinate === 'derived_transcript' ? ' · ' + esc(tr('record.derivedFromMedia')) : ''}</span><span>${esc(excerpt(source.quote || source.text || tr('library.openOriginal')))}</span></button>`).join('')}</section><footer class="record-result-footer"><button type="button" class="record-review-button" data-reader-conversation>${esc(tr('record.openInConversation'))}</button></footer>`;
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
      if (!result.run?.id) throw new Error(tr('record.requestUnconfirmed'));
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
    picker.innerHTML = `<header class="record-result-header"><div><h2 id="recordReviewTitle">${esc(tr('record.reviewYourRecords'))}</h2><p class="record-review-intro">${esc(tr('record.reviewIntro'))}</p></div><button type="button" class="quiet-button" data-work-close>${esc(tr('settings.close'))}</button></header><form id="recordReviewForm"><div class="record-review-choices">${records.map((record, index) => `<label class="record-review-choice"><input type="checkbox" value="${index}"><span>${esc(excerpt(plainOriginal(record)) || tr('ios.attachOriginalFile'))}<small>${derivedRecordBody(record) ? esc(tr('capture.derivedTranscript')) + ' · ' : ''}${esc(tr('record.versionLabel', { version: String(revision(record)) }))}</small></span></label>`).join('')}</div><label for="reviewQuestion" class="record-review-question">${esc(tr('record.chooseQuestion'))}</label><textarea id="reviewQuestion" rows="3" maxlength="2000">${esc(tr('record.defaultPrompt'))}</textarea><footer class="record-result-footer"><p id="reviewSelectionStatus" role="status">${esc(tr('record.selectedNone'))}</p><button type="submit" class="solid-button" id="prepareRecordReview" disabled>${esc(tr('record.prepareReview'))}</button></footer></form>`;
    const form = picker.querySelector('form'), submit = picker.querySelector('[type="submit"]'), status = picker.querySelector('#reviewSelectionStatus');
    function selection() { return [...picker.querySelectorAll('input:checked')].map(input => records[Number(input.value)]); }
    function check() {
      const selected = selection();
      const bytes = new TextEncoder().encode(selected.map(plainOriginal).join('')).length;
      const tooLarge = bytes > 24000;
      submit.disabled = !selected.length || selected.length > 8 || tooLarge || !picker.querySelector('textarea').value.trim();
      status.textContent = selected.length > 8 ? tr('record.chooseUpTo') : tooLarge ? tr('record.originalsLong') : tr(selected.length === 1 ? 'record.selectedOne' : 'record.selectedMany', { count: String(selected.length) });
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
    const ids = getActivityRecords().map(identifier);
    const nextScope = ids.join(',');
    if (refreshing && nextScope === scope) return;
    scope = nextScope;
    const current = ++generation;
    if (!ids.length) { activity.clear(); unavailable = false; refreshing = false; update(); return; }
    refreshing = true;
    try {
      const entries = new Map();
      for (let start = 0; start < ids.length; start += 50) {
        const result = await request('/record-activity?ids=' + encodeURIComponent(ids.slice(start, start + 50).join(',')));
        if (!isCurrent() || disposed || current !== generation) return;
        for (const entry of result.activity || []) entries.set(entry.run.id, entry);
      }
      const queried = new Set(ids), loaded = new Set((getState().records || []).map(identifier));
      for (const [id, entry] of activity) if (entry.sources.some(source => queried.has(source.record_id)) || !entry.sources.some(source => loaded.has(source.record_id))) activity.delete(id);
      for (const [id, entry] of entries) activity.set(id, entry);
      unavailable = false; update();
    } catch { if (isCurrent() && !disposed && current === generation) { unavailable = true; update(); } }
    finally { if (current === generation) refreshing = false; }
  }
  update();
  return { update, refresh, track, read, dispose() { disposed = true; generation++; controller.abort(); citations.dispose();readerCitations.dispose();readerEntry=null; for (const modal of [reader, picker]) { if (modal.open) modal.close(); modal.replaceChildren(); modal.remove(); } activity.clear(); opened.clear(); review.remove(); recovery.remove(); } };
}
