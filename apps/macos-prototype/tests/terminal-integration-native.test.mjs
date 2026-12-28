import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const exec = promisify(execFile);

test('Mac app manages only its own Terminal and Agent Skill links', {skip: process.platform !== 'darwin'}, async t => {
  const out = await mkdtemp(join(tmpdir(), 'tormie-terminal-links-'));
  t.after(() => rm(out, {recursive: true, force: true}));
  const binary = join(out, 'TerminalIntegrationTests');
  await exec('swiftc', ['-swift-version', '5', '-parse-as-library', '../TerminalIntegration.swift',
    'TerminalIntegrationTests.swift', '-o', binary], {cwd: import.meta.dirname});
  const result = await exec(binary, [], {env: {TMPDIR: out}});
  assert.match(result.stdout, /rollback and uninstall passed/);
});
