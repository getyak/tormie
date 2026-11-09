import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, symlinkSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

import { discoverLocalHarnesses as discover } from '../local-harnesses.mjs';

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'tormie-harness-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return { home, env: { PATH: '' }, systemBinDirs: [], probeTimeoutMs: 5000, now: () => new Date('2026-11-09T00:00:00.000Z') };
}

function executable(path, body = "console.log('1.2.3');") {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '#!' + process.execPath + '\n' + body, { mode: 0o700 });
  return path;
}

test('explicit paths select inert Pi, Codex and Claude metadata before PATH', async t => {
  const options = fixture(t); const preferred = join(options.home, 'selected/pi');
  executable(preferred, "console.log('pi 0.87.1');");
  executable(join(options.home, 'path/pi'), "console.log('9.9.9');");
  const codex = executable(join(options.home, 'selected/codex'), "console.log('codex-cli 0.100.0');");
  const claude = executable(join(options.home, 'selected/claude'), "console.log('2.1.4 (Claude Code)');");
  const found = await discover({ ...options, env: { PATH: join(options.home, 'path'), TORMIE_PI_BIN: preferred, TORMIE_CODEX_BIN: codex, TORMIE_CLAUDE_BIN: claude } });
  assert.deepEqual(found.map(item => [item.kind, item.version, item.discoverySource]), [['pi', '0.87.1', 'override'], ['codex', '0.100.0', 'override'], ['claude', '2.1.4', 'override']]);
  assert.equal(found[0].id, 'local-pi'); assert.equal(found[0].displayName, 'Pi');
  assert.equal(found[0].checkedAt, '2026-11-09T00:00:00.000Z');
  assert.equal(found[0].executable, preferred); assert.equal(found[0].installed, true); assert.equal(found[0].status, 'detected');
  assert.equal(found[0].auth, undefined); assert.equal(found[0].connected, undefined); assert.equal(found[0].enabled, undefined);
});

test('PATH skips nonexecutables and directories, ignores relative entries, and preserves shim invocation paths', async t => {
  const options = fixture(t); const invalid = join(options.home, 'bad');
  mkdirSync(join(invalid, 'pi'), { recursive: true });
  writeFileSync(join(invalid, 'codex'), 'synthetic', { mode: 0o600 });
  const target = executable(join(options.home, 'real/pi-target'));
  const bin = join(options.home, 'bin'); mkdirSync(bin);
  symlinkSync(target, join(bin, 'pi'));
  const found = await discover({ ...options, env: { PATH: [invalid, '.', '', bin, bin].join(':') } });
  assert.equal(found[0].executable, join(bin, 'pi')); assert.equal(found[0].realpath, target);
  assert.equal(found[0].discoverySource, 'path'); assert.equal(found[0].version, '1.2.3');
  assert.equal(found[1].installed, false); assert.equal(found[2].status, 'missing');
});

test('known local, npm and Volta directories work without inheriting shell setup', async t => {
  const options = fixture(t);
  executable(join(options.home, '.local/bin/pi'), "console.log('0.87.1');");
  executable(join(options.home, '.npm-global/bin/codex'), "console.log('0.100.0');");
  executable(join(options.home, '.volta/bin/claude'), "console.log('2.1.4');");
  const found = await discover(options);
  assert.deepEqual(found.map(item => item.discoverySource), ['known_location', 'known_location', 'known_location']);
  assert.deepEqual(found.map(item => item.installed), [true, true, true]);
});

test('configured npm prefix and system binary directories are searched without running package managers', async t => {
  const options = fixture(t); const prefix = join(options.home, 'npm-prefix'); const systemBin = join(options.home, 'system-bin');
  const pi = executable(join(prefix, 'bin/pi'));
  const codex = executable(join(systemBin, 'codex'));
  const found = await discover({ ...options, env: { PATH: '', npm_config_prefix: prefix }, systemBinDirs: [systemBin] });
  assert.equal(found[0].executable, pi); assert.equal(found[1].executable, codex);
  assert.equal(found[0].discoverySource, 'known_location'); assert.equal(found[1].discoverySource, 'known_location');
});

test('NVM discovery selects the highest semantic version within a bounded installed-version list', async t => {
  const options = fixture(t); const nvm = join(options.home, 'custom-nvm');
  executable(join(nvm, 'versions/node/v9.11.0/bin/codex'), "console.log('0.9.0');");
  executable(join(nvm, 'versions/node/v22.9.0/bin/codex'), "console.log('0.22.9');");
  const newest = executable(join(nvm, 'versions/node/v22.10.0/bin/codex'), "console.log('0.22.10');");
  const found = await discover({ ...options, env: { PATH: '', NVM_DIR: nvm }, maxNvmVersions: 2 });
  assert.equal(found[1].executable, newest); assert.equal(found[1].discoverySource, 'nvm'); assert.equal(found[1].version, '0.22.10');
});

test('NVM version limits do not search older installations beyond the limit', async t => {
  const options = fixture(t); const nvm = join(options.home, '.nvm/versions/node');
  mkdirSync(join(nvm, 'v24.0.0/bin'), { recursive: true });
  executable(join(nvm, 'v22.0.0/bin/claude'));
  const found = await discover({ ...options, maxNvmVersions: 1 });
  assert.equal(found[2].installed, false); assert.equal(found[2].status, 'missing');
});

test('an explicit missing or invalid override never silently falls back to PATH', async t => {
  const options = fixture(t); const bin = join(options.home, 'bin'); executable(join(bin, 'pi'));
  const directory = join(options.home, 'directory'); mkdirSync(directory);
  const nonexec = join(options.home, 'not-executable'); writeFileSync(nonexec, 'synthetic'); chmodSync(nonexec, 0o600);
  for (const [override, status, errorCode] of [[join(options.home, 'absent'), 'missing', 'executable_missing'], [directory, 'invalid', 'not_a_file'], [nonexec, 'invalid', 'not_executable'], ['./relative', 'invalid', 'invalid_override']]) {
    const [pi] = await discover({ ...options, env: { PATH: bin, TORMIE_PI_BIN: override } });
    assert.equal(pi.installed, false); assert.equal(pi.status, status); assert.equal(pi.errorCode, errorCode); assert.equal(pi.discoverySource, 'override');
  }
});

test('duplicate and symlink PATH entries probe the selected installation once', async t => {
  const options = fixture(t); const log = join(options.home, 'version-calls');
  const target = executable(join(options.home, 'real/pi'), `require('node:fs').appendFileSync(${JSON.stringify(log)}, ${JSON.stringify('version\n')}); console.log('1.2.3');`);
  const alias = join(options.home, 'alias'); mkdirSync(alias); symlinkSync(target, join(alias, 'pi'));
  const [pi] = await discover({ ...options, env: { PATH: [alias, dirname(target), alias].join(':') } });
  assert.equal(pi.version, '1.2.3'); assert.equal(readFileSync(log, 'utf8'), 'version\n');
});

test('version probes use only --version and a reviewed environment without credentials or runtime hooks', async t => {
  const options = fixture(t); const log = join(options.home, 'probe.json');
  const pi = executable(join(options.home, 'pi'), `require('node:fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify({args: process.argv.slice(2), env: process.env})); console.log('0.87.1');`);
  const [found] = await discover({ ...options, env: { PATH: '', TORMIE_PI_BIN: pi, OPENAI_API_KEY: 'synthetic-secret', ANTHROPIC_API_KEY: 'synthetic-secret', NODE_OPTIONS: '--synthetic-invalid-option', BASH_ENV: '/synthetic/untrusted', LANG: 'en_US.UTF-8' } });
  assert.equal(found.status, 'detected');
  const recorded = JSON.parse(readFileSync(log, 'utf8')); assert.deepEqual(recorded.args, ['--version']);
  for (const key of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'NODE_OPTIONS', 'BASH_ENV', 'TORMIE_PI_BIN']) assert.equal(recorded.env[key], undefined);
  assert.equal(recorded.env.HOME, options.home); assert.equal(recorded.env.PI_OFFLINE, '1');
});

test('a hung version probe times out and preserves installed versus unverified', async t => {
  const options = fixture(t); const pi = executable(join(options.home, 'pi'), 'setInterval(() => {}, 1000);');
  const [found] = await discover({ ...options, env: { PATH: '', TORMIE_PI_BIN: pi }, probeTimeoutMs: 100 });
  assert.equal(found.installed, true); assert.equal(found.status, 'probe_error'); assert.equal(found.errorCode, 'version_timeout'); assert.equal(found.version, null);
});

test('excessive version output is bounded and diagnostics are never returned', async t => {
  const options = fixture(t); const pi = executable(join(options.home, 'pi'), "process.stderr.write('synthetic-sensitive-'.repeat(1000)); setInterval(() => {}, 1000);");
  const [found] = await discover({ ...options, env: { PATH: '', TORMIE_PI_BIN: pi }, maxOutputBytes: 128 });
  assert.equal(found.installed, true); assert.equal(found.errorCode, 'version_output_limit'); assert.equal(found.status, 'probe_error');
  assert.doesNotMatch(JSON.stringify(found), /synthetic-sensitive/);
});

test('unknown version and failing version probes remain distinct from a missing installation', async t => {
  const options = fixture(t);
  const pi = executable(join(options.home, 'pi'), "console.log('No version information');");
  const codex = executable(join(options.home, 'codex'), "console.error('synthetic-sensitive'); process.exitCode = 2;");
  const found = await discover({ ...options, env: { PATH: '', TORMIE_PI_BIN: pi, TORMIE_CODEX_BIN: codex } });
  assert.deepEqual(found.map(item => [item.installed, item.status, item.version, item.errorCode]), [[true, 'unknown', null, null], [true, 'probe_error', null, 'version_exit'], [false, 'missing', null, null]]);
  assert.doesNotMatch(JSON.stringify(found), /synthetic-sensitive/);
});

test('an executable whose interpreter is unavailable reports a probe failure without losing installation metadata', async t => {
  const options = fixture(t); const pi = join(options.home, 'pi');
  writeFileSync(pi, '#!/synthetic/missing-interpreter\n', { mode: 0o700 });
  const [found] = await discover({ ...options, env: { PATH: '', TORMIE_PI_BIN: pi } });
  assert.equal(found.installed, true); assert.equal(found.status, 'probe_error'); assert.equal(found.errorCode, 'version_spawn'); assert.equal(found.executable, pi);
});
