import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
const root = new URL('../', import.meta.url).pathname;
test('native record validation, deferred owner binding and real window lifecycle', { skip: process.platform !== 'darwin' }, async () => {
  assert.ok(existsSync(join(root, 'RecordWindows.swift')), 'Native record window implementation must exist');
  const dir = mkdtempSync(join(tmpdir(), 'tormie-record-windows-'));
  try {
    const executable = join(dir, 'RecordWindowsTests');
    const appSource = join(dir, 'AppDelegate.swift');
    writeFileSync(appSource, readFileSync(join(root, 'TormieMac.swift'), 'utf8').split('@main struct TormieMacApp')[0]);
    const compile = spawnSync('swiftc', ['-swift-version', '5', '-framework', 'Cocoa', '-framework', 'WebKit', '-framework', 'AuthenticationServices', '-framework', 'CoreLocation', '-framework', 'UserNotifications', appSource, join(root, 'InstallationLifecycle.swift'), join(root, 'TerminalIntegration.swift'), join(root, 'MacLifecycleActions.swift'), join(root, 'MacUpdates.swift'), join(root, 'ShareCardExport.swift'), join(root, 'NativeWorkspaceServices.swift'), join(root, 'MacShortcuts.swift'), join(root, 'FloatingCapture.swift'), join(root, 'MacDeviceCaptions.swift'), join(root, '../ios/LiveCaptionCore.swift'), join(root, '../ios/LiveCaptionAudio.swift'), join(root, 'RecordWindows.swift'), join(root, 'tests/RecordWindowsTests.swift'), '-o', executable], { encoding: 'utf8' });
    assert.equal(compile.status, 0, compile.stderr);
    const server = createServer((req, res) => {
      if (req.url === '/api/account/context') {
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ workspaceKey: 'synthetic-owner', generation: 4 }));
      } else if (req.url.startsWith('/api/records/')) {
        const id = req.url.split('/')[3];
        const send = () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ record: { id, version: id.startsWith('aaaa') || id.startsWith('1234') ? 2 : 1 } })); };
        if (id.startsWith('bbbb')) setTimeout(send, 100); else send();
      } else {
        res.writeHead(200, { 'Content-Type': 'text/html' }); res.end("<!doctype html><script>window.results=[];window.recordWindowStates=[];window.recordWindowStateListener=e=>window.recordWindowStates.push(e.detail);addEventListener('tormie-record-window-state',window.recordWindowStateListener);addEventListener('tormie-native-result',e=>window.results.push(e.detail))</script><p>Synthetic native test</p>");
      }
    });
    const namespace = 'sidebar-test-' + randomUUID();
    for (const phase of ['save', 'restore']) {
     await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
     try {
      const run = await new Promise((resolve, reject) => {
        const processRun = spawn(executable, [], { env: { ...process.env, TORMIE_SESSION_NAMESPACE: namespace, TORMIE_SIDEBAR_TEST: phase, TORMIE_NATIVE_WINDOW_TEST: '1', TORMIE_NATIVE_BRIDGE_ORIGIN: `http://127.0.0.1:${server.address().port}` } });
        let output = '';
        const timer = setTimeout(() => processRun.kill('SIGKILL'), 45000);
        processRun.stdout.on('data', value => { output += value; }); processRun.stderr.on('data', value => { output += value; });
        processRun.on('error', reject);
        processRun.on('close', status => { clearTimeout(timer); resolve({ status, output }); });
      });
      assert.equal(run.status, 0, run.output);
      assert.match(run.output, /Real AppKit window deduplication/);
      assert.match(run.output, /Real WK bridge originating replies/);
      assert.match(run.output, /Sidebar preferences verified/);
     } finally { await new Promise(resolve => server.close(resolve)); }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
