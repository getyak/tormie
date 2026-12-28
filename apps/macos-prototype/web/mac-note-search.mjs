import {createVoicePlayer,voiceDuration} from './voice-player.mjs';
import {compareRecordOrder,hasSortScope} from './record-order.mjs';
import {desktopTimestamp} from './desktop-view.mjs';
import {noteMarkdown} from './markdown.mjs';
import {icon} from './icons.mjs';
import {normalizeTag} from './record-tags.mjs';
import {
  assetType,attachedTranscript,dateCutoff,highlightedParts,noteKind,recordDate,
  searchHit,searchQuery,searchRecords,transcriptBody,
} from './mac-note-search-model.mjs';

const kinds = {text:'Text',photo:'Photos',audio:'Voice',video:'Video',file:'Attachment'};
const initialHistory = () => ({queries:[],opened:[]});
const historyItems = value => (Array.isArray(value)?value:[]).filter(item=>typeof item==='string').slice(0,6);
const pending = note => note.pendingSync || note.syncState==='pending' || note.syncState==='local-only';
const remember = (list,value) => [value,...list.filter(item=>item!==value)].slice(0,6);
async function withTimeout(signal,operation) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) cancel();
  signal.addEventListener('abort',cancel,{once:true});
  const timer = setTimeout(cancel,8000);
  try { return await operation(controller.signal); }
  finally {
    signal.removeEventListener('abort',cancel);
    clearTimeout(timer);
  }
}
const errorStatus = error => error.status || 0;

export function macSearchButton() {
  return `<button type="button" class="mac-search-button" aria-label="Search Notes" title="Search Notes" aria-expanded="false" aria-controls="mac-note-search-panel" data-mac-note-search>${icon('search',15)}</button>`;
}

function element(tag,text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

function button(text,action) {
  const node = element('button',text);
  node.type = 'button';
  node.onclick = action;
  return node;
}

function highlighted(tag,text,query) {
  const node = element(tag);
  const parts = highlightedParts(text,query);
  node.append(parts.before);
  if (parts.match) node.append(element('mark',parts.match),parts.after);
  return node;
}

export function createMacNoteSearch({getOwner,getCached,getCacheRevision,localPage,remotePage,readNote,assetURL,storageFor}) {
  let session;
  let historyWrites = Promise.resolve();

  function close(restoreFocus = true) {
    if (!session) return;
    const old = session;
    session = null;
    clearTimeout(old.timer);
    old.request?.abort();
    old.lifetime.abort();
    const trigger = old.getTrigger();
    trigger?.setAttribute('aria-expanded','false');
    old.panel.remove();
    if (restoreFocus && getOwner()===old.owner) {
      const target = old.returnFocus?.isConnected && old.returnFocus.getClientRects().length ? old.returnFocus : trigger;
      target?.focus({preventScroll:true});
    }
  }

  function open({account,tag,captureRange={},getTrigger,onReference,mount,toggle = false,returnFocus = document.activeElement}) {
    if (session?.owner===getOwner() && session.account===account) {
      session.setCaptureRange(captureRange);
      if (toggle) close(!returnFocus || session.panel.contains(returnFocus));
      else session.focus();
      return;
    }
    close(false);
    let range={from:captureRange.from||'',before:captureRange.before||'',sort:captureRange.sort||'newest'};
    const slot = mount ?? document.getElementById('mac-note-search-slot');
    if (!slot) return;
    const panel = document.createElement('section');
    panel.id = 'mac-note-search-panel';
    panel.className = 'mac-note-search';
    panel.setAttribute('aria-label','Search notes');
    panel.innerHTML = `
      <section data-search-shell>
        <header class="mac-search-bar">
          ${icon('search',18)}
          <input type="search" aria-label="Search words, tags, or transcripts" placeholder="Search notes">
          <button type="button" data-search-clear aria-label="Clear search" hidden>${icon('close',15)}</button>
          <button type="button" data-search-filters aria-expanded="false" aria-controls="mac-search-filters">Filters</button>
          <button type="button" data-search-close aria-label="Close search">Esc</button>
        </header>
        <p class="helper" data-notes-date-scope hidden></p>
        <div class="mac-search-filters" id="mac-search-filters" hidden>
          <label><span>Type</span><select aria-label="Note type"><option value="">Any type</option><option value="text">Text</option><option value="photo">Photos</option><option value="audio">Voice</option><option value="video">Video</option></select></label>
          <label><span>Date</span><select aria-label="Capture date"><option value="">Any time</option><option value="7">Past 7 days</option><option value="30">Past 30 days</option></select></label>
          <label><span>Tag</span><input aria-label="Tag filter" placeholder="#tag" maxlength="200"></label>
          <button type="button" data-search-reset hidden>Clear filters</button>
        </div>
        <div class="mac-search-results" role="region" aria-label="Search results"></div>
        <footer class="mac-search-status" role="status" aria-live="polite"></footer>
      </section>
      <section class="mac-search-reader" aria-label="Note" hidden></section>`;
    const shell = panel.querySelector('[data-search-shell]');
    const input = panel.querySelector('input[type=search]');
    const [kind,date] = panel.querySelectorAll('select');
    const tagField = panel.querySelector('[aria-label="Tag filter"]');
    const results = panel.querySelector('.mac-search-results');
    const status = panel.querySelector('.mac-search-status');
    const reader = panel.querySelector('.mac-search-reader');
    const clear = panel.querySelector('[data-search-clear]');
    const reset = panel.querySelector('[data-search-reset]');
    const filters = panel.querySelector('#mac-search-filters');
    const filterToggle = panel.querySelector('[data-search-filters]');
    const lifetime = new AbortController();
    const scopeLabel=panel.querySelector('[data-notes-date-scope]');
    function updateDateScope(){
      const active=!!(range.from||range.before);
      scopeLabel.hidden=!active&&range.sort!=='oldest';
      const dateLabel=value=>new Date(value).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});
      scopeLabel.textContent=[active?'Notes dates · '+[range.from?'From '+dateLabel(range.from):'',range.before?'Through '+dateLabel(Date.parse(range.before)-1):''].filter(Boolean).join(' · '):'',range.sort==='oldest'?'Oldest first':''].filter(Boolean).join(' · ');
      date.options[0].textContent=active?'Within Notes dates':'Any time';
      reset.textContent=active?'Clear search filters':'Clear filters';
    }
    const owner = getOwner();
    const historyStore = storageFor(account);
    const historyKey = account ? 'mac-account-search-v1' : 'mac-device-search-v1';
    const current = {owner,account,panel,getTrigger,lifetime,returnFocus,focus:()=>reading ? showResults() : input.focus({preventScroll:true})};
    current.setCaptureRange=value=>{
      const next={from:value?.from||'',before:value?.before||'',sort:value?.sort||'newest'};
      if(next.from===range.from&&next.before===range.before&&next.sort===range.sort)return;
      range=next;updateDateScope();start(true);
    };
    session = current;
    let history = initialHistory(), reading = false, readerRequest, resultsTop = 0;
    let historyVersion = 0;
    let storedHistory = history;
    const historyReady = historyWrites.then(async()=>{
      if (getOwner()!==owner) return;
      const value = await historyStore.read(historyKey).catch(()=>null);
      if (!value) return;
      storedHistory = {queries:historyItems(value.queries),opened:historyItems(value.opened)};
      if (live() && !historyVersion) {history=storedHistory;render();}
    });
    let filter, cached = [], pendingCandidates=[], loaded = new Map(), recentNotes = new Map();
    let cursor = null, seen = new Set(), source, busy = false, failed = false, deviceOnly = false, remoteReady = false;
    let localCount = 60;
    const live = () => session===current && owner===getOwner() && !lifetime.signal.aborted;
    const idle = () => !input.value.trim() && !kind.value && !date.value && !tagField.value.trim() && !range.from && !range.before && range.sort!=='oldest';

    function saveHistory(update) {
      const version = ++historyVersion;
      history = update(history);
      historyWrites = historyWrites.then(async()=>{
        await historyReady;
        if (getOwner()!==owner) return;
        storedHistory = update(storedHistory);
        await historyStore.save(historyKey,storedHistory);
        if (live() && version===historyVersion) {history=storedHistory;if (idle()) render();}
      }).catch(()=>{});
    }

    function saveQuery() {
      const query = searchQuery(input.value);
      if (query) saveHistory(value=>({...value,queries:remember(value.queries,query)}));
    }

    function row(note,query,where) {
      const hit = searchHit(note,query);
      const node = button('',()=>void openNote(note,where));
      node.className = 'mac-search-hit';
      const kindLabel = kinds[noteKind(note)];
      const stamp = recordDate(note) ? desktopTimestamp(recordDate(note)) : '';
      node.append(highlighted('strong',hit.title,query));
      if (hit.excerpt) node.append(highlighted('span',hit.excerpt,query));
      node.append(element('small',[hit.transcript?'Transcript':'',kindLabel,stamp].filter(Boolean).join(' · ')));
      return node;
    }

    function mergedRows() {
      const combined = new Map(loaded);
      for (const note of [...cached,...(remoteReady?pendingCandidates:[])]) {
        if (remoteReady && !pending(note)) continue;
        const previous = combined.get(note.id)?.note;
        if (!previous || pending(note) || previous.version<note.version) {
          const isLocal = !account || deviceOnly || pending(note);
          combined.set(note.id,{note,where:isLocal?'local':'remote'});
        }
      }
      const tail=[...loaded.values()].at(-1)?.note;
      return [...combined.values()].filter(row=>!(remoteReady&&cursor&&range.sort==='oldest'&&pending(row.note)&&(!tail||compareRecordOrder(row.note,tail,range.sort)>0))).sort((a,b)=>compareRecordOrder(a.note,b.note,range.sort));
    }

    function render() {
      if (!live()) return;
      const top = panel.scrollTop;
      const focused = results.contains(document.activeElement);
      clear.hidden = !input.value;
      reset.hidden = !kind.value && !date.value && !tagField.value.trim();
      const filtersActive=!reset.hidden||!!(range.from||range.before);
      filterToggle.dataset.active = String(filtersActive);
      filterToggle.textContent = filtersActive?'Filters active':'Filters';
      const next = document.createDocumentFragment();
      let message = '';
      status.replaceChildren();
      if (idle()) {
        const recent = history.opened.map(id=>recentNotes.get(id)).filter(Boolean);
        if (recent.length) next.append(element('h3','Recently opened'),...recent.map(({note,where})=>row(note,'',where)));
        if (history.queries.length) {
          next.append(element('h3','Recent searches'));
          for (const query of history.queries) next.append(button(query,()=>{input.value=query;input.focus();start(true);}));
        }
        if (history.opened.length || history.queries.length) {
          next.append(button('Clear search history',()=>{saveHistory(initialHistory);recentNotes.clear();render();input.focus();}));
        }
      } else if (!filter) {
        message = 'Enter a complete tag path.';
      } else {
        const rows = mergedRows();
        next.append(...rows.slice(0,localCount).map(({note,where})=>row(note,filter.query,where)));
        if (busy) message = source==='remote'?'Searching account notes…':'Searching this Mac…';
        else if (deviceOnly) message = rows.length || cursor ? 'Showing notes cached on this Mac.' : 'No matching notes cached on this Mac.';
        else if (!rows.length && !cursor && !failed) message = 'No matching notes.';
        if (failed) {
          if (!message) message = 'Search could not continue.';
          status.append(button('Retry search',()=>void load(source,cursor)));
        } else if (deviceOnly && !busy) {
          status.append(button('Search all account notes',()=>start(true)));
        }
        if (!busy && !failed && (cursor || rows.length>localCount)) {
          status.append(button('More results',()=>{
            if (rows.length>localCount) {localCount+=60;render();}
            else void load(source,cursor);
          }));
        }
      }
      if (message) status.prepend(element('span',message));
      if (focused && !reading) {
        const label = document.activeElement.textContent;
        results.replaceChildren(next);
        ([...results.querySelectorAll('button')].find(item=>item.textContent===label) || input).focus({preventScroll:true});
      } else results.replaceChildren(next);
      results.hidden = !results.childElementCount;
      panel.scrollTop = top;
    }

    async function load(where,position = null) {
      if (!live() || !filter) return;
      const signal = current.request.signal;
      const stillActive = () => live() && !signal.aborted;
      source = where;
      busy = true;
      failed = false;
      render();
      try {
        // Refine sparse account pages, leaving a manual continuation when needed.
        for (let count=0; count<3; count++) {
          const page = await withTimeout(signal,requestSignal=>(where==='remote'?remotePage:localPage)(filter,position,requestSignal));
          if (!stillActive()) return;
          if(!hasSortScope(page,filter.sort))throw Object.assign(new Error('Note order was not confirmed.'),{status:503});
          if(where==='remote'&&(filter.from||filter.before)&&(page.capture_scope?.from!==(filter.from||null)||page.capture_scope?.before!==(filter.before||null)))throw Object.assign(new Error('Capture date scope was not confirmed.'),{status:503});
          if (where==='remote' && filter.tag && page.tag_scope!==filter.tag) throw Object.assign(new Error('Search tag scope changed.'),{status:409});
          const next = page.next_cursor || null;
          if (next && seen.has(next)) throw new Error('Search cursor was repeated.');
          if (next) seen.add(next);
          const pageMatches = searchRecords(page.records,filter,{serverScoped:true});
          for (const note of pageMatches) loaded.set(note.id,{note,where});
          if (where==='remote') remoteReady = true;
          cursor = next;
          if (pageMatches.length || !next) break;
          position = next;
        }
      } catch (error) {
        if (!stillActive()) return;
        if (where==='remote' && !cursor && (!errorStatus(error) || errorStatus(error)>=500)) {
          deviceOnly = true;
          return load('local');
        }
        failed = true;
        if (where==='local' && errorStatus(error)===409) {
          cursor = null;
          loaded.clear();
          seen.clear();
        }
      }
      if (stillActive()) {busy=false;render();}
    }

    function start(immediate = false) {
      clearTimeout(current.timer);
      current.request?.abort();
      current.request = new AbortController();
      cursor = null;
      seen = new Set();
      loaded = new Map();
      cached = [];
      pendingCandidates=[];
      localCount = 60;
      deviceOnly = failed = busy = remoteReady = false;
      source = account?'remote':'local';
      if (!reading) panel.scrollTop = 0;
      const tagText = tagField.value.startsWith('#') ? tagField.value : tagField.value.trim();
      const normalized = normalizeTag(tagText);
      filter = tagText && !normalized ? null : {
        query:searchQuery(input.value),kind:kind.value,tag:normalized || '',cutoff:dateCutoff(Number(date.value)),...range,
      };
      if (!idle() && filter) {
        // A snapshot contains only the recent tail, so it cannot preview oldest pagination.
        const snapshot=getCached().filter(note=>!note.remoteDeleted || pending(note));
        cached = range.sort==='oldest'?[]:searchRecords(snapshot,filter);
        pendingCandidates=range.sort==='oldest'?searchRecords(snapshot.filter(pending),filter):[];
        busy = true;
        if (source==='local') void load(source);
        else {
          const signal = current.request.signal;
          void withTimeout(signal,requestSignal=>localPage(filter,null,requestSignal)).then(page=>{
            if (!live() || signal.aborted || remoteReady || deviceOnly) return;
            if(!hasSortScope(page,filter.sort))return;
            cached = searchRecords(page.records,filter);
            render();
          }).catch(()=>{});
          if (immediate) void load(source);
          else current.timer = setTimeout(()=>void load(source),180);
        }
      }
      render();
    }

    const players = [];
    function disposePlayers() {
      for (const player of players.splice(0)) player.dispose();
    }
    lifetime.signal.addEventListener('abort',disposePlayers,{once:true});
    function showResults() {
      disposePlayers();
      reading = false;
      readerRequest?.abort();
      reader.hidden = true;
      reader.replaceChildren();
      shell.hidden = false;
      panel.scrollTop = resultsTop;
      input.focus({preventScroll:true});
    }

    function showOriginal(note,where,fromCache) {
      const hit = searchHit(note,'');
      if (fromCache) reader.append(element('small','Cached on this Mac'));
      reader.append(element('h2',hit.title));
      const words = element('div');
      words.className = 'note-markdown';
      if (transcriptBody(note)) reader.append(element('small','Derived transcript'));
      words.innerHTML = noteMarkdown(note.text);
      reader.append(words);
      for (const asset of note.assets || []) {
        const url = assetURL(asset,note,where);
        if (!url) continue;
        const type = assetType(asset);
        if (type.startsWith('image/')) {
          const image = element('img');
          image.alt = asset.filename || 'Original image';
          image.src = url;
          reader.append(image);
        } else if (type.startsWith('audio/')) {
          const player = createVoicePlayer({asset,durationHint:voiceDuration(note,asset),waveformEnabled:false,
            isCurrent:live,loadAudio:()=>url});
          players.push(player);
          reader.append(player.element);
        } else if (type.startsWith('video/')) {
          const media = element(type.split('/')[0]);
          media.src = url;
          media.controls = true;
          media.preload = 'none';
          reader.append(media);
        } else {
          const link = element('a',asset.filename || 'Original attachment');
          link.href = url;
          link.download = '';
          reader.append(link);
        }
      }
      if (onReference && !fromCache && (where==='remote' || note.syncState==='synced')) {
        const reference = button('Reference in conversation',async()=>{
          reference.disabled = true;
          const source = {record_id:note.id,version:note.version,quote:note.text,coordinate:transcriptBody(note)?'derived_transcript':'original_text'};
          try {
            await onReference(source);
            if (live()) close(false);
          } catch {
            if (live()) {reference.disabled=false;reader.append(element('p','Could not reference this note.'));}
          }
        });
        reader.append(reference);
      }
      const transcript = attachedTranscript(note);
      if (transcript) {
        const section = element('section');
        section.append(element('h3','Transcript'),element('p',transcript));
        reader.append(section);
      }
    }

    async function openNote(note,where) {
      saveQuery();
      if (!reading) resultsTop = panel.scrollTop;
      reading = true;
      shell.hidden = true;
      reader.hidden = false;
      const back = button('Back to results',showResults);
      const loading = element('p','Opening note…');
      loading.setAttribute('role','status');
      disposePlayers();
      reader.replaceChildren(back,loading);
      back.focus();
      readerRequest = new AbortController();
      const request = readerRequest;
      try {
        let verified, fromCache = false;
        try { verified = await withTimeout(request.signal,signal=>readNote(note.id,where,signal)); }
        catch (error) {
          if (!request.signal.aborted && live() && where==='remote' && (!errorStatus(error) || errorStatus(error)>=500)) {
            verified = await withTimeout(request.signal,signal=>readNote(note.id,'local',signal));
            fromCache = true;
          } else throw error;
        }
        if (!live() || request.signal.aborted) return;
        if (verified?.id!==note.id) throw new Error('Note unavailable.');
        loading.remove();
        const verifiedWhere = fromCache?'local':where;
        showOriginal(verified,verifiedWhere,fromCache);
        recentNotes.set(note.id,{note:verified,where:verifiedWhere});
        saveHistory(value=>({...value,opened:remember(value.opened,note.id)}));
        render();
      } catch (error) {
        if (!live() || request.signal.aborted) return;
        loading.textContent = [404,410].includes(errorStatus(error))?'This note is unavailable.':'Could not open this note.';
        if (![404,410].includes(errorStatus(error))) reader.append(button('Retry opening note',()=>void openNote(note,where)));
        else {
          recentNotes.delete(note.id);
          if (history.opened.includes(note.id)) saveHistory(value=>({...value,opened:value.opened.filter(id=>id!==note.id)}));
          render();
        }
      }
    }

    async function loadHistory() {
      await historyReady;
      if (!live()) return;
      await Promise.all(storedHistory.opened.map(async id=>{
        let note, where = account?'remote':'local';
        try {
          note = await withTimeout(lifetime.signal,signal=>readNote(id,where,signal));
        } catch (error) {
          const isPending = errorStatus(error)===404 && getCached().some(record=>record.id===id && (record.pendingSync || record.syncState==='pending'));
          if (!live() || where==='local' || (!isPending && errorStatus(error) && errorStatus(error)<500)) return;
          where = 'local';
          note = await withTimeout(lifetime.signal,signal=>readNote(id,where,signal)).catch(()=>null);
        }
        if (live() && storedHistory.opened.includes(id) && note?.id===id) {
          recentNotes.set(id,{note,where});
          if (idle()) render();
        }
      }));
    }

    updateDateScope();
    tagField.value = tag || '';
    filterToggle.onclick = ()=>{
      filters.hidden = !filters.hidden;
      filterToggle.setAttribute('aria-expanded',String(!filters.hidden));
    };
    clear.onclick = ()=>{input.value='';input.focus();start();};
    reset.onclick = ()=>{kind.value=date.value=tagField.value='';input.focus();start(true);};
    panel.querySelector('[data-search-close]').onclick = ()=>close();
    input.oninput = event=>{if(!event.isComposing) start();};
    input.oncompositionend = ()=>start();
    kind.onchange = date.onchange = ()=>start(true);
    tagField.oninput = event=>{if(!event.isComposing) start();};
    tagField.oncompositionend = ()=>start();
    panel.onkeydown = event=>{
      if (event.isComposing || event.keyCode===229) return;
      if (event.key==='Escape') {
        event.stopPropagation();
        event.preventDefault();
        if (reading) showResults();
        else close();
        return;
      }
      if (event.key==='Enter' && (event.target===input || event.target===tagField)) {
        event.stopPropagation();
        event.preventDefault();
        saveQuery();
        start(true);
      }
    };
    slot.append(panel);
    getTrigger()?.setAttribute('aria-expanded','true');
    input.focus({preventScroll:true});
    let cacheRevision = getCacheRevision();
    current.reconcile = ()=>{
      const revision = getCacheRevision();
      if (revision===cacheRevision) return;
      cacheRevision = revision;
      if (!idle()) start();
    };
    start(true);
    void loadHistory();
  }

  return {open,close,setCaptureRange(value){if(session?.owner===getOwner())session.setCaptureRange(value);},reconcile(){if (!session) return;
    const trigger = session.getTrigger();
    if (session.owner!==getOwner() || !session.panel.isConnected || !trigger?.getClientRects().length) close(false);
    else {
      trigger.setAttribute('aria-expanded','true');
      session.reconcile();
    }}};
}
