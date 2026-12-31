import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { configuration } from '../../server/config.mjs';
import { createApplication } from '../../server/http.mjs';

async function fixture(t, fetchImpl) {
  const dir = mkdtempSync(join(tmpdir(), 'tormie-places-'));
  const app = createApplication({ startBackgroundWork: false, fetchImpl, config: configuration({
    TORMIE_DATA_DIR: dir, TORMIE_PHOTON_URL: 'https://places.example.invalid/api/',
  }) });
  const server = createServer((req, res) => app.handle(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const owner = app.store.createUser('places-owner@example.invalid', 'places-password').id;
  const peer = app.store.createUser('places-peer@example.invalid', 'places-password').id;
  const session = app.store.issueSession(owner).token;
  const otherSession = app.store.issueSession(owner).token;
  const peerSession = app.store.issueSession(peer).token;
  const machine = app.store.issueSession(owner, { kind: 'api', scopes: ['records:read', 'records:write'] }).token;
  const note = (user, text, capture_context) =>
    app.store.createRecord(user, { text, meta: { capture_context }, tags: ['#Places'] }, text);
  const request = async (path, { token = session, method = 'GET', body, idempotencyKey } = {}) => {
    const headers = { Authorization: 'Bearer ' + token };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1' + path, {
      method, headers, body: body && JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const search = async (params, token) => (await request('/places/search?' + new URLSearchParams(params), { token })).body;
  const put = (record, role, selection_token, token) => request('/records/' + record.id + '/places', {
    method: 'PUT', body: { role, selection_token }, token,
  });
  return { app, owner, peer, session, otherSession, peerSession, machine, note, request, search, put };
}

test('linked places preserve originals, stay private and support aliases through Notes search', async t => {
  const { app, owner, peer, otherSession, peerSession, machine, note, request, search, put } = await fixture(t);
  const initial = note(owner, 'Synthetic platform departure');
  const another = note(peer, 'Synthetic other workspace');
  const legacy = note(owner, 'An old synthetic capture', { place: { city: '京都市' } });
  const unreadable = note(owner, 'Only a district', { place: { city: 'Springfield', district: 'Old Town' } });
  const places = await request('/places');
  assert.equal(places.status, 200);
  assert.deepEqual(places.body.unlocated.map(note => note.id), [initial.id]);
  const old = places.body.places.find(place => place.notes[0].id === legacy.id);
  assert.equal(old.precision, 'area');
  assert.equal(old.category, 'City');
  assert.equal(places.body.places.find(place => place.notes[0].id === unreadable.id).latitude, null);
  assert.equal((await request('/config')).body.capabilities.note_places, true);
  assert.equal((await request('/places?record_id=' + another.id)).status, 404);
  assert.equal((await request('/places', { token: machine })).status, 403);
  assert.equal((await request('/places/search?q=Kyoto', { token: machine })).status, 403);

  const revisions = (await request('/records?q=京都車站&match=keywords')).body;
  assert.equal(revisions.records.length, 0);
  const { places: station } = await search({ q: '京都車站' });
  const canonical = station[0];
  assert.equal(canonical.id, 'wikidata:Q801046');
  assert.equal((await search({ q: '교토역' })).places[0].id, canonical.id);
  assert.equal((await search({ q: 'ＫＹŌＴＯ　ＳＴＡＴＩＯＮ' })).places[0].id, canonical.id);
  assert.deepEqual((await search({ q: '卢浮宫' })).places.slice(0, 2).map(place => place.id), ['wikidata:Q19675', 'wikidata:Q3176133']);

  assert.equal((await put(another, 'captured', canonical.selection_token)).status, 404);
  assert.equal((await put(initial, 'mentioned', canonical.selection_token, peerSession)).status, 400);
  assert.equal((await put(initial, 'mentioned', canonical.selection_token.slice(0, -3) + 'bad')).status, 400);
  const [capture, mention] = await Promise.all([
    put(initial, 'captured', canonical.selection_token),
    put(initial, 'mentioned', canonical.selection_token),
  ]);
  assert.equal(capture.status, 200);
  assert.equal(mention.status, 200);

  const lean = await request('/places?record_id=' + initial.id, { token: otherSession });
  assert.equal(lean.body.places.length, 1);
  assert.deepEqual(lean.body.places[0].notes.map(note => note.role).sort(), ['captured', 'mentioned']);
  assert.deepEqual((await request('/places', { token: peerSession })).body.places, []);
  assert.equal(app.store.getCurrentRecord(owner, initial.id).text, initial.text);
  assert.equal(app.store.getCurrentRecord(owner, initial.id).version, initial.version);

  const revised = await request('/records?match=keywords&q=京都車站&if_revision=' + revisions.notes_revision);
  assert.deepEqual(revised.body.records.map(record => record.id), [initial.id]);
  assert.notEqual(revised.body.notes_revision, revisions.notes_revision);
  assert.deepEqual((await request('/records?q=' + encodeURIComponent('Gare de Kyoto'))).body.records.map(record => record.id), [initial.id]);
  assert.deepEqual((await request('/records?q=kyoto%20station&match=keywords', { token: machine })).body.records, []);
  const beforeRetry = app.store.db.prepare("SELECT count(*) AS n FROM changes WHERE entity='record_place'").get().n;
  await put(initial, 'mentioned', canonical.selection_token);
  assert.equal(app.store.db.prepare("SELECT count(*) AS n FROM changes WHERE entity='record_place'").get().n, beforeRetry);

  await put(legacy, 'captured', null);
  const afterLegacy = (await request('/places?record_id=' + legacy.id)).body;
  assert.equal(afterLegacy.places.length, 0);
  assert.equal(afterLegacy.unlocated[0].id, legacy.id);
  assert.equal(app.store.getCurrentRecord(owner, legacy.id).meta.capture_context.place.city, '京都市');
  await put(initial, 'captured', null);
  await put(initial, 'mentioned', null);
  assert.equal((await request('/records?q=kyoto%20station&match=keywords')).body.records.length, 0);
});

test('Notes keyword search indexes capture place metadata and mentioned place names', async t => {
  const { note, owner, peer, request, search, put } = await fixture(t);
  const typed = note(owner, '随手记录见闻。', { place_text: '老码头' });
  const selected = note(owner, '傍晚沿着堤岸散步。', { selected_place: { id: 'osm:node/77', label: '云栖公园', detail: '湖畔步道', category: 'park', latitude: 31.2, longitude: 121.4, precision: 'place', aliases: ['云栖绿地'] } });
  const city = note(owner, '临时出差行程。', { place: { city: '杭州', district: '西湖区' } });
  const linked = note(owner, '没有地名的合成记录。');
  const foreign = note(peer, '随手记录见闻。', { place_text: '老码头' });
  const ids = async (query, match = 'keywords') => (await request('/records?match=' + match + '&q=' + encodeURIComponent(query))).body.records.map(record => record.id);
  assert.ok((await ids('老码头')).includes(typed.id));
  assert.ok((await ids('老码头 见闻')).includes(typed.id));
  assert.equal((await ids('老码头')).includes(foreign.id), false);
  assert.ok((await ids('湖畔步道')).includes(selected.id));
  assert.ok((await ids('云栖绿地 散步')).includes(selected.id));
  assert.ok((await ids('park')).includes(selected.id));
  assert.ok((await ids('杭州 出差')).includes(city.id));
  assert.ok((await ids('老码头', 'literal')).includes(typed.id));
  const { places: [station] } = await search({ q: '京都車站' });
  assert.equal((await put(linked, 'captured', station.selection_token)).status, 200);
  assert.ok((await ids('京都車站 合成记录')).includes(linked.id));
  assert.equal((await put(linked, 'captured', null)).status, 200);
  assert.equal((await ids('京都車站 合成记录')).includes(linked.id), false);
});

test('scoped keyword results count Han pairs only in searchable note fields', async t => {
  const { note, owner, machine, request } = await fixture(t);
  const located = note(owner, '出差行程', { place: { city: '杭州' } });
  const written = note(owner, '杭州出差计划');
  const list = async (query, token) => {
    const response = await request('/records?match=keywords&q=' + encodeURIComponent(query), { token });
    assert.equal(response.status, 200);
    return response.body;
  };
  for (const query of ['杭州', '杭州 出差']) {
    const interactive = await list(query);
    assert.deepEqual(new Set(interactive.records.map(row => row.id)), new Set([located.id, written.id]));
    const scoped = await list(query, machine);
    assert.deepEqual(scoped.records.map(row => row.id), [written.id]);
    assert.equal(scoped.total, 1);
  }
});

test('automatic suggestions are first-party; explicit public discovery sends only the typed query', async t => {
  const upstream = [];
  const fetchImpl = async (url, options) => {
    upstream.push({ url: new URL(url), headers: options.headers });
    return new Response(JSON.stringify({ features: [{
      geometry: { type: 'Point', coordinates: [103.8, 1.3] },
      properties: { name: 'Synthetic Transit Square', 'name:zh': '合成广场', osm_type: 'N', osm_id: 999777,
        osm_value: 'station', city: 'Singapore', country: 'Singapore' },
    }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const { owner, peer, note, peerSession, search, put, request } = await fixture(t, fetchImpl);
  const record = note(owner, 'Private synthetic sentence in 京都車站 and the Louvre.');
  const other = note(peer, 'Different private place');
  const local = await search({ record_id: record.id, discover: '1' });
  assert.deepEqual(local.places.map(place => place.id), ['wikidata:Q801046', 'wikidata:Q19675', 'wikidata:Q3176133']);
  assert.equal((await request('/places/search?record_id=' + other.id)).status, 404);
  await search({ q: 'not a known place' });
  assert.equal(upstream.length, 0);

  const { places } = await search({ record_id: record.id, q: 'Synthetic Transit Square', discover: '1' });
  assert.equal(places[0].id, 'osm:N999777');
  assert.equal(places[0].source, 'openstreetmap');
  assert.equal(upstream.length, 1);
  assert.equal(upstream[0].url.searchParams.get('q'), 'Synthetic Transit Square');
  assert.equal(upstream[0].headers['Accept-Language'], 'en');
  assert.equal(upstream[0].url.searchParams.has('lang'), false);
  assert.equal(upstream[0].url.searchParams.has('record_id'), false);
  assert.equal(Object.hasOwn(upstream[0].headers, 'Authorization'), false);
  assert.equal(upstream[0].url.href.includes('Private'), false);
  assert.equal((await put(record, 'mentioned', places[0].selection_token)).status, 200);
  assert.equal((await search({ q: '合成廣場' })).places[0].id, 'osm:N999777');

  const { selection_token, ...selectedPlace } = places[0];
  const capture = note(owner, 'This original has no place names.', { selected_place: selectedPlace });
  const mapped = (await request('/places?record_id=' + capture.id)).body;
  assert.equal(mapped.places[0].notes[0].role, 'captured');
  assert.equal(mapped.places[0].id, selectedPlace.id);
  assert.equal(mapped.places[0].longitude, 103.8);
  assert.deepEqual(mapped.unlocated, []);
  const matches = (await request('/records?q=' + encodeURIComponent('合成廣場'))).body.records;
  assert.ok(matches.some(note => note.id === capture.id && note.text === capture.text));
  assert.equal((await request('/places?record_id=' + capture.id, { token: peerSession })).status, 404);

  await search({ q: 'Synthetic Transit Square', discover: '1' });
  assert.equal(upstream.length, 1); // Account-local cache
  const busy = await search({ q: 'Something else', discover: '1' }, peerSession);
  assert.equal(busy.discovery_unavailable, true);
  assert.equal(upstream.length, 1); // Installation-wide public provider rate ceiling
});

test('public fallback adds multilingual Wikidata labels without saving an ambiguous or non-Earth result', async t => {
  const calls = [];
  const coordinate = (globe = 'http://www.wikidata.org/entity/Q2') => ({
    rank: 'normal', mainsnak: { datavalue: { value: { latitude: 48.8, longitude: 2.3, precision: 0.00001, globe } } },
  });
  const fetchImpl = async (url, options) => {
    const request = new URL(url);
    calls.push(request);
    if (request.hostname === 'places.example.invalid') {
      assert.equal(request.searchParams.has('lang'), false);
      assert.equal(options.headers['Accept-Language'], 'ja');
      return Response.json({ features: [] });
    }
    if (request.searchParams.get('action') === 'wbsearchentities') {
      return Response.json({ search: [{ id: 'Q99991' }, { id: 'Q99992' }] });
    }
    return Response.json({ entities: {
      Q99991: {
        labels: { ja: { value: '合成広場' }, en: { value: 'Synthetic Plaza' } },
        aliases: { 'zh-hans': [{ value: '合成广场' }], es: [{ value: 'Plaza sintética' }] },
        descriptions: { en: { value: 'synthetic town square' } },
        claims: { P625: [coordinate()] },
      },
      Q99992: {
        labels: { en: { value: 'Synthetic alien site' } },
        claims: { P625: [coordinate('http://www.wikidata.org/entity/Q111')] },
      },
    } });
  };
  const { owner, note, search, put } = await fixture(t, fetchImpl);
  const original = note(owner, 'Synthetic text for fallback');
  assert.equal((await search({ q: '合成広場', discover: '1', saved: '1' })).places.length, 0);
  assert.equal(calls.length, 0);
  const found = await search({ q: '合成広場', lang: 'ja', discover: '1' });
  assert.deepEqual(found.places.map(place => place.id), ['wikidata:Q99991']);
  assert.equal(calls[1].searchParams.get('language'), 'ja');
  assert.equal(calls[2].searchParams.has('search'), false);
  assert.equal((await put(original, 'mentioned', found.places[0].selection_token)).status, 200);
  assert.equal((await search({ q: 'Plaza sintetica', saved: '1' })).places[0].id, 'wikidata:Q99991');
});

test('the latest deliberate public query replaces an outdated request and still observes provider pacing', async t => {
  const calls = [];
  let admitted;
  const first = new Promise(resolve => { admitted = resolve; });
  const fetchImpl = async (url, options) => {
    const query = new URL(url).searchParams.get('q');
    calls.push({ query, time: Date.now() });
    if (query === 'Old sample') {
      admitted();
      await new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
    }
    return Response.json({ features: [{
      properties: { osm_type: 'N', osm_id: 999973, name: 'New sample' },
      geometry: { type: 'Point', coordinates: [103.8, 1.3] },
    }] });
  };
  const { search } = await fixture(t, fetchImpl);
  const stale = search({ q: 'Old sample', discover: '1' });
  await first;
  const current = search({ q: 'New sample', discover: '1' });
  assert.equal((await stale).discovery_unavailable, true);
  assert.equal((await current).places[0].id, 'osm:N999973');
  assert.deepEqual(calls.map(call => call.query), ['Old sample', 'New sample']);
  assert.ok(calls[1].time - calls[0].time >= 1080);
});

test('note edits commit capture place and words to the same revision',async t=>{
  const {app,owner,peerSession,note,request,search,put}=await fixture(t);
  const original=note(owner,'Synthetic original', {format:'markdown', timezone:'Asia/Tokyo', place_text:'Old place'});
  const {places:[station]}=await search({q:'京都車站'});
  assert.equal((await put(original,'captured',station.selection_token)).status,200);
  assert.equal((await put(original,'mentioned',station.selection_token)).status,200);
  const path='/records/'+original.id;
  const patch=(body,token,idempotencyKey=JSON.stringify(body))=>request(path,{method:'PATCH',body,token,idempotencyKey});
  const invalid=await patch({expected_version:1,text:'Keep this unsaved',capture_place:{location:{latitude:400}}});
  assert.equal(invalid.status,400);
  assert.equal(app.store.getCurrentRecord(owner,original.id).version,1);
  assert.equal((await patch({expected_version:1,capture_place:{place_text:'Other workspace'}},peerSession)).status,404);
  const edit={expected_version:1,text:'Synthetic edit #Places',capture_place:{place_text:'New place'}};
  const edited=await patch(edit,undefined,'capture-place-version-1');
  const replay=await patch(edit,undefined,'capture-place-version-1');
  assert.equal(replay.body.record.version,2);
  assert.equal(edited.status,200);
  assert.equal(edited.body.record.version,2);
  assert.deepEqual(edited.body.record.meta.capture_context,{format:'markdown',timezone:'Asia/Tokyo',place_text:'New place'});
  assert.equal(app.store.getRecordVersion(owner,original.id,1).record.meta.capture_context.place_text,'Old place');
  const links=(await request('/places?record_id='+original.id)).body.places.flatMap(place=>place.notes);
  assert.equal(links.filter(link=>link.role==='mentioned').length,1);
  assert.equal((await patch({expected_version:1,capture_place:null})).status,409);
  const cleared=await patch({expected_version:2,capture_place:null});
  assert.equal(cleared.status,200);
  assert.deepEqual(cleared.body.record.meta.capture_context,{format:'markdown',timezone:'Asia/Tokyo'});
});
