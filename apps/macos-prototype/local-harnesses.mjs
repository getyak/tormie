import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat, realpath, opendir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';

const harnesses = [
  { kind: 'pi', displayName: 'Pi', override: 'TORMIE_PI_BIN' },
  { kind: 'codex', displayName: 'Codex', override: 'TORMIE_CODEX_BIN' },
  { kind: 'claude', displayName: 'Claude Code', override: 'TORMIE_CLAUDE_BIN' }
];
const absolute = value => typeof value === 'string' && value.length > 0 && !value.includes('\0') && isAbsolute(value);
const bounded = (value, fallback, maximum) => Number.isSafeInteger(value) && value > 0 ? Math.min(value, maximum) : fallback;

async function inspectExecutable(path) {
  try {
    if (!(await stat(path)).isFile()) return { errorCode: 'not_a_file' };
    await access(path, constants.X_OK);
    return { executable: resolve(path), realpath: await realpath(path) };
  } catch (error) {
    return { errorCode: ['ENOENT', 'ENOTDIR'].includes(error.code) ? 'executable_missing' : 'not_executable' };
  }
}

async function nvmBinDirectories(root, maxVersions, maxEntries) {
  if (!absolute(root)) return [];
  const versions = []; let directory;
  try {
    directory = await opendir(join(root, 'versions/node'));
    for (let count = 0; count < maxEntries; count++) {
      const entry = await directory.read(); if (!entry) break;
      const match = /^v(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(entry.name);
      if (match && entry.isDirectory()) versions.push({ name: entry.name, parts: match.slice(1).map(Number) });
    }
  } catch { /* Missing or unreadable NVM metadata is not an installation failure. */ }
  finally { await directory?.close().catch(() => {}); }
  versions.sort((a, b) => b.parts[0] - a.parts[0] || b.parts[1] - a.parts[1] || b.parts[2] - a.parts[2]);
  return versions.slice(0, maxVersions).map(version => join(root, 'versions/node', version.name, 'bin'));
}

function versionEnvironment(env, home, installation) {
  // Deliberately omit credentials, NODE_OPTIONS, loader hooks and shell startup files.
  const result = {
    HOME: home,
    PATH: [...new Set([dirname(installation.executable), dirname(installation.realpath), dirname(process.execPath), '/usr/bin', '/bin'])].join(delimiter),
    NO_COLOR: '1', CI: '1', PI_OFFLINE: '1', PI_TELEMETRY: '0',
    DO_NOT_TRACK: '1', DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1'
  };
  for (const key of ['LANG', 'LC_ALL', 'LC_CTYPE']) {
    if (typeof env[key] === 'string' && /^[A-Za-z0-9_.@-]{1,100}$/.test(env[key])) result[key] = env[key];
  }
  if (absolute(env.TMPDIR)) result.TMPDIR = env.TMPDIR;
  return result;
}

function probeVersion(installation, { env, home, timeoutMs, maxOutputBytes }) {
  return new Promise(resolveProbe => {
    let child; let timer; let finished = false; let size = 0; const chunks = [];
    const finish = result => {
      if (finished) return; finished = true; clearTimeout(timer); resolveProbe(result);
    };
    const stop = errorCode => {
      // Own process group prevents a version wrapper from leaving child processes behind.
      if (child?.pid) {
        try { process.platform === 'win32' ? child.kill('SIGKILL') : process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
      child?.stdout?.destroy(); child?.stderr?.destroy();
      finish({ status: 'probe_error', version: null, errorCode });
    };
    try {
      child = spawn(installation.executable, ['--version'], {
        cwd: home, env: versionEnvironment(env, home, installation),
        shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch { finish({ status: 'probe_error', version: null, errorCode: 'version_spawn' }); return; }
    const collect = bytes => {
      size += bytes.length;
      if (size > maxOutputBytes) { stop('version_output_limit'); return; }
      chunks.push(bytes);
    };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    child.on('error', () => finish({ status: 'probe_error', version: null, errorCode: 'version_spawn' }));
    child.on('close', code => {
      if (code !== 0) { finish({ status: 'probe_error', version: null, errorCode: 'version_exit' }); return; }
      // Return only a version token, never arbitrary CLI diagnostics or configuration output.
      const match = /(?:^|[\s(])v?(\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][0-9A-Za-z.-]{1,80})?)(?=$|[\s)])/m.exec(Buffer.concat(chunks).toString('utf8'));
      finish({ status: match ? 'detected' : 'unknown', version: match?.[1] || null, errorCode: null });
    });
    timer = setTimeout(() => stop('version_timeout'), timeoutMs);
  });
}

/**
 * Discover one inert candidate per allowlisted Harness. Only executable metadata,
 * bounded NVM directory entries and --version are read. No authentication,
 * connection, session or model readiness is inferred. Paths stay local.
 *
 * Explicit overrides are authoritative. Other searches choose the first valid
 * executable: PATH, known local/system locations, then newest bounded NVM bins.
 * executable preserves the invocation path for shims; realpath identifies its target.
 */
export async function discoverLocalHarnesses({
  env = process.env, home = homedir(), systemBinDirs = ['/opt/homebrew/bin', '/usr/local/bin'],
  maxNvmVersions = 16, maxNvmEntries = 128, probeTimeoutMs = 2000, maxOutputBytes = 4096,
  now = () => new Date()
} = {}) {
  const checkedAt = now().toISOString();
  const root = absolute(home) ? resolve(home) : homedir();
  const known = [join(root, '.local/bin'), join(root, '.npm-global/bin'), join(root, '.npm/bin'), join(root, '.volta/bin'),
    ...(Array.isArray(systemBinDirs) ? systemBinDirs.filter(absolute) : [])];
  const prefix = env.NPM_CONFIG_PREFIX || env.npm_config_prefix;
  if (absolute(prefix)) known.unshift(join(prefix, 'bin'));
  const nvm = await nvmBinDirectories(absolute(env.NVM_DIR) ? env.NVM_DIR : join(root, '.nvm'), bounded(maxNvmVersions, 16, 64), bounded(maxNvmEntries, 128, 512));
  const pathDirectories = String(env.PATH || '').split(delimiter).filter(absolute).slice(0, 128);
  return Promise.all(harnesses.map(async harness => {
    const candidate = { id: 'local-' + harness.kind, kind: harness.kind, displayName: harness.displayName,
      installed: false, version: null, executable: null, realpath: null, discoverySource: null, status: 'missing', checkedAt, errorCode: null };
    const overridden = typeof env[harness.override] === 'string' && env[harness.override].length > 0;
    if (overridden && !absolute(env[harness.override])) return { ...candidate, status: 'invalid', discoverySource: 'override', errorCode: 'invalid_override' };
    const paths = overridden ? [{ path: env[harness.override], source: 'override' }] : [
      ...pathDirectories.map(directory => ({ path: join(directory, harness.kind), source: 'path' })),
      ...known.map(directory => ({ path: join(directory, harness.kind), source: 'known_location' })),
      ...nvm.map(directory => ({ path: join(directory, harness.kind), source: 'nvm' }))
    ];
    const seenPaths = new Set(); const seenTargets = new Set(); let invalid;
    for (const location of paths) {
      const path = resolve(location.path); if (seenPaths.has(path)) continue; seenPaths.add(path);
      const installation = await inspectExecutable(path);
      if (installation.errorCode) {
        if (overridden) return { ...candidate, discoverySource: 'override', status: installation.errorCode === 'executable_missing' ? 'missing' : 'invalid', errorCode: installation.errorCode };
        if (installation.errorCode !== 'executable_missing') invalid ||= { ...candidate, status: 'invalid', discoverySource: location.source, errorCode: installation.errorCode };
        continue;
      }
      if (seenTargets.has(installation.realpath)) continue; seenTargets.add(installation.realpath);
      const version = await probeVersion(installation, { env, home: root, timeoutMs: bounded(probeTimeoutMs, 2000, 10000), maxOutputBytes: bounded(maxOutputBytes, 4096, 65536) });
      return { ...candidate, ...installation, installed: true, discoverySource: location.source, ...version };
    }
    return invalid || candidate;
  }));
}
