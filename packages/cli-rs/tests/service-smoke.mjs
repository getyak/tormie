import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { configuration } from '../../../server/config.mjs';
import { createApplication } from '../../../server/http.mjs';

const exec = promisify(execFile);
const binary = resolve(process.argv[2]);
const compatibility = process.argv[3] ? resolve(process.argv[3]) : null;
const directory = await mkdtemp(join(tmpdir(), 'tormie-native-service-'));
let providerCalls = 0;
const app = createApplication({
  config: configuration({ TORMIE_DATA_DIR: directory }),
  fetchImpl: async () => {
    providerCalls++;
    throw new Error('Synthetic verification must not call a provider.');
  },
});
const service = createServer(app.handle);
try {
  await new Promise((ready, reject) => service.once('error', reject).listen(0, '127.0.0.1', ready));
  const owner = app.store.createUser('synthetic-native@example.invalid', 'fixture-password');
  const other = app.store.createUser('synthetic-other@example.invalid', 'fixture-password');
  const origin = `http://127.0.0.1:${service.address().port}`;
  const writer = app.store.issueSession(owner.id, { kind: 'api', scopes: ['records:write', 'records:read'] });
  const reader = app.store.issueSession(owner.id, { kind: 'api', scopes: ['records:read'] });
  const invoke = (command, args, token, expected) => exec(command, args, {
    timeout: 10_000,
    env: {
      PATH: '/usr/bin:/bin',
      TORMIE_API_URL: origin,
      TORMIE_TOKEN: token,
      TORMIE_EXPECTED_USER_ID: expected,
      ...(compatibility ? { TORMIE_COMPAT_CLI: compatibility } : {}),
    },
  });
  const run = async (args, token = writer.token, expected = owner.id) =>
    JSON.parse((await invoke(binary, args, token, expected)).stdout);
  const login = await exec(binary, ['auth', 'login', '--email', other.email, '--token-stdout'], {
    env: {
      PATH: '',
      TORMIE_API_URL: origin,
      TORMIE_EXPECTED_USER_ID: other.id,
      TORMIE_PASSWORD: 'fixture-password',
    },
    timeout: 10_000,
  });
  assert.match(login.stdout, /^tms_[A-Za-z0-9_-]{43}$/);
  assert.equal(login.stderr, '');
  assert.equal((await run(['auth', 'session'], login.stdout, other.id)).user.id, other.id);
  const scripted = await run(['notes', 'create', '--text', 'Synthetic existing session script'], login.stdout, other.id);
  assert.equal((await run(['notes', 'read', '--id', scripted.record.id], login.stdout, other.id)).record.text,
    'Synthetic existing session script');
  assert.equal((await run(['auth', 'logout'], login.stdout, other.id)).ok, true);
  await assert.rejects(run(['auth', 'session'], login.stdout, other.id),
    error => JSON.parse(error.stderr).error.code === 'unauthenticated');
  const original = '  Synthetic  note.\n\n    Indentation.\n';
  const create = [
    'notes', 'create', '--text', original, '--tags', 'Field Note,Synthetic',
    '--captured-at', '2026-11-27T18:00:00+08:00', '--timezone', 'Asia/Shanghai',
    '--city', 'Shanghai', '--district', 'Xuhui', '--idempotency-key', 'synthetic:native:001',
  ];
  await assert.rejects(run(create, reader.token), error => JSON.parse(error.stderr).error.code === 'scope_denied');
  await assert.rejects(run(create, writer.token, other.id), error => JSON.parse(error.stderr).error.code === 'user_context_mismatch');
  assert.equal((await run(['notes', 'list'])).total, 0);
  const first = await run(create);
  const replay = await run(create);
  assert.equal(first.record.id, replay.record.id);
  assert.equal(first.feedback.status, 'not_requested');
  const saved = await run(['notes', 'read', '--id', first.record.id]);
  assert.equal(saved.record.text, original);
  assert.equal(saved.versions[0].text, original);
  assert.equal(saved.record.captured_at, '2026-11-27T10:00:00.000Z');
  assert.notEqual(saved.record.created_at, saved.record.captured_at);
  assert.deepEqual(saved.record.meta.capture_context.place, { city: 'Shanghai', district: 'Xuhui' });
  assert.equal((await run(['notes', 'list'])).total, 1);
  const batchFile = join(directory, 'synthetic-batch.jsonl');
  await writeFile(batchFile, [
    JSON.stringify({ text: 'First synthetic batch original' }), '',
    JSON.stringify({ text: 'Second synthetic batch original', city: 'Shanghai' }),
  ].join('\n'));
  const batchArgs = ['notes', 'import', '--input', batchFile];
  const preview = await run(batchArgs, reader.token);
  assert.deepEqual(preview.lines, [1, 3]);
  const apply = [...batchArgs, '--apply', '--idempotency-key', 'synthetic:batch:001'];
  const batch = await run(apply);
  assert.equal(batch.saved.length, 2);
  assert.deepEqual(batch, await run(apply));
  assert.equal((await run(['notes', 'list'])).total, 3);
  const blankOptions = await run([
    'notes', 'create', '--text', 'Synthetic note with optional values left blank',
    '--tags', '', '--captured-at', ' ', '--timezone', '', '--city', ' ',
    '--idempotency-key', 'synthetic:native:blank-options',
  ]);
  assert.deepEqual(blankOptions.record.tags, []);
  assert.equal(blankOptions.record.meta.capture_context, undefined);
  assert.equal(providerCalls, 0);
  console.log('Native CLI synthetic service round trip passed: write scope, workspace pin, original, metadata and single/batch replay.');

  if (compatibility) {
    const [previous, next] = await Promise.all([compatibility, binary].map(command =>
      invoke(command, ['help', '--json'], reader.token, owner.id).then(result => JSON.parse(result.stdout))));
    const previousCommands = new Set(previous.commands.map(item => item.command));
    for (const entry of previous.legacy_commands ?? []) {
      const match = /^([^ ]+) (.+)$/.exec(entry);
      if (match) {
        for (const subcommand of match[2].split('|')) previousCommands.add(`${match[1]} ${subcommand}`);
      } else {
        previousCommands.add(entry);
      }
    }
    const nextCommands = new Set(next.commands.map(item => item.command));
    assert.deepEqual([...previousCommands].filter(command => !nextCommands.has(command)), []);
    for (const {command} of previous.commands) {
      const args = ['schema', ...command.split(' ')];
      const [oldSchema, newSchema] = await Promise.all([compatibility, binary].map(executable =>
        invoke(executable, args, reader.token, owner.id).then(result => JSON.parse(result.stdout))));
      assert.deepEqual(newSchema.input_schema, oldSchema.input_schema, command);
      assert.deepEqual(newSchema.required_scopes, oldSchema.required_scopes, command);
    }
    console.log(`Offline command inventory parity: ${previousCommands.size}/${previousCommands.size} old commands available, ${nextCommands.size} Rust commands, ${previous.commands.length} schemas preserved.`);

    const note = first.record.id;
    const compare = async (args, project = value => value) => {
      const [direct, wrapped] = await Promise.all([
        invoke(compatibility, args, reader.token, owner.id),
        invoke(binary, args, reader.token, owner.id),
      ]);
      const command = args.slice(0, 2).join(' ');
      const decode = stdout => {
        const value = JSON.parse(stdout);
        // Independent service requests have different observation times.
        if (value.server_time !== undefined) {
          assert.ok(Number.isFinite(Date.parse(value.server_time)));
          delete value.server_time;
        }
        return project(value);
      };
      assert.deepEqual(decode(wrapped.stdout), decode(direct.stdout), command);
      assert.equal(wrapped.stderr, direct.stderr, command);
      assert.equal(wrapped.stderr, '', command);
      return wrapped.stdout;
    };

    await compare(['notes', 'list', '--limit', '2']);
    await compare(['notes', 'search', '--q', 'Indentation']);
    await compare(['notes', 'read', '--id', note]);

    await compare(['schema', 'read'], ({command, input_schema, required_scopes}) =>
      ({command, input_schema, required_scopes}));
    const search = await compare(['search', '--query', 'Indentation']);
    const match = JSON.parse(search).items.find(item => item.ref.record_id === note);
    assert.ok(match?.read_args, 'exact search must return a replayable source reference');
    const read = await compare(['read', '--input', JSON.stringify(match.read_args)]);
    assert.equal(JSON.parse(read).ref.record_id, note);
    await compare(['notes', 'browse', '--limit', '2']);
    await compare(['attachments', 'list', '--id', note, '--version', '1']);

    const invalid = ['search', '--qurey', 'synthetic-unknown-argument'];
    const [direct, wrapped] = await Promise.all([compatibility, binary].map(command =>
      invoke(command, invalid, reader.token, owner.id).then(
        () => assert.fail('An invalid search option must fail'),
        error => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }),
      ),
    ));
    assert.equal(wrapped.code, direct.code);
    assert.equal(wrapped.stdout, direct.stdout);
    assert.equal(JSON.parse(wrapped.stderr).error.code, JSON.parse(direct.stderr).error.code);
    assert.equal(wrapped.code, 2);
    assert.equal(wrapped.stdout, '');
    assert.equal(JSON.parse(wrapped.stderr).error.code, 'invalid_arguments');
    assert.doesNotMatch(wrapped.stderr, /synthetic-unknown-argument/);
    assert.equal(providerCalls, 0);
    console.log('Mac CLI comparison passed: 3 ordinary note reads, 5 discovery/evidence operations and 1 error contract.');
  }
} finally {
  service.closeAllConnections();
  await new Promise(resolveClose => service.close(resolveClose));
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
