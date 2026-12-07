#!/usr/bin/env node
// W-S016 acceptance orchestrator for the installed Tormie Windows candidate.
//
// It starts the real account service through the evaluation fixture, publishes and installs the
// candidate through the per-user channel, launches it from the installed Start menu entry, drives
// the journey with UI Automation and reads the result back from an independent Web session.
//
// Everything it writes stays in the private run root: receipts, screenshots, the JSON Lines
// ledger and the fixture data directory. Nothing here belongs in Git.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXTURE_NOTE_TEXT } from '../fixture-content.mjs';
import {
  DROP_TEXT,
  KILL_TEXT,
  OFFLINE_TEXT,
  phase1,
  phase2,
  phase3,
  phase4,
  phase5a,
  phase5b,
  phase6,
  phase7,
  phase8a,
  phase8b
} from './scenarios.mjs';
import {
  DELETE_TEXT,
  QUICK_TEXT,
  REPEAT_A,
  REPEAT_B,
  phase9,
  phase10,
  phase11,
  phase12,
  phase13,
  phase14a,
  phase14b
} from './scenarios-surfaces.mjs';
import {
  CONVERGE_TEXTS,
  UPGRADE_TEXT,
  phase15,
  phase16a,
  phase16b,
  phase17a,
  phase17b
} from './scenarios-upgrade.mjs';
import { CONFLICT_MINE, phase18 } from './scenarios-conflicts.mjs';
import { phase19, phase20 } from './scenarios-paging.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..', '..', '..');

function parseArgs(argv) {
  const map = {};
  const flags = new Set();
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      flags.add(key);
      continue;
    }
    map[key] = next;
    index++;
  }
  return { map, flags };
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function readJson(file) {
  // A file written by Windows PowerShell may start with a UTF-8 byte order mark.
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function dotnetEnv() {
  const root = process.env.DOTNET_ROOT || path.join(process.env.USERPROFILE || '', '.dotnet');
  return {
    ...process.env,
    DOTNET_ROOT: root,
    PATH: root + path.delimiter + (process.env.PATH || ''),
    DOTNET_CLI_TELEMETRY_OPTOUT: '1'
  };
}

function startFixture(options) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      path.join(repo, 'apps', 'windows', 'eval', 'start-fixture.mjs'),
      '--port', String(options.port),
      '--data-dir', options.dataDir,
      '--seed', 'windows-eval-v1',
      '--notes', String(options.notes),
      '--control-port', String(options.controlPort),
      '--second-realm-port', String(options.secondRealmPort)
    ], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });

    let buffer = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('the fixture did not become ready within 180 s'));
    }, 180000);

    child.stdout.on('data', chunk => {
      buffer += chunk.toString();
      const line = buffer.split('\n').find(item => item.includes('"event":"ready"'));
      if (line && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, ready: JSON.parse(line) });
      }
    });
    child.stderr.on('data', chunk => process.stderr.write('[fixture] ' + chunk.toString()));
    child.on('exit', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('the fixture exited before it was ready: ' + code));
    });
  });
}

async function stopFixture(child, control, token) {
  try {
    await fetch(control + '/control/stop', { method: 'POST', headers: { 'X-Fixture-Token': token } });
  } catch {
    // The fixture may already be gone.
  }
  await new Promise(resolve => {
    if (child.exitCode !== null) return resolve();
    const timer = setTimeout(() => { child.kill(); resolve(); }, 15000);
    child.on('exit', () => { clearTimeout(timer); resolve(); });
  });
}

function launchFromStartMenu(shortcut, stateRoot) {
  const script = [
    "$env:TORMIE_WINDOWS_STATE_ROOT='" + stateRoot + "'",
    "$process = Start-Process -FilePath '" + shortcut + "' -PassThru",
    'Start-Sleep -Milliseconds 400',
    'Write-Output $process.Id'
  ].join('; ');
  const result = run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script]);
  if (result.status !== 0) throw new Error('could not launch the Start menu entry: ' + result.stderr);
  const pid = Number(result.stdout.trim().split(/\s+/).pop());
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('the Start menu entry did not report a process id: ' + result.stdout);
  return pid;
}

function killIfRunning(pid) {
  run('powershell', ['-NoProfile', '-Command', "Stop-Process -Id " + pid + ' -Force -ErrorAction SilentlyContinue']);
}

// The fixture stays up across the whole run, so it is stopped even when a phase fails.
let activeFixture = null;
let activeControl = null;
let activeToken = null;

function main() {
  return runAsync()
    .catch(error => {
      console.error('acceptance failed: ' + (error?.stack || error));
      process.exitCode = 1;
    })
    .finally(async () => {
      if (activeFixture) await stopFixture(activeFixture.child, activeControl, activeToken);
    });
}

async function runAsync() {
  const { map, flags } = parseArgs(process.argv.slice(2));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const runRoot = map['run-root'] || path.join(process.env.USERPROFILE || '', 'tormie-win-eval', 'runs', stamp);
  const evidence = path.join(runRoot, 'evidence');
  const dataDir = map['data-dir'] || path.join(runRoot, 'fixture');
  const stateRoot = map['state-root'] || path.join(runRoot, 'state');
  const installRoot = map['install-root'] || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Tormie');
  const version = map.version || '0.1.0.0';
  const notes = Number(map.notes || 120);
  const phases = (map.phases || '1,2,3,4,5a,5b,6,7,8a,8b,9,10,11,12,13,14a,14b,15,16a,16b,17a,17b,18,19,20').split(',').map(item => item.trim()).filter(Boolean);
  const appProject = map['app-project'] || path.join(repo, 'apps', 'windows', 'src', 'Tormie.Windows.App', 'Tormie.Windows.App.csproj');
  const runnerProject = path.join(repo, 'apps', 'windows', 'src', 'Tormie.Windows.EvalRunner', 'Tormie.Windows.EvalRunner.csproj');
  const runnerDll = path.join(repo, 'apps', 'windows', 'src', 'Tormie.Windows.EvalRunner', 'bin', 'Release', 'net8.0-windows', 'Tormie.Windows.EvalRunner.dll');
  const installScript = path.join(repo, 'apps', 'windows', 'packaging', 'Install-TormieWindows.ps1');
  const payloadDir = path.join(installRoot, 'versions', version);

  for (const directory of [runRoot, evidence, dataDir, stateRoot]) mkdirSync(directory, { recursive: true });

  const log = { started_at: new Date().toISOString(), run_root: runRoot, steps: [] };
  const record = (name, detail) => {
    log.steps.push({ name, detail, at: new Date().toISOString() });
    console.log('· ' + name + (detail ? ' — ' + detail : ''));
  };

  const port = Number(map.port || await freePort());
  const controlPort = Number(map['control-port'] || await freePort());
  const secondRealmPort = Number(map['second-realm-port'] || await freePort());

  record('fixture', 'starting on ' + port + ' with ' + notes + ' filler notes');
  const fixture = await startFixture({ dataDir, port, controlPort, secondRealmPort, notes });
  activeFixture = fixture;
  const credentials = readJson(path.join(dataDir, 'fixture-credentials.json'));
  const manifest = readJson(path.join(dataDir, 'fixture-manifest.json'));
  activeControl = credentials.control.origin;
  activeToken = credentials.control.token;
  const accountA = credentials.accounts.find(account => account.alias === 'A');
  const accountB = credentials.accounts.find(account => account.alias === 'B');
  const fixtureNote = manifest.fixture.records.find(item => item.role === 'fixture_note' && item.alias === 'A');
  const canary = manifest.fixture.records.find(item => item.role === 'b_canary');
  const replyText = manifest.fixture.expected.model_replies.notes_citation;
  record('fixture', 'ready; account A owns ' + fixtureNote.id + ' at version ' + fixtureNote.version);

  const env = dotnetEnv();

  if (!flags.has('skip-publish')) {
    record('publish', payloadDir);
    const published = run('dotnet', ['publish', appProject, '-c', 'Release', '-r', 'win-x64', '-o', payloadDir], { cwd: repo, env, timeout: 1800000 });
    writeFileSync(path.join(evidence, 'publish.log'), published.stdout + '\n' + published.stderr);
    if (published.status !== 0) throw new Error('publish failed; see evidence/publish.log');
  }

  if (!flags.has('skip-install')) {
    record('install', installRoot);
    const installed = run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', installScript, '-PayloadPath', payloadDir, '-InstallRoot', installRoot, '-Version', version]);
    writeFileSync(path.join(evidence, 'install.log'), installed.stdout + '\n' + installed.stderr);
    if (installed.status !== 0) throw new Error('install failed; see evidence/install.log');
  }

  let receipt = readJson(path.join(installRoot, 'install-receipt.json'));
  record('installed', receipt.executable + ' sha256=' + receipt.executable_sha256);

  // The runner is rebuilt every time: a stale binary would drive the installed candidate with
  // an older observation surface than the source under review.
  {
    const built = run('dotnet', ['build', runnerProject, '-c', 'Release'], { cwd: repo, env, timeout: 900000 });
    if (built.status !== 0) throw new Error('could not build the evaluation runner: ' + built.stderr);
  }

  const head = run('git', ['rev-parse', 'HEAD'], { cwd: repo }).stdout.trim();
  const ledger = path.join(evidence, 'ledger.jsonl');

  // W-S023 — the installed artifact has to be the one the reviewed commit produced, so the
  // executable is hashed again here and compared with the receipt the installer wrote.
  const installedHash = sha256File(receipt.executable);
  const dirty = run('git', ['status', '--porcelain'], { cwd: repo }).stdout.trim();
  const provenance = {
    case: 'W-S023',
    step: 'installed-artifact',
    executable: receipt.executable,
    executable_sha256: installedHash,
    receipt_sha256: receipt.executable_sha256,
    matches_receipt: installedHash === receipt.executable_sha256,
    app_commit: head,
    working_tree_clean: dirty === '',
    run_id: path.basename(runRoot),
    configuration: 'win11-x64',
    recorded_at: new Date().toISOString()
  };
  appendFileSync(ledger, JSON.stringify(provenance) + '\n');
  record('provenance', 'executable sha256 ' + installedHash + (dirty === '' ? '' : ' — the working tree has uncommitted changes'));
  if (!provenance.matches_receipt) throw new Error('the installed executable does not match its install receipt');
  if (flags.has('require-clean') && dirty !== '') {
    throw new Error('the working tree has uncommitted changes, so the installed artifact does not come from ' + head);
  }
  const runnerEnv = { ...env, TORMIE_EVAL_CONTROL: credentials.control.origin, TORMIE_EVAL_TOKEN: credentials.control.token };
  const builders = {
    '1': phase1, '2': phase2, '3': phase3, '4': phase4, '5a': phase5a, '5b': phase5b, '6': phase6,
    '7': phase7, '8a': phase8a, '8b': phase8b,
    '9': phase9, '10': phase10, '11': phase11, '12': phase12, '13': phase13,
    '14a': phase14a, '14b': phase14b,
    '15': phase15, '16a': phase16a, '16b': phase16b, '17a': phase17a, '17b': phase17b,
    '18': phase18,
    '19': phase19, '20': phase20,
  };
  const resetControls = () => run(process.execPath, [
    path.join(repo, 'apps', 'windows', 'eval', 'reset-controls.mjs'),
    credentials.control.origin,
    credentials.control.token,
  ], { cwd: repo, env, timeout: 60000 });
  // The account-isolation phase and the revocation phase each start from their own clean profile,
  // and from separate ones: the isolation profile stays signed in as the other account.
  const isolatedPhases = new Map([['6', 'isolation'], ['13', 'revocation']]);
  const results = [];

  for (const phase of phases) {
    const build = builders[phase];
    if (!build) throw new Error('unknown phase ' + phase);
    // Every phase continues the same profile except the account-isolation phase, which must
    // start from a clean profile so it signs in as a different account.
    const phaseStateRoot = isolatedPhases.has(phase) ? path.join(stateRoot, isolatedPhases.get(phase)) : stateRoot;
    mkdirSync(phaseStateRoot, { recursive: true });
    const pid = launchFromStartMenu(receipt.shortcut, phaseStateRoot);
    record('phase ' + phase, 'launched from the Start menu entry as pid ' + pid);
    const scenario = build({
      pid,
      origin: accountA.origin,
      email: accountA.email,
      password: accountA.password,
      emailB: accountB.email,
      passwordB: accountB.password,
      evidence,
      recordId: fixtureNote.id,
      v1Text: FIXTURE_NOTE_TEXT,
      replyText,
      userId: accountA.user_id,
      tokenA: accountA.access_token,
      runId: path.basename(runRoot)
    });
    const scenarioPath = path.join(evidence, 'scenario-phase' + phase + '.json');
    writeFileSync(scenarioPath, JSON.stringify({ name: scenario.name, steps: scenario.steps }, null, 2));

    const executed = run('dotnet', [
      runnerDll,
      '--scenario', scenarioPath,
      '--ledger', ledger,
      '--run-id', path.basename(runRoot),
      '--app-commit', head,
      '--service-commit', head,
      '--package-sha256', receipt.executable_sha256
    ], { cwd: repo, env: runnerEnv, timeout: 1200000 });
    writeFileSync(path.join(evidence, 'phase' + phase + '.log'), executed.stdout + '\n' + executed.stderr);
    killIfRunning(pid);
    results.push({ phase, name: scenario.name, exit: executed.status });
    record('phase ' + phase, 'exit ' + executed.status);

    // A phase that stopped on a failed assertion never reached its own release step, so the
    // next phase must not inherit a held model call, a held request or a cut connection.
    const released = resetControls();
    if (released.status !== 0) record('phase ' + phase, 'controls not fully released: ' + released.stdout.trim() + released.stderr.trim());

    // A phase may ask for the installation to be upgraded in place, so the next launch runs
    // from a newer version directory while the profile keeps its account and pending work.
    if (scenario.upgradeAfter) {
      const nextVersion = map['upgrade-version'] || '0.1.0.1';
      const nextPayload = path.join(installRoot, 'versions', nextVersion);
      record('upgrade', 'publishing ' + nextVersion + ' over the installed candidate');
      const published = run('dotnet', ['publish', appProject, '-c', 'Release', '-r', 'win-x64', '-o', nextPayload], { cwd: repo, env, timeout: 1800000 });
      writeFileSync(path.join(evidence, 'upgrade-publish.log'), published.stdout + '\n' + published.stderr);
      if (published.status !== 0) throw new Error('upgrade publish failed; see evidence/upgrade-publish.log');
      const installed = run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', installScript, '-PayloadPath', nextPayload, '-InstallRoot', installRoot, '-Version', nextVersion]);
      writeFileSync(path.join(evidence, 'upgrade-install.log'), installed.stdout + '\n' + installed.stderr);
      if (installed.status !== 0) throw new Error('upgrade install failed; see evidence/upgrade-install.log');

      const upgraded = readJson(path.join(installRoot, 'install-receipt.json'));
      appendFileSync(ledger, JSON.stringify({
        case: 'W-N036',
        step: 'in-place-upgrade',
        from_version: receipt.version,
        to_version: upgraded.version,
        from_sha256: receipt.executable_sha256,
        to_sha256: upgraded.executable_sha256,
        payload_changed: receipt.executable_sha256 !== upgraded.executable_sha256,
        app_commit: head,
        run_id: path.basename(runRoot),
        configuration: 'win11-x64',
        recorded_at: new Date().toISOString()
      }) + '\n');
      record('upgrade', 'installed ' + upgraded.version + ' sha256=' + upgraded.executable_sha256);
      receipt = upgraded;
    }
  }

  if (!flags.has('skip-web')) {
    record('web', 'independent read-back');
    // Only the phases that ran may be expected on the independent read-back.
    const expectedTexts = [OFFLINE_TEXT, DROP_TEXT, KILL_TEXT];
    if (phases.includes('11')) expectedTexts.push(QUICK_TEXT);
    if (phases.includes('14a') && phases.includes('14b')) expectedTexts.push(REPEAT_A, REPEAT_B);
    if (phases.includes('15')) expectedTexts.push(CONVERGE_TEXTS[0], CONVERGE_TEXTS[9]);
    if (phases.includes('17a') && phases.includes('17b')) expectedTexts.push(UPGRADE_TEXT);
    if (phases.includes('18')) expectedTexts.push(CONFLICT_MINE);
    const absentArgs = phases.includes('12') ? ['--expect-absent', DELETE_TEXT] : [];
    const observed = run(process.execPath, [
      path.join(repo, 'apps', 'windows', 'eval', 'web-observer.mjs'),
      '--origin', accountA.origin,
      '--email', accountA.email,
      '--password', accountA.password,
      '--out', path.join(evidence, 'web-observer.json'),
      '--query', OFFLINE_TEXT,
      '--expect-text', OFFLINE_TEXT,
      '--expect-texts', expectedTexts.join('||'),
      '--expect-reply', replyText,
      '--expect-source', fixtureNote.id + ':1',
      '--deny-record', canary.id,
      ...absentArgs
    ], { cwd: repo, env, timeout: 600000 });
    writeFileSync(path.join(evidence, 'web-observer.log'), observed.stdout + '\n' + observed.stderr);
    results.push({ phase: 'web', exit: observed.status });
    record('web', 'exit ' + observed.status);

    if (phases.includes('6')) {
      record('web', 'second account must not read the first account\'s original');
      const denied = run(process.execPath, [
        path.join(repo, 'apps', 'windows', 'eval', 'web-observer.mjs'),
        '--origin', accountB.origin,
        '--email', accountB.email,
        '--password', accountB.password,
        '--out', path.join(evidence, 'web-observer-b.json'),
        '--deny-record', fixtureNote.id
      ], { cwd: repo, env, timeout: 600000 });
      writeFileSync(path.join(evidence, 'web-observer-b.log'), denied.stdout + '\n' + denied.stderr);
      results.push({ phase: 'web-b', exit: denied.status });
      record('web-b', 'exit ' + denied.status);
    }
  }

  log.finished_at = new Date().toISOString();
  log.results = results;
  log.install_receipt = receipt;
  log.passed = results.every(item => item.exit === 0);
  writeFileSync(path.join(evidence, 'acceptance-summary.json'), JSON.stringify(log, null, 2));
  console.log('\nacceptance ' + (log.passed ? 'PASSED' : 'FAILED') + ' — evidence in ' + evidence);

  activeFixture = null;
  await stopFixture(fixture.child, credentials.control.origin, credentials.control.token);
  if (!log.passed) process.exitCode = 1;
}

main();