import { derivedRecordBody } from './record-text-layer.mjs';
import { identityKey, workspaceIdentity } from './workspace-drafts.mjs';
import { foldCardText, relatedNoteTerms } from './note-filter-terms.mjs';

const formatDate = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const coordinate = note => derivedRecordBody(note) ? 'derived_transcript' : 'original_text';
const isAvailable = note => !note.pendingSync && note.library_organization?.excluded !== true;

function cachedMatches(note, nearby) {
  if (!isAvailable(note)) return [];
  const terms = relatedNoteTerms(note.text), tags = new Set(note.tags || []);
  return nearby.filter(record => record.id !== note.id && record.text !== note.text && isAvailable(record)).map(record => {
    const overlap = (record.tags || []).filter(tag => tags.has(tag));
    const body = foldCardText(record.text || '');
    const matched = terms.filter(term => body.includes(term));
    return { ref: { record_id: record.id, version: record.version, coordinate: coordinate(record) },
      captured_at: record.captured_at, preview: String(record.text || '').slice(0, 180), matched_terms: [...overlap, ...matched],
      score: overlap.length * 5 + matched.length };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 8);
}

function usable(item, source) {
  const ref = item?.ref;
  return ref && typeof ref.record_id === 'string' && ref.record_id !== source.record_id
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ref.record_id)
    && Number.isSafeInteger(ref.version) && ref.version > 0
    && ['original_text', 'derived_transcript'].includes(ref.coordinate) && typeof item.preview === 'string';
}

export function createRelatedNotes({ root, request, getIdentity, capabilities, onOriginal, source:platform, onFollowUp }) {
  let revision = 0, pending, anchor;
  function render(status, items, token, isCurrent) {
    const heading = document.createElement('h2'); heading.textContent = 'Related notes';
    root.className = 'related-notes-reader'; root.replaceChildren(heading);
    if(platform==='macos'&&anchor){
      const excerpt=document.createElement('blockquote');
      excerpt.textContent=anchor.quote?.slice(0,180)||'Saved note';
      root.append(excerpt);
      if(onFollowUp){
        const add=document.createElement('button');add.type='button';add.className='related-followup';add.textContent='Add a follow-up';
        add.onclick=()=>{if(token===revision&&isCurrent())void onFollowUp(anchor);};
        root.append(add);
      }
    }
    if (status) {
      const state = document.createElement('p'); state.setAttribute('role', 'status'); state.textContent = status;
      root.append(state);
    }
    if (!items?.length) return;
    const list = document.createElement('ul');
    for (const item of items) {
      const row = document.createElement('li'), action = document.createElement('button');
      action.type = 'button';
      const date = new Date(item.captured_at);
      if (item.captured_at && Number.isFinite(date.valueOf())) {
        const time = document.createElement('time'); time.dateTime = date.toISOString(); time.textContent = formatDate.format(date);
        action.append(time);
      }
      const excerpt = document.createElement('span'); excerpt.className = 'related-note-preview';
      excerpt.textContent = item.preview || 'Saved note'; action.append(excerpt);
      const matched = Array.isArray(item.matched_terms) ? item.matched_terms.filter(term => typeof term === 'string').slice(0, 3) : [];
      if (matched.length||item.relationship) {
        const reasons = document.createElement('span'); reasons.className = 'related-note-matches';
        reasons.textContent = item.relationship || (platform==='macos'?'Shared words · ':'')+matched.join(' · '); action.append(reasons);
      }
      action.onclick = () => { if (token === revision && isCurrent()) void onOriginal({ ...item.ref, quote: item.preview }); };
      row.append(action); list.append(row);
    }
    root.append(list);
  }
  async function open({ source, nearby = () => [] }) {
    anchor=source;pending?.abort();
    const controller = new AbortController(); pending = controller;
    const token = ++revision, owner = workspaceIdentity(getIdentity());
    const key = identityKey(owner);
    const isCurrent = () => !controller.signal.aborted && !!key && key === identityKey(workspaceIdentity(getIdentity()));
    render('Looking for related notes…', [], token, isCurrent);
    let items, status = '', unavailable=false;
    if (capabilities?.related_note_sources === true) {
      try {
        const query = new URLSearchParams({ version: source.version, coordinate: source.coordinate });
        ({ items } = await request('/records/' + encodeURIComponent(source.record_id) + '/related?' + query, { signal: controller.signal, identity: owner }));
        if (!Array.isArray(items)) throw new Error('Related notes did not return a verified result.');
      } catch (error) {
        if (error.status && error.status < 500) {
          unavailable=true;
          items = [];
          status = error.code === 'source_unavailable' ? 'This note is excluded from related results.' : 'Related notes could not be loaded for this version.';
        }
      }
    }
    if (token !== revision || !isCurrent()) return;
    if (!items) {
      const loaded = nearby(), note = loaded.find(record => record.id === source.record_id && record.version === source.version);
      items = note ? cachedMatches(note, loaded) : [];
      status = items.length ? 'From loaded notes' : 'No related notes in the loaded view.';
    }
    const exact = items.filter(item => usable(item, source)).slice(0, 8);
    if(platform==='macos'){
      const loaded=nearby(),base=loaded.find(n=>n.id===source.record_id&&n.version===source.version);
      const follows=(child,parent)=>parent&&child?.meta?.annotation_source?.record_id===parent.id&&child.meta.annotation_source.version===parent.version;
      if(base&&isAvailable(base)&&!unavailable){
        const linked=loaded.filter(n=>isAvailable(n)&&(follows(n,base)||follows(base,n)));
        for(const note of linked.reverse()){
          const item={ref:{record_id:note.id,version:note.version,coordinate:coordinate(note)},
            captured_at:note.captured_at,preview:(note.text||'').slice(0,180)};
          if(!usable(item,source))continue;
          const index=exact.findIndex(i=>i.ref.record_id===note.id);
          if(index>=0)exact.splice(index,1);
          exact.unshift(item);
          if(status)status='From loaded notes';
        }
        exact.splice(8);
      }
      for(const item of exact){
        const note=loaded.find(n=>n.id===item.ref.record_id&&n.version===item.ref.version);
        const shared=note?.tags?.filter(tag=>base?.tags?.includes(tag));
        if(follows(note,base))item.relationship='Follow-up';
        else if(follows(base,note))item.relationship='Original note';
        else if(shared?.length)item.relationship='Shared tags · '+shared.map(t=>t.startsWith('#')?t:'#'+t).join(' · ');
      }
    }
    render(status || (exact.length ? '' : 'No related notes found.'), exact, token, isCurrent);
  }
  return { open, dispose() { revision++; pending?.abort(); root.replaceChildren(); } };
}
