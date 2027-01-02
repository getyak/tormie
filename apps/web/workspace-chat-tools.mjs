import { translator, activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);
import { webArguments } from './saved-permissions.mjs';
import { icon } from './desktop-icons.mjs';
import { agentNoteCard, mountNoteReview, validNote } from './agent-note-card.mjs';
import { collectInspectedSources } from './insight-sources.mjs';

// Only an explicit, standalone user command may interrupt a live reply.
// Route it before dispatch so it never waits behind the work it cancels.
export function isStopReplyCommand(text) {
  return /^(?:\/?(?:stop|cancel)|(?:please\s+)?(?:stop|cancel)(?:\s+(?:now|the (?:current )?(?:task|reply|run)))?|(?:请|麻烦)?(?:先)?(?:停止|停下|停一下|停下来|取消)(?:当前)?(?:任务|回复|生成|执行|运行)?)[。.!！]*$/iu.test(text.trim());
}

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const imageRead=item=>item.connection_id==='tormie-images'&&item.tool==='tormie_read_images';
const noteReview=item=>item.tool==='tormie_create_note'&&item.connection_id==='tormie-note-review';
const editableReview=item=>item.tool==='gmail_send_message'||noteReview(item);
export function emailReview(value) {
 if(value?.type!=='email'||typeof value.from!=='string'||!value.from||typeof value.subject!=='string'||typeof value.body!=='string'||!Array.isArray(value.to)||!value.to.length||!Array.isArray(value.attachments)||value.attachments.length)return null;
 if(['to','cc','bcc'].some(key=>(!Array.isArray(value[key])||value[key].some(item=>typeof item!=='string'))))return null;
 const row=(label,text)=>`<dt>${esc(label)}</dt><dd>${esc(text)}</dd>`;
 return `<section class="email-send-review" aria-label="${say('chattool.exactEmail')}"><dl>${row(say('chattool.from'),value.from)}${row(say('chattool.to'),value.to.join(', '))}${value.cc?.length?row(say('chattool.cc'),value.cc.join(', ')):''}${value.bcc?.length?row(say('chattool.bcc'),value.bcc.join(', ')):''}${row(say('chattool.subject'),value.subject)}${value.thread_id?row(say('chattool.replyThread'),value.thread_id):''}${value.in_reply_to?row(say('chattool.inReplyTo'),value.in_reply_to):''}${value.references?row(say('wr.references'),value.references):''}</dl><pre class="email-send-body" data-email-body>${esc(value.body)}</pre><p class="dialog-note">${say('chattool.noAttachments')}</p></section>`;
}
function resultSources(value) {
 const containers=[value,value?.structuredContent].filter(value=>value&&typeof value==='object');
 const candidates=containers.flatMap(item=>[...(Array.isArray(item.sources)?item.sources:[]),...(Array.isArray(item.references)?item.references:[]),...(Array.isArray(item.evidence)?item.evidence:[])]);
 const sources=candidates.map(item=>item?.ref||item).filter(ref=>UUID.test(ref?.record_id||'')&&Number.isSafeInteger(ref.version)&&ref.version>0).map(ref=>({record_id:ref.record_id,version:ref.version,quote:typeof ref.quote==='string'?ref.quote:'',...(typeof ref.source_hash==='string'?{source_hash:ref.source_hash}:{}),...(typeof ref.coordinate==='string'?{coordinate:ref.coordinate}:{})}));
 return [...new Map(sources.map(ref=>[ref.record_id+':'+ref.version+':'+ref.quote,ref])).values()];
}

const noteTools = {
  tormie_notes_search: ['chat.toolSearchNotes', 'chat.toolSearchedNotes', 'search', 'chat.toolSearchingNotes'],
  tormie_notes_read: ['chat.toolReadNotes', 'chat.toolReadNotesDone', 'book', 'chat.toolReadingNotes'],
  tormie_notes_list: ['chat.toolBrowseNotes', 'chat.toolBrowsedNotes', 'records', 'chat.toolBrowsingNotes'],
  tormie_notes_on_date: ['chat.toolNotesByDate', 'chat.toolLookedUpNotesByDate', 'search', 'chat.toolLookingUpNotesByDate'],
  tormie_notes_words: ['chat.toolWordMentions', 'chat.toolCountedWordMentions', 'hash', 'chat.toolCountingWordMentions'],
  tormie_notes_word_cards: ['chat.toolNotesByWord', 'chat.toolFoundNotesByWord', 'search', 'chat.toolFindingNotesByWord'],
  tormie_notes_word_links: ['chat.toolSharedWords', 'chat.toolCheckedSharedWords', 'link', 'chat.toolCheckingSharedWords'],
  tormie_notes_stats: ['chat.toolCountNotes', 'chat.toolCountedNotes', 'hash', 'chat.toolCountingNotes'],
  tormie_notes_related: ['chat.toolRelatedNotes', 'chat.toolLookedUpRelatedNotes', 'link', 'chat.toolFindingRelatedNotes'],
  tormie_context_build: ['chat.toolGatherContext', 'chat.toolGatheredContext', 'book', 'chat.toolGatheringContext']
};

// Construct a new receipt only from diagnostic fields. Tool payloads, service
// names and even free-form error messages can contain private note text.
export function chatDiagnosticLog(run, selectedToolID) {
  const id = value => typeof value === 'string' && UUID.test(value) ? value : undefined;
  const code = value => typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value) ? value : undefined;
  const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined;
  const sort = value => ['captured_asc', 'captured_desc', 'relevance'].includes(value) ? value : undefined;
  const pages = new Map();
  const steps = (run.tool_requests || []).map((item, index) => {
    const notes = item.connection_id === 'tormie_cards' && Object.hasOwn(noteTools, item.tool);
    const step = {
      step: index + 1, tool_request_id: id(item.id), tool: notes ? item.tool : undefined,
      status: code(item.status), error_code: notes ? code(item.result?.error?.code) : undefined
    };
    if (notes && item.tool === 'tormie_notes_search' && !item.evidence_withheld) {
      const args = item.arguments || {}, result = item.result || {};
      if (args.cursor) step.continues_step = pages.get(args.cursor);
      step.requested_sort = sort(args.sort) ?? 'omitted';
      step.effective_sort = sort(result.query_info?.sort);
      const matched = result.coverage?.matched_revisions;
      if (Number.isSafeInteger(matched) && matched >= 0) step.matched = matched;
      if (Array.isArray(result.items)) {
        step.returned = result.items.length;
        step.has_next_page = Boolean(result.next_cursor);
      }
      if (result.next_cursor) pages.set(result.next_cursor, step.step);
    }
    return step;
  });
  return JSON.stringify({
    run_id: id(run.id), status: code(run.status), error_code: code(run.error?.code),
    created_at: time(run.created_at), updated_at: time(run.updated_at),
    selected_tool_request_id: id(selectedToolID), steps
  }, null, 2);
}

function externalAction(tool) {
  const name = String(tool || 'tool').replace(/[_-]+/g, ' ');
  const suffix = name.match(/^(.+) (add|create|search|update|list|read|get|delete|send)$/i);
  if (!suffix) return name;
  const [, subject, verb] = suffix;
  const action = verb.toLowerCase();
  return (action === 'add' ? 'add to' : action === 'get' ? 'read' : action) + ' ' + subject;
}
// Known external tools read as user actions in the trace summary. The raw
// service and tool name stay one disclosure lower for diagnosis.
function externalKind(tool) {
  const name = String(tool || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (/(?:^|_)(?:get_self|whoami|get_me|account|profile)(?:$|_)/.test(name)) return ['chat.toolCheckAccount', 'chat.toolCheckedAccount', 'chat.toolCheckingAccount'];
  if (/(?:^|_)search(?:$|_)/.test(name)) return ['chat.toolSearchService', 'chat.toolSearchedService', 'chat.toolSearchingService'];
  if (/(?:^|_)list(?:$|_)/.test(name)) return ['chat.toolListService', 'chat.toolListedService', 'chat.toolListingService'];
  if (/(?:^|_)(?:read|fetch|retrieve|get)(?:$|_)/.test(name)) return ['chat.toolReadService', 'chat.toolReadServiceDone', 'chat.toolReadingService'];
  if (/(?:^|_)(?:create|add)(?:$|_)/.test(name)) return ['chat.toolCreateService', 'chat.toolCreatedService', 'chat.toolCreatingService'];
  if (/(?:^|_)(?:update|edit)(?:$|_)/.test(name)) return ['chat.toolUpdateService', 'chat.toolUpdatedService', 'chat.toolUpdatingService'];
  if (/(?:^|_)(?:delete|remove)(?:$|_)/.test(name)) return ['chat.toolDeleteService', 'chat.toolDeletedService', 'chat.toolDeletingService'];
  return null;
}

function describeTool(item, t = translator('en')) {
  const result = item.result?.structuredContent?.data ?? item.result?.structuredContent ?? item.result;
  const failed = item.status === 'failed' || (item.status === 'complete' && Boolean(item.error || item.result?.isError || result?.error));
  const complete = item.status === 'complete' && !failed;
  const active = ['waiting_for_agent', 'approved', 'running', 'dispatching'].includes(item.status);
  const pending = ['pending', 'awaiting_approval'].includes(item.status);
  const notes = item.connection_id === 'tormie_cards' && Object.hasOwn(noteTools, item.tool);
  const pageMismatch = failed && notes && item.tool === 'tormie_notes_search' && result?.error?.code === 'invalid_card_cursor';
  const localize = values => values.map((value, index) => index === 2 ? value : t(value));
  const externalKeys = notes || imageRead(item) || item.tool === 'gmail_send_message' ? null : externalKind(item.tool);
  const serviceName = item.service || t('chat.serviceGeneric');
  const [action, past, symbol, present] = imageRead(item)
    ? localize(['chat.toolInspectImages', 'chat.toolInspectedImages', 'image', 'chat.toolInspectingImages'])
    : item.connection_id==='tormie-note-edits' && item.tool==='tormie_edit_note'
      ? [t('notes.review'),t('notes.drafted'),'edit']
    : notes ? localize(noteTools[item.tool])
    : item.tool === 'gmail_send_message' ? localize(['chat.toolReviewEmail', 'chat.toolSentEmail', 'file', 'chat.toolSendingEmail'])
    : externalKeys ? [t(externalKeys[0], {service:serviceName}), t(externalKeys[1], {service:serviceName}), null, t(externalKeys[2], {service:serviceName})]
    : [externalAction(item.tool), null, complete ? 'check' : 'link'];
  const actionTitle = /^[a-z]/.test(action) ? action.charAt(0).toUpperCase() + action.slice(1) : action;
  const title = complete && !past && item.service ? t('chat.usedService', { service: item.service })
    : item.status === 'waiting_for_agent' ? t('chat.waitingForAgent')
    : item.waiting_for_mac ? t('chat.waitingForMac')
    : item.status === 'approved' ? t('chat.waitingForService', { service: item.service || t('chat.serviceGeneric') })
    : active ? (present || actionTitle) + '…'
    : pageMismatch ? t('chat.nextPageFailed')
    : failed && notes ? t('chat.toolFailedAction', { action }) : complete && past ? past : actionTitle;
  const state = pending ? 'approval' : failed ? 'error' : complete ? 'complete' : active ? 'active' : item.status;
  const matches = item.connection_id === 'tormie_cards' && ['tormie_notes_search','tormie_notes_list'].includes(item.tool) && Array.isArray(result?.items)
    ? result.items.length : null;
  const labels = { approval: item.service, error: notes ? '' : t('chat.toolFailed'), complete: '',
    active: present || item.status === 'approved' ? '' : item.service,
    cancelled: t('chat.toolCancelled'), denied: t('chat.toolDeclined'), uncertain: t('chat.toolUncertain') };
  const partialResults = result?.next_cursor || result?.truncated || result?.coverage?.exhaustive === false;
  const caption = complete && matches !== null
    ? partialResults || item.tool==='tormie_notes_list' ? t('chat.returnedCount', { n: matches }) : matches === 1 ? t('chat.oneMatch') : t('chat.matchCount', { n: matches })
    : labels[state] ?? t('chat.statusUnavailable');
  const query = notes && item.tool === 'tormie_notes_search' ? item.arguments?.query
    : complete && !past && item.service ? actionTitle : null;
  return { title, caption, state, notes, pageMismatch, hint: typeof query === 'string' ? query : '',
    symbol: failed || state === 'uncertain' ? 'warning' : symbol };
}

// Group neighbours within one reply. A review, receipt or unresolved outcome
// always breaks the group and keeps its own controls in chronological order.
function activityGroups(items, t = translator('en')) {
  const groups = [];
  for (const item of items) {
    const step = describeTool(item, t);
    const compact = !editableReview(item) && ['active', 'complete'].includes(step.state);
    if (!compact || !groups.at(-1)?.compact) groups.push({ compact, steps: [] });
    groups.at(-1).steps.push({ item, step });
  }
  return groups;
}

function groupSummary(steps, run, t) {
  if(run.card_reflection && t && steps.every(({step})=>['complete','active'].includes(step.state))){
    const live=run.status==='running' && !run.partial_text && !run.progressPaused;
    for(const {item,step} of steps){
      const library=item.connection_id==='tormie-library' && item.tool==='tormie_library_recall';
      const key=library?'library':step.notes && ({tormie_notes_related:'related',tormie_notes_read:'read'})[item.tool];
      if(!key || item.evidence_withheld || step.state!=='complete')continue;
      const results=library?item.result?.evidence:key==='read'?collectInspectedSources([], [item]):item.result?.items;
      if(!Array.isArray(results))continue;
      const refs=library?results.map(row=>row.source):key==='read'?results:
        results.map(row=>({...row.ref,quote:row.preview}));
      step.sources=collectInspectedSources(refs);
      step.title=t('reflection.'+key);
      step.caption=String(new Set(step.sources.map(ref=>ref.record_id)).size);
      step.hint=key==='related' ? [...new Set(results.flatMap(row=>row.matched_terms||[]))].join(' · ') : '';
    }
    return {state:live?'active':'complete',title:t(live?'reflection.working':'reflection.trace'),symbol:'insight',
      caption:String(steps.length),reflection:true};
  }
  const progress=run.research_progress;
  if(progress && t && steps.every(({step})=>['complete','active'].includes(step.state))){
    const active=run.status==='running'&&!run.partial_text&&!run.progressPaused;
    const checking=progress.inspected>0||steps.at(-1).item.tool==='tormie_notes_read';
    const unfinished=progress.failed>0||['failed','cancelled','interrupted'].includes(run.status);
    const title=active?(checking?'notes.verifying':'notes.finding'):unfinished?'notes.unfinished':'notes.trace';
    const caption=[!active&&progress.searches?t('notes.searches',{n:progress.searches}):'',
      active&&progress.candidates?t('notes.found',{n:progress.candidates}):'',
      progress.inspected?t('notes.read',{n:progress.inspected}):''].filter(Boolean).join(' · ');
    return {state:active?'active':'complete',title:t(title),caption,symbol:checking?'book':'search',research:true};
  }
  // Keep the same line while the model reads the results, before the first words.
  const reviewing = run.status === 'running' && !run.partial_text &&
    steps.at(-1).item === run.tool_requests.at(-1) && steps.every(({ step }) => step.state === 'complete');
  if (reviewing) return { state: 'active', title: (t||translator('en'))('chat.reviewingResults'), symbol: 'book',
    caption: steps.length > 1 ? (t||translator('en'))('chat.stepCount',{n:steps.length}) : '' };
  if (steps.length === 1) return steps[0].step;
  const active = steps.findLast(({ step }) => step.state === 'active');
  const notes = steps.every(({ step }) => step.notes);
  const service = steps.every(({ item }) => item.service === steps[0].item.service) && steps[0].item.service;
  const searchedAndRead = notes && steps.some(({item}) => item.tool === 'tormie_notes_search') &&
    steps.some(({item}) => item.tool === 'tormie_notes_read');
  const fallback = t || translator('en');
  const title = active?.step.title || (searchedAndRead ? fallback('chat.searchedNotes') : notes ? fallback('chat.checkedNotes') : service || fallback('chat.activity'));
  const symbol = active?.step.symbol || (notes ? 'book' : 'check');
  return { title, symbol, state: active ? 'active' : 'complete', caption: fallback('chat.stepCount',{n:steps.length}) };
}

function traceHeading({ symbol, title, caption, hint }) {
  return '<span class="chat-trace-icon">' + icon(symbol, 15) +
    '</span><span class="chat-trace-title">' + esc(title) + '</span>' +
    (hint ? '<bdi class="chat-trace-hint">' + esc(hint) + '</bdi>' : '') +
    (caption ? '<span class="chat-trace-status">' + esc(caption) + '</span>' : '') +
    '<span class="chat-trace-chevron">' + icon('right', 13) + '</span>';
}

function reviewArguments(args, pending) {
  const fields = Object.entries(args || {});
  // Only replace JSON if the entire payload fits in a lossless preview.
  const simple = args && !Array.isArray(args) && fields.length > 0 && fields.length <= 4 &&
    fields.every(([key, value]) => /^[a-zA-Z][\w-]*$/.test(key) &&
      (typeof value === 'boolean' || typeof value === 'number' ||
        (typeof value === 'string' && value.length && value.trim() === value && !/[\r\n]/.test(value)))) &&
    JSON.stringify(args).length <= 240;
  if (!simple) return '';
  const label = pending ? '' : '<span class="chat-detail-label">'+say('chattool.request')+'</span>';
  return '<summary class="chat-argument-preview" title="'+say('chattool.exactArguments')+'">' + label + fields.map(([key,value]) =>
    '<span><span class="chat-field-name">' + esc(key.replace(/_/g,' ')) + '</span> <bdi>' + esc(value) + '</bdi></span>'
  ).join('') + '<span class="chat-trace-chevron">' + icon('right', 13) + '</span></summary>';
}

function trustedWeb(item) {
  return item.connection_id === 'tormie-web' && item.service === 'DeepSeek web' && webArguments(item);
}
function webScope(item) {
  if (!item.permission_choices?.includes('tool_task') || !item.permission_choices.includes('tool_always')) return false;
  const review = trustedWeb(item);
  if (!review) return false;
  if (review.search) return item.permission_target === 'search';
  try { return new URL(review.values[0]).origin === item.permission_target; }
  catch { return false; }
}
function webApproval(item, review, t, actions, error, raw, agent) {
  const {values,search}=review;
  const repeat=actions && item.permission_choices?.some(scope=>scope==='task'||scope==='always');
  const scope=webScope(item)
    ? t(search?'approval.searchScope':'approval.siteScope',{agent:agent||'Tormie',site:item.permission_target})
    : t(search?'approval.sameSearch':'approval.samePage');
  return `<header class="chat-trace-heading web-approval" data-state="approval" aria-label="${t('chat.approvalNeeded')}">
    <span class="chat-trace-icon">${icon('shield',17)}</span>
    <strong>${t(search?'approval.search':'approval.fetch')}</strong>
  </header><div class="chat-trace-body web-review">
    <ul>${values.map(value=>`<li>${icon(search?'search':'link',14)}<bdi>${esc(value)}</bdi></li>`).join('')}</ul>
    <div class="web-review-meta">
      ${repeat?`<span>${esc(scope)}</span>`:''}
      <details class="chat-tool-arguments">
        <summary>${t('approval.details')}${icon('right',12)}</summary>
        <p>${esc(item.service)} · ${esc(item.tool)}</p>
        <pre tabindex="0">${esc(raw)}</pre>
      </details>
    </div>
    ${actions}${error}
  </div>`;
}

function toolTrace(item, { pending, argumentsMarkup, actions, sources, error, step }) {
  const { state, title, caption } = step;
  if (pending) return '<header class="chat-trace-heading" data-state="approval" aria-label="'+say('chat.approvalNeeded')+'">' +
    '<span class="chat-trace-icon">' + icon('shield', 16) + '</span><strong>' + esc(title) + '</strong>' +
    '<span class="chat-trace-service">' + esc(caption) + '</span></header>' +
    '<div class="chat-trace-body">' + argumentsMarkup + actions + error + '</div>';

  const text = item.result?.structuredContent?.summary ?? item.result?.summary ?? item.result?.content?.[0]?.text ?? item.result?.text;
  const concise = state === 'complete' && typeof text === 'string' && text.trim() && text.length <= 180 && !/^(?:\{|\[)/.test(text.trim());
  const outcome = concise ? '<span class="chat-detail-label">'+say('wr.resultLabel')+'</span><span class="chat-trace-result">' +
    esc(text) + '</span><span class="chat-trace-chevron">' + icon('right', 13) + '</span>' : say('chattool.rawResult');
  const rawResult = item.result === undefined ? '' : '<details class="chat-tool-result"><summary>' + outcome + '</summary><pre tabindex="0">' +
    esc(JSON.stringify(item.result, null, 2)) + '</pre></details>';
  return '<details class="chat-trace-disclosure" data-state="' + esc(state) + '"><summary class="chat-trace-heading">' +
    traceHeading(step) + '</summary><div class="chat-trace-body">' + error + sources +
    '<p class="chat-trace-service">' + esc(item.service) + ' · ' + esc(item.tool) + '</p>' +
    '<div class="chat-trace-inspect">' + argumentsMarkup + rawResult + '</div></div></details>' +
    (state === 'uncertain' ? '<p class="chat-outcome-warning"><button type="button" class="text-button" data-retry-uncertain>'+esc(say('chat.retryTool'))+'</button></p>' : '');
}

// External events are separate from messages and record sources. No secrets or
// draft data are added to a decision; the service retains the frozen arguments.
export function createChatTools({ root, translate, request, isCurrent, onRun = () => {}, onRetryUncertain, getDecisionKey, getRetainedNote, getRetainedScope, onOriginal, onChange, diagnosticActions, compactNoteReads = false, inlineActivity = false, readOnly = false }) {
  const t = translate || translator('en');
  const noteActivity = root.ownerDocument.createElement('details');
  noteActivity.className = 'chat-note-activity';
  const noteSummary = root.ownerDocument.createElement('summary');
  noteSummary.textContent = t('chat.work');
  noteActivity.append(noteSummary);
  const runs = new Map(), sections = new Map(), keys = new Map(), busy = new Set(), errors = new Map(), decisions = new Map();
  const reviews = new Map(), submittedNotes = new Map(), confirmedNotes = new Map();
  let disposed = false;
  const labels = { waiting_for_agent:t('ios.toolStatusDelegated'), pending: t('ios.toolStatusPermission'), awaiting_approval: t('ios.toolStatusPermission'), dispatching: t('ios.toolStatusRunning'), approved: t('ios.toolStatusAllowed'), running: t('ios.toolStatusRunning'), complete: t('ios.toolStatusExternal'), cancelled: t('ios.toolStatusCancelled'), denied: t('ios.toolStatusDeclined'), failed: t('ios.toolStatusFailed'), uncertain: t('ios.toolStatusUncertain') };
  const scopes=new Map();
  // Each button commits one explicit scope, never a previously selected default.
  function allowButton(run, item, id, scope, valid = true) {
    const note = noteReview(item), mail = item.tool === 'gmail_send_message';
    if (scope !== 'once' && (mail || !item.permission_choices?.includes(scope))) return '';
    const retained = scopes.get(id) || getRetainedScope?.(run, item);
    const disabled = busy.has(id) || !valid || (retained && scope !== retained);
    const once = scope === 'once';
    const label = once ? note ? t('capture.saveNote') : mail ? say('chattool.sendEmail') : t('approval.once')
      : scope.endsWith('task') ? t('approval.task') : t('approval.always');
    const hint = once || scope.startsWith('tool_') ? '' : note ? say('chattool.saveNoteAllow')
      : t(scope === 'task' ? 'approval.taskHint' : 'approval.alwaysHint');
    return `<button type="button" data-decision="allow" data-scope="${scope}" class="${once ? 'solid-button' : 'quiet-button'}"
      ${note && once ? 'data-note-save' : ''} ${hint ? `title="${hint}" aria-description="${hint}"` : ''}
      ${disabled ? 'disabled' : ''} ${retained && retained !== scope ? 'data-locked' : ''}>${label}</button>`;
  }
  function reviewActions(run, item, id, { preview, valid = true, locked = false } = {}) {
    const note = noteReview(item), mail = item.tool === 'gmail_send_message';
    const help = mail ? '<p>'+say('chattool.sendEmailOnce')+'</p>'
      : inlineActivity || note || trustedWeb(item) ? '' : `<p>${esc(say('chattool.allowRun',{agent:run.agent_name||say('chattool.thisAgent'),service:item.service}))}</p>`;
    if (note) return `<div class="chat-tool-actions">
      ${allowButton(run,item,id,'always',valid)}
      <button type="button" class="quiet-button" data-decision="decline" data-note-cancel
        ${busy.has(id) || locked ? 'disabled' : ''}>${t('auth.cancel')}</button>
      ${allowButton(run,item,id,'once',valid)}</div>`;
    const wide = webScope(item);
    return `${help}<div class="chat-tool-actions">
      ${mail && !preview ? '' : allowButton(run,item,id,'once',valid)}
      ${allowButton(run,item,id,wide?'tool_task':'task',valid)}
      ${allowButton(run,item,id,wide?'tool_always':'always',valid)}
      <button type="button" class="quiet-button" data-decision="decline"
        ${busy.has(id) ? 'disabled' : ''}>${mail ? say('chattool.cancelSend') : t('approval.decline')}</button></div>`;
  }
  function bindDecisions(card, id) {
    for (const button of card.querySelectorAll('[data-decision]')) {
      button.onclick = () => decide(id, button.dataset.decision === 'allow', button.dataset.scope);
    }
  }
  async function decide(id, approved, scope = 'once') {
    if (readOnly || disposed || busy.has(id) || !isCurrent()) return;
    const run = [...runs.values()].find(run => run.tool_requests?.some(item => run.id + ':' + item.id === id));
    const item = run?.tool_requests?.find(item => run.id + ':' + item.id === id);
    if (!item || !['pending','awaiting_approval'].includes(item.status)) return;
    const mail=item.tool==='gmail_send_message',preview=mail&&/^[a-f0-9]{64}$/.test(item.review_digest)?emailReview(item.review):null;
    if (approved && mail && !preview) return;
    const note=noteReview(item);
    let confirmation;
    if(approved&&note){
      const text=submittedNotes.get(id)??getRetainedNote?.(run,item)??reviews.get(id)?.read();
      if(!validNote(text))return;
      confirmation={type:'note_create',text};
    }else if(approved&&mail&&preview)confirmation={type:'email_send',review_digest:item.review_digest};
    const retained = scopes.get(id) || getRetainedScope?.(run,item);
    if (approved && retained && scope !== retained) return;
    if (approved && scope !== 'once' && (mail || !(webScope(item) ? ['tool_task','tool_always'] : ['task','always']).includes(scope) || !item.permission_choices?.includes(scope))) return;
    if (approved && note) submittedNotes.set(id, confirmation.text);
    if (approved) scopes.set(id,scope);
    const permission=approved && scope!=='once' ? scope : undefined;
    decisions.set(id,approved);
    const identity=id+':'+approved;
    busy.add(id); errors.delete(id); render();
    try {
      if(getDecisionKey)keys.set(identity,await getDecisionKey(run,item,approved,note?confirmation:undefined,permission));else if(!keys.has(identity))keys.set(identity,crypto.randomUUID());
      if(disposed||!isCurrent())return;
      const result=await request('/runs/'+encodeURIComponent(run.id)+'/tools/'+encodeURIComponent(item.id)+'/decision',{method:'POST',body:{approved,...(permission?{permission}:{}),...(confirmation?{confirmation}:{})},idempotencyKey:keys.get(identity)});
      if(!disposed&&isCurrent()) {
        if(result.run?.id!==run.id)throw new Error(say('chattool.differentRun'));
        if (approved && note && result.run.tool_requests?.some(entry => entry.id === item.id && entry.status === 'complete')) {
          confirmedNotes.set(id, confirmation.text);
        }
        accept(result.run);
        await onRun(result.run);
      }
    } catch(error) {
      if(!disposed&&isCurrent())errors.set(id,error.message+' Refresh to check the current decision. Retrying reuses this decision.');
    } finally { busy.delete(id);render(); }
  }
  function render(authoritative = false) {
    if (disposed || !isCurrent()) return;
    if(onChange)onChange([...runs.values()].map(run=>({...run,tool_requests:(run.tool_requests||[]).filter(item=>!editableReview(item))})),{busy,errors,decisions},authoritative);
    const ids = new Set(), usedSections = new Set();
    const sectionFor = run => {
      usedSections.add(run.id);
      let section = sections.get(run.id);
      if (!section) {
        section = root.ownerDocument.createElement('div');
        section.className = 'conversation-turn-tools';
        section.dataset.toolRun = run.id;
        sections.set(run.id, section);
      }
      return section;
    };
    const parents = [...sections.values(), root, noteActivity];
    const cards = new Map(parents.flatMap(parent => [...parent.querySelectorAll('[data-chat-tool]')]).map(node => [node.dataset.chatTool, node]));
    let changed = false;
    let hasNoteActivity = false;
    // Reconcile in place so open details, focus and edited drafts survive polling.
    const positions = new Map();
    function place(parent, child) {
      const index = positions.get(parent) || 0;
      if (parent.children[index] !== child) {
        parent.insertBefore(child, parent.children[index] || null);
        changed = true;
      }
      positions.set(parent, index + 1);
    }
    function* stepsFor(run) {
      const items = (run.tool_requests || []).filter(item => !onChange || editableReview(item));
      if (!inlineActivity || !items.length) {
        for (const item of items) yield { item };
        return;
      }
      const section = sectionFor(run);
      const groups = new Map([...section.querySelectorAll('[data-tool-group]')].map(node => [node.dataset.toolGroup, node]));
      for (const { steps } of activityGroups(items, t)) {
        const summary = groupSummary(steps, run, t);
        if (steps.length === 1 && !summary.research && !summary.reflection) {
          yield { item: steps[0].item, step: summary, container: section };
          continue;
        }
        const key = steps[0].item.id;
        let container = groups.get(key);
        if (!container) {
          container = root.ownerDocument.createElement('details');
          container.className = 'chat-tool-group chat-trace-disclosure';
          container.dataset.toolGroup = key;
          const heading = root.ownerDocument.createElement('summary');
          heading.className = 'chat-trace-heading';
          container.append(heading);
          container.open = (summary.reflection && summary.state==='active') || steps.some(({ item }) => cards.get(run.id + ':' + item.id)?.querySelector('.chat-trace-disclosure[open]'));
        }
        groups.delete(key);
        container.toggleAttribute('data-note-research',!!summary.research);
        container.toggleAttribute('data-reflection',!!summary.reflection);
        if(summary.reflection && container.dataset.state==='active' && summary.state==='complete' && !container.querySelector('details[open]'))container.open=false;
        const heading = traceHeading(summary);
        if (container._heading !== heading) {
          container.firstElementChild.innerHTML = heading;
          container._heading = heading;
          changed = true;
        }
        if (container.dataset.state !== summary.state) container.dataset.state = summary.state;
        place(section, container);
        positions.set(container, 1); // summary
        for (const step of steps) yield { ...step, container };
      }
      for (const group of groups.values()) group.remove();
    }
    for (const run of runs.values()) for (const { item, step, container } of stepsFor(run)) {
      const id = run.id + ':' + item.id; ids.add(id);const sources=step?.sources??resultSources(item.result);
      const mail=item.tool==='gmail_send_message',preview=mail&&/^[a-f0-9]{64}$/.test(item.review_digest)?emailReview(item.review):null,pending=['pending','awaiting_approval'].includes(item.status);
      const web = pending && trustedWeb(item);
      const useTrace = inlineActivity || imageRead(item) || !!web;
      if (step && trustedWeb(item)) {
        if (step.state === 'denied' && item.permission === 'never') step.caption = t('approval.blocked');
        if (step.state === 'complete' && item.permission === 'tool_always') step.caption = t('approval.saved');
        if (step.state === 'complete' && item.permission === 'tool_task') step.caption = t('approval.forTask');
      }
      const quietRead = !useTrace && compactNoteReads && item.connection_id === 'tormie_cards' && item.status === 'complete' &&
        ['tormie_notes_search', 'tormie_notes_read'].includes(item.tool) && item.result !== undefined &&
        !item.error && !item.result?.error && !item.result?.isError && !errors.has(id);
      // Every run that shows a card owns one row. The host places that row in its
      // own turn; a row no host placed stays in the activity container.
      const parent = container || (quietRead ? noteActivity : sectionFor(run));
      if (quietRead) hasNoteActivity = true;
      let card = cards.get(id);
      if (!card) { card = root.ownerDocument.createElement(noteReview(item) ? 'div' : 'article'); card.className = useTrace ? 'chat-tool-trace' : 'chat-tool-event'; card.dataset.chatTool = id; }
      const resultOpen = card.parentElement === parent ? card.querySelector('.chat-tool-result')?.open : undefined;
      if (container) place(parent, card);
      else if (card.parentElement !== parent) parent.append(card);
      if(noteReview(item)){
        const retained=submittedNotes.get(id)??getRetainedNote?.(run,item),locked=retained!==undefined;
        const value=retained??(typeof item.arguments?.text === 'string' ? item.arguments.text : '');
        const status=item.status==='complete'?t('ios.guideSaved'):item.status==='denied'?t('ios.noteCancelled'):labels[item.status];
        const decisions = pending && !readOnly ? reviewActions(run,item,id,{valid:validNote(value),locked}) : '';
        const openButton = item.status==='complete' && onOriginal && sources.length
          ? '<button type="button" class="quiet-button" data-open-saved-note>'+t('ios.noteOpen')+'</button>' : '';
        // The original proposal may differ from the committed text. Historical
        // receipts without a confirmed local decision link to the exact version.
        const saved = item.status === 'complete' && !item.evidence_withheld && sources.length && confirmedNotes.get(id);
        const signature = JSON.stringify([status, decisions, locked, errors.get(id), sources, saved, pending && value]);
        if (card._markup === signature) continue;
        changed = true;
        const previous = reviews.get(id);
        const draft = retained ?? previous?.read() ?? value;
        previous?.dispose();
        reviews.delete(id);
        card._markup = signature;
        if (decisions) {
          reviews.set(id, mountNoteReview(card, {value: draft, locked: locked || busy.has(id), decisions, isCurrent}));
          bindDecisions(card,id);
        } else if (saved) {
          card.replaceChildren(agentNoteCard(saved, status, {symbol:'check', actions:openButton}));
        } else {
          card.innerHTML = `<p class="chat-tool-state" role="status">${esc(status||t('chat.statusUnavailable'))}</p>` + openButton;
        }
        if (errors.has(id)) {
          const alert = root.ownerDocument.createElement('p');
          alert.className = 'inline-error';
          alert.role = 'alert';
          alert.textContent = errors.get(id);
          const actions = card.querySelector('.chat-tool-actions');
          if (actions) actions.before(alert);
          else card.append(alert);
        }
        const open=card.querySelector('[data-open-saved-note]');if(open)open.onclick=async()=>{
          if(disposed||!isCurrent())return;
          try{await onOriginal(structuredClone(sources[0]));}catch(error){if(!disposed&&isCurrent()){errors.set(id,error.message||say('chattool.savedNoteFailed'));render();}}
        };
        continue;
      }
      const raw = mail ? '' : JSON.stringify(item.arguments, null, 2);
      const fields = !web && useTrace && !mail && !step?.sources ? reviewArguments(item.arguments, pending) : '';
      const argumentsMarkup = web ? '' : mail ? (preview || '<p class="inline-error">'+say('chattool.emailPreviewUnavailable')+'</p>')
        : `<details class="chat-tool-arguments" ${pending && !fields ? 'open' : ''}>
          ${fields || (useTrace ? '<summary>'+say('chattool.exactArguments')+'</summary>' : '<summary>'+say('ios.toolArguments')+'</summary>')}
          ${useTrace ? `<p class="chat-trace-service">${esc(item.service)} · ${esc(item.tool)}</p>` : ''}
          <pre${useTrace ? ' tabindex="0"' : ''}>${esc(raw)}</pre>
          </details>`;
      const resultMarkup = useTrace || item.result === undefined ? '' : `<details${quietRead ? '' : ' open'} class="chat-tool-result"><summary>${esc(say('ios.toolResultFrom',{service:item.service}))}</summary><pre>${esc(JSON.stringify(item.result, null, 2))}</pre></details>`;
      const actions = pending && !readOnly ? reviewActions(run,item,id,{preview}) : '';
      const sourceMarkup = onOriginal&&sources.length?`<div class="chat-tool-sources" aria-label="${say('chattool.resultSources')}">${sources.map((source,index)=>{
        const excerpt=step?.sources && source.quote?.trim().replace(/\s+/g,' ');
        const label=excerpt ? esc([...excerpt].slice(0,70).join(''))+' · v'+source.version : say('chattool.inspectSourceVersion',{version:source.version});
        return `<button type="button" class="quiet-button" data-tool-source="${index}">${label}</button>`;
      }).join('')}</div>`:'';
      const failure = step?.pageMismatch ? t('chat.pageMismatch') : item.error;
      const errorText = typeof failure === 'string' ? failure : failure?.message || say('chattool.resultUnconfirmed');
      const error = (failure && item.status !== 'uncertain' ? `<p class="inline-error">${esc(errorText)}</p>` : '') +
        (errors.has(id) ? `<p class="inline-error" role="alert">${esc(errors.get(id))}</p>` : '');
      const markup = web ? webApproval(item,web,t,actions,error,raw,run.agent_name) : useTrace ? toolTrace(item, { pending, step: step || describeTool(item, t), argumentsMarkup, actions, sources: sourceMarkup, error }) :
        `<p class="chat-tool-eyebrow">${esc(say('chattool.connectedService'))} · ${esc(item.service)}</p><h3>${esc(mail?say('chattool.reviewEmail'):item.tool)}</h3><p class="chat-tool-state" role="status">${esc(item.waiting_for_mac?t('chat.waitingForMac'):labels[item.status] || t('chat.statusUnavailable'))}</p>${argumentsMarkup}${actions}${resultMarkup}${sourceMarkup}${error}`;
      if (card._markup === markup && card._reviewDigest === item.review_digest) continue;
      changed = true;
      card._reviewDigest = item.review_digest;
      // A changed payload needs its own disclosure default. In particular, a
      // previously folded preview must never hide a new, unrecognized field.
      const priorArgs = card.querySelector('.chat-tool-arguments');
      const opened = !pending && card.querySelector('[data-state="approval"]') ? false
        : pending && (priorArgs?.querySelector('pre')?.textContent !== raw ||
            Boolean(card.querySelector('.web-approval')) !== Boolean(web))
          ? undefined : priorArgs?.open;
      const traceOpen = card.querySelector('.chat-trace-disclosure')?.open;
      const summaryControls = ['.chat-trace-disclosure>summary','.chat-tool-arguments>summary','.chat-tool-result>summary'];
      const active = root.ownerDocument.activeElement;
      const focusedSummary = card.contains(active) && summaryControls.find(selector=>active.matches(selector));
      card.innerHTML = markup; card._markup = markup;
      const inspection = card.querySelector('.chat-trace-inspect');
      if (inspection && diagnosticActions && UUID.test(run.id) && UUID.test(item.id)) {
        inspection.after(diagnosticActions(run.id, item.id));
      }
      if (item.tool === 'tormie_notes_read' && !item.evidence_withheld && !item.error) {
        const disclosure = card.querySelector('.chat-trace-disclosure, .chat-tool-result');
        const showNotes = () => {
          if (!disclosure.open) return;
          disclosure.removeEventListener('toggle', showNotes);
          const target = disclosure.querySelector('.chat-trace-body') || disclosure;
          for (const ref of collectInspectedSources([], [item])) {
            if (!ref.quote?.trim()) continue;
            const layer = ref.coordinate === 'derived_transcript' ? say('view.transcript') : say('ios.placesNoteTitle');
            const label = layer + (ref.quote_truncated ? ' '+say('chattool.excerpt') : '') + ' · ' + say('record.versionLabel',{version:ref.version});
            target.insertBefore(agentNoteCard(ref.quote, label), target.querySelector(':scope > .chat-trace-inspect, :scope > pre'));
          }
        };
        disclosure?.addEventListener('toggle', showNotes);
      }
      if (traceOpen !== undefined && card.querySelector('.chat-trace-disclosure')) card.querySelector('.chat-trace-disclosure').open = traceOpen;
      if (opened !== undefined && card.querySelector('.chat-tool-arguments')) card.querySelector('.chat-tool-arguments').open = opened;
      if (resultOpen !== undefined && card.querySelector('.chat-tool-result')) card.querySelector('.chat-tool-result').open = resultOpen;
      if (focusedSummary) card.querySelector(focusedSummary)?.focus({preventScroll:true});
      bindDecisions(card,id);
      card.querySelectorAll('[data-tool-source]').forEach(button=>button.onclick=async()=>{if(disposed||!isCurrent())return;try{await onOriginal(structuredClone(sources[Number(button.dataset.toolSource)]));}catch(error){if(!disposed&&isCurrent()){errors.set(id,error.message||say('chattool.sourceFailed'));render();}}});
      card.querySelectorAll('[data-retry-uncertain]').forEach(button=>button.onclick=()=>{if(disposed||!isCurrent())return;onRetryUncertain?.(run,item);});
    }
    for (const [id, card] of cards) if (!ids.has(id)) {
      reviews.get(id)?.dispose();
      reviews.delete(id); submittedNotes.delete(id); confirmedNotes.delete(id);
      card.remove(); changed = true;
    }
    for (const [id, section] of sections) {
      if (!usedSections.has(id)) { section.remove(); sections.delete(id); }
      else if (!section.isConnected) root.append(section);
    }
    if (hasNoteActivity && noteActivity.parentElement !== root) root.append(noteActivity);
    if (!hasNoteActivity) { noteActivity.remove(); noteActivity.open = false; }
    if (ids.size && root.previousElementSibling?.querySelector('.companion-empty')) root.previousElementSibling.querySelector('.companion-empty').hidden = true;
    return changed;
  }
  function accept(run) {
    const prior=runs.get(run.id);const previous=new Map((prior?.tool_requests||[]).map(item=>[item.id,item]));
    const pending=item=>['pending','awaiting_approval'].includes(item.status);
    const value={...run,tool_requests:(run.tool_requests||[]).map(item=>{const old=previous.get(item.id);return old&&!pending(old)&&pending(item)?old:item;})};
    runs.set(run.id,value);
  }
  return {
    decide,
    update(run) { if (run?.id) { accept(run); return render(); } },
    refresh() { noteSummary.textContent = t('chat.work'); return render(); },
    replace(values) {const keep=new Set();for (const run of values || []) if (run.id){keep.add(run.id);accept(run);}for(const id of runs.keys())if(!keep.has(id))runs.delete(id);render(true);},
    activeHeading(id) {
      const section=sections.get(id);
      if(!inlineActivity || !section?.isConnected || section.querySelector('[data-state="approval"], [data-note-review]'))return null;
      return section.querySelector('[data-state="active"] > summary.chat-trace-heading');
    },
    progressLabel(id) {
      const section = sections.get(id);
      if (!inlineActivity || !section?.isConnected) return '';
      if (section.querySelector('[data-state="approval"], [data-note-review]')) return t('chat.approvalNeeded');
      return section.querySelector('[data-state="active"] > summary .chat-trace-title')?.textContent ||
        (runs.get(id)?.partial_text ? t('chat.phaseReplying') : '');
    },
    activity() { return [...sections].map(([id, row]) => ({ run: runs.get(id), row })); },
    dispose() {
      disposed = true;
      for (const review of reviews.values()) review.dispose();
      reviews.clear(); submittedNotes.clear(); confirmedNotes.clear();
      runs.clear(); keys.clear(); errors.clear(); decisions.clear(); scopes.clear();
      for (const section of sections.values()) section.remove();
      sections.clear(); root.replaceChildren();
    }
  };
}
