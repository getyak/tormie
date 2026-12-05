#!/usr/bin/env node
// Verification harness for the persistent Windows evaluation fixture. It
// starts the fixture on unused loopback ports, proves the documented
// behaviours through the real API, and stops it again.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { seededId, sha256 } from './fixture-content.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const launcher = join(here, 'start-fixture.mjs');

function freePort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? ' :: ' + detail : ''));
};

async function api(origin, { method = 'GET', path, token, body, headers = {}, key } = {}) {
  const response = await fetch(origin + '/api/v1' + path, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text }; }
  return { status: response.status, body: parsed };
}

async function waitFor(probe, { timeoutMs = 30000, intervalMs = 100, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await probe();
    if (last) return last;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  throw new Error('Timed out waiting for ' + label + '.');
}

async function main() {
  const argv = process.argv.slice(2);
  const option = name => {
    const index = argv.indexOf(name);
    return index < 0 ? null : argv[index + 1];
  };
  const seed = option('--seed') || 'windows-eval-v1';
  const notes = Number(option('--notes') || 120);
  const root = option('--data-dir') || join('C:\\Users\\49595\\tormie-win-eval', 'fixture-' + Math.random().toString(36).slice(2, 10));
  mkdirSync(root, { recursive: true });
  const port = Number(option('--port') || await freePort());
  const controlPort = Number(option('--control-port') || await freePort());
  const secondRealmPort = Number(option('--second-realm-port') || await freePort());

  console.log('data root : ' + root);
  console.log('ports     : primary ' + port + ', second realm ' + secondRealmPort + ', control ' + controlPort);

  const child = spawn(process.execPath, [launcher, '--port', String(port), '--data-dir', root, '--seed', seed,
    '--notes', String(notes), '--control-port', String(controlPort), '--second-realm-port', String(secondRealmPort)],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });

  const ready = await new Promise((resolveReady, rejectReady) => {
    const timer = setInterval(() => {
      const line = stdout.split('\n').find(text => text.startsWith('{"event":"ready"'));
      if (line) { clearInterval(timer); resolveReady(JSON.parse(line)); }
    }, 100);
    child.once('exit', code => { clearInterval(timer); rejectReady(new Error('The fixture exited early with code ' + code + ': ' + stderr)); });
    setTimeout(() => { clearInterval(timer); rejectReady(new Error('The fixture did not become ready: ' + stderr)); }, 180000);
  });
  console.log('ready     : mode=' + ready.mode + ' digest=' + ready.digest + ' origins=' + JSON.stringify(ready.origins) + ' control ' + ready.control);
  console.log('stdout    : ' + stdout.trim().split('\n').slice(1).join(' | '));

  const manifest = JSON.parse(readFileSync(join(root, 'fixture-manifest.json'), 'utf8'));
  const credentials = JSON.parse(readFileSync(join(root, 'fixture-credentials.json'), 'utf8'));
  const origin = ready.origins.primary;
  const secondOrigin = ready.origins.second_realm;
  const accountA = credentials.accounts.find(account => account.alias === 'A');
  const accountB = credentials.accounts.find(account => account.alias === 'B');
  const control = async (method, path, body) => {
    const response = await fetch(ready.control + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Fixture-Token': credentials.control.token },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };

  // 1. The advertised configuration.
  const config = await api(origin, { path: '/config' });
  const capabilities = config.body?.capabilities || {};
  const advertised = ['ai', 'voice', 'voice_jobs', 'voice_waveforms', 'message_only_chat', 'chat_tools', 'note_grounding', 'continuous_chat', 'exact_record_versions'];
  const missing = advertised.filter(name => capabilities[name] !== true);
  record('config advertises the expected capabilities', config.status === 200 && missing.length === 0,
    'product=' + config.body?.product + ' api=' + config.body?.api_version + ' record_page=' + config.body?.limits?.record_page + (missing.length ? ' missing=' + missing.join(',') : ''));

  // 2. Sign in as A and as B through the real email login route.
  const loginA = await api(origin, { method: 'POST', path: '/auth/email/login', body: { email: accountA.email, password: accountA.password, client: 'native' } });
  const loginB = await api(origin, { method: 'POST', path: '/auth/email/login', body: { email: accountB.email, password: accountB.password, client: 'native' } });
  const tokenA = loginA.body?.access_token;
  const tokenB = loginB.body?.access_token;
  record('A and B sign in with native email login', loginA.status === 200 && loginB.status === 200 && Boolean(tokenA) && Boolean(tokenB),
    'A=' + loginA.status + ' B=' + loginB.status);
  record('A and B resolve to distinct verified service UUIDs',
    loginA.body?.user?.id !== loginB.body?.user?.id && loginA.body?.user?.email_verified === true && loginB.body?.user?.email_verified === true,
    'A=' + loginA.body?.user?.id + ' B=' + loginB.body?.user?.id + ' verified=' + loginA.body?.user?.email_verified + '/' + loginB.body?.user?.email_verified);

  // 3. B cannot read A's note.
  const noteID = manifest.fixture.expected.fixture_note.id;
  const crossRead = await api(origin, { path: '/records/' + noteID, token: tokenB });
  record('B cannot read an A original', crossRead.status === 404, 'status=' + crossRead.status + ' code=' + crossRead.body?.error?.code);

  // 4. The seeded fixture note hash matches the manifest.
  const version1 = await api(origin, { path: '/records/' + noteID + '/versions/1', token: tokenA });
  const version2 = await api(origin, { path: '/records/' + noteID + '/versions/2', token: tokenA });
  const hash1 = sha256(Buffer.from(version1.body?.record?.text || '', 'utf8'));
  const hash2 = sha256(Buffer.from(version2.body?.record?.text || '', 'utf8'));
  record('the fixture note SHA-256 matches the manifest',
    hash1 === manifest.fixture.expected.fixture_note.v1.text_sha256 && hash1 === version1.body?.record?.meta?.text_sha256,
    'v1=' + hash1 + ' expected=' + manifest.fixture.expected.fixture_note.v1.text_sha256);
  record('the known edit SHA-256 matches the manifest',
    hash2 === manifest.fixture.expected.fixture_note.v2.text_sha256 && version2.body?.record?.version === 2,
    'v2=' + hash2 + ' expected=' + manifest.fixture.expected.fixture_note.v2.text_sha256);

  const countersBefore = (await control('GET', '/control/counters')).body?.counters?.primary || {};
  const eventsBefore = readFileSync(join(root, 'events.jsonl'), 'utf8').trim().split('\n').filter(Boolean).length;

  // 3b. The account B canary and the excluded source.
  const canaryID = manifest.fixture.records.find(record => record.role === 'b_canary')?.id;
  const excludedID = manifest.fixture.records.find(record => record.role === 'excluded_source')?.id;
  const canaryForB = await api(origin, { path: '/records/' + canaryID, token: tokenB });
  const canaryForA = await api(origin, { path: '/records/' + canaryID, token: tokenA });
  record('the account B canary is visible to B and hidden from A', canaryForB.status === 200 && canaryForA.status === 404,
    'B=' + canaryForB.status + ' A=' + canaryForA.status + ' canary=' + canaryID);
  const organization = await api(origin, { path: '/library/records/' + excludedID + '/organization', token: tokenA });
  record('the excluded source is excluded from Library organization', organization.status === 200 && organization.body?.organization?.excluded === true,
    'status=' + organization.status + ' organization=' + JSON.stringify(organization.body?.organization));

  // 4b. The seeded workspace crosses two pages at the client page size.
  const pageSize = config.body?.limits?.record_page || 100;
  const firstPage = await api(origin, { path: '/records?limit=' + pageSize, token: tokenA });
  const secondPage = firstPage.body?.next_cursor ? await api(origin, { path: '/records?limit=' + pageSize + '&cursor=' + encodeURIComponent(firstPage.body.next_cursor), token: tokenA }) : null;
  const crossesTwoPages = (firstPage.body?.total || 0) > pageSize;
  record(crossesTwoPages ? 'the seeded workspace crosses two pages at the client page size' : 'the seeded workspace fits one page at the client page size',
    firstPage.status === 200 && (crossesTwoPages
      ? firstPage.body?.records?.length === pageSize && Boolean(secondPage?.body?.records?.length)
      : firstPage.body?.records?.length === firstPage.body?.total),
    'page=' + firstPage.body?.records?.length + '/' + pageSize + ' total=' + firstPage.body?.total + ' second_page=' + secondPage?.body?.records?.length);

  // 5. A held request is released and then commits.
  const heldID = seededId(seed, 'verify:held:' + Date.now());
  await control('POST', '/control/hold', { method: 'POST', path: '/api/v1/records', count: 1 });
  const heldRequest = fetch(origin + '/api/v1/records', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tokenA, 'Content-Type': 'application/json', 'Idempotency-Key': 'verify-held-' + heldID },
    body: JSON.stringify({ id: heldID, kind: 'text', text: 'HELD-THEN-RELEASED synthetic note for the Windows evaluation fixture.' }),
  }).then(response => response.json().then(body => ({ status: response.status, body })), error => ({ error: error.message }));
  const heldList = await waitFor(async () => {
    const listed = await control('GET', '/control/held');
    return listed.body?.held?.length ? listed.body.held : null;
  }, { label: 'a held request' });
  await control('POST', '/control/release', {});
  const heldResponse = await heldRequest;
  record('a held request is released and then committed',
    heldResponse.status === 201 && heldResponse.body?.record?.id === heldID && heldList.length === 1,
    'held=' + heldList[0].id + ' status=' + heldResponse.status + ' record=' + heldResponse.body?.record?.id);
  const heldRead = await api(origin, { path: '/records/' + heldID, token: tokenA });
  record('the released request produced one durable original', heldRead.status === 200 && heldRead.body?.record?.version === 1, 'status=' + heldRead.status);

  // 6. A response dropped after the commit leaves a lost acknowledgement.
  const droppedID = seededId(seed, 'verify:dropped:' + Date.now());
  await control('POST', '/control/drop', { method: 'POST', path: '/api/v1/records', count: 1 });
  let droppedResponse = null;
  try {
    const response = await fetch(origin + '/api/v1/records', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + tokenA, 'Content-Type': 'application/json', 'Idempotency-Key': 'verify-dropped-' + droppedID },
      body: JSON.stringify({ id: droppedID, kind: 'text', text: 'DROPPED-ACKNOWLEDGEMENT synthetic note for the Windows evaluation fixture.' }),
    });
    droppedResponse = { status: response.status };
  } catch (error) {
    droppedResponse = { error: error.message };
  }
  const droppedRead = await api(origin, { path: '/records/' + droppedID, token: tokenA });
  record('a dropped response leaves the client without an acknowledgement', Boolean(droppedResponse.error) || droppedResponse.status >= 500,
    'client=' + JSON.stringify(droppedResponse));
  record('the dropped response still leaves one durable original', droppedRead.status === 200 && droppedRead.body?.record?.version === 1,
    'status=' + droppedRead.status + ' version=' + droppedRead.body?.record?.version);

  // 7. A deterministic chat run: a message-only reply and a notes-citation reply.
  const conversation = (await api(origin, { path: '/conversation', token: tokenA })).body?.conversation;
  const messageOnly = await api(origin, {
    method: 'POST', path: '/messages/message-only', token: tokenA, key: 'verify-message-only-' + Date.now(),
    body: { conversation_id: conversation.id, text: 'Summarize the synthetic fixture in one short sentence.' },
  });
  const messageOnlyRun = messageOnly.status === 201
    ? await waitFor(async () => {
      const run = (await api(origin, { path: '/runs/' + messageOnly.body.run.id, token: tokenA })).body?.run;
      return ['complete', 'failed', 'awaiting_approval'].includes(run?.status) ? run : null;
    }, { label: 'the message-only run' })
    : null;
  const messageOnlyText = (await api(origin, { path: '/messages?conversation_id=' + conversation.id, token: tokenA })).body?.messages
    ?.find(message => message.id === messageOnlyRun?.message_id)?.text;
  record('the message-only run is deterministic',
    messageOnly.status === 201 && messageOnlyRun?.status === 'complete' && messageOnlyText === manifest.fixture.expected.model_replies.message_only
      && messageOnlyRun?.grounding?.state === 'not_required' && messageOnlyRun?.context_mode === 'message_only',
    'status=' + messageOnlyRun?.status + ' reply=' + JSON.stringify(messageOnlyText));

  const citation = await api(origin, {
    method: 'POST', path: '/messages', token: tokenA, key: 'verify-notes-citation-' + Date.now(),
    body: {
      text: 'What does the selected fixture note say?',
      conversation_id: conversation.id,
      sources: [{ record_id: noteID, version: 1, coordinate: 'original_text' }],
    },
  });
  const citationRun = citation.status === 201
    ? await waitFor(async () => {
      const run = (await api(origin, { path: '/runs/' + citation.body.run.id, token: tokenA })).body?.run;
      return ['complete', 'failed', 'awaiting_approval'].includes(run?.status) ? run : null;
    }, { label: 'the notes-citation run' })
    : null;
  const history = (await api(origin, { path: '/messages?conversation_id=' + conversation.id, token: tokenA })).body?.messages || [];
  const reply = history.find(message => message.id === citationRun?.message_id);
  record('the notes-citation run is deterministic',
    citation.status === 201 && citationRun?.status === 'complete' && reply?.text === manifest.fixture.expected.model_replies.notes_citation,
    'status=' + citationRun?.status + ' grounding=' + JSON.stringify(citationRun?.grounding));
  record('the notes-citation reply cites the exact seeded version',
    reply?.citation_sources?.length === 1 && reply.citation_sources[0].record_id === noteID && reply.citation_sources[0].version === 1,
    'citations=' + JSON.stringify(reply?.citation_sources?.map(source => [source.record_id, source.version, source.coordinate])));

  // 8. A deterministic voice job.
  const audioID = manifest.fixture.records.find(record => record.role === 'audio_original')?.id;
  const audioCurrent = (await api(origin, { path: '/records/' + audioID, token: tokenA })).body?.record;
  const admitted = await api(origin, {
    method: 'POST', path: '/records/' + audioID + '/transcription', token: tokenA,
    key: 'verify-transcription-' + Date.now(), body: { expected_version: audioCurrent?.version || 1 },
  });
  const job = admitted.status === 202
    ? await waitFor(async () => {
      const state = (await api(origin, { path: '/records/' + audioID + '/transcription', token: tokenA })).body;
      return state?.job && ['complete', 'failed', 'needs_review'].includes(state.job.status) ? state : null;
    }, { label: 'the transcription job' })
    : null;
  record('the voice job reaches a deterministic transcript',
    admitted.status === 202 && job?.job?.status === 'complete'
      && job?.record?.meta?.transcript?.text === manifest.fixture.expected.asr.transcript
      && job?.record?.meta?.transcript?.derived === true
      && job?.record?.version >= 2
      && job?.record?.text === 'Synthetic recording caption.',
    'admitted=' + admitted.status + ' job=' + job?.job?.status + ' version=' + job?.record?.version
      + ' transcript=' + JSON.stringify(job?.record?.meta?.transcript?.text) + ' caption=' + JSON.stringify(job?.record?.text));

  // 9. Provider counters.
  const counters = (await control('GET', '/control/counters')).body?.counters?.primary;
  const delta = key => (counters?.[key] || 0) - (countersBefore?.[key] || 0);
  record('the provider counters record the scripted admissions and receipts',
    delta('model_admissions') === 2 && delta('model_receipts') === 2 && delta('asr_admissions') === 1 && delta('asr_receipts') === 1,
    'delta=' + JSON.stringify({ model_admissions: delta('model_admissions'), model_receipts: delta('model_receipts'), asr_admissions: delta('asr_admissions'), asr_receipts: delta('asr_receipts') }) + ' total=' + JSON.stringify(counters));

  // 10. The second realm.
  const secondConfig = await api(secondOrigin, { path: '/config' });
  const secondLogin = await api(secondOrigin, { method: 'POST', path: '/auth/email/login', body: { email: accountA.email, password: credentials.accounts.find(account => account.alias === 'A_second_realm')?.password, client: 'native' } });
  const secondRead = await api(secondOrigin, { path: '/records/' + noteID, token: secondLogin.body?.access_token });
  record('the second realm serves an independent origin and account',
    secondConfig.status === 200 && secondLogin.status === 200 && secondLogin.body?.user?.id !== loginA.body?.user?.id && secondRead.status === 404,
    'origin=' + secondOrigin + ' user=' + secondLogin.body?.user?.id + ' A=' + loginA.body?.user?.id + ' cross_read=' + secondRead.status);

  // 11. The service restart keeps the origin and the data directory.
  const restart = await control('POST', '/control/restart', { realm: 'primary' });
  const afterRestart = await api(origin, { path: '/records/' + noteID, token: tokenA });
  record('a service restart keeps the origin and the data directory',
    restart.status === 200 && restart.body?.restarted?.origin === origin && afterRestart.status === 200,
    'origin=' + restart.body?.restarted?.origin + ' read=' + afterRestart.status);

  // 12. The fixture connection can be cut and restored.
  await control('POST', '/control/cut');
  let cutError = null;
  try { await api(origin, { path: '/config' }); } catch (error) { cutError = error.message; }
  await control('POST', '/control/restore');
  const restored = await api(origin, { path: '/config' });
  record('the fixture connection can be cut and restored', Boolean(cutError) && restored.status === 200, 'cut=' + cutError + ' restored=' + restored.status);

  // 13. The control channel is not reachable through the product API.
  const productControl = await api(origin, { path: '/control/status', token: tokenA });
  const productControlWithToken = await api(origin, { path: '/control/status', token: tokenA, headers: { 'X-Fixture-Token': credentials.control.token } });
  record('the control channel is not part of the product API surface',
    productControl.status === 404 && productControlWithToken.status === 404,
    'session=' + productControl.status + ' with_fixture_token=' + productControlWithToken.status);

  // 14. The receipt log records the held request, the release and the dropped response.
  const events = readFileSync(join(root, 'events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)).slice(eventsBefore);
  const heldEvents = events.filter(event => event.type === 'request_held');
  const releasedEvents = events.filter(event => event.type === 'request_released');
  const droppedEvents = events.filter(event => event.type === 'response_dropped');
  record('the event log records the held request and its release',
    heldEvents.length === 1 && releasedEvents.length === 1 && heldEvents[0].id === releasedEvents[0].id,
    'held=' + JSON.stringify(heldEvents.map(event => [event.id, event.path])) + ' released=' + JSON.stringify(releasedEvents.map(event => event.id)));
  record('the event log records the dropped response after the commit',
    droppedEvents.length === 1 && droppedEvents[0].committed === true && droppedEvents[0].path === '/api/v1/records',
    JSON.stringify(droppedEvents.map(event => [event.path, event.status, event.committed])));
  console.log('held event    : ' + JSON.stringify(heldEvents[0]));
  console.log('release event : ' + JSON.stringify(releasedEvents[0]));
  console.log('drop event    : ' + JSON.stringify(droppedEvents[0]));

  // 15. Stopping the fixture releases the port and leaves no orphan.
  await control('POST', '/control/stop');
  const exited = await new Promise(resolveExit => {
    const timer = setTimeout(() => resolveExit(false), 20000);
    child.once('exit', () => { clearTimeout(timer); resolveExit(true); });
  });
  let portReleased = false;
  try {
    await api(origin, { path: '/config' });
  } catch (error) {
    portReleased = true;
  }
  record('stopping the fixture releases the port and leaves no orphan process', exited && portReleased,
    'exited=' + exited + ' port_released=' + portReleased + ' pid=' + child.pid);

  const failed = results.filter(entry => !entry.ok);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' checks passed.');
  if (failed.length) console.log('failed: ' + failed.map(entry => entry.name).join('; '));
  if (stderr.trim()) console.log('\nfixture stderr:\n' + stderr.trim());
  process.exit(failed.length ? 1 : 0);
}

main().catch(error => {
  console.error('The verification harness failed: ' + (error?.stack || error));
  process.exit(1);
});
