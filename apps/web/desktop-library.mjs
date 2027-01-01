import { escapeHTML as esc } from './api.mjs';
import { mountPersonalMemory } from './desktop-memory.mjs';
import { mountCollections, personDetails, personSource } from './desktop-collections.mjs';
import { bindSpaceMenus, refreshSpacePin } from './desktop-space-view.mjs';
import { mountWords, wordCover, wordsSpace } from './desktop-words.mjs';
import { mountPages } from './desktop-pages.mjs';
import { icon } from './desktop-icons.mjs';
import { organizationLabel } from './library-status.mjs';
import { identityKey, workspaceIdentity } from './workspace-drafts.mjs';
import { activeTranslator, documentLanguage } from './interface-language.mjs';

const kindIcons = { film: 'film', person: 'person', book: 'book' };
const entryKinds = { 'film.watch': 'library.filmWatch', 'person.observation': 'library.personObservation', 'book.reading': 'library.bookReading' };
const evidenceKinds = { observation: 'library.observation', self_report: 'library.selfReport', direct_experience: 'library.directExperience' };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 20;
const nameFor = entity => entity?.qualifier ? entity.name + ' (' + entity.qualifier + ')' : entity?.name;
const isPending = change => change?.status === 'pending';
const changeMessages = { stale: 'library.changeStale', expired: 'library.changeExpired', revoked: 'library.changeRevoked' };
const kindFor = type => {
  const t = activeTranslator(), icon = kindIcons[type];
  if (!icon) return { singular: t('library.collection'), plural: t('library.collections'), icon: 'library', empty: '', hint: '' };
  return { singular: t('library.' + type + 'Singular'), plural: t('library.' + type + 'Plural'), icon, empty: t('library.' + type + 'Empty'), hint: t('library.' + type + 'Hint') };
};
const labelFor = entry => activeTranslator()(entryKinds[entry.type] || 'library.entry');
const dateFor = value => {
  if (!value) return '';
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T12:00:00' : value);
  return Number.isFinite(date.valueOf()) ? new Intl.DateTimeFormat(documentLanguage(), { dateStyle: 'medium' }).format(date) : '';
};

export function libraryShareRecord(entry) {
  if (typeof entry?.summary !== 'string' || !entry.summary.trim()) throw new Error(activeTranslator()('library.shareEmpty'));
  return { text: entry.summary, assets: [] };
}

export function libraryRoute(search) {
  const query = new URLSearchParams(search);
  const id = query.get('library_change') || (query.get('view') === 'library' ? query.get('change') : '');
  if (UUID.test(id || '')) return { changeID: id };
  if(['space','spaces'].includes(query.get('view')))return {showPages:true,pageID:query.get('id')==='words'?'words':UUID.test(query.get('id'))?query.get('id'):undefined};
  if(query.get('view')==='library' && query.has('pages'))return {showPages:true,pageID:query.get('pages')==='words'?'words':UUID.test(query.get('pages'))?query.get('pages'):undefined};
  return query.get('view') === 'library' ? {} : null;
}

const sourceIsExact = source => UUID.test(source?.record_id || '') && Number.isSafeInteger(source.version) && source.version > 0;
const entityID = value => typeof value === 'string' ? value : value?.id || value?.entity_id;
function appendPage(previous, response) {
  const unique = (before = [], after = []) => [...new Map([...before, ...after].map(value => [value.id, value])).values()];
  return { ...response, entities: unique(previous.entities, response.entities), entries: unique(previous.entries, response.entries) };
}

export function createDesktopLibrary({ root, memoryAvailable=()=>false, customCollections=()=>false, assetURL, wordsAvailable = () => false, wordPin, pagesAvailable = () => false, onSpace=()=>{}, onSpaceChange=()=>{}, collectionsAvailable = () => true, getIdentity, request, readLocal, share, onOriginal, onSettings, onNotes, onChanged }) {
  const t=(key,args)=>activeTranslator()(key,args);
  const identity = workspaceIdentity(getIdentity()), owner = identityKey(identity);
  const current = () => !disposed && owner === identityKey(workspaceIdentity(getIdentity()));
  const spacesAvailable = () => wordsAvailable() || pagesAvailable();
  const events = new AbortController();
  bindSpaceMenus(root,events.signal);
  // The cache belongs to this workspace instance, never to a process-wide module.
  const cache=new Map();
  if(readLocal)void readLocal({home:true,identity,signal:events.signal}).then(data=>{
    if(!current()||!data)return;
    for(const [key,value] of Object.entries(data)){
      if((key==='gallery'||key==='collections'||key.startsWith('words:'))&&Array.isArray(value?.items)&&!cache.has(key))cache.set(key,value);
    }
  }).catch(()=>{});
  let pages;
  let disposed = false, active = false, stack = [], view, flight, pollTimer;
  let remembered = null;
  const viewCopy = value => {
    if (!value) return null;
    const copy = { ...value };
    delete copy.data; delete copy.cached; delete copy.paged; delete copy.confirmKey;
    return copy;
  };
  const rememberView = () => {
    if (!active || !view) return;
    const sub = pages?.snapshot?.();
    remembered = { view: viewCopy(view), stack: stack.map(viewCopy), scroll: root.scrollTop, sub: sub ? { ...sub } : null };
  };
  const canRestore = state => {
    const kind = state?.view?.kind;
    if (kind === 'pages') return state.view.id === 'words' ? wordsAvailable() : spacesAvailable();
    if (kind === 'memory') return memoryAvailable();
    if (kind === 'collections') return customCollections();
    return ['browse', 'entity', 'entry', 'record', 'change'].includes(kind) && collectionsAvailable();
  };
  let busy = false, loading = false, loadError = '', retryPage = false, message = '', edit = null, mutation = null;

  function call(path, options) {
    if (!current()) throw new Error(t('library.accountChanged'));
    return request(path, { ...options, identity });
  }

  function show(next, { remember = true, initial } = {}) {
    if (remember && view) {
      // Only the direct People review skips the entity screen. Other
      // categories still return from their entity screen to the shelf.
      if (view.kind === 'collections') {
        view.initial = next.entry?.type === 'person.observation'
          ? { ...pages.snapshot(), scroll: root.scrollTop } : undefined;
      }
      stack.push(view);
    }
    flight?.abort();
    clearTimeout(pollTimer);
    pages?.dispose(); pages=undefined;
    view = next;
    if (view.cached) {
      view.cached = false;
      view.data = null;
    }
    busy = false;
    loading = false;
    loadError = '';
    retryPage = false;
    message = '';
    edit = null;
    mutation = null;
    root.scrollTop = 0;
    if(view.kind==='pages'){
      root.removeAttribute('aria-busy');
      root.setAttribute('aria-label',t('nav.library'));
      onSpace(true,view.id);
      // A single live view per signed-in owner. Saved pages receive no Notes
      // data, including when the owner opens Words from an HTML reader.
      const onWords=wordsAvailable()?returnID=>show({kind:'pages',id:'words',returnID},{remember:false}):undefined;
      if(view.id==='words'){
        if(onWords){
          const id=view.returnID;
          pages=mountWords({root,call,cache,current,wordPin,initialSort:view.sort,initial,onOriginal,backLabel:id?t('library.backToSpace'):t('nav.library'),
            onBack:()=>show({kind:'pages',id},{remember:false})});
          return;
        }
        view.id=undefined;
      }
      if(!pagesAvailable() && onWords){
        root.innerHTML=`<div class="library-content pg"><header class="library-title library-heading"><h1>${esc(t('nav.library'))}</h1></header>
          ${sections('pages')}<div class="pg-rows space-grid">${wordCover(wordPin?.pinned)}</div></div>`;
        return;
      }
      pages=mountPages({root,call,cache,current,wordPin,onWords,sections:sections("pages"),pageID:view.id,newSpace:view.newSpace,initial,onView:(id,items)=>onSpace(true,id,items),onChange:onSpaceChange});
      return;
    }
    root.setAttribute('aria-label',t('nav.library'));
    onSpace(false);
    if(view.kind==='memory'){
      pages=mountPersonalMemory({root,call,current,onOriginal,identity,sections:sections('memory'),initial});
      return;
    }
    if(view.kind==='collections'){
      pages=mountCollections({root,call,current,cache,assetURL,onOriginal,onSettings,sections:sections('browse'),initial:initial || view.initial,
        onLegacy:item=>{
          if (item?.type === 'person.observation' && item.legacy_id && item.entities) {
            return show({ kind:'entry', entry:item, entities:item.entities });
          }
          if (item?.legacy_id) return show({kind:'entity',id:item.legacy_id,entity:{id:item.legacy_id,name:item.title,type:item.category}});
          show({kind:'browse',type:'',query:''},{remember:false});
        }});
      return;
    }
    if(view.kind==='browse'&&!view.query&&!view.type&&!view.data&&cache.has('browse')){
      view.data=cache.get('browse');view.cached=true;
    }
    if (view.kind === 'entry' || view.data) render();
    if (view.kind !== 'entry' && (!view.data || view.cached || view.kind === 'record')) void load({ quiet: !!view.data,remoteOnly:!!view.cached });
    root.querySelector('h1')?.focus({ preventScroll: true });
  }

  function open({ record, changeID, showPages, pageID, newSpace } = {}) {
    const wasActive = active;
    const explicit = !!(record || changeID || showPages || pageID || newSpace);
    close();
    active = true;
    view = null;
    stack = [];
    if (!wasActive && !explicit && remembered && canRestore(remembered)) {
      const restore = remembered; remembered = null;
      stack = (restore.stack || []).map(viewCopy);
      show(restore.view, { remember: false, initial: { ...(restore.sub || {}), scroll: restore.scroll } });
      return;
    }
    remembered = null;
    if(spacesAvailable() && (showPages||(!record&&!changeID))){
      show({kind:'pages',id:pageID,newSpace},{remember:false});
    } else if (record && sourceIsExact({ record_id: record.id, version: record.version })) {
      show({ kind: 'record', record }, { remember: false });
    } else if (UUID.test(changeID || '')) {
      stack.push({ kind: 'browse', query: '', type: '' });
      show({ kind: 'change', id: changeID }, { remember: false });
    } else {
      show({ kind: 'browse', query: '', type: '' }, { remember: false });
    }
  }

  function close() {
    rememberView();
    pages?.dispose(); pages=undefined;
    active = false;
    flight?.abort();
    clearTimeout(pollTimer);
  }

  async function load({ page = false, quiet = false, remoteOnly = false } = {}) {
    if (!current() || !active || !view || view.kind === 'entry' || page && (!view.data?.next_cursor || loading)) return;
    flight?.abort();
    clearTimeout(pollTimer);
    const controller = flight = new AbortController();
    const selected = view;
    const valid = () => active && current() && view === selected && !controller.signal.aborted;
    let preserveScroll = Boolean(selected.cached || remoteOnly);
    if (!quiet) {
      loading = !selected.cached;
      loadError = '';
      retryPage = false;
      render();
    }
    try {
      const { query, type } = selected;
      if (readLocal && !page && !remoteOnly && ['browse', 'entity'].includes(selected.kind)) {
        // This read stays in the Mac helper. Account results arrive after the
        // downloaded entries have been applied to the view.
        const entityID = selected.kind === 'entity' ? selected.id : undefined;
        const cached = await readLocal({ query, type, entityID, identity, signal: controller.signal }).catch(() => null);
        if (!valid()) return;
        if (cached) {
          selected.data = cached;
          selected.cached = true;
          loading = false;
          render(true);
          preserveScroll = true;
        } else if (selected.cached) {
          selected.cached = false;
          selected.data = null;
          loading = true;
          render();
        }
      }
      let data;
      if (selected.kind === 'browse') {
        data = await call('/library/search', { method: 'POST', body: { limit: PAGE_SIZE, ...(query ? { query, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } : {}), ...(type ? { entity_type: type } : {}), ...(page ? { cursor: selected.data.next_cursor } : {}) }, signal: controller.signal });
      } else {
        const params = new URLSearchParams({ limit: PAGE_SIZE });
        if (page) params.set('cursor', selected.data.next_cursor);
        const path = selected.kind === 'entity' ? '/library/entities/' + encodeURIComponent(selected.id) + '?' + params
          : selected.kind === 'record' ? '/library/records/' + encodeURIComponent(selected.record.id) + '/organization'
          : '/library/changes/' + encodeURIComponent(selected.id);
        data = await call(path, { signal: controller.signal });
      }
      if (!valid()) return;
      if (selected.kind === 'record' && (data.record_id !== selected.record.id || !Number.isSafeInteger(data.version))) throw new Error(t('library.verifyNoteVersion'));
      if ((selected.kind === 'entity' && data.entity?.id !== selected.id) || (selected.kind === 'change' && data.id !== selected.id)) throw new Error(t('library.verifyItem'));
      if(selected.kind==='browse'&&!page&&!query&&!type)cache.set('browse',data);
      selected.data = page ? appendPage(selected.data, data) : data;
      selected.paged = page;
      selected.cached = false;
      loadError = '';
    } catch (error) {
      if (!valid()) return;
      if (page && error.status === 409) {
        selected.data = null;
        message = t('library.changed');
        return load();
      }
      if (selected.cached && [401, 403, 404].includes(error.status)) {
        cache.delete('browse');
        selected.data = null;
        selected.cached = false;
      }
      retryPage = page;
      loadError = selected.cached ? t('library.refreshFailed') : t('library.loadFailed');
    } finally {
      if (flight === controller) flight = null;
      if (valid()) {
        loading = false;
        render(preserveScroll);
        if (!loadError && !message && !busy && !document.hidden && ['queued', 'processing'].includes(selected.data?.organization?.status)) {
          pollTimer = setTimeout(() => void load({ quiet: true }), 1800);
        }
      }
    }
  }

  const backButton = label => `<button type="button" class="library-back" data-library-action="back">${icon('left', 16)}${label}</button>`;
  const button = (label, action, attributes = '', symbol = '') => `<button type="button" data-library-action="${action}" ${attributes}>${symbol ? icon(symbol, 16) : ''}${label}</button>`;
  function title(text, action = '', detail = '') {
    return `<header class="library-title"><div>${detail}<h1 tabindex="-1">${esc(text)}</h1></div>${action}</header>`;
  }

  function entityButton(entity) {
    const kind = kindFor(entity.type);
    return `<button type="button" class="library-entity" data-library-action="entity" data-id="${esc(entity.id)}"><span class="library-entity-icon">${icon(kind.icon, 21)}</span><span><strong>${esc(nameFor(entity))}</strong><small>${esc(kind.singular)}</small></span>${icon('right', 14)}</button>`;
  }

  function linkedEntities(entry, entities) {
    return (entry.entities || []).map(value => entities.find(entity => entity.id === entityID(value)) || value)
      .filter(value => typeof value === 'object' && typeof value?.name === 'string');
  }

  function entryRows(entries, { heading } = {}) {
    if (!entries?.length) return '';
    return `<section class="library-entries">${heading ? '<h2>' + heading + '</h2>' : ''}<ul>${entries.map(entry => {
      const date = dateFor(entry.fields?.occurred_on || entry.occurred_at);
      if (entry.type === 'person.observation') {
        const data = view.data?.organization || view.data;
        const person = linkedEntities(entry, data.entities || (data.entity ? [data.entity] : []))[0];
        const source = sourceIsExact(entry.source) ? personSource(entry, `data-library-action="source" data-id="${esc(entry.id)}"`) : '';
        return `<li class="person-observation">
          <button type="button" data-library-action="entry" data-id="${esc(entry.id)}">
            <span><small>${esc(nameFor(person) || labelFor(entry))}${date ? ' · ' + esc(date) : ''}</small>
            <span class="person-lines">${esc(personDetails(entry).join('\n'))}</span></span>${icon('right',16)}
          </button>${source}</li>`;
      }
      return `<li><button type="button" data-library-action="entry" data-id="${esc(entry.id)}"><span><small>${esc(labelFor(entry))}${date ? ' · ' + esc(date) : ''}</small><strong>${esc(entry.summary)}</strong></span>${icon('right', 16)}</button></li>`;
    }).join('')}</ul></section>`;
  }

  const localStatus = () => view.cached ? '<p class="library-note" role="status">'+esc(t('library.showingLocal'))+'</p>' : '';


  function sections(selected){
    if(selected==='browse'&&view?.kind==='browse'&&customCollections())return button(esc(t('library.backCollections')),'browse','class="library-back"');
    if(!memoryAvailable()&&(!spacesAvailable()||!collectionsAvailable()))return '';
    const choices=[['pages',t('nav.spaces'),spacesAvailable()],['browse',t('library.collections'),collectionsAvailable()],['memory',t('personal.title'),memoryAvailable()]];
    return `<nav class="library-sections" aria-label="${esc(t('nav.library'))}">${choices.filter(([, ,available])=>available).map(([key,name])=>
      button(esc(name),key,selected===key?'aria-current="page"':'')).join('')}</nav>`;
  }

  function browseControls() {
    const scope = [['', t('library.all')], ...Object.keys(kindIcons).map(key => [key, kindFor(key).plural])];
    const settings=button(esc(t('library.settingsButton')),'settings','class="library-settings" aria-label="'+esc(t('library.settings'))+'"','settings');
    const searchLabel=esc(t('library.searchFilmsPeopleBooks'));
    return `${title(t('nav.library'),'<div class="library-destinations">'+settings+'</div>')}
      ${sections('browse')}
      <form class="library-search" data-library-search>${icon('search', 18)}<input aria-label="${searchLabel}" type="search" name="query" maxlength="200" placeholder="${searchLabel}" value="${esc(view.query)}"><button type="submit">${esc(t('library.search'))}</button>${view.query?button(esc(t('library.clear')), 'clear-search', 'aria-label="'+esc(t('library.clearSearch'))+'"'):''}</form>
      <div class="library-filters" role="group" aria-label="${esc(t('library.collectionsGroup'))}">${scope.map(([value, label]) => button(esc(label), 'filter', `data-id="${value}" aria-pressed="${view.type === value}"`)).join('')}
      </div>`;
  }

  function browseResults() {
    const { entities = [], entries = [] } = view.data || {};
    const collection=view.type?kindFor(view.type).plural.toLowerCase():t('library.results');
    const emptyTitle = view.cached
      ? (view.query ? t('library.noLocalMatches') : t('library.noLocalEntries'))
      : (view.query ? t('library.noMatch',{collection}) : (view.type ? kindFor(view.type).empty : t('library.noEntriesYet')));
    const hint = view.type ? kindFor(view.type).hint : t('library.defaultHint');
    const emptyDetail = view.cached
      ? (view.query ? t('library.onlyLocalSearched') : t('library.accountMayHaveMore'))
      : (view.query ? t('library.queryNoMatch',{query:view.query}) : (view.type?hint:t('library.turnOnHint')));
    return `${localStatus()}
      ${entities.length ? '<div class="library-entities" aria-label="'+esc(t('library.collections'))+'">' + entities.map(entityButton).join('') + '</div>' : ''}
      ${entryRows(entries, { heading: view.query ? t('library.matchingEntries') : t('library.recentEntries') })}
      ${view.data && !entities.length && !entries.length ? `<div class="library-empty"><span>${icon(kindFor(view.type).icon, 25)}</span><h2>${esc(emptyTitle)}</h2><p>${esc(emptyDetail)}</p>${!view.query && !view.cached ? button(esc(t('library.backToNotes')), 'notes') : ''}</div>` : ''}`;
  }

  function entityMarkup() {
    const entity = view.data?.entity || view.entity;
    const kind = kindFor(entity?.type);
    return `${backButton(t('nav.library'))}${title(nameFor(entity) || t('library.collection'), '', `<span class="library-category">${icon(kind.icon, 18)}${esc(kind.singular)}</span>`)}
      ${localStatus()}${entryRows(view.data?.entries, { heading: t('library.timeline') })}${view.data && !view.data.entries?.length ? '<p class="library-note">'+esc(t('library.noEntriesHere'))+'</p>' : ''}`;
  }

  function recordMarkup() {
    const { organization, version } = view.data || {};
    const status = organizationLabel(organization) || (organization?.status === 'not_requested' ? t('library.notRequested') : '');
    const sameVersion = version === view.record.version;
    return `${backButton(stack.length ? t('nav.library') : t('nav.notes'))}${title(t('library.noteInLibrary'))}
      <div class="library-panel"><p class="library-quiet">${esc(t('library.noteVersion',{version:view.record.version}))}</p>
      ${status ? '<p>' + esc(status) + '</p>' : ''}
      ${organization?.status === 'needs_review' ? '<p class="library-note">'+esc(t('library.checkAssociations'))+'</p>' : ''}
      ${version && !sameVersion ? '<p class="library-note">'+esc(t('library.newerVersion',{version}))+'</p>' : ''}
      <div class="library-actions">${button(esc(t('library.openOriginal')), 'source', '', 'records')}${sameVersion && organization && !organization.excluded ? button(esc(t('library.stopAgentUse')), 'exclude') : ''}</div></div>
      ${entryRows(organization?.entries, { heading: t('library.entriesFromNote') })}${reviewMarkup(organization?.review)}`;
  }

  function reviewMarkup(items) {
    if (!items?.some(review => review.candidates?.length)) return '';
    return `<section class="library-review-choices"><h2>${esc(t('library.reviewAssociations'))}</h2>${items.map((review, index) => review.candidates?.length ? `<div class="library-panel">
      <p><strong>${esc(review.name)}</strong> — ${esc(t('library.whichMatchesKind',{kind:kindFor(review.type).singular}))}</p>
      <ul class="library-candidates">${review.candidates.map(entity => `<li><strong>${esc(nameFor(entity))}</strong><div class="library-actions">
        ${button(esc(t('library.inspect')), 'entity', `data-id="${esc(entity.id)}" aria-label="${esc(t('library.inspectName',{name:nameFor(entity)}))}"`)}
        ${button(esc(t('library.reviewLink')), 'review-link', `data-id="${esc(entity.id)}" data-review="${index}"`)}
      </div></li>`).join('')}</ul></div>` : '').join('')}</section>`;
  }

  function entryMarkup() {
    const { entry, entities = [] } = view;
    const date = dateFor(entry.fields?.occurred_on || entry.occurred_at);
    const linked = linkedEntities(entry, entities);
    const evidence = evidenceKinds[entry.evidence_kind] ? t(evidenceKinds[entry.evidence_kind]) : '';
    if (entry.type === 'person.observation') {
      const person = linked[0];
      const name = nameFor(person);
      const lines = personDetails(entry).filter(line => !entry.summary.includes(line));
      const source = sourceIsExact(entry.source) ? personSource(entry, 'data-library-action="source"', [entry.summary.trim(), ...lines]) : '';
      const timeline = entityID(person) ? button(esc(t('library.timeline')) + icon('right',14), 'entity', `data-id="${esc(entityID(person))}"`, 'person') : '';
      return `${backButton(t('library.back'))}${title(name || labelFor(entry),timeline)}
        <article class="library-panel library-entry-detail person-observation">
          <p class="library-quiet">${[date,evidence].filter(Boolean).map(esc).join(' · ')}</p>
          <p class="library-summary">${esc(entry.summary)}</p>
          ${lines.map(line => '<p>'+esc(line)+'</p>').join('')}
          ${source}
          <div class="library-actions">
            ${button(esc(t('library.shareEntry')), 'share', '', 'share')}
            ${button(esc(t('library.correctSummary')), 'edit')}
            ${button(esc(t('library.changeAssociation')), 'relink')}
            ${source ? button(esc(t('library.manageSource')), 'record') : ''}
          </div>
        </article>`;
    }
    return `${backButton(t('library.back'))}${title(labelFor(entry))}
      <article class="library-panel library-entry-detail">
        ${date || evidence ? `<p class="library-quiet">${[date, evidence].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
        <p class="library-summary">${esc(entry.summary)}</p>
        ${linked.length ? '<div class="library-links" aria-label="'+esc(t('library.linkedCollections'))+'">' + linked.map(entity => button(esc(nameFor(entity)), 'entity', `data-id="${esc(entityID(entity))}"`, kindFor(entity.type).icon)).join('') + '</div>' : ''}
        <div class="library-actions">${button(esc(t('library.shareEntry')), 'share', 'class="library-primary"', 'share')}${button(esc(t('library.correctSummary')), 'edit')}${button(esc(t('library.changeAssociation')), 'relink')}</div>
      </article>
      ${sourceIsExact(entry.source) ? `<section class="library-source"><h2>${esc(t('library.source'))}</h2>${entry.source.quote ? '<blockquote>' + esc(entry.source.quote) + '</blockquote>' : ''}
        <div class="library-actions">${button(esc(t('library.openOriginalVersion',{version:entry.source.version})), 'source', '', 'records')}${button(esc(t('library.manageSource')), 'record')}</div></section>` : ''}`;
  }

  function changeMarkup() {
    const change = view.data;
    if (!change) return backButton(t('library.back')) + title(t('library.reviewChange'));
    const summary = change.entry?.summary || view.context?.entry?.summary;
    const destination = change.entity || view.context?.entity;
    const operation = change.operation;
    const heading = operation === 'correct' ? t('library.correctHeading') : operation === 'relink' ? t('library.relinkHeading') : t('library.excludeHeading');
    const canConfirm = isPending(change);
    const confirmation = change.status === 'applied';
    const source = proposalSource(change);
    const blocked = operation === 'exclude_source' ? !sourceIsExact(source) : !summary || (operation === 'relink' ? !destination?.name : operation !== 'correct' || !change.summary);
    return `${backButton(t('library.back'))}${title(t('library.reviewChange'))}
      <section class="library-panel library-review"><h2>${esc(heading)}</h2>
      ${summary && !confirmation ? '<p class="library-quiet">'+esc(t('library.currentEntry'))+'</p><p>' + esc(summary) + '</p>' : ''}
      ${operation === 'correct' ? '<p class="library-quiet">' + esc(t(confirmation ? 'library.updatedSummary' : 'library.proposedSummary')) + '</p><p>' + esc(change.summary) + '</p>' : ''}
      ${operation === 'relink' && destination?.name ? '<p class="library-quiet">'+esc(t('library.newAssociation'))+'</p><p>' + esc(nameFor(destination)) + ' · ' + esc(kindFor(destination.type).singular) + '</p>' : ''}
      ${operation === 'exclude_source' ? '<p>'+esc(t('library.excludeNote'))+'</p>' : ''}
      ${sourceIsExact(source) ? button(esc(t('library.openOriginalVersion',{version:source.version})), 'source', '', 'records') : ''}
      ${!canConfirm && !confirmation ? '<p role="status">' + esc(changeMessages[change.status] ? t(changeMessages[change.status]) : t('library.proposalGone')) + '</p>' : ''}
      ${confirmation ? '<p role="status">'+esc(t('library.changeApplied'))+'</p>' : ''}
      ${canConfirm ? `<div class="library-actions">${button(esc(t('library.confirmChange')), 'confirm', 'class="library-primary"' + (blocked ? ' disabled' : ''))}${button(esc(t('library.back')), 'back')}</div>` : ''}
      </section>`;
  }

  function editMarkup() {
    if (!edit) return '';
    const selected = edit;
    if (edit.kind === 'correct') {
      return `<form data-library-edit class="library-panel library-editor"><label>${esc(t('library.correctedSummaryLabel'))}<textarea name="summary" rows="4" required maxlength="600">${esc(selected.summary)}</textarea></label><div class="library-actions"><button class="library-primary" type="submit">${esc(t('library.reviewCorrection'))}</button>${button(esc(t('library.cancel')), 'cancel')}</div></form>`;
    }
    const findLabel=esc(t('library.findCollection'));
    return `<section class="library-panel library-editor"><form class="library-search" data-library-find><input aria-label="${findLabel}" name="name" type="search" required maxlength="200" placeholder="${esc(t('library.findCollectionPlaceholder'))}" value="${esc(selected.query)}"><button type="submit">${esc(t('library.find'))}</button></form>
      ${selected.results?.length ? '<ul class="library-candidates">' + selected.results.map(entity => `<li><span><strong>${esc(nameFor(entity))}</strong> <small>${esc(kindFor(entity.type).singular)}</small></span>${button(esc(t('library.reviewLink')), 'propose-link', `data-id="${esc(entity.id)}" aria-label="${esc(t('library.reviewLinkTo',{name:nameFor(entity)}))}"`)}</li>`).join('') + '</ul>' : selected.results ? '<p>'+esc(t('library.noMatchingCollections'))+'</p>' : ''}
      ${button(esc(t('library.cancel')), 'cancel')}</section>`;
  }

  function render(preserveScroll = false) {
    if (!current() || !active || !view) return;
    const priorScroll = root.scrollTop;
    const anchor = preserveScroll && priorScroll > 0
      ? [...root.querySelectorAll('[data-library-action="entry"]')].find(node => node.getBoundingClientRect().bottom > root.getBoundingClientRect().top)
      : null;
    const anchorTop = anchor?.getBoundingClientRect().top;
    const focus = document.activeElement;
    const headingFocused = root.querySelector('h1') === focus;
    const currentInput = root.contains(focus) && focus.matches('input, textarea') ? [focus.name, focus.value] : null;
    const currentButton = root.contains(focus) && focus.dataset.libraryAction ? [focus.dataset.libraryAction, focus.dataset.id] : null;
    root.setAttribute('aria-busy', String(busy || loading));
    const status = `${loadError ? `<p class="library-note" role="status">${esc(loadError)}</p>${button(esc(t('library.tryAgain')), 'retry')}` : ''}
      ${loading ? '<p role="status" class="library-note">'+esc(t('library.loading'))+'</p>' : ''}
      ${message ? '<p class="library-note" role="status">' + esc(message) + '</p>' : ''}
      ${view.data?.next_cursor && !loading ? button(esc(t('library.loadMore')), 'more', 'class="library-more"') : ''}`;
    if (view.kind === 'browse') {
      const results = browseResults() + status;
      const mounted = preserveScroll && root.querySelector('[data-library-browse-results]');
      if (mounted) mounted.innerHTML = results;
      else root.innerHTML = `<div class="library-content${spacesAvailable()?' library-collections':''}">${browseControls()}<div data-library-browse-results>${results}</div></div>`;
    } else {
      const content = view.kind === 'entity' ? entityMarkup() : view.kind === 'record' ? recordMarkup() : view.kind === 'entry' ? entryMarkup() : changeMarkup();
      root.innerHTML = `<div class="library-content">${content}${editMarkup()}${status}</div>`;
    }
    if (preserveScroll) root.scrollTop = priorScroll;
    if (anchor) {
      const replacement = [...root.querySelectorAll('[data-library-action="entry"]')].find(node => node.dataset.id === anchor.dataset.id);
      if (replacement) root.scrollTop += replacement.getBoundingClientRect().top - anchorTop;
    }
    if (busy) root.querySelectorAll('button, textarea, input').forEach(node => { node.disabled = true; });
    if (currentInput) {
      const input = root.querySelector(`[name="${currentInput[0]}"]`);
      if (input && input !== focus) { input.value = currentInput[1]; input.focus({ preventScroll: true }); }
    } else if (currentButton) {
      const target = [...root.querySelectorAll('[data-library-action]')].find(node => node.dataset.libraryAction === currentButton[0] && node.dataset.id === currentButton[1]);
      target?.focus({ preventScroll: true });
    } else if (headingFocused) {
      root.querySelector('h1')?.focus({ preventScroll: true });
    }
  }

  async function run(operation) {
    if (!current() || !active || busy) return;
    const selected = view;
    const valid = () => current() && active && view === selected;
    busy = true;
    clearTimeout(pollTimer);
    message = '';
    render();
    try {
      await operation(valid);
    } catch (error) {
      if (valid()) {
        const state = { version_conflict: 'stale', library_proposal_expired: 'expired', scope_denied: 'revoked' }[error.code];
        if (state) {
          if (view.kind === 'change' && view.data) {
            view.data = { ...view.data, status: state };
            stack = [{ kind: 'browse', query: '', type: '' }];
          } else {
            message = t(changeMessages[state]);
          }
        } else {
          message = t('library.changeNotConfirmed');
        }
      }
    } finally {
      if (valid()) { busy = false; render(); }
    }
  }

  function entityValues() {
    if (view.kind === 'entry') return view.entities.concat((view.entry.entities || []).filter(entity => typeof entity === 'object'));
    const organization = view.data?.organization;
    if (organization) return [...(organization.entities || []), ...(organization.review || []).flatMap(review => review.candidates || [])];
    return view.data?.entities || [];
  }

  function propose(body, context) {
    return run(async valid => {
      const signature = JSON.stringify(body);
      if (mutation?.signature !== signature) mutation = { signature, key: crypto.randomUUID() };
      const data = await call('/library/changes', { method: 'POST', body, idempotencyKey: mutation.key });
      if (!valid()) return;
      if (!UUID.test(data.id || '') || data.operation !== body.operation || data.target_id !== body.target_id || data.expected_revision !== body.expected_revision) throw new Error(t('library.proposalNotVerified'));
      show({ kind: 'change', id: data.id, data, context });
    });
  }

  function proposalSource(change) {
    return change?.operation === 'exclude_source' ? { record_id: change.target_id, version: change.expected_revision } : change?.entry?.source || view.context?.entry?.source;
  }

  const originals = () => {
    if (view.kind === 'entry') return view.entry.source;
    if (view.kind === 'record') return { record_id: view.record.id, version: view.record.version };
    return proposalSource(view.data);
  };

  root.addEventListener('submit', event => {
    if (!current() || !active || busy) return;
    event.preventDefault();
    if (event.target.matches('[data-library-search]')) {
      view.query = event.target.elements.query.value.trim();
      view.data = null;
      view.cached = false;
      void load();
    } else if (event.target.matches('[data-library-edit]')) {
      const summary = event.target.elements.summary.value.trim();
      if (!summary) return;
      edit.summary = summary;
      const { entry } = view;
      void propose({ operation: 'correct', target_id: entry.id, expected_revision: entry.revision, summary }, { entry });
    } else if (event.target.matches('[data-library-find]')) {
      const query = event.target.elements.name.value.trim();
      if (!query) return;
      edit.query = query;
      void run(async valid => {
        const response = await call('/library/search', { method: 'POST', body: { query, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', limit: PAGE_SIZE } });
        if (valid()) {
          const candidates = { 'film.watch': ['film', 'person'], 'book.reading': ['book', 'person'], 'person.observation': ['person'] }[view.entry.type] || [];
          edit.results = (response.entities || []).filter(entity => candidates.includes(entity.type) && !view.entry.entities?.some(link => entityID(link) === entity.id));
        }
      });
    }
  }, { signal: events.signal });

  function syncWordPin(){
    const control=root.querySelector('[data-page=pin][data-id=words]');
    if(!control||!current())return;
    const focused=control===document.activeElement;
    const card=control.closest('.space-card');
    if(card){
      const grid=card.parentElement;
      const next=wordPin.pinned?grid.firstElementChild:grid.querySelector('.space-card:has([data-page=pin]:not([data-id=words])[aria-pressed=false])');
      if(next!==card)grid.insertBefore(card,next);
    }
    refreshSpacePin(control,wordsSpace(wordPin.pinned),focused);
  }
  root.addEventListener('click', event => {
    if (event.defaultPrevented || !current() || !active || busy) return;
    const words=event.target.closest('button[data-id=words]');
    if(words && wordsAvailable()){
      if(words.dataset.page==='pin')return wordPin.set(!wordPin.pinned);
      return show({kind:'pages',id:'words',sort:words.dataset.sort},{remember:false});
    }
    const control = event.target.closest('[data-library-action]');
    if (!control) return;
    const id = control.dataset.id;
    switch (control.dataset.libraryAction) {
      case 'memory':
        if(view.kind!=='memory'&&memoryAvailable()&&(!pages?.canLeave||pages.canLeave()))show({kind:'memory'},{remember:false});
        return;
      case 'pages':
        if(view.kind!=='pages'&&spacesAvailable()&&(!pages?.canLeave||pages.canLeave()))show({kind:'pages'},{remember:false});
        return;
      case 'browse':
        if(customCollections()){if(view.kind!=='collections')show({kind:'collections'},{remember:false});return;}
        if(view.kind!=='browse'&&collectionsAvailable())show({kind:'browse',type:'',query:''},{remember:false});
        return;
      case 'notes': return onNotes();
      case 'settings': return onSettings();
      case 'back': {
        const previous = stack.pop();
        if (!previous) return onNotes();
        show(previous, { remember: false });
        return;
      }
      case 'clear-search': {
        const input=root.querySelector('[data-library-search] input');
        input.value='';
        input.focus({ preventScroll:true });
        view.query='';
        view.data=null;
        view.cached=false;
        return void load();
      }
      case 'filter':
        if (id === view.type) return;
        view.type = id;
        view.data = null;
        view.cached = false;
        return void load();
      case 'entity': {
        const entity = entityValues().find(value => value.id === id);
        return show({ kind: 'entity', id, entity });
      }
      case 'entry': {
        const data = view.data?.organization || view.data;
        const entry = data?.entries?.find(value => value.id === id);
        if (entry) return show({ kind: 'entry', entry, entities: data.entities || (data.entity ? [data.entity] : []) });
        return;
      }
      case 'record': {
        const source = view.entry?.source;
        if (sourceIsExact(source)) return show({ kind: 'record', record: { id: source.record_id, version: source.version } });
        return;
      }
      case 'source': {
        const data = view.data?.organization || view.data;
        const source = id ? data?.entries?.find(entry => entry.id === id)?.source : originals();
        if (sourceIsExact(source)) return onOriginal(source);
        return;
      }
      case 'share': return share(libraryShareRecord(view.entry));
      case 'edit':
        edit = { kind: 'correct', summary: view.entry.summary };
        render();
        return root.querySelector('[name="summary"]')?.focus();
      case 'relink':
        edit = { kind: 'relink', query: '' };
        render();
        return root.querySelector('[name="name"]')?.focus();
      case 'cancel':
        edit = null;
        return render();
      case 'exclude':
        if (view.data?.version === view.record.version) return void propose({ operation: 'exclude_source', target_id: view.record.id, expected_revision: view.record.version }, {});
        return;
      case 'propose-link': {
        const entity = edit?.results?.find(value => value.id === id);
        const { entry } = view;
        if (entity) return void propose({ operation: 'relink', target_id: entry.id, expected_revision: entry.revision, entity_id: entity.id }, { entry, entity });
        return;
      }
      case 'review-link': {
        const organization = view.data?.organization;
        const review = organization?.review?.[Number(control.dataset.review)];
        const entry = organization?.entries?.find(value => value.id === review?.entry_id);
        const entity = review?.candidates?.find(value => value.id === id);
        if (entry && entity) return void propose({ operation: 'relink', target_id: entry.id, expected_revision: entry.revision, entity_id: entity.id }, { entry, entity });
        return;
      }
      case 'confirm':
        return void run(async valid => {
          if (!isPending(view.data)) return;
          view.confirmKey ||= crypto.randomUUID();
          const result = await call('/library/changes/' + encodeURIComponent(view.id) + '/confirm', { method: 'POST', body: {}, idempotencyKey: view.confirmKey });
          if (!valid()) return;
          if (result.id !== view.id || result.status !== 'applied') throw new Error(t('library.changeNotConfirmedByService'));
          view.data = { ...view.data, ...result };
          stack = [{ kind: 'browse', query: '', type: '' }];
          for (const key of cache.keys()) {
            if (key === 'browse' || key.startsWith('collection')) cache.delete(key);
          }
          onChanged();
        });
      case 'more': return void load({ page: true });
      case 'retry': return void load({ page: retryPage });
    }
  }, { signal: events.signal });

  function refresh() {
    if(active&&view?.kind==='memory')return pages?.refresh();
    if(active&&view?.kind==='collections')return pages?.refresh();
    if (active && !flight && !busy && !view?.paged && ['browse', 'entity'].includes(view?.kind)) void load({quiet:!!view.data,remoteOnly:!!view.data});
  }
  function syncSections() {
    if (!current() || !active || view?.kind !== 'browse'||customCollections()) return;
    const search = root.querySelector('[data-library-search]');
    if (!search) return;
    // Late configuration must not replace a focused search field or discard a query.
    const tabs = root.querySelector('.library-sections');
    const available = spacesAvailable() && collectionsAvailable();
    if (available && !tabs) search.insertAdjacentHTML('beforebegin', sections('browse'));
    if (!available) tabs?.remove();
    search.closest('.library-content')?.classList.toggle('library-collections', available);
  }
  const relabel=()=>{if(!current()||!active||!view)return;if(view.kind==='pages'||view.kind==='collections'||view.kind==='memory'){if(pages?.canLeave?.()===false)return;const sub=pages?.snapshot?.();show(view,{remember:false,initial:{...(sub||{}),scroll:root.scrollTop}});}else render();};
  window.addEventListener('tormie-interface-change',relabel,{signal:events.signal});
  return { open, close, refresh, syncSections, syncWordPin, canLeave:()=>pages?.canLeave()??true, moved:row=>pages?.moved(row), dispose() { close(); disposed = true; events.abort(); root.replaceChildren(); } };
}
