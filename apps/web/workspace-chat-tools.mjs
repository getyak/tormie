import { icon } from './desktop-icons.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const imageRead=item=>item.connection_id==='tormie-images'&&item.tool==='tormie_read_images';
const noteReview=item=>item.tool==='tormie_create_note'&&item.connection_id==='tormie-note-review';
const editableReview=item=>item.tool==='gmail_send_message'||noteReview(item);
const validNote=text=>typeof text==='string'&&!!text.trim()&&new TextEncoder().encode(text).length<=16384;
export function emailReview(value) {
 if(value?.type!=='email'||typeof value.from!=='string'||!value.from||typeof value.subject!=='string'||typeof value.body!=='string'||!Array.isArray(value.to)||!value.to.length||!Array.isArray(value.attachments)||value.attachments.length)return null;
 if(['to','cc','bcc'].some(key=>(!Array.isArray(value[key])||value[key].some(item=>typeof item!=='string'))))return null;
 const row=(label,text)=>`<dt>${esc(label)}</dt><dd>${esc(text)}</dd>`;
 return `<section class="email-send-review" aria-label="Exact email to send"><dl>${row('From',value.from)}${row('To',value.to.join(', '))}${value.cc?.length?row('Cc',value.cc.join(', ')):''}${value.bcc?.length?row('Bcc',value.bcc.join(', ')):''}${row('Subject',value.subject)}${value.thread_id?row('Reply thread',value.thread_id):''}${value.in_reply_to?row('In reply to',value.in_reply_to):''}${value.references?row('References',value.references):''}</dl><pre class="email-send-body" data-email-body>${esc(value.body)}</pre><p class="dialog-note">No attachments</p></section>`;
}
function resultSources(value) {
 const containers=[value,value?.structuredContent].filter(value=>value&&typeof value==='object');
 const candidates=containers.flatMap(item=>[...(Array.isArray(item.sources)?item.sources:[]),...(Array.isArray(item.references)?item.references:[]),...(Array.isArray(item.evidence)?item.evidence:[])]);
 const sources=candidates.map(item=>item?.ref||item).filter(ref=>UUID.test(ref?.record_id||'')&&Number.isSafeInteger(ref.version)&&ref.version>0).map(ref=>({record_id:ref.record_id,version:ref.version,quote:typeof ref.quote==='string'?ref.quote:'',...(typeof ref.source_hash==='string'?{source_hash:ref.source_hash}:{}),...(typeof ref.coordinate==='string'?{coordinate:ref.coordinate}:{})}));
 return [...new Map(sources.map(ref=>[ref.record_id+':'+ref.version+':'+ref.quote,ref])).values()];
}

const noteTools = {
  tormie_notes_search: ['search notes', 'Searched notes', 'search'],
  tormie_notes_read: ['read notes', 'Read notes', 'book'],
  tormie_notes_list: ['browse notes', 'Browsed notes', 'records'],
  tormie_notes_on_date: ['find notes by date', 'Looked up notes by date', 'search'],
  tormie_notes_stats: ['count notes', 'Counted notes', 'hash'],
  tormie_notes_related: ['find related notes', 'Looked up related notes', 'link'],
  tormie_context_build: ['gather note context', 'Gathered note context', 'book']
};

function toolTrace(item, { pending, mail, argumentsMarkup, actions, sources, error }) {
  const result = item.result?.structuredContent?.data ?? item.result?.structuredContent ?? item.result;
  const failed = item.status === 'failed' || (item.status === 'complete' && Boolean(item.error || item.result?.isError || result?.error));
  const complete = item.status === 'complete' && !failed;
  const active = ['waiting_for_agent', 'approved', 'running', 'dispatching'].includes(item.status);
  const [action, past, symbol] = imageRead(item)
    ? ['inspect images', 'Inspected images', 'image']
    : item.connection_id === 'tormie_cards' && Object.hasOwn(noteTools, item.tool)
    ? noteTools[item.tool]
    : [String(item.tool || 'tool').replace(/[_-]+/g, ' '), null, mail ? 'file' : 'code'];
  const actionTitle = action.charAt(0).toUpperCase() + action.slice(1);
  const title = mail && pending ? 'Review email' : past
    ? failed ? 'Couldn’t ' + action : complete ? past : actionTitle
    : actionTitle;
  const state = pending ? 'approval' : failed ? 'error' : complete ? 'complete' : active ? 'active' : item.status;
  const matches = item.connection_id === 'tormie_cards' && item.tool === 'tormie_notes_search' && Array.isArray(result?.items)
    ? result.items.length : null;
  const labels = { approval: 'Approval needed', error: past ? '' : 'Failed', complete: past ? '' : 'Completed',
    active: { waiting_for_agent: 'Waiting for Agent', approved: 'Allowed', running: 'Running', dispatching: 'Running' }[item.status],
    cancelled: 'Cancelled', denied: 'Declined', uncertain: 'Outcome unconfirmed' };
  const partialResults = result?.next_cursor || result?.truncated || result?.coverage?.exhaustive === false;
  const caption = complete && matches !== null
    ? partialResults ? matches + ' returned' : matches === 1 ? '1 match' : matches + ' matches'
    : labels[state] ?? 'Status unavailable';
  const identity = '<span class="chat-trace-icon">' + icon(failed || state === 'uncertain' ? 'warning' : symbol, 15) +
    '</span><span class="chat-trace-title">' + esc(title) + '</span>' +
    (caption ? '<span class="chat-trace-status" role="status">' + esc(caption) + '</span>' : '');
  const service = '<p class="chat-trace-service">' + esc(item.service) + (past || mail ? ' · ' + esc(item.tool) : '') + '</p>';
  if (pending) return '<header class="chat-trace-heading" data-state="approval">' + identity + '</header>' +
    '<div class="chat-trace-body">' + argumentsMarkup + actions + error + '</div>';

  const rawResult = item.result === undefined ? '' : '<details class="chat-tool-result"><summary>Raw result</summary><pre tabindex="0">' +
    esc(JSON.stringify(item.result, null, 2)) + '</pre></details>';
  return '<details class="chat-trace-disclosure" data-state="' + esc(state) + '"><summary class="chat-trace-heading">' +
    identity + '<span class="chat-trace-chevron">' + icon('right', 13) + '</span></summary><div class="chat-trace-body">' +
    service + (state === 'uncertain' ? '<p>Check the connected service before trying again.</p>' : '') +
    error + sources + argumentsMarkup + rawResult + '</div></details>';
}

// External events are separate from messages and record sources. No secrets or
// draft data are added to a decision; the service retains the frozen arguments.
export function createChatTools({ root, request, isCurrent, onRun = () => {}, getDecisionKey, getRetainedNote, onOriginal, onChange, compactNoteReads = false, inlineActivity = false, readOnly = false }) {
  const noteActivity = root.ownerDocument.createElement('details');
  noteActivity.className = 'chat-note-activity';
  const noteSummary = root.ownerDocument.createElement('summary');
  noteSummary.textContent = 'Note activity';
  noteActivity.append(noteSummary);
  const runs = new Map(), sections = new Map(), keys = new Map(), busy = new Set(), errors = new Map(), decisions = new Map();
  const noteDrafts=new Map(), submittedNotes=new Map();
  let disposed = false;
  const labels = { waiting_for_agent:'Waiting for delegated Agent…', pending: 'Permission needed', awaiting_approval: 'Permission needed', dispatching: 'Running on connected service…', approved: 'Allowed · waiting for service', running: 'Running on connected service…', complete: 'External result', cancelled: 'Cancelled · no further tool will run', denied: 'Declined · no tool was run', failed: 'Tool failed', uncertain: 'Outcome unconfirmed · check the external service before trying again' };
  async function decide(id, approved) {
    if (readOnly || disposed || busy.has(id) || !isCurrent()) return;
    const run = [...runs.values()].find(run => run.tool_requests?.some(item => run.id + ':' + item.id === id));
    const item = run?.tool_requests?.find(item => run.id + ':' + item.id === id);
    if (!item || !['pending','awaiting_approval'].includes(item.status)) return;
    const mail=item.tool==='gmail_send_message',preview=mail&&/^[a-f0-9]{64}$/.test(item.review_digest)?emailReview(item.review):null;
    if (approved && mail && !preview) return;
    const note=noteReview(item);
    let confirmation;
    if(approved&&note){
      const text=submittedNotes.get(id)??getRetainedNote?.(run,item)??noteDrafts.get(id)??item.arguments?.text;
      if(!validNote(text))return;
      submittedNotes.set(id,text);
      confirmation={type:'note_create',text};
    }else if(approved&&mail&&preview)confirmation={type:'email_send',review_digest:item.review_digest};
    decisions.set(id,approved);
    const identity=id+':'+approved;
    busy.add(id); errors.delete(id); render();
    try {
      if(getDecisionKey)keys.set(identity,await getDecisionKey(run,item,approved,note?confirmation:undefined));else if(!keys.has(identity))keys.set(identity,crypto.randomUUID());
      if(disposed||!isCurrent())return;
      const result=await request('/runs/'+encodeURIComponent(run.id)+'/tools/'+encodeURIComponent(item.id)+'/decision',{method:'POST',body:{approved,...(confirmation?{confirmation}:{})},idempotencyKey:keys.get(identity)});
      if(!disposed&&isCurrent()) { if(result.run?.id!==run.id)throw new Error('The service returned a different tool run. Refresh before deciding again.');accept(result.run);await onRun(result.run); }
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
    const cards = new Map(parents.flatMap(parent => [...parent.children]).filter(node => node.dataset.chatTool).map(node => [node.dataset.chatTool, node]));
    let changed = false;
    let hasNoteActivity = false;
    for (const run of runs.values()) for (const item of run.tool_requests || []) {
      if(onChange && !editableReview(item))continue;
      const id = run.id + ':' + item.id; ids.add(id);const sources=resultSources(item.result);
      const mail=item.tool==='gmail_send_message',preview=mail&&/^[a-f0-9]{64}$/.test(item.review_digest)?emailReview(item.review):null,pending=['pending','awaiting_approval'].includes(item.status);
      const useTrace = inlineActivity || imageRead(item);
      const quietRead = !useTrace && compactNoteReads && item.connection_id === 'tormie_cards' && item.status === 'complete' &&
        ['tormie_notes_search', 'tormie_notes_read'].includes(item.tool) && item.result !== undefined &&
        !item.error && !item.result?.error && !item.result?.isError && !errors.has(id);
      // Every run that shows a card owns one row. The host places that row in its
      // own turn; a row no host placed stays in the activity container.
      const parent = quietRead ? noteActivity : sectionFor(run);
      if (quietRead) hasNoteActivity = true;
      let card = cards.get(id);
      if (!card) { card = root.ownerDocument.createElement('article'); card.className = useTrace ? 'chat-tool-trace' : 'chat-tool-event'; card.dataset.chatTool = id; }
      const resultOpen = card.parentElement === parent ? card.querySelector('.chat-tool-result')?.open : undefined;
      if (card.parentElement !== parent) parent.append(card);
      if(noteReview(item)){
        const retained=submittedNotes.get(id)??getRetainedNote?.(run,item),locked=retained!==undefined;
        const value=retained??noteDrafts.get(id)??item.arguments?.text??'';
        const status=item.status==='complete'?'Saved to Notes':item.status==='denied'?'Note cancelled':labels[item.status];
        const markup=`<h3>${pending?'Review new note':'New note'}</h3><p class="chat-tool-state" role="status">${esc(status||'Status unavailable')}</p>`+
          (pending&&!readOnly?`<label>Note text<textarea class="chat-note-review-text" rows="5" data-note-review ${locked?'readonly':''}></textarea></label><div class="chat-tool-actions"><button type="button" class="solid-button" data-note-save ${busy.has(id)||!validNote(value)?'disabled':''}>Save note</button><button type="button" class="quiet-button" data-note-cancel ${busy.has(id)||locked?'disabled':''}>Cancel</button></div>`:'')+
          (item.status==='complete'&&onOriginal&&sources.length?'<button type="button" class="quiet-button" data-open-saved-note>Open saved note</button>':'')+
          (errors.has(id)?`<p class="inline-error" role="alert">${esc(errors.get(id))}</p>`:'');
        if(card._markup===markup)continue;
        changed = true;
        card.innerHTML=markup;card._markup=markup;
        const editor=card.querySelector('[data-note-review]'),save=card.querySelector('[data-note-save]');
        if(editor){editor.value=value;editor.oninput=()=>{noteDrafts.set(id,editor.value);save.disabled=!validNote(editor.value);};}
        if(save)save.onclick=()=>decide(id,true);
        const cancel=card.querySelector('[data-note-cancel]');if(cancel)cancel.onclick=()=>decide(id,false);
        const open=card.querySelector('[data-open-saved-note]');if(open)open.onclick=async()=>{
          if(disposed||!isCurrent())return;
          try{await onOriginal(structuredClone(sources[0]));}catch(error){if(!disposed&&isCurrent()){errors.set(id,error.message||'The saved note did not open.');render();}}
        };
        continue;
      }
      const argumentsMarkup=mail?(preview||'<p class="inline-error">The email preview is unavailable. Refresh this request before sending.</p>'):`<details class="chat-tool-arguments" ${pending ? 'open' : ''}><summary>${useTrace?'Exact arguments':'Arguments'}</summary><pre${useTrace?' tabindex="0"':''}>${esc(JSON.stringify(item.arguments, null, 2))}</pre></details>`;
      const resultMarkup = useTrace || item.result === undefined ? '' : `<details${quietRead ? '' : ' open'} class="chat-tool-result"><summary>Result from ${esc(item.service)}</summary><pre>${esc(JSON.stringify(item.result, null, 2))}</pre></details>`;
      const actions = pending && !readOnly ? `<p>${mail?'Send this exact email once. Changing its content requires a new review.':`Send these exact arguments to ${esc(item.service)} and run this tool once.`}</p><div class="chat-tool-actions">${!mail||preview?`<button type="button" class="solid-button" data-decision="allow" ${busy.has(id) ? 'disabled' : ''}>${mail?'Send email':'Allow once'}</button>`:''}<button type="button" class="quiet-button" data-decision="decline" ${busy.has(id) ? 'disabled' : ''}>${mail?'Cancel send':'Decline'}</button></div>` : '';
      const sourceMarkup = onOriginal&&sources.length?`<div class="chat-tool-sources" aria-label="Tool result sources">${sources.map((source,index)=>`<button type="button" class="quiet-button" data-tool-source="${index}">Inspect source · version ${source.version}</button>`).join('')}</div>`:'';
      const error = (item.error ? `<p class="inline-error">${esc(typeof item.error === 'string' ? item.error : item.error.message || 'The service could not confirm this tool result.')}</p>` : '') +
        (errors.has(id) ? `<p class="inline-error" role="alert">${esc(errors.get(id))}</p>` : '');
      const markup = useTrace ? toolTrace(item, { pending, mail, argumentsMarkup, actions, sources: sourceMarkup, error }) :
        `<p class="chat-tool-eyebrow">Connected service · ${esc(item.service)}</p><h3>${esc(mail?'Review email':item.tool)}</h3><p class="chat-tool-state" role="status">${esc(labels[item.status] || 'Status unavailable')}</p>${argumentsMarkup}${actions}${resultMarkup}${sourceMarkup}${error}`;
      if (card._markup === markup && card._reviewDigest === item.review_digest) continue;
      changed = true;
      card._reviewDigest = item.review_digest;
      const opened = card.querySelector('.chat-tool-arguments')?.open;
      const traceOpen = card.querySelector('.chat-trace-disclosure')?.open;
      const summaryControls = ['.chat-trace-disclosure>summary','.chat-tool-arguments>summary','.chat-tool-result>summary'];
      const active = root.ownerDocument.activeElement;
      const focusedSummary = card.contains(active) && summaryControls.find(selector=>active.matches(selector));
      card.innerHTML = markup; card._markup = markup;
      if (traceOpen !== undefined && card.querySelector('.chat-trace-disclosure')) card.querySelector('.chat-trace-disclosure').open = traceOpen;
      if (opened !== undefined && card.querySelector('.chat-tool-arguments')) card.querySelector('.chat-tool-arguments').open = opened;
      if (resultOpen !== undefined && card.querySelector('.chat-tool-result')) card.querySelector('.chat-tool-result').open = resultOpen;
      if (focusedSummary) card.querySelector(focusedSummary)?.focus({preventScroll:true});
      card.querySelectorAll('[data-decision]').forEach(button => button.onclick = () => decide(id, button.dataset.decision === 'allow'));
      card.querySelectorAll('[data-tool-source]').forEach(button=>button.onclick=async()=>{if(disposed||!isCurrent())return;try{await onOriginal(structuredClone(sources[Number(button.dataset.toolSource)]));}catch(error){if(!disposed&&isCurrent()){errors.set(id,error.message||'The source did not open.');render();}}});
    }
    for (const [id, card] of cards) if (!ids.has(id)) { card.remove(); noteDrafts.delete(id); submittedNotes.delete(id); changed = true; }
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
    replace(values) {const keep=new Set();for (const run of values || []) if (run.id){keep.add(run.id);accept(run);}for(const id of runs.keys())if(!keep.has(id))runs.delete(id);render(true);},
    activity() { return [...sections].map(([id, row]) => ({ run: runs.get(id), row })); },
    dispose() { disposed = true; runs.clear(); keys.clear(); errors.clear(); decisions.clear(); noteDrafts.clear(); submittedNotes.clear(); for (const section of sections.values()) section.remove(); sections.clear(); root.replaceChildren(); }
  };
}
