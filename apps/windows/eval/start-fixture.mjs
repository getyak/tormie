#!/usr/bin/env node
// Persistent evaluation fixture launcher for the Tormie Windows desktop
// acceptance run. It starts the real account service on loopback, seeds
// deterministic synthetic content, keeps deterministic providers in place of
// external ones, and exposes gate/release controls on a separate fixture-only
// control port. Nothing here is reachable through the product API surface.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createApplication } from '../../../server/http.mjs';
import { configuration } from '../../../server/config.mjs';
import { createPreviewServer } from '../../../scripts/serve.mjs';
import { grantSyntheticProcessing } from '../../../tests/helpers/privacy.mjs';
import { createLedger, createGate, createModelGate } from './fixture-gate.mjs';
import { createControlServer } from './fixture-control.mjs';
import {
  ASR_TRANSCRIPT, ASR_UTTERANCES, FIXTURE_EQUAL_TIMESTAMP, FIXTURE_MULTILINE_TEXT,
  FIXTURE_NESTED_TAGS, FIXTURE_NOTE_EDIT_TEXT, FIXTURE_NOTE_TEXT, MESSAGE_ONLY_REPLY,
  bulkCapturedAt, bulkNoteText, fixtureWav, landscapePng, portraitPng, seededId, sha256, sha256Text,
} from './fixture-content.mjs';

const FIXTURE_SCHEMA = 'tormie.windows-eval.fixture/1';
const CREDENTIAL_SCHEMA = 'tormie.windows-eval.credentials/1';

function usage() {
  return [
    'Usage: node apps/windows/eval/start-fixture.mjs --port <unused-port> --data-dir <private-root> --seed <seed>',
    '       [--control-port <port>] [--notes <count>] [--second-realm-port <port>] [--reset]',
    '',
    '  --port             loopback port for the primary account service (required)',
    '  --data-dir         private root for the service data, manifest, receipts and credentials (required)',
    '  --seed             fixture seed, for example windows-eval-v1 (required)',
    '  --control-port     loopback port for the fixture-only control API (default: an unused port)',
    '  --notes            number of synthetic filler notes (0, 1, 50, 120, 2000, 5025 are the matrix values)',
    '  --second-realm-port  start a second independent service with its own data directory',
    '  --reset            reinitialize the data directory instead of reusing it',
  ].join('\n');
}

function parseArguments(argv) {
  const options = { port: null, dataDir: null, seed: null, controlPort: null, notes: 0, secondRealmPort: null, reset: false };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    const value = argv[index + 1];
    const next = () => { index += 1; return value; };
    if (flag === '--port') options.port = Number(next());
    else if (flag === '--data-dir') options.dataDir = next();
    else if (flag === '--seed') options.seed = next();
    else if (flag === '--control-port') options.controlPort = Number(next());
    else if (flag === '--notes') options.notes = Number(next());
    else if (flag === '--second-realm-port') options.secondRealmPort = Number(next());
    else if (flag === '--reset') options.reset = true;
    else if (flag === '--help' || flag === '-h') options.help = true;
    else throw new Error('Unknown argument: ' + flag);
  }
  return options;
}

const jsonResponse = async response => {
  const text = await response.text();
  try { return text ? JSON.parse(text) : null; } catch { return { raw: text }; }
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
  return { status: response.status, body: await jsonResponse(response) };
}

// The deterministic provider transport. The service reaches the model and the
// transcription service through this function, so no external provider is
// ever contacted. Anything else is refused and counted.
function createProviderTransport({ realm, ledger, refs, modelGate }) {
  return async function providerFetch(url, options = {}) {
    const target = String(url);
    if (target.includes('/chat/completions')) {
      const payload = String(options.body || '');
      const quoted = refs.note_text ? JSON.stringify(refs.note_text).slice(1, -1) : '';
      const mode = refs.note_id && payload.includes(refs.note_id) ? 'notes_citation' : 'message_only';
      ledger.count(realm, 'model_admissions', { mode });
      const leaksFixtureText = quoted ? payload.includes(quoted) : false;
      if (mode === 'message_only' && leaksFixtureText) {
        ledger.append({ type: 'provider_scope_violation', realm, mode, detail: 'A message-only request carried fixture source text.' });
      }
      // A held model call has been admitted but not answered yet, so a run can be
      // cancelled or a client killed while the model is still working.
      if (modelGate) await modelGate.wait();
      const reply = mode === 'notes_citation' ? refs.notes_citation_reply : MESSAGE_ONLY_REPLY;
      ledger.count(realm, 'model_receipts', { mode, reply_sha256: sha256Text(reply), leaked_fixture_text: leaksFixtureText });
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: reply } }] });
    }
    if (target.includes('recognize/flash')) {
      const request = JSON.parse(String(options.body || '{}'));
      const audio = Buffer.from(request?.audio?.data || '', 'base64');
      ledger.count(realm, 'asr_admissions', { bytes: audio.length, audio_sha256: sha256(audio) });
      ledger.count(realm, 'asr_receipts', { transcript_sha256: sha256Text(ASR_TRANSCRIPT) });
      return Response.json(
        { result: { text: ASR_TRANSCRIPT, utterances: ASR_UTTERANCES }, audio_info: { duration: 2600 } },
        { headers: { 'X-Api-Status-Code': '20000000' } },
      );
    }
    ledger.count(realm, 'blocked_external_calls', { url: target });
    throw new Error('The Windows evaluation fixture refuses external provider calls.');
  };
}

function fixtureConfig(directory, port) {
  const config = configuration({
    TORMIE_DATA_DIR: directory,
    TORMIE_PORT: String(port),
    TORMIE_HOST: '127.0.0.1',
    TORMIE_AI_PROVIDER: 'none',
    TORMIE_AI_TIMEOUT_MS: '20000',
    TORMIE_TRANSCRIPTION_PROVIDER: 'doubao',
    DOUBAO_ASR_APP_ID: 'synthetic-fixture-asr-app',
    DOUBAO_ASR_ACCESS_TOKEN: 'synthetic-fixture-asr-token',
    TORMIE_DEFAULT_TORMIE_NOTE_ACCESS: 'false',
  });
  // The same injection the repository's product fixture uses. A reserved
  // invalid host keeps the configuration honest: the endpoint is never
  // reachable and the scripted transport answers it.
  Object.assign(config.ai, {
    enabled: true, key: 'synthetic-fixture-model-key',
    base_url: 'https://model.fixture.invalid/v1', model: 'synthetic-fixture-model',
    timeout_ms: 20000, vision: false,
  });
  return config;
}

async function startRealm({ name, port, directory, ledger, refs, gate, modelGate }) {
  const config = fixtureConfig(directory, port);
  const fetchImpl = createProviderTransport({ realm: name, ledger, refs, modelGate });
  const application = createApplication({ config, fetchImpl });
  const activeGate = gate || createGate({ application, ledger });
  activeGate.setApplication(application);
  const server = createPreviewServer({ application: { handle: gate.handle, upgrade: application.upgrade } });
  server.on('connection', socket => {
    if (!activeGate.isCut()) return;
    socket.on('error', () => {});
    socket.destroy();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { name, port, directory, application, gate: activeGate, server, config, origin: 'http://127.0.0.1:' + port };
}

async function stopRealm(realm) {
  if (!realm) return;
  realm.server.closeAllConnections();
  await new Promise(resolve => realm.server.close(resolve));
  await realm.application.close();
}

// A rerun never deletes data. The previous service directory is moved aside
// inside the private root so the run stays recoverable and the new fixture
// starts from a clean, deterministic state.
function moveAside(directory, root) {
  if (!existsSync(directory)) return null;
  const resolvedRoot = resolve(root) + sep;
  if (!resolve(directory).startsWith(resolvedRoot)) throw new Error('The fixture refuses to move a directory outside its private root.');
  const target = directory + '-previous-' + new Date().toISOString().replace(/[:.]/g, '-');
  renameSync(directory, target);
  return target;
}

// Accounts use the store's own password hashing and a seed-derived identifier,
// so the manifest is reproducible. Sign-in itself always goes through the
// public email login route.
function ensureUser(application, { id, email, password }) {
  const existing = application.store.db.prepare('SELECT id FROM users WHERE id=?').get(id);
  if (existing) return application.store.publicUser(id);
  return application.store.transaction(() => {
    const created = application.store.createUser(email, password, true);
    application.store.db.prepare('UPDATE users SET id=? WHERE id=?').run(id, created.id);
    return application.store.publicUser(id);
  });
}

async function loginAccount(origin, account) {
  const login = await api(origin, {
    method: 'POST', path: '/auth/email/login',
    body: { email: account.email, password: account.password, client: 'native' },
  });
  if (login.status !== 200) throw new Error('The fixture could not sign in as ' + account.alias + ': ' + JSON.stringify(login.body));
  account.user_id = login.body.user.id;
  account.access_token = login.body.access_token;
  account.expires_at = login.body.expires_at;
  account.verified = login.body.user.email_verified === true;
  return account;
}

async function seedRealm({ realm, origin, account, notes, seed, ledger, report }) {
  await loginAccount(origin, account);
  const token = account.access_token;

  const upload = async (bytes, filename, mime) => {
    const result = await api(origin, {
      method: 'POST', path: '/assets', token, body: bytes,
      headers: { 'Content-Type': mime, 'X-Filename': filename },
    });
    if (result.status !== 201) throw new Error('The fixture could not upload ' + filename + ': ' + JSON.stringify(result.body));
    return result.body.asset;
  };
  const create = async (payload, key) => {
    const result = await api(origin, { method: 'POST', path: '/records', token, body: payload, key });
    if (result.status !== 201) throw new Error('The fixture could not save a note: ' + JSON.stringify(result.body));
    return result.body.record;
  };

  const landscape = await upload(landscapePng(), 'fixture-landscape.png', 'image/png');
  const portrait = await upload(portraitPng(), 'fixture-portrait.png', 'image/png');
  const wav = fixtureWav();
  const recording = await upload(wav.bytes, 'fixture-speech.wav', 'audio/wav');

  const attachments = [
    { filename: 'fixture-landscape.png', mime: 'image/png', size_bytes: landscape.size_bytes, sha256: landscape.sha256, orientation: 'landscape', width: 96, height: 48 },
    { filename: 'fixture-portrait.png', mime: 'image/png', size_bytes: portrait.size_bytes, sha256: portrait.sha256, orientation: 'portrait', width: 48, height: 96 },
    { filename: 'fixture-speech.wav', mime: 'audio/wav', size_bytes: recording.size_bytes, sha256: recording.sha256, orientation: 'audio', sample_rate: wav.sampleRate, duration_ms: wav.durationMs },
  ];

  const records = [];
  const noteID = seededId(seed, 'record:a:fixture-note');
  const note = await create({
    id: noteID, kind: 'text', text: FIXTURE_NOTE_TEXT, tags: ['#Eval/Windows/Fixture'],
    captured_at: '2026-11-01T08:00:00.000Z',
  }, 'fixture-note-create');
  records.push({ alias: account.alias, id: note.id, version: note.version, kind: 'text', role: 'fixture_note', captured_at: note.captured_at, tags: note.tags, text_sha256: note.meta.text_sha256, byte_length: Buffer.byteLength(FIXTURE_NOTE_TEXT, 'utf8'), assets: [] });

  const edited = await api(origin, {
    method: 'PATCH', path: '/records/' + note.id, token, key: 'fixture-note-edit',
    body: { expected_version: note.version, text: FIXTURE_NOTE_EDIT_TEXT },
  });
  if (edited.status !== 200) throw new Error('The fixture could not edit the note: ' + JSON.stringify(edited.body));
  records[0].version = edited.body.record.version;
  records[0].edited_text_sha256 = edited.body.record.meta.text_sha256;
  records[0].edited_byte_length = Buffer.byteLength(FIXTURE_NOTE_EDIT_TEXT, 'utf8');

  const multiline = await create({
    id: seededId(seed, 'record:a:multiline'), kind: 'text', text: FIXTURE_MULTILINE_TEXT, tags: ['#Eval/Windows'],
    captured_at: '2026-11-01T08:05:00.000Z',
  }, 'fixture-multiline-create');
  records.push({ alias: account.alias, id: multiline.id, version: multiline.version, kind: 'text', role: 'multiline_original', captured_at: multiline.captured_at, tags: multiline.tags, text_sha256: multiline.meta.text_sha256, byte_length: Buffer.byteLength(FIXTURE_MULTILINE_TEXT, 'utf8'), assets: [] });

  const nested = await create({
    id: seededId(seed, 'record:a:nested-tags'), kind: 'text', text: 'Nested tag probe for the Windows evaluation fixture.',
    tags: FIXTURE_NESTED_TAGS, captured_at: '2026-11-01T08:10:00.000Z',
  }, 'fixture-nested-tags-create');
  records.push({ alias: account.alias, id: nested.id, version: nested.version, kind: 'text', role: 'nested_tags', captured_at: nested.captured_at, tags: nested.tags, text_sha256: nested.meta.text_sha256, byte_length: Buffer.byteLength(nested.text, 'utf8'), assets: [] });

  const equal = [];
  for (const role of ['equal_timestamp_a', 'equal_timestamp_b']) {
    const record = await create({
      id: seededId(seed, 'record:a:' + role), kind: 'text',
      text: 'Equal timestamp probe ' + role + ' for the Windows evaluation fixture.',
      captured_at: FIXTURE_EQUAL_TIMESTAMP,
    }, 'fixture-' + role);
    equal.push(record);
    records.push({ alias: account.alias, id: record.id, version: record.version, kind: 'text', role, captured_at: record.captured_at, tags: record.tags, text_sha256: record.meta.text_sha256, byte_length: Buffer.byteLength(record.text, 'utf8'), assets: [] });
  }

  const excluded = await create({
    id: seededId(seed, 'record:a:excluded-source'), kind: 'text',
    text: 'Excluded source probe. This original is removed from Library organization.',
    tags: ['#Eval/Windows'], captured_at: '2026-11-01T08:20:00.000Z',
  }, 'fixture-excluded-source-create');
  const change = await api(origin, {
    method: 'POST', path: '/library/changes', token, key: 'fixture-exclude-source',
    body: { operation: 'exclude_source', target_id: excluded.id, expected_revision: excluded.version },
  });
  if (change.status !== 201) throw new Error('The fixture could not propose the excluded source: ' + JSON.stringify(change.body));
  const confirmed = await api(origin, {
    method: 'POST', path: '/library/changes/' + change.body.id + '/confirm', token, key: 'fixture-exclude-confirm', body: {},
  });
  if (confirmed.status !== 200) throw new Error('The fixture could not confirm the excluded source: ' + JSON.stringify(confirmed.body));
  records.push({ alias: account.alias, id: excluded.id, version: excluded.version, kind: 'text', role: 'excluded_source', captured_at: excluded.captured_at, tags: excluded.tags, text_sha256: excluded.meta.text_sha256, byte_length: Buffer.byteLength(excluded.text, 'utf8'), assets: [], library_excluded: true });

  const imageRecords = [];
  for (const [role, asset, attachment] of [
    ['image_landscape', landscape, attachments[0]],
    ['image_portrait', portrait, attachments[1]],
  ]) {
    const record = await create({
      id: seededId(seed, 'record:a:' + role), kind: 'image', text: 'Synthetic ' + attachment.orientation + ' image original.',
      assets: [asset.id], captured_at: '2026-11-01T08:25:00.000Z',
    }, 'fixture-' + role + '-create');
    imageRecords.push(record);
    records.push({ alias: account.alias, id: record.id, version: record.version, kind: 'image', role, captured_at: record.captured_at, tags: record.tags, text_sha256: record.meta.text_sha256, byte_length: Buffer.byteLength(record.text, 'utf8'), assets: [attachment] });
  }

  const audio = await create({
    id: seededId(seed, 'record:a:audio'), kind: 'audio', text: 'Synthetic recording caption.',
    assets: [recording.id], captured_at: '2026-11-01T08:30:00.000Z',
  }, 'fixture-audio-create');
  records.push({ alias: account.alias, id: audio.id, version: audio.version, kind: 'audio', role: 'audio_original', captured_at: audio.captured_at, tags: audio.tags, text_sha256: audio.meta.text_sha256, byte_length: Buffer.byteLength(audio.text, 'utf8'), assets: [attachments[2]] });

  let bulkSeeded = 0;
  for (let offset = 0; offset < notes; offset += 100) {
    const batch = [];
    for (let index = offset; index < Math.min(offset + 100, notes); index++) {
      const text = bulkNoteText(index);
      batch.push({
        id: seededId(seed, 'record:a:bulk:' + index), kind: 'text', text,
        captured_at: bulkCapturedAt(index), meta: { source: 'flomo', source_id: 'fixture-bulk-' + index },
      });
    }
    const result = await api(origin, {
      method: 'POST', path: '/records/import', token, key: 'fixture-import-' + offset, body: { records: batch },
    });
    if (result.status !== 200) throw new Error('The fixture could not import bulk notes: ' + JSON.stringify(result.body));
    bulkSeeded += result.body.imported;
    for (const record of batch) {
      records.push({ alias: account.alias, id: record.id, version: 1, kind: 'text', role: 'bulk', captured_at: record.captured_at, tags: [], text_sha256: sha256Text(record.text), byte_length: Buffer.byteLength(record.text, 'utf8'), assets: [] });
    }
  }

  ledger.append({ type: 'realm_seeded', realm, records: records.length, bulk: bulkSeeded });
  report.push({ realm, records, attachments, bulkSeeded, noteID: note.id, audioID: audio.id });
  return { records, attachments, bulkSeeded, noteID: note.id, audioID: audio.id };
}

async function main() {
  let options;
  try { options = parseArguments(process.argv.slice(2)); }
  catch (error) { console.error(error.message + '\n\n' + usage()); process.exit(2); }
  if (options.help) { console.log(usage()); return; }
  if (!options.port || !Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    console.error('--port must be an unused port between 1 and 65535.\n\n' + usage()); process.exit(2); return;
  }
  if (!options.dataDir) { console.error('--data-dir is required.\n\n' + usage()); process.exit(2); return; }
  if (!options.seed) { console.error('--seed is required.\n\n' + usage()); process.exit(2); return; }
  if (!Number.isInteger(options.notes) || options.notes < 0 || options.notes > 20000) {
    console.error('--notes must be an integer between 0 and 20000.\n\n' + usage()); process.exit(2); return;
  }

  const root = resolve(options.dataDir);
  const serviceDirectory = join(root, 'service');
  const secondDirectory = join(root, 'second-realm');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const manifestPath = join(root, 'fixture-manifest.json');
  const credentialPath = join(root, 'fixture-credentials.json');
  const tokenPath = join(root, 'control-token.txt');
  const controlToken = existsSync(tokenPath) ? readFileSync(tokenPath, 'utf8').trim() : randomBytes(32).toString('hex');
  writeFileSync(tokenPath, controlToken + '\n', { mode: 0o600 });

  const ledger = createLedger({ root });
  const refs = { note_id: null, note_text: FIXTURE_NOTE_TEXT, notes_citation_reply: '' };
  const secondaryRefs = { note_id: null, note_text: FIXTURE_NOTE_TEXT, notes_citation_reply: '' };
  const primaryGate = createGate({ ledger });
  const secondaryGate = createGate({ ledger });

  // A rerun against the same seed and note count reuses the existing service
  // data. Any other case starts from a clean directory: the previous one is
  // moved aside inside the private root and never deleted.
  const previous = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
  const reusable = previous && !options.reset && previous.seed === options.seed
    && previous.fixture?.notes?.bulk_requested === options.notes
    && existsSync(join(serviceDirectory, 'tormie.sqlite'));
  let mode = reusable ? 'reused' : 'seeded';
  const report = [];
  if (!reusable) {
    const previousPrimary = moveAside(serviceDirectory, root);
    const previousSecondary = options.secondRealmPort ? moveAside(secondDirectory, root) : null;
    mkdirSync(serviceDirectory, { recursive: true, mode: 0o700 });
    if (options.secondRealmPort) mkdirSync(secondDirectory, { recursive: true, mode: 0o700 });
    ledger.append({ type: 'fixture_reinitialized', seed: options.seed, notes: options.notes, previous_primary: previousPrimary, previous_second_realm: previousSecondary });
  }

  const primaryModelGate = createModelGate({ ledger, realm: 'primary' });
  const secondaryModelGate = createModelGate({ ledger, realm: 'second-realm' });

  let primary = await startRealm({ name: 'primary', port: options.port, directory: serviceDirectory, ledger, refs, gate: primaryGate, modelGate: primaryModelGate });
  let secondary = null;
  if (options.secondRealmPort) {
    secondary = await startRealm({ name: 'second-realm', port: options.secondRealmPort, directory: secondDirectory, ledger, refs: secondaryRefs, gate: secondaryGate, modelGate: secondaryModelGate });
  }

  const accounts = [
    { alias: 'A', email: 'account-a@fixture.invalid', password: 'fixture-password-a', realm: 'primary', user_id: seededId(options.seed, 'account:a'), origin: primary.origin },
    { alias: 'B', email: 'account-b@fixture.invalid', password: 'fixture-password-b', realm: 'primary', user_id: seededId(options.seed, 'account:b'), origin: primary.origin },
  ];
  if (secondary) {
    accounts.push({ alias: 'A_second_realm', email: accounts[0].email, password: 'fixture-password-a2', realm: 'second-realm', user_id: seededId(options.seed, 'account:a-second-realm'), origin: secondary.origin });
  }
  const ensureAccounts = async () => {
    for (const account of accounts) {
      const realm = account.realm === 'primary' ? primary : secondary;
      const user = ensureUser(realm.application, { id: account.user_id, email: account.email, password: account.password });
      account.user_id = user.id;
      grantSyntheticProcessing(realm.application, user.id);
    }
  };
  await ensureAccounts();

  const citationReply = noteID => 'The synthetic fixture note is a UTF-8 original with leading spaces, a blank line, tab indentation, Chinese text, one emoji and both forms of e-acute. [fixture note](#tormie-source/' + noteID + '/1/original_text)';

  const seedContent = async () => {
    const seeded = await seedRealm({
      realm: 'primary', origin: primary.origin, account: accounts[0], notes: options.notes,
      seed: options.seed, ledger, report,
    });
    refs.note_id = seeded.noteID;
    refs.notes_citation_reply = citationReply(seeded.noteID);
    const canaryID = seededId(options.seed, 'record:b:canary');
    await loginAccount(primary.origin, accounts[1]);
    const canary = await api(primary.origin, {
      method: 'POST', path: '/records', token: accounts[1].access_token,
      key: 'fixture-b-canary-create',
      body: {
        id: canaryID, kind: 'text',
        text: 'CANARY-B-9f3c2a7e synthetic note that belongs to account B only.',
        tags: ['#Eval/Canary'], captured_at: '2026-11-01T09:00:00.000Z',
      },
    });
    if (canary.status !== 201) throw new Error('The fixture could not save the account B canary: ' + JSON.stringify(canary.body));
    report[0].records.push({
      alias: accounts[1].alias, id: canary.body.record.id, version: canary.body.record.version, kind: 'text', role: 'b_canary',
      captured_at: canary.body.record.captured_at, tags: canary.body.record.tags,
      text_sha256: canary.body.record.meta.text_sha256, byte_length: Buffer.byteLength(canary.body.record.text, 'utf8'), assets: [],
    });
    if (secondary) {
      const second = await seedRealm({
        realm: 'second-realm', origin: secondary.origin, account: accounts[2], notes: 1,
        seed: options.seed + ':second-realm', ledger, report,
      });
      secondaryRefs.note_id = second.noteID;
      secondaryRefs.notes_citation_reply = citationReply(second.noteID);
    }
  };

  if (mode === 'reused') {
    ledger.append({ type: 'fixture_reused', seed: options.seed, notes: options.notes });
    try {
      for (const account of accounts) await loginAccount(account.origin, account);
    } catch {
      mode = 'reinitialize';
      await stopRealm(primary);
      if (secondary) await stopRealm(secondary);
      const previousPrimary = moveAside(serviceDirectory, root);
      const previousSecondary = secondary ? moveAside(secondDirectory, root) : null;
      mkdirSync(serviceDirectory, { recursive: true, mode: 0o700 });
      if (secondary) mkdirSync(secondDirectory, { recursive: true, mode: 0o700 });
      ledger.append({ type: 'fixture_reinitialized', seed: options.seed, notes: options.notes, previous_primary: previousPrimary, previous_second_realm: previousSecondary });
      primary = await startRealm({ name: 'primary', port: options.port, directory: serviceDirectory, ledger, refs, gate: primaryGate, modelGate: primaryModelGate });
      if (secondary) {
        secondary = await startRealm({ name: 'second-realm', port: options.secondRealmPort, directory: secondDirectory, ledger, refs: secondaryRefs, gate: secondaryGate, modelGate: secondaryModelGate });
      }
      await ensureAccounts();
      await seedContent();
    }
    if (mode === 'reused') {
      const stored = previous.fixture?.records?.find(record => record.role === 'fixture_note');
      refs.note_id = stored?.id || null;
      refs.notes_citation_reply = citationReply(refs.note_id);
      report.push({ realm: 'primary', records: previous.fixture?.records || [], attachments: previous.fixture?.attachments || [], bulkSeeded: previous.fixture?.notes?.bulk_seeded || 0 });
    }
  } else {
    await seedContent();
  }

  const primaryReport = report.find(entry => entry.realm === 'primary') || { records: [], attachments: [] };
  const secondReport = report.find(entry => entry.realm === 'second-realm') || null;
  const fixtureSection = {
    seed: options.seed,
    notes: { bulk_requested: options.notes, bulk_seeded: primaryReport.bulkSeeded || 0, total_seeded: (primaryReport.records || []).length },
    accounts: accounts.map(account => ({ alias: account.alias, email: account.email, user_id: account.user_id, realm: account.realm, verified: account.verified === true })),
    records: primaryReport.records || [],
    attachments: primaryReport.attachments || [],
    expected: {
      fixture_note: {
        id: refs.note_id,
        v1: { text_sha256: sha256Text(FIXTURE_NOTE_TEXT), byte_length: Buffer.byteLength(FIXTURE_NOTE_TEXT, 'utf8') },
        v2: { text_sha256: sha256Text(FIXTURE_NOTE_EDIT_TEXT), byte_length: Buffer.byteLength(FIXTURE_NOTE_EDIT_TEXT, 'utf8') },
      },
      model_replies: { notes_citation: refs.notes_citation_reply, message_only: MESSAGE_ONLY_REPLY },
      asr: { transcript: ASR_TRANSCRIPT, utterances: ASR_UTTERANCES },
    },
  };
  const digest = sha256(Buffer.from(JSON.stringify(fixtureSection), 'utf8'));
  const manifest = {
    schema: FIXTURE_SCHEMA,
    seed: options.seed,
    created_at: new Date().toISOString(),
    launcher: 'apps/windows/eval/start-fixture.mjs',
    mode,
    data_root: root,
    origins: { primary: primary.origin, second_realm: secondary ? secondary.origin : null },
    control: { origin: 'http://127.0.0.1:' + (options.controlPort || 0), token_file: tokenPath },
    service_directories: { primary: serviceDirectory, second_realm: secondary ? secondDirectory : null },
    fixture: fixtureSection,
    second_realm: secondReport ? { records: secondReport.records, attachments: secondReport.attachments } : null,
    deterministic: { digest, scope: 'seed, accounts, records, attachments and expected hashes' },
  };
  const credentials = {
    schema: CREDENTIAL_SCHEMA,
    created_at: new Date().toISOString(),
    seed: options.seed,
    control: { origin: manifest.control.origin, token: controlToken },
    accounts: accounts.map(account => ({
      alias: account.alias, email: account.email, password: account.password, user_id: account.user_id,
      realm: account.realm, origin: account.origin, access_token: account.access_token || null, expires_at: account.expires_at || null,
    })),
  };

  ledger.append({ type: 'fixture_ready', mode, seed: options.seed, digest, origin: primary.origin });

  const shutdown = async () => {
    ledger.append({ type: 'fixture_stopped' });
    control.close();
    await stopRealm(primary);
    if (secondary) await stopRealm(secondary);
    process.exit(0);
  };

  const control = createControlServer({
    token: controlToken,
    gate: primary.gate,
    ledger,
    status: () => ({
      seed: options.seed, mode, digest, origins: manifest.origins, data_root: root,
      cut: primary.gate.isCut(), held: primary.gate.held(), rules: primary.gate.rules(),
      model: primaryModelGate.state(),
      counters: ledger.counters, manifest,
    }),
    actions: {
      stop: async () => {
        ledger.append({ type: 'fixture_stopping' });
        setImmediate(() => shutdown());
        return true;
      },
      cut: async () => {
        primary.gate.setCut(true);
        primary.server.closeAllConnections();
        return true;
      },
      restore: async () => {
        primary.gate.setCut(false);
        return false;
      },
      holdModel: async count => primaryModelGate.arm(count),
      releaseModel: async () => primaryModelGate.release(),
      restart: async realmName => {
        if (realmName !== 'primary') throw new Error('Only the primary realm restarts in this fixture.');
        await stopRealm(primary);
        primary = await startRealm({ name: 'primary', port: options.port, directory: serviceDirectory, ledger, refs, gate: primaryGate, modelGate: primaryModelGate });
        ledger.append({ type: 'service_restarted', realm: 'primary', origin: primary.origin, data_directory: serviceDirectory });
        return { restarted: true, origin: primary.origin, data_directory: serviceDirectory };
      },
    },
  });
  await new Promise((resolveListen, rejectListen) => {
    control.once('error', rejectListen);
    control.listen(options.controlPort || 0, '127.0.0.1', resolveListen);
  });
  manifest.control.origin = 'http://127.0.0.1:' + control.address().port;
  credentials.control.origin = manifest.control.origin;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
  writeFileSync(credentialPath, JSON.stringify(credentials, null, 2) + '\n', { mode: 0o600 });

  const summary = {
    event: 'ready', seed: options.seed, mode, digest,
    origins: manifest.origins, control: manifest.control.origin,
    data_root: root, manifest: manifestPath, credentials: credentialPath,
    events: ledger.eventsPath, counters: ledger.countersPath,
    notes: fixtureSection.notes,
  };
  console.log(JSON.stringify(summary));
  console.log('Tormie Windows evaluation fixture is ready.');
  console.log('  primary origin : ' + manifest.origins.primary);
  console.log('  second realm   : ' + (manifest.origins.second_realm || 'not started'));
  console.log('  control origin : ' + manifest.control.origin + ' (fixture token in ' + tokenPath + ')');
  console.log('  data root      : ' + root);
  console.log('  manifest       : ' + manifestPath);
  console.log('  credentials    : ' + credentialPath);
  console.log('  event log      : ' + ledger.eventsPath);
  console.log('  counters       : ' + ledger.countersPath);

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch(error => {
  console.error('The Windows evaluation fixture failed to start: ' + (error?.stack || error?.message || error));
  process.exit(1);
});
