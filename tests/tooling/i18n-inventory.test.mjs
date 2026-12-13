import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

test('inventory separates test copy, reads Unicode paths and fails on incomplete scans', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'tormie-inventory-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' });
  run('git', 'init', '-q');
  mkdirSync(join(cwd, 'scripts'));
  const script = 'scripts/i18n-inventory.mjs';
  copyFileSync(new URL('../../' + script, import.meta.url), join(cwd, script));
  const web = 'apps/web/assistant-ui/日本語.tsx';
  for (const path of [web, 'apps/macos-prototype/Menu.swift', 'apps/windows/src/Tormie.Windows.Tests/Menu.cs']) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), '"次"');
  }
  run('git', 'add', 'apps');
  const scan = () => JSON.parse(run(process.execPath, script, '--json'));
  const { product, suites } = scan();
  assert.equal(product.find(row => row.name === 'web').cjk, 1);
  assert.equal(product.find(row => row.name === 'mac').cjk, 1);
  assert.equal(product.find(row => row.name === 'windows').files, 0);
  assert.equal(suites.find(row => row.name === 'windows-tests').total, 1);
  rmSync(join(cwd, web));
  assert.throws(scan, /ENOENT/);
});
