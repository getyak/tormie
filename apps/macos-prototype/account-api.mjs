import { runEventDecoder, beginChatRead, rememberChatContext, rememberChatReceipt } from './chat-read-cache.mjs';
import { beginHomeRead } from './library-home-cache.mjs';
import { clearLibraryBrowseCache, hasLibraryBrowseCache, rememberLibraryBrowse } from './library-browse-cache.mjs';

// Only explicit shared-workspace routes can cross the native credential boundary.
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const id = `(?:${uuid}|tormie)`;
const recordID = new RegExp(`^${uuid}$`, 'i');
const page = ['limit', 'cursor'];
const imageSize = { size: value => ['480', '960', '1600'].includes(value) };
const skillVersion = { version: value => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) };
const placeRecord = { record_id: value => recordID.test(value) };
const placeSearch = {
  ...placeRecord,
  q: value => value.trim().length > 0 && [...value].length <= 120,
  discover: value => value === '1',
  saved: value => value === '1',
};
function validateDerivedTextWrite(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['provider', 'text'].includes(key))) throw fail(400, 'invalid_derived_text', 'Provide derived text and a provider label.');
  if (typeof body.provider !== 'string' || !/^[a-z0-9-]{1,40}$/u.test(body.provider.trim())) throw fail(400, 'invalid_derived_text', 'Use a short provider label.');
  if (typeof body.text !== 'string' || !body.text.trim() || [...body.text].length > 120000) throw fail(400, 'invalid_derived_text', 'Use bounded non-empty derived text.');
}
function validateProductFeedback(body) {
  if (!onlyKeys(body, ['action', 'kind', 'subject', 'summary', 'confirmed_summary']) ||
      body.action !== 'feedback_file' || typeof body.summary !== 'string' || !body.summary.trim() ||
      body.confirmed_summary !== body.summary || typeof body.subject !== 'string' || typeof body.kind !== 'string') {
    throw fail('Review the feedback before sending it.');
  }
}

const routes = [
  ['POST', /^feedback$/, [], { checkBody: validateProductFeedback, chatTools: false, requiresReceipt: true }],
  ['GET|POST', /^reading-links$/],
  ['POST', /^reading-links\/revoke$/],
  ['GET|POST', /^personal-memory$/],
  ['GET', new RegExp(`^personal-memory/${uuid}$`, 'i')],
  ['POST', /^library\/collections\/(?:browse|films|log_film|read|schema|define|put|remove|settings)$/],
  ['POST', /^library\/contacts\/(?:search|save|dismiss|undo|notes)$/],
  ['POST', /^library\/contacts\/notes\/add$/, [], { requiresReceipt: true }],
  ['POST', /^personal-memory\/cards\/(?:save|dismiss|undo)$/],
  ['POST', /^library\/collections\/cards\/(?:save|dismiss|undo|refresh)$/],
  ['GET|POST', /^library\/words$/],
  ['GET|POST', /^library\/pages\/access$/],
  ['POST', /^library\/pages\/read$/, ['full','view'], { values:{full:value=>value==='1',view:value=>value==='1'} }],
  ['POST', /^library\/pages\/list$/, ['pins'], {values:{pins:value=>value==='1'}}],
  ['POST', /^library\/pages\/(?:history|create|update|state|delete|restore|rollback)$/],
  ['GET', /^places$/, ['record_id'], { values: placeRecord, error: 'Choose a saved note.' }],
  ['GET', /^places\/search$/, ['q', 'record_id', 'discover', 'saved'], { values: placeSearch, error: 'Search for a place by name.', checkQuery: validatePlaceSearch }],
  ['PUT', new RegExp(`^records/${uuid}/places$`, 'i'), [], { checkBody: validatePlaceWrite }],
  ['GET', /^records\/month-counts$/, ['days']],
  ['GET', /^records\/share-stats$/],
  ['GET|PUT', /^privacy$/],
  ['GET|PUT', /^account\/avatar$/],
  ['GET|PATCH', /^library\/settings$/],
  ['POST', /^library\/(?:captures|search|recall|changes)$/],
  ['GET', new RegExp(`^library/entities/${uuid}$`, 'i'), page],
  ['GET', new RegExp(`^library/(?:records/${uuid}/organization|changes/${uuid})$`, 'i')],
  ['POST', new RegExp(`^library/changes/${uuid}/confirm$`, 'i')],
  ['GET', /^capability-library$/],
  ['GET|PATCH', /^workspace-setup$/],
  ['GET|POST', /^skills$/],
  ['POST', /^(?:link-import\/preview|skills\/import|writing\/references)$/],
  ['GET', new RegExp(`^skills/${uuid}$`, 'i'), ['version'], { values: skillVersion, error: 'Use an exact positive Skill version.' }],
  ['PATCH', new RegExp(`^skills/${uuid}$`, 'i')],
  ['POST', new RegExp(`^skills/${uuid}/read$`, 'i')],
  ['GET', /^capability-migrations$/],
  ['POST', /^capability-migrations\/(?:skills|links)$/],
  ['GET|PATCH', new RegExp(`^agents/${id}/capabilities$`, 'i')],
  ['POST', new RegExp(`^agents/${id}/(?:capabilities/validate|skills/read)$`, 'i')],
  ['GET', /^connection-catalog$/],
  ['GET|POST', /^connections$/],
  ['PATCH|DELETE', new RegExp(`^connections/${uuid}$`, 'i')],
  ['POST', new RegExp(`^connections/${uuid}/connect$`, 'i')],
  ['GET', /^auth\/devices$/],
  ['POST', /^auth\/devices\/sign-out-others$/],
  ['DELETE', new RegExp(`^auth/devices/${uuid}$`, 'i')],
  ['GET', /^tokens$/, ['history'], { values: { history: value => value === '1' }, error: 'Refresh developer credentials without a history filter.' }],
  ['POST', /^tokens$/, [], { checkBody: validateDeveloperCredential }],
  ['DELETE', /^tokens\/[a-f0-9]{24}$/],
  ['POST', /^auth\/cli\/device\/(?:inspect|approve)$/, [], { checkBody: validateCLIDeviceCode }],
  ['GET', /^(config|auth\/session|tags|conversation|conversation-agents|agents|onboarding)$/],
  ['GET', /^agenda$/, ['record_id'], {values:placeRecord,error:'Choose a saved note.'}],
  ['PUT', /^agenda$/],
  ['GET', /^sync$/, page],
  ['GET', /^assets$/, [...page, 'unattached']],
  ['PUT', new RegExp(`^assets/${uuid}/derived-text$`, 'i'), [], { checkBody: validateDerivedTextWrite }],
  ['GET', /^conversations$/, [...page, 'q', 'view', 'archived', 'activity', 'directory_scope'], {
    values: {directory_scope: value => ['chat', 'notes'].includes(value)}, error: 'Choose chats or note discussions.',
  }],
  ['GET', /^messages$/, [...page, 'conversation_id', 'around', 'timeline'],
    {values:{timeline:value=>value==='0'||/^[\w-]{22}(?:\.[\w-]{22}){0,99}$/.test(value)},error:'Invalid saved message versions.'}],
  ['POST', /^(records|assets|messages|agent\/run|conversations|agents|auth\/email\/password|auth\/link\/native(?:\/complete)?|voice\/transcribe)$/],
  ['POST', /^messages\/message-only$/, [], { chatTools: false, checkBody: validateMessageOnly }],
  ['POST', /^records\/import$/],
  ['GET', /^records\/trash$/, page],
  ['POST', new RegExp(`^records/${uuid}/restore$`, 'i')],
  ['GET', /^record-work$/, ['record_ids']],
  ['GET', /^conversations\/card-context$/, ['record_id', 'version', 'coordinate', 'agent_id', 'space_version', 'reuse_across_agents']],
  ['GET|PATCH', new RegExp(`^conversations/${uuid}(?:/context)?$`, 'i')],
  ['GET', new RegExp(`^messages/${uuid}/(?:inspection|memory|note-edit)$`, 'i')],
  ['GET', /^records$/, [...page, 'q', 'tag', 'match', 'search_order', 'timezone', 'captured_from', 'captured_before', 'sort', 'include_replies', 'if_revision'], {
    values: { if_revision: value => /^[a-f0-9]{64}$/u.test(value) }, error: 'Use a confirmed Notes revision.',
    checkQuery: params => {
      if (params.has('search_order') && params.get('search_order') !== 'exact_first') throw fail('Choose a supported Notes search order.');
    },
  }],
  ['PUT', /^onboarding$/],
  ['GET|PUT|POST', /^writing-companion$/],
  ['POST', /^writing-companion\/session$/],
  ['GET', new RegExp(`^records/${uuid}$`, 'i')],
  ['GET|PUT', new RegExp(`^records/${uuid}/links$`, 'i'), ['version'], { values:{version:skillVersion.version} }],
  ['GET', new RegExp(`^records/${uuid}/related$`, 'i'), ['version', 'coordinate'], { values: {
    version: skillVersion.version, coordinate: value => ['original_text', 'derived_transcript'].includes(value),
  }, error: 'Choose an exact saved note version.' }],
  ['GET', new RegExp(`^records/${uuid}/versions$`, 'i'), ['before_version']],
  ['GET', new RegExp(`^records/${uuid}/versions/[0-9]+$`, 'i')],
  ['POST', new RegExp(`^records/${uuid}/(?:text-restoration|note-edit|transcript-review)$`, 'i')],
  ['PATCH|DELETE', new RegExp(`^records/${uuid}$`, 'i')],
  ['POST', new RegExp(`^records/${uuid}/(?:feedback|transcript|timed-transcription)$`, 'i')],
  ['GET', new RegExp(`^assets/${uuid}$`, 'i'), [], { binary: true }],
  ['GET', new RegExp(`^assets/${uuid}/preview$`, 'i'), ['size'], { binary: true, values: imageSize, error: 'Choose a supported image preview size.' }],
  ['GET|POST', new RegExp(`^records/${uuid}/transcription$`, 'i')],
  ['GET', new RegExp(`^assets/${uuid}/waveform$`, 'i'), ['start', 'end'], { checkQuery: validateWaveformRange }],
  ['PUT', new RegExp(`^messages/${uuid}/reaction$`, 'i')],
  ['GET', new RegExp(`^agents/${id}(?:/conversation)?$`, 'i')],
  ['GET|PATCH', new RegExp(`^agents/${id}/card-tools$`, 'i')],
  ['POST', /^card-tools\/call$/, [], { checkBody: validateCitationRead }],
  ['GET', new RegExp(`^agents/${id}/connection-presets$`, 'i')],
  ['GET|POST', new RegExp(`^agents/${id}/connections$`, 'i')],
  ['DELETE', new RegExp(`^agents/${id}/connections/${uuid}$`, 'i')],
  ['GET', new RegExp(`^agents/${id}/connections/${uuid}/calls/${uuid}$`, 'i')],
  ['POST', new RegExp(`^agents/${id}/connections/${uuid}/(?:connect|call)$`, 'i')],
  ['PUT', new RegExp(`^agents/${id}/connections/${uuid}/policy$`, 'i')],
  ['GET|PUT', new RegExp(`^(?:agent-space|agents/${id}/space)$`, 'i')],
  ['GET|PATCH', new RegExp(`^agents/${id}/workspace$`, 'i')],
  ['GET', new RegExp(`^agents/${id}/workspace/(?:export|proposals|heartbeat)$`, 'i')],
  ['GET|POST', new RegExp(`^agents/${id}/workspace/grants$`, 'i')],
  ['DELETE', new RegExp(`^agents/${id}/workspace/grants/${uuid}$`, 'i')],
  ['PATCH', new RegExp(`^agents/${id}/workspace/settings$`, 'i')],
  ['POST', new RegExp(`^agents/${id}/workspace/(?:import(?:/preview)?|bootstrap|restore|enroll|proposals/${uuid}/review|heartbeat/[a-z0-9_-]{1,80})$`, 'i')],
  ['GET', new RegExp(`^agents/${id}/space/memory/${uuid}$`, 'i'), ['before'], { values: {before: skillVersion.version} }],
  ['PATCH', new RegExp(`^agents/${id}/space/memory/${uuid}$`, 'i')],
  ['GET', new RegExp(`^(?:agent-space|agents/${id}/space)/versions/[0-9]+$`, 'i')],
  ['GET|POST', new RegExp(`^(?:agent-space|agents/${id})/tasks$`, 'i')],
  ['GET|PUT|DELETE', new RegExp(`^(?:agent-space|agents/${id})/tasks/${uuid}$`, 'i')],
  ['GET', new RegExp(`^(?:agent-space|agents/${id})/tasks/${uuid}/runs$`, 'i')],
  ['POST', new RegExp(`^(?:agent-space|agents/${id})/tasks/${uuid}/run$`, 'i')],
  ['GET', /^agent-permissions$/],
  ['PATCH|DELETE', new RegExp(`^agent-permissions/${uuid}$`, 'i')],
  ['GET', new RegExp(`^runs/${uuid}/events$`, 'i'), [], {events:true}],
  ['GET', new RegExp(`^runs/${uuid}$`, 'i'), ['receipt'], {values:{receipt:value=>value==='1'},error:'Invalid reply receipt.'}],
  ['DELETE', new RegExp(`^runs/${uuid}$`, 'i')],
  ['POST', new RegExp(`^runs/${uuid}/(?:cancel|retry|answer|tools/${uuid}/decision)$`, 'i')],
];
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
export const MAX_ACCOUNT_ASSET_BYTES = 32 * 1024 * 1024;

function validatePlaceSearch(params) {
  if (params.has('record_id') ? params.has('q') || params.has('discover') || params.has('saved') : !params.has('q')) {
    throw fail('Choose a saved note for suggestions or search for a place by name.');
  }
}

function validatePlaceWrite(body) {
  if (!onlyKeys(body, ['role', 'selection_token']) || !['captured', 'mentioned'].includes(body.role) ||
    !(body.selection_token === null || (typeof body.selection_token === 'string' && body.selection_token.length > 0 && body.selection_token.length <= 24000))) {
    throw fail('Choose a place and its relationship to this note.');
  }
}

function validateWaveformRange(params) {
  if (!params.size) return;
  const start = Number(params.get('start')), end = Number(params.get('end'));
  if (!params.has('start') || !params.has('end') || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    throw fail('Choose a valid audio region.');
  }
}

function onlyKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
}

function validateMessageOnly(body) {
  if (!onlyKeys(body, ['id', 'conversation_id', 'text', 'agent_id', 'accept_while_replying']) ||
      typeof body.id !== 'string' || !recordID.test(body.id) ||
      typeof body.conversation_id !== 'string' || !recordID.test(body.conversation_id) ||
      typeof body.text !== 'string' || !body.text.trim() || Buffer.byteLength(body.text) > 256000 ||
      (body.agent_id !== undefined && body.agent_id !== 'tormie') ||
      (body.accept_while_replying !== undefined && typeof body.accept_while_replying !== 'boolean')) {
    throw fail('Send plain text to Tormie in Main to use only this message.');
  }
}

// The shared citation viewer can read one version. The upstream tool route
// also serves Agent tools and collection writes under other host policies.
function validateCitationRead(body) {
  const { name, arguments: args, scope } = body ?? {};
  if (!onlyKeys(body, ['name', 'arguments', 'scope']) || name !== 'tormie_notes_read' ||
      !onlyKeys(args, ['record_id', 'version', 'coordinate', 'source_hash', 'offset', 'length']) ||
      !onlyKeys(scope, ['kind', 'refs']) || scope.kind !== 'selected' ||
      !Array.isArray(scope.refs) || scope.refs.length !== 1) throw fail('Choose one exact source to preview.');
  const [ref] = scope.refs;
  if (!onlyKeys(ref, ['record_id', 'version']) ||
      typeof args.record_id !== 'string' || !recordID.test(args.record_id) ||
      !Number.isSafeInteger(args.version) || args.version < 1 ||
      ref.record_id !== args.record_id || ref.version !== args.version ||
      !Number.isSafeInteger(args.offset) || args.offset < 0 || args.offset > 1024 * 1024 || args.length !== 3000 ||
      (args.coordinate !== undefined && !['original_text', 'derived_transcript'].includes(args.coordinate)) ||
      (args.source_hash !== undefined && (typeof args.source_hash !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(args.source_hash)))) {
    throw fail('Choose one exact source to preview.');
  }
}

// Developer access on the shared Mac panel can issue a read-only notes
// credential or an assistant connector credential, and approve one CLI code.
function validateDeveloperCredential(body) {
  if (!onlyKeys(body, ['name', 'scopes', 'purpose', 'expires_in_days']) ||
      typeof body.name !== 'string' || !body.name.trim() || body.name.length > 100) {
    throw fail('Choose a credential name, capability and expiry.');
  }
  const days = body.expires_in_days;
  const connector = (body.purpose === 'connector' || body.purpose === 'agentroom') && !Object.hasOwn(body, 'scopes');
  const knowledge = !Object.hasOwn(body, 'purpose') && Array.isArray(body.scopes) &&
    body.scopes.length === 1 && body.scopes[0] === 'knowledge:read';
  if ((connector || knowledge) && Number.isInteger(days) && days >= 1 && days <= (connector ? 30 : 90)) return;
  throw fail('Choose a credential name, capability and expiry.');
}

function validateCLIDeviceCode(body) {
  if (!onlyKeys(body, ['user_code']) || typeof body.user_code !== 'string' ||
      !/^[A-HJ-NP-Z2-9 -]{8,24}$/i.test(body.user_code.trim())) {
    throw fail('Enter the code from your terminal.');
  }
}

export async function handleAccountAPI({ account, store, epoch, path, method = 'GET', body, headers = {}, signal, onEvent }) {
  const session = account.session;
  const pinned = () => session && account.session === session && account.current(epoch, store) && account.store === store;
  if (!pinned()) throw fail('The account changed. Open this workspace again.', 409);
  if (typeof path !== 'string' || !/^\/?[a-z][a-z0-9_/-]*(?:\?[^#\\]*)?$/i.test(path)) throw fail('This shared account route is unavailable.', 404);
  path = path.replace(/^\//, '');
  const separator = path.indexOf('?');
  const pathname = separator < 0 ? path : path.slice(0, separator);
  const query = separator < 0 ? '' : path.slice(separator + 1);
  const route = routes.find(([methods, expression]) => methods.split('|').includes(method) && expression.test(pathname));
  if (!route) throw fail('This shared account route is unavailable.', 404);
  const [, , allowedQuery = [], policy = {}] = route;
  const params = new URLSearchParams(query), seen = new Set();
  for (const [name, value] of params) {
    if (!allowedQuery.includes(name) || seen.has(name)) throw fail('This account query is unavailable.');
    const validate = policy.values?.[name];
    if (validate && !validate(value)) throw fail(policy.error);
    seen.add(name);
  }
  policy.checkQuery?.(params);
  path = pathname + (params.size ? '?' + params.toString() : '');
  const safeHeaders = Object.fromEntries(Object.entries(headers).map(([key,value])=>[key.toLowerCase(),value]));
  for (const name of ['authorization','x-tormie-user-id']) if (safeHeaders[name] !== undefined) throw fail('Account authority cannot be supplied by this request.');
  const options = { method, body, receipt: safeHeaders['idempotency-key'], chatTools: policy.chatTools !== false && safeHeaders['x-tormie-chat-tools'] === '1' };
  const unrestored = safeHeaders['x-tormie-require-unrestored'], jobs = safeHeaders['x-tormie-voice-jobs'];
  if (unrestored !== undefined) {
    if (unrestored !== '1' || method !== 'POST' || !/^records\/[a-f0-9-]{36}\/(?:transcription|timed-transcription|transcript|feedback)$/i.test(pathname))
      throw fail('Choose one original for this request.');
    options.requireUnrestored = true;
  }
  if (jobs !== undefined) {
    if (method !== 'POST' || pathname !== 'messages' || typeof jobs !== 'string' ||
        !/^[a-f0-9-]{36}(?:,[a-f0-9-]{36}){0,63}$/i.test(jobs)) throw fail('Choose the recordings for this message.');
    options.voiceJobs = jobs;
  }
  if (policy.requiresReceipt && !options.receipt) throw fail('Use a stable request identity.');
  if (options.receipt !== undefined && (typeof options.receipt !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(options.receipt))) throw fail('Use a valid stable request identity.');
  if (method === 'POST' && (pathname === 'assets' || (pathname === 'voice/transcribe' && (Buffer.isBuffer(body) || body instanceof Uint8Array)))) {
    if (!(Buffer.isBuffer(body) || body instanceof Uint8Array) || !body.length || body.length > MAX_ACCOUNT_ASSET_BYTES) throw fail('Choose an original file up to 32 MB.', 413);
    options.filename = safeHeaders['x-filename']; options.contentType = safeHeaders['content-type'] || 'application/octet-stream'; options.sha256 = safeHeaders['x-content-sha256'];
    if (options.filename !== undefined && (typeof options.filename !== 'string' || options.filename.length > 2048 || /[\r\n\0]/.test(options.filename))) throw fail('Use a valid original filename.');
    if (typeof options.contentType !== 'string' || /[\r\n\0]/.test(options.contentType)) throw fail('Use a valid original file type.');
    options.contentType = options.contentType.split(';', 1)[0].trim().toLowerCase();
    if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(options.contentType)) throw fail('Use a valid original file type.');
    if (options.sha256 !== undefined && !/^[a-f0-9]{64}$/.test(options.sha256)) throw fail('Use a valid original checksum.');
  } else if (body !== undefined) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || Buffer.isBuffer(body)) throw fail('Use an account request object.');
    for (const name of ['user_id','owner','account_id','access_token','token','origin']) if (Object.hasOwn(body,name)) throw fail('Account authority cannot be overridden.');
    const importArchive = method === 'POST' && /^agents\/(?:tormie|[0-9a-f-]{36})\/workspace\/import(?:\/preview)?$/i.test(pathname);
    if (Buffer.byteLength(JSON.stringify(body)) > (importArchive ? 8 : 2) * 1024 * 1024) throw fail('This account request is too large.', 413);
  }
  policy.checkBody?.(body);
  if (policy.binary) options.binary = true;
  if(pathname==='writing-companion'&&method==='POST')Object.assign(options,{signal,timeout:180000});
  if (policy.events) {
    if(typeof onEvent!=='function' || body!==undefined)throw fail('Use the reply stream.');
    Object.assign(options,{events:true,signal,timeout:24000});
  }
  const caps = account.configuration?.capabilities;
  const finishHome=beginHomeRead(store,pathname,method,body);
  const rememberBrowse = pathname === 'library/search' && method === 'POST'
    && (account.configuration ? caps?.desktop_application === true && caps.shared_library === true : hasLibraryBrowseCache(store))
    ? rememberLibraryBrowse(store, body) : null;
  const finishChatRead = method === 'GET' && beginChatRead(store,'/'+(policy.events?path.replace('/events','?receipt=1'):path));
  let result;
  try { result = await account.signedInRequest(path, options, epoch); }
  catch (error) {
    if(pinned()&&[401,403,404].includes(error.status))finishHome?.(null,error.status);
    if (finishChatRead && pinned()) finishChatRead(null,error.status);
    if (pathname === 'library/search' && pinned() && [401, 403, 404].includes(error.status)) clearLibraryBrowseCache(store);
    throw error;
  }
  if(policy.events){
    const decode=runEventDecoder(pathname.split('/')[1]);
    try{
      for await(const chunk of result.stream){
        for(const event of decode(chunk)){
          if(!pinned() || signal?.aborted)throw fail('The account changed.',409);
          if(event.result?.message)finishChatRead?.(event.result);
          await onEvent(event.frame);
        }
      }
    }finally{result.stream?.destroy();}
    return;
  }
  if (!pinned()) throw fail('The account changed before this request finished.', 409);
  if (pathname === 'auth/link/native/complete') {
    if (!result?.user || result.user.id !== session.user.id) throw fail('The linked account could not be verified.', 401);
    await account.verifySession(epoch, true);
    if (!pinned()) throw fail('The account changed before linking finished.', 409);
  }
  // The owner needs the one-time recipient credential from this exact issuance route.
  // Developer access shows a new credential once; the bridge never returns
  // interactive account credentials to the renderer.
  if (result && (Object.hasOwn(result,'access_token') || Object.hasOwn(result,'token'))) {
    const issuedWorkspaceGrant = method === 'POST' && /^agents\/(?:tormie|[0-9a-f-]{36})\/workspace\/grants$/i.test(pathname) &&
      !Object.hasOwn(result,'access_token') && /^[0-9a-f-]{36}$/i.test(result.grant?.id ?? '') && /^tmk_[A-Za-z0-9_-]{43}$/.test(result.token ?? '');
    const issuedDeveloperCredential = method === 'POST' && pathname === 'tokens' &&
      !Object.hasOwn(result,'access_token') && /^[a-f0-9]{24}$/.test(result.id ?? '') &&
      /^tmk_[A-Za-z0-9_-]{43}$/.test(result.token ?? '') &&
      typeof result.expires_at === 'string' && Number.isFinite(Date.parse(result.expires_at)) &&
      (result.created_at === undefined || (typeof result.created_at === 'string' && Number.isFinite(Date.parse(result.created_at)))) &&
      Array.isArray(result.scopes) && (((body.purpose === 'connector' || body.purpose === 'agentroom') &&
        result.scopes.length === 1 && result.scopes[0] === 'agentroom:connector') ||
        (Array.isArray(body.scopes) && result.scopes.length === body.scopes.length && body.scopes.every(scope => result.scopes.includes(scope))));
    const issuedMemoryGrant = method==='POST' && pathname==='personal-memory' && body?.action==='grant' &&
      !Object.hasOwn(result,'access_token') && /^[a-f0-9]{24}$/.test(result.id ?? '') &&
      /^tmk_[A-Za-z0-9_-]{43}$/.test(result.token ?? '') && typeof result.expires_at==='string' &&
      Number.isFinite(Date.parse(result.expires_at)) && Array.isArray(result.scopes) &&
      result.scopes.length===1 && result.scopes[0]==='profile:read';
    if (!issuedWorkspaceGrant && !issuedDeveloperCredential && !issuedMemoryGrant) throw fail('The service returned an unexpected credential.', 502);
  }
  if (result?.authorization_url) validateHandoff(result.authorization_url, account.origin, '/api/v1/connections/oauth/start', 'state');
  if (pathname === 'auth/link/native' && result?.url) validateHandoff(result.url, account.origin, '/api/v1/auth/link/native/start', 'ticket');
  rememberBrowse?.(result);
  if (finishChatRead) finishChatRead(result);
  if (pathname === 'privacy' || (method !== 'GET' && pathname.endsWith('/context'))) rememberChatContext(store,pathname,result);
  if (method === 'POST' && ['messages','messages/message-only'].includes(pathname)) rememberChatReceipt(store,body,result);
  if(method==='POST' && body?.action==='apply' && result?.applied && pathname==='records/'+result.record?.id+'/transcript-review'){
    try { account.rememberNoteRead?.(store,epoch,{records:[result.record],recordID:result.record.id}); }
    catch { /* Account sync will refresh the cache after a confirmed save. */ }
  }
  if(method==='GET'){
    const notePath=pathname.match(new RegExp(`^records/(${uuid})(?:/versions(?:/([0-9]+))?)?$`,'i'));
    try {
      if(pathname==='records'&&Array.isArray(result?.records))account.rememberNoteRead?.(store,epoch,{records:result.records});
      else if(notePath&&result?.record){
        const [,recordID,version]=notePath;
        const versions=version?(result.record.version===Number(version)?[result.record]:[]):Array.isArray(result.versions)?result.versions:[];
        account.rememberNoteRead?.(store,epoch,{records:version?[]:[result.record],versions,recordID});
      }
    } catch { /* A failed device cache write must not block a verified service read. */ }
  }
  if (method === 'POST' && /^library\/changes\/[^/]+\/confirm$/.test(pathname) && result?.status === 'applied') clearLibraryBrowseCache(store);
  if(pinned())finishHome?.(result);
  return result;
}
function validateHandoff(value, origin, pathname, key) {
  let url; try { url = new URL(value); } catch { throw fail('The service returned an invalid authorization handoff.', 502); }
  if (url.origin !== origin || url.pathname !== pathname || url.username || url.password || url.hash || url.searchParams.size !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get(key) || '')) throw fail('The service returned an invalid authorization handoff.', 502);
}
