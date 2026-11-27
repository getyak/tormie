// Only explicit shared-workspace routes can cross the native credential boundary.
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const id = `(?:${uuid}|tormie)`;
const routes = [
  ['GET', /^records\/share-stats$/],
  ['GET|PUT', /^privacy$/],
  ['GET|PATCH', /^library\/settings$/],
  ['POST', /^library\/(?:captures|search|recall|changes)$/],
  ['GET', new RegExp(`^library/(?:entities/${uuid}|records/${uuid}/organization|changes/${uuid})$`, 'i')],
  ['POST', new RegExp(`^library/changes/${uuid}/confirm$`, 'i')],
  ['GET', /^capability-library$/],
  ['GET|PATCH', /^workspace-setup$/],
  ['GET|POST', /^skills$/],
  ['GET|PATCH', new RegExp(`^skills/${uuid}$`, 'i')],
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
  ['GET', /^(config|auth\/session|tags|sync|assets|conversation|conversation-agents|conversations|messages|agents|onboarding)$/],
  ['POST', /^(records|assets|messages|agent\/run|conversations|agents|auth\/email\/password|auth\/link\/native(?:\/complete)?|voice\/transcribe)$/],
  ['GET', /^records\/trash$/],
  ['POST', new RegExp(`^records/${uuid}/restore$`, 'i')],
  ['GET', /^record-work$/], ['GET', /^conversations\/card-context$/],
  ['GET|PATCH', new RegExp(`^conversations/${uuid}(?:/context)?$`, 'i')],
  ['GET', new RegExp(`^messages/${uuid}/(?:inspection|memory)$`, 'i')],
  ['GET', /^records$/], ['PUT', /^onboarding$/],
  ['GET', new RegExp(`^records/${uuid}$`, 'i')],
  ['PATCH|DELETE', new RegExp(`^records/${uuid}$`, 'i')],
  ['POST', new RegExp(`^records/${uuid}/(?:feedback|transcript)$`, 'i')],
  ['GET', new RegExp(`^assets/${uuid}(?:/preview)?$`, 'i')],
  ['GET|POST', new RegExp(`^records/${uuid}/transcription$`, 'i')],
  ['GET', new RegExp(`^assets/${uuid}/waveform$`, 'i')],
  ['PUT', new RegExp(`^messages/${uuid}/reaction$`, 'i')],
  ['GET', new RegExp(`^agents/${id}(?:/conversation)?$`, 'i')],
  ['GET|PATCH', new RegExp(`^agents/${id}/card-tools$`, 'i')],
  ['GET', new RegExp(`^agents/${id}/connection-presets$`, 'i')],
  ['GET|POST', new RegExp(`^agents/${id}/connections$`, 'i')],
  ['DELETE', new RegExp(`^agents/${id}/connections/${uuid}$`, 'i')],
  ['POST', new RegExp(`^agents/${id}/connections/${uuid}/(?:connect|call)$`, 'i')],
  ['PUT', new RegExp(`^agents/${id}/connections/${uuid}/policy$`, 'i')],
  ['GET|PUT', new RegExp(`^(?:agent-space|agents/${id}/space)$`, 'i')],
  ['GET', new RegExp(`^(?:agent-space|agents/${id}/space)/versions/[0-9]+$`, 'i')],
  ['GET|POST', new RegExp(`^(?:agent-space|agents/${id})/tasks$`, 'i')],
  ['GET|PUT|DELETE', new RegExp(`^(?:agent-space|agents/${id})/tasks/${uuid}$`, 'i')],
  ['GET', new RegExp(`^(?:agent-space|agents/${id})/tasks/${uuid}/runs$`, 'i')],
  ['POST', new RegExp(`^(?:agent-space|agents/${id})/tasks/${uuid}/run$`, 'i')],
  ['GET|DELETE', new RegExp(`^runs/${uuid}$`, 'i')],
  ['POST', new RegExp(`^runs/${uuid}/(?:cancel|retry|tools/${uuid}/decision)$`, 'i')],
];
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
export const MAX_ACCOUNT_ASSET_BYTES = 32 * 1024 * 1024;
export async function handleAccountAPI({ account, store, epoch, path, method = 'GET', body, headers = {} }) {
  const session = account.session;
  const pinned = () => session && account.session === session && account.current(epoch, store) && account.store === store;
  if (!pinned()) throw fail('The account changed. Open this workspace again.', 409);
  if (typeof path !== 'string' || !/^\/?[a-z][a-z0-9_/-]*(?:\?[^#\\]*)?$/i.test(path)) throw fail('This shared account route is unavailable.', 404);
  path = path.replace(/^\//, '');
  const separator = path.indexOf('?');
  const pathname = separator < 0 ? path : path.slice(0, separator);
  const query = separator < 0 ? '' : path.slice(separator + 1);
  if (!routes.some(([methods, expression]) => methods.split('|').includes(method) && expression.test(pathname))) throw fail('This shared account route is unavailable.', 404);
  const params = new URLSearchParams(query), seen = new Set();
  const imagePreview=new RegExp(`^assets/${uuid}/preview$`,'i').test(pathname);
  const exactSkill=new RegExp(`^skills/${uuid}$`,'i').test(pathname);
  const contextParams=imagePreview?['size']:pathname==='conversations/card-context'?['record_id','version','coordinate','space_version']:pathname==='conversations'?['view','archived','activity']:pathname==='record-work'?['record_ids']:pathname==='records'&&method==='GET'?['match','captured_from','captured_before','sort']:exactSkill?['version']:[];
  for (const [name] of params) {
    if(imagePreview&&name!=='size')throw fail('This image preview query is unavailable.');
    if (![...contextParams,'limit','cursor','q','tag','conversation_id','agent_id','before','after','unattached','start','end'].includes(name) || seen.has(name)) throw fail('This account query is unavailable.');
    seen.add(name);
  }
  if(imagePreview&&params.has('size')&&!['480','960','1600'].includes(params.get('size')))throw fail('Choose a supported image preview size.');
  if(exactSkill&&params.has('version')&&(!/^[1-9]\d*$/.test(params.get('version'))||!Number.isSafeInteger(Number(params.get('version')))))throw fail('Use an exact positive Skill version.');
  if(params.has('start')||params.has('end')){
    const start=Number(params.get('start')),end=Number(params.get('end'));
    if(!pathname.endsWith('/waveform')||!params.has('start')||!params.has('end')||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start)throw fail('Choose a valid audio region.');
  }
  path = pathname + (params.size ? '?' + params.toString() : '');
  const safeHeaders = Object.fromEntries(Object.entries(headers).map(([key,value])=>[key.toLowerCase(),value]));
  for (const name of ['authorization','x-tormie-user-id']) if (safeHeaders[name] !== undefined) throw fail('Account authority cannot be supplied by this request.');
  const options = { method, body, receipt: safeHeaders['idempotency-key'], chatTools: safeHeaders['x-tormie-chat-tools'] === '1' };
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
    if (Buffer.byteLength(JSON.stringify(body)) > 2 * 1024 * 1024) throw fail('This account request is too large.', 413);
  }
  if (new RegExp(`^assets/${uuid}(?:/preview)?$`, 'i').test(pathname) && method === 'GET') options.binary = true;
  const result = await account.signedInRequest(path, options, epoch);
  if (!pinned()) throw fail('The account changed before this request finished.', 409);
  if (pathname === 'auth/link/native/complete') {
    if (!result?.user || result.user.id !== session.user.id) throw fail('The linked account could not be verified.', 401);
    await account.verifySession(epoch, true);
    if (!pinned()) throw fail('The account changed before linking finished.', 409);
  }
  // Credential-issuing routes are absent from the allowlist; never forward secrets.
  if (result && (Object.hasOwn(result,'access_token') || Object.hasOwn(result,'token'))) throw fail('The service returned an unexpected credential.', 502);
  if (result?.authorization_url) validateHandoff(result.authorization_url, account.origin, '/api/v1/connections/oauth/start', 'state');
  if (pathname === 'auth/link/native' && result?.url) validateHandoff(result.url, account.origin, '/api/v1/auth/link/native/start', 'ticket');
  return result;
}
function validateHandoff(value, origin, pathname, key) {
  let url; try { url = new URL(value); } catch { throw fail('The service returned an invalid authorization handoff.', 502); }
  if (url.origin !== origin || url.pathname !== pathname || url.username || url.password || url.hash || url.searchParams.size !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get(key) || '')) throw fail('The service returned an invalid authorization handoff.', 502);
}
