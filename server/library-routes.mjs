import { collectionTools } from '../packages/knowledge/collection-tools.mjs';
import { pageTools } from '../packages/knowledge/page-tools.mjs';
import { fail, validateID } from './store.mjs';
import { libraryReadScopes, libraryWriteScopes, librarySearchInput, libraryRecallInput, libraryChangeInput, libraryReadInput } from '../packages/knowledge/library-tools.mjs';

function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) fail(400, 'invalid_library_input', 'Check the Library fields and try again.');
  return result.data;
}

function requireKey(value) {
  if (!/^[\x21-\x7e]{1,200}$/.test(value || '')) fail(400, 'idempotency_required', 'Use a stable Idempotency-Key for this Library action.');
  return value;
}

export async function libraryRoute(library, request, response, context) {
  const { path, method, session, origin, url, json, data, key, scope, sessionOnly, reauth, appOrigin } = context;
  if (!path.startsWith('/library/')) return false;
  const user = session.user_id;
  const requireRead = () => libraryReadScopes.forEach(value => scope(session, value));
  const requireLive = () => {
    const current = reauth();
    if (!current || current.user_id !== user || current.hash !== session.hash) fail(401, 'unauthorized', 'Sign in to the intended workspace.');
  };
  const send = (status, value) => { json(response, status, value); return true; };
  const read = async schema => parse(schema, await data(request, 16000));
  const ownerView = session.kind === 'session';

  if (path === '/library/words' && ['GET','POST'].includes(method)) {
    sessionOnly(session);
    const changeToken=()=>new Date().toISOString().slice(0,10)+'/'+library.db.prepare(
      "SELECT COALESCE(MAX(seq),0) AS seq FROM changes WHERE user_id=? AND entity='record'").get(user).seq;
    if(method==='GET')return send(200,{change_token:changeToken()});
    const args=await data(request,16000);
    requireLive();
    const result=await library.words.execute(user,args?.term?'tormie_notes_word_cards':'tormie_notes_words',args,{
      scope:{kind:'library'},budget:32768
    });
    requireLive();
    return send(200,{...result,change_token:changeToken()});
  }
  if(method==='POST'&&['/library/contacts/search','/library/contacts/save','/library/contacts/dismiss','/library/contacts/undo'].includes(path)){
    sessionOnly(session);
    const input=await data(request,65536);
    requireLive();
    const action=path.split('/').at(-1);
    return send(200,action==='search'?library.contacts.search(user,input)
      :library.contacts.decide(user,action,input,requireKey(key(request))));
  }
  if(method==='POST'&&['/library/contacts/notes','/library/contacts/notes/add'].includes(path)){
    sessionOnly(session);
    const input=await data(request,8192);
    requireLive();
    if(path.endsWith('/add'))
      return send(200,library.contacts.addMention(user,input,requireKey(key(request))));
    return send(200,library.contacts.notes(user,input));
  }
  if(method==='POST'&&path.startsWith('/library/collections/cards/')){
    sessionOnly(session);
    const action=path.slice('/library/collections/cards/'.length);
    if(!['save','dismiss','undo','refresh'].includes(action))fail(404,'not_found','Unknown collection card action.');
    const input=await data(request,65536);
    requireLive();
    return send(200,library.collectionCards.decide(user,action,input,requireKey(key(request))));
  }
  if(path==='/library/collections/settings'&&method==='POST'){
    sessionOnly(session);
    const settings=await data(request,1024);
    requireLive();
    if(!settings||Object.keys(settings).some(k=>k!=='mode'))fail(400,'invalid_collection','Check preferences.');
    return send(200,library.collections.settings(user,settings));
  }
  if(method==='POST'&&path.startsWith('/library/collections/')){
    const tool=collectionTools.find(item=>path==='/library/collections/'+item.action);
    if(!tool)fail(404,'not_found','Choose a collection operation.');
    tool.scopes.forEach(value=>scope(session,value));
    const input=await data(request,128000);
    requireLive();
    if(!ownerView&&!tool.readOnly&&library.collections.settings(user).mode!=='edit')
      fail(403,'collection_edit_denied','Enable collection editing in Library first.');
    return send(200,library.collections.execute(user,tool,input,{actor:ownerView?'owner':'api',key:tool.readOnly?undefined:requireKey(key(request))}));
  }
  if (path === '/library/pages/access') {
    sessionOnly(session);
    if(method==='GET'){
      const agents=context.pageAgents().filter(a=>a.id!=='tormie').map(a=>({
        id:a.id,name:a.name,host_name:a.host_name,mode:library.pages.access(user,undefined,a.id)
      }));
      return send(200,{mode:library.pages.access(user),agents});
    }
    if(method==='POST'){
      const input=await data(request,1024);
      requireLive();
      const agent=input.agent_id??'tormie';
      if(agent!=='tormie'&&!context.pageAgents().some(a=>a.id===agent))
        fail(404,'agent_not_found','Choose an Agent from this account.');
      if(!input.mode)fail(400,'invalid_page','Choose the Space access for this Agent.');
      return send(200,{mode:library.pages.access(user,input.mode,agent)});
    }
  }
  if (method==='POST' && path.startsWith('/library/pages/')) {
    const tool=pageTools.find(t=>path==='/library/pages/'+t.action);
    if(!tool)fail(404,'not_found','Page action not found.');
    tool.scopes.forEach(value=>scope(session,value));
    const input=await data(request,12_001_024);
    requireLive();
    return send(200,library.pages.execute(user,tool,input,{
      actor:ownerView?'owner':'api',key:tool.readOnly?undefined:requireKey(key(request)),
      recent:ownerView && url.searchParams.get('pins')!=='1',
      view:ownerView && url.searchParams.get('view')==='1',
      full:ownerView && url.searchParams.get('full')==='1'
    }));
  }
  if (path === '/library/settings') {
    sessionOnly(session);
    if (method === 'GET') return send(200, library.settingsView(user));
    if (method === 'PATCH') {
      const input = await data(request, 2048);
      requireLive();
      const { disclosure_version, ...settings } = input;
      const fields = Object.entries(settings);
      if (!fields.length || fields.some(([name,value]) => !['enabled','agent_read_enabled'].includes(name) || typeof value !== 'boolean')
        || (disclosure_version !== undefined && (settings.enabled !== true || typeof disclosure_version !== 'string'))) {
        fail(400, 'invalid_library_input', 'Choose a Library setting to update.');
      }
      library.setSettings(user, input);
      return send(200, library.settingsView(user));
    }
  }
  if (path === '/library/captures' && method === 'POST') {
    libraryWriteScopes.forEach(value => scope(session, value));
    const input = await data(request);
    requireLive();
    if ((input.kind && input.kind !== 'text') || input.assets?.length) fail(400, 'invalid_library_capture', 'Library capture supports original text. Save media through Notes.');
    const canOrganize = ownerView || libraryReadScopes.every(value => session.scopes.includes(value));
    const result = library.capture(user, input, requireKey(key(request)), {
      ownerView, canOrganize, saveOnly: request.headers['x-tormie-save-only'] === '1'
    });
    return send(201, result);
  }
  if (path === '/library/search' && method === 'POST') {
    requireRead(); const input = await read(librarySearchInput); requireLive();
    return send(200, library.search(user, input));
  }
  if (path === '/library/recall' && method === 'POST') {
    requireRead(); const input = await read(libraryRecallInput); requireLive();
    return send(200, library.recall(user, input));
  }
  if (path === '/library/changes' && method === 'POST') {
    requireRead(); scope(session, 'library:write'); const input = await read(libraryChangeInput); requireLive();
    const result = library.propose(user, input, requireKey(key(request)), session.kind === 'api' ? session.hash : null, { ownerView });
    // The owner reviews this in the workspace app, so the link follows the configured web origin when there is one.
    return send(201, { ...result, review_url: new URL('/?library_change=' + encodeURIComponent(result.id), appOrigin || origin).href });
  }
  const proposal = path.match(/^\/library\/changes\/([^/]+)(\/confirm)?$/);
  if (proposal) {
    const id = validateID(proposal[1]);
    if (method === 'GET' && !proposal[2]) { requireRead(); return send(200, library.change(user, id, { ownerView })); }
    if (method === 'POST' && proposal[2]) {
      sessionOnly(session); await data(request, 2048); requireLive();
      return send(200, library.confirm(user, id, requireKey(key(request)), hash => {
        const requester = library.store.db.prepare("SELECT scopes FROM sessions WHERE hash=? AND user_id=? AND kind='api' AND expires_at>?").get(hash, user, new Date().toISOString());
        return !!requester && [...libraryReadScopes, 'library:write'].every(required => JSON.parse(requester.scopes).includes(required));
      }));
    }
  }
  const organization = path.match(/^\/library\/records\/([^/]+)\/organization$/);
  if (organization && method === 'GET') {
    requireRead();
    const id = validateID(organization[1]);
    if (!ownerView && library.isExcluded(user, id)) fail(404, 'not_found', 'Record not found.');
    return send(200, library.organization(user, id));
  }
  const entity = path.match(/^\/library\/entities\/([^/]+)$/);
  if (entity && method === 'GET') {
    requireRead();
    const id = validateID(entity[1]), page = parse(libraryReadInput, { target:'entity', id, ...(url.searchParams.has('cursor') ? { cursor:url.searchParams.get('cursor') } : {}), ...(url.searchParams.has('limit') ? { limit:Number(url.searchParams.get('limit')) } : {}) });
    return send(200, library.entity(user, id, { limit:page.limit, cursor:page.cursor }));
  }
  fail(404, 'not_found', 'Library action not found.');
}
