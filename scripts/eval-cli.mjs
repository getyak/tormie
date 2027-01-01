#!/usr/bin/env node
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {buildRustCli} from './build-rust-cli.mjs';

// Test only the built CLI. No account, interactive prompt or service is needed.
const binary = process.argv[2] ? resolve(process.argv[2]) : await buildRustCli();
const home = mkdtempSync(join(tmpdir(), 'tormie-cli-eval-'));
const fixture = 'Synthetic    原文 🗒️\n\r\n  second line\n';
let invocations = 0;
const timings = [];
function invoke(argv, {input = '', code = 0} = {}) {
  const start = performance.now();
  const p = spawnSync(binary, argv, {input, encoding: 'utf8', timeout: 8000,
    env: {HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, TMP: home,
      ...(process.platform === 'win32' ? {SystemRoot: process.env.SystemRoot} : {})}});
  timings.push(performance.now() - start);
  invocations++;
  if (p.error) throw p.error;
  assert.equal(p.status, code, argv.slice(0, 3).join(' '));
  assert.equal(code ? p.stdout : p.stderr, '');
  return JSON.parse(code ? p.stderr : p.stdout);
}
try {
  const full = invoke(['help', '--json']);
  const brief = invoke(['agent', 'guide', '--compact']);
  const size = obj => Buffer.byteLength(JSON.stringify(obj));
  assert.ok(size(brief) <= 12 * 1024 && size(brief) < size(full), 'The compact command directory exceeded its budget.');
  const list = full.commands.map(item => item.command);
  assert.equal(list.length, new Set(list).size);
  assert.deepEqual(brief.commands.map(item => item.command), list);
  const entries = new Map(brief.commands.map(item => [item.command, item]));
  for (const name of ['search', 'read']) {
    const row = entries.get(name);
    assert.deepEqual(row.required_scopes, ['records:read']);
    assert.ok(row.alternative_scopes.some(grant => grant.scope === 'knowledge:read'
      && grant.exclusive && grant.capability === 'cli_knowledge_read'));
  }
  assert.ok(entries.get('context get').conditional_scopes.some(grant =>
    grant.scope === 'space:read' && grant.when.includes('--include-memory')));
  assert.equal(entries.get('add').default, 'write');
  let complete = 0;
  for (const item of brief.commands) {
    const {command, effect, required_scopes: scopes} = item;
    const words = command.split(' ');
    const schema = invoke(['schema', ...words]);
    assert.equal(schema.command, command);
    assert.ok(schema.input_schema && schema.flags_schema, command);
    assert.equal(schema.effect, effect);
    assert.deepEqual(schema.required_scopes, scopes);
    for (const key of ['alternative_scopes', 'conditional_scopes', 'default']) {
      assert.deepEqual(schema[key], item[key], command + ' ' + key);
    }
    assert.deepEqual(schema, invoke(['help', ...words, '--json']));
    complete++;
  }
  for (const name of ['add', 'ask', 'context get', 'library recall', 'memory read',
    'attachments list', 'agent workspace propose', 'notes import', 'mcp config']) assert.ok(list.includes(name), name);
  const contextGet = invoke(['schema', 'context', 'get']);
  assert.equal(contextGet.input_schema.properties.pages.minimum, 1);
  assert.equal(contextGet.input_schema.properties.pages.maximum, 5);
  assert.equal(contextGet.flags_schema.properties.pages.minimum, 1);
  assert.equal(contextGet.flags_schema.properties.pages.maximum, 5);
  assert.equal(contextGet.flags_schema.properties.pages.default, 1);
  assert.equal(invoke(['schema', 'related']).input_schema.properties.seeds.minItems, 1);
  assert.equal(invoke(['schema', 'terms']).input_schema.properties.refs.minItems, 1);
  for (const action of ['list','read','history','create','update','state','delete','restore','rollback']) {
    const item = invoke(['schema', 'space', action]);
    assert.equal(item.command, 'library pages ' + action);
    const write = !['list', 'read', 'history'].includes(action);
    assert.equal(item.required_scopes.includes('pages:write'), write);
    assert.equal(item.required_flags?.includes('--key') ?? false, write);
  }
  const file = join(home, 'synthetic.txt');
  writeFileSync(file, fixture);
  for (const args of [['--stdin'], ['--file', file], [fixture]]) {
    const v = invoke(['add', '--dry-run', ...args], {input: fixture});
    assert.equal(v.saved, false);
    assert.equal(v.bytes, Buffer.byteLength(fixture));
    assert.ok(!JSON.stringify(v).includes('Synthetic'));
  }
  for (const args of [['add', '--stdin', '--token-stdin'], ['ask', '--stdin', '--token-stdin'],
    ['space','update','--input','{}'], ['context', '--format', 'markdown', '--json']]) {
    const {schema_version, error} = invoke(args, {input: fixture, code: 2});
    assert.equal(schema_version, 1);
    assert.ok(error.code && error.next_action && !JSON.stringify(error).includes('Synthetic'));
    assert.equal(error.help, undefined);
  }
  const malformed = invoke(['search', '--input-stdin'], {input: '{bad', code: 2});
  assert.ok(malformed.error.message.includes('line 1') && !JSON.stringify(malformed).includes('{bad'));
  const invalidValue = invoke(['search', '--limit', 'SYNTHETIC_SECRET_VALUE'], {code: 2});
  assert.equal(invalidValue.error.message, 'Invalid value for `--limit`.');
  assert.ok(!JSON.stringify(invalidValue).includes('SYNTHETIC_SECRET_VALUE'));
  const conflict = invoke(['search', '--token-stdin', '--input-stdin'], {code: 2});
  assert.ok(conflict.error.message.includes('--token-stdin') && conflict.error.message.includes('--input-stdin'));
  const emptySeeds = invoke(['related', '--seeds', '[]'], {code: 2});
  assert.ok(emptySeeds.error.message.includes('`seeds`') && emptySeeds.error.message.includes('at least 1 item'));
  const unknownKey = invoke(['search', '--input-stdin'], {input: '{"SYNTHETIC_SECRET":"x"}', code: 2});
  assert.equal(unknownKey.error.message, 'The input contains an undocumented field.');
  assert.ok(!JSON.stringify(unknownKey).includes('SYNTHETIC_SECRET'));
  const nestedUnknownKey = invoke(['search', '--input-stdin'], {input: '{"filters":{"SYNTHETIC_SECRET":"x"}}', code: 2});
  assert.equal(nestedUnknownKey.error.message, 'Field `filters` contains an undocumented field.');
  assert.ok(!JSON.stringify(nestedUnknownKey).includes('SYNTHETIC_SECRET'));
  const doctor = invoke(['doctor', '--json']);
  assert.equal(doctor.version, invoke(['version']).version);
  assert.equal(invoke(['setup', '--json']).opened, false);
  timings.sort((a,b) => a-b);
  console.log(JSON.stringify({version: doctor.version, commands: list.length, schemas: complete,
    full_bytes: size(full), compact_bytes: size(brief), space_actions: 9, input_modes: 3,
    rejected_invalid_calls: 10, invocations, offline_p95_ms: +timings[Math.floor(0.95 * timings.length)].toFixed(2)}));
} finally {
  rmSync(home, {recursive: true, force: true});
}
