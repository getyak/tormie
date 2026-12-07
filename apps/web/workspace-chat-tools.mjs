const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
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

// External events are separate from messages and record sources. No secrets or
// draft data are added to a decision; the service retains the frozen arguments.
export function createChatTools({ root, request, isCurrent, onRun = () => {}, getDecisionKey, getRetainedNote, onOriginal, onChange, compactNoteReads = false }) {
  const noteActivity = root.ownerDocument.createElement('details');
  noteActivity.className = 'chat-note-activity';
  const noteSummary = root.ownerDocument.createElement('summary');
  noteSummary.textContent = 'Note activity';
  noteActivity.append(noteSummary);
  const runs = new Map(), keys = new Map(), busy = new Set(), errors = new Map(), decisions = new Map();
  const noteDrafts=new Map(), submittedNotes=new Map();
  let disposed = false;
  const labels = { waiting_for_agent:'Waiting for delegated Agent…', pending: 'Permission needed', awaiting_approval: 'Permission needed', dispatching: 'Running on connected service…', approved: 'Allowed · waiting for service', running: 'Running on connected service…', complete: 'External result', cancelled: 'Cancelled · no further tool will run', denied: 'Declined · no tool was run', failed: 'Tool failed', uncertain: 'Outcome unconfirmed · check the external service before trying again' };
  async function decide(id, approved) {
    if (disposed || busy.has(id) || !isCurrent()) return;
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
    const ids = new Set();
    const cards = new Map([...root.children, ...noteActivity.children].filter(node => node.dataset.chatTool).map(node => [node.dataset.chatTool, node]));
    let hasNoteActivity = false;
    for (const run of runs.values()) for (const item of run.tool_requests || []) {
      if(onChange && !editableReview(item))continue;
      const id = run.id + ':' + item.id; ids.add(id);const sources=resultSources(item.result);
      const mail=item.tool==='gmail_send_message',preview=mail&&/^[a-f0-9]{64}$/.test(item.review_digest)?emailReview(item.review):null,pending=['pending','awaiting_approval'].includes(item.status);
      const quietRead = compactNoteReads && item.connection_id === 'tormie_cards' && item.status === 'complete' &&
        ['tormie_notes_search', 'tormie_notes_read'].includes(item.tool) && item.result !== undefined &&
        !item.error && !item.result?.error && !item.result?.isError && !errors.has(id);
      const parent = quietRead ? noteActivity : root;
      if (quietRead) hasNoteActivity = true;
      let card = cards.get(id);
      if (!card) { card = root.ownerDocument.createElement('article'); card.className = 'chat-tool-event'; card.dataset.chatTool = id; }
      const resultOpen = card.parentElement === parent ? card.querySelector('.chat-tool-result')?.open : undefined;
      if (card.parentElement !== parent) parent.append(card);
      if(noteReview(item)){
        const retained=submittedNotes.get(id)??getRetainedNote?.(run,item),locked=retained!==undefined;
        const value=retained??noteDrafts.get(id)??item.arguments?.text??'';
        const status=item.status==='complete'?'Saved to Notes':item.status==='denied'?'Note cancelled':labels[item.status];
        const markup=`<h3>${pending?'Review new note':'New note'}</h3><p class="chat-tool-state" role="status">${esc(status||'Status unavailable')}</p>`+
          (pending?`<label>Note text<textarea class="chat-note-review-text" rows="5" data-note-review ${locked?'readonly':''}></textarea></label><div class="chat-tool-actions"><button type="button" class="solid-button" data-note-save ${busy.has(id)||!validNote(value)?'disabled':''}>Save note</button><button type="button" class="quiet-button" data-note-cancel ${busy.has(id)||locked?'disabled':''}>Cancel</button></div>`:'')+
          (item.status==='complete'&&onOriginal&&sources.length?'<button type="button" class="quiet-button" data-open-saved-note>Open saved note</button>':'')+
          (errors.has(id)?`<p class="inline-error" role="alert">${esc(errors.get(id))}</p>`:'');
        if(card._markup===markup)continue;
        card.innerHTML=markup;card._markup=markup;
        const editor=card.querySelector('[data-note-review]'),save=card.querySelector('[data-note-save]');
        if(editor){editor.value=value;editor.oninput=()=>{noteDrafts.set(id,editor.value);save.disabled=!validNote(editor.value);};}
        if(save)save.onclick=()=>decide(id,true);
        const cancel=card.querySelector('[data-note-cancel]');if(cancel)cancel.onclick=()=>decide(id,false);
        const open=card.querySelector('[data-open-saved-note]');if(open)open.onclick=async()=>{
          if(disposed||!isCurrent())return;
          try{await onOriginal(structuredClone(sources[0]),undefined,{exact:true});}catch(error){if(!disposed&&isCurrent()){errors.set(id,error.message||'The saved note did not open.');render();}}
        };
        continue;
      }
      const argumentsMarkup=mail?(preview||'<p class="inline-error">The email preview is unavailable. Refresh this request before sending.</p>'):`<details class="chat-tool-arguments" ${pending ? 'open' : ''}><summary>Arguments</summary><pre>${esc(JSON.stringify(item.arguments, null, 2))}</pre></details>`;
      const resultMarkup = item.result === undefined ? '' : `<details${quietRead ? '' : ' open'} class="chat-tool-result"><summary>Result from ${esc(item.service)}</summary><pre>${esc(JSON.stringify(item.result, null, 2))}</pre></details>`;
      const markup = `<p class="chat-tool-eyebrow">Connected service · ${esc(item.service)}</p><h3>${esc(mail?'Review email':item.tool)}</h3><p class="chat-tool-state" role="status">${esc(labels[item.status] || 'Status unavailable')}</p>${argumentsMarkup}${pending ? `<p>${mail?'Send this exact email once. Changing its content requires a new review.':`Send these exact arguments to ${esc(item.service)} and run this tool once.`}</p><div class="chat-tool-actions">${!mail||preview?`<button type="button" class="solid-button" data-decision="allow" ${busy.has(id) ? 'disabled' : ''}>${mail?'Send email':'Allow once'}</button>`:''}<button type="button" class="quiet-button" data-decision="decline" ${busy.has(id) ? 'disabled' : ''}>${mail?'Cancel send':'Decline'}</button></div>` : ''}${resultMarkup}${onOriginal&&sources.length?`<div class="chat-tool-sources" aria-label="Tool result sources">${sources.map((source,index)=>`<button type="button" class="quiet-button" data-tool-source="${index}">Inspect source · version ${source.version}</button>`).join('')}</div>`:''}${item.error ? `<p class="inline-error">${esc(typeof item.error === 'string' ? item.error : item.error.message || 'The service could not confirm this tool result.')}</p>` : ''}${errors.has(id) ? `<p class="inline-error" role="alert">${esc(errors.get(id))}</p>` : ''}`;
      if (card._markup === markup && card._reviewDigest === item.review_digest) continue;
      card._reviewDigest = item.review_digest;
      const opened = card.querySelector('.chat-tool-arguments')?.open;
      card.innerHTML = markup; card._markup = markup;
      if (opened !== undefined && card.querySelector('.chat-tool-arguments')) card.querySelector('.chat-tool-arguments').open = opened;
      if (resultOpen !== undefined && card.querySelector('.chat-tool-result')) card.querySelector('.chat-tool-result').open = resultOpen;
      card.querySelectorAll('[data-decision]').forEach(button => button.onclick = () => decide(id, button.dataset.decision === 'allow'));
      card.querySelectorAll('[data-tool-source]').forEach(button=>button.onclick=async()=>{if(disposed||!isCurrent())return;try{await onOriginal(structuredClone(sources[Number(button.dataset.toolSource)]),undefined,{exact:true});}catch(error){if(!disposed&&isCurrent()){errors.set(id,error.message||'The source did not open.');render();}}});
    }
    for (const [id, card] of cards) if (!ids.has(id)) {card.remove();noteDrafts.delete(id);submittedNotes.delete(id);}
    if (hasNoteActivity && noteActivity.parentElement !== root) root.append(noteActivity);
    if (!hasNoteActivity) { noteActivity.remove(); noteActivity.open = false; }
    if (ids.size && root.previousElementSibling?.querySelector('.companion-empty')) root.previousElementSibling.querySelector('.companion-empty').hidden = true;
  }
  function accept(run) {
    const prior=runs.get(run.id);const previous=new Map((prior?.tool_requests||[]).map(item=>[item.id,item]));
    const pending=item=>['pending','awaiting_approval'].includes(item.status);
    const value={...run,tool_requests:(run.tool_requests||[]).map(item=>{const old=previous.get(item.id);return old&&!pending(old)&&pending(item)?old:item;})};
    runs.set(run.id,value);
  }
  return {
    decide,
    update(run) { if (run?.id) { accept(run); render(); } },
    replace(values) {const keep=new Set();for (const run of values || []) if (run.id){keep.add(run.id);accept(run);}for(const id of runs.keys())if(!keep.has(id))runs.delete(id);render(true);},
    dispose() { disposed = true; runs.clear(); keys.clear(); errors.clear(); decisions.clear(); noteDrafts.clear(); submittedNotes.clear(); root.replaceChildren(); }
  };
}
