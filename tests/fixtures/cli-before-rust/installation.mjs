import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CliError } from './catalog.mjs';

const exec = promisify(execFile);
const bundleIdentifier = 'com.cubxxw.tormie.pi-prototype';
const releaseTeam = '6RG2F8YY59';
const systemApp = '/Applications/Tormie.app';
const sourceEntry = fileURLToPath(new URL('./index.mjs', import.meta.url));
const cliBundleDirectory = 'Contents/Resources/cli/packages/cli';
const cliDirectory = dirname(sourceEntry);
const possibleApp = resolve(cliDirectory, '../../../../..');
const bundledApp = possibleApp.endsWith('.app') &&
  join(possibleApp, cliBundleDirectory) === cliDirectory ? possibleApp : null;
const userApp = () => join(homedir(), 'Applications/Tormie.app');

async function appPath(candidate) {
  try {
    return await realpath(candidate);
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    throw new CliError('mac_app_missing', 'Tormie could not be found at that path.',
      'Install the signed Tormie app or use auth connect --app PATH.', 404);
  }
}

async function verifyMacApp(app, { allowLocalBuild }) {
  const identifier = `identifier "${bundleIdentifier}"`;
  const release = `${identifier} and anchor apple generic and certificate leaf[subject.OU] = "${releaseTeam}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`;
  const verify = requirement => exec('/usr/bin/codesign', [
    '--verify', '--deep', '--strict', '-R', `=${requirement}`, app,
  ], { timeout: 15000, maxBuffer: 8192 });
  try {
    await verify(release);
    return;
  } catch {
    if (allowLocalBuild) {
      try {
        const { stderr } = await exec('/usr/bin/codesign', ['--display', '--verbose=4', app],
          { timeout: 5000, maxBuffer: 8192 });
        if (/^Signature=adhoc$/m.test(stderr)) {
          await verify(identifier);
          return;
        }
      } catch { /* Report the same verification failure for invalid local builds. */ }
    }
    throw new CliError('mac_app_unverified', 'The Tormie app signature could not be verified.',
      'Install the signed Tormie app and retry auth connect.', 403);
  }
}

export async function selectMacApp(explicit, {
  bundledApp: invokingApp = bundledApp,
  standardApps = [systemApp, userApp()],
  verify = verifyMacApp,
} = {}) {
  // Once an explicit or invoking bundle is selected, its failure must not attach another account.
  if (explicit !== undefined || invokingApp) {
    const selected = await appPath(explicit ?? invokingApp);
    const allowLocalBuild = explicit !== undefined && invokingApp &&
      selected === await realpath(invokingApp).catch(() => null);
    await verify(selected, { allowLocalBuild: Boolean(allowLocalBuild) });
    return selected;
  }
  const candidates = new Set();
  for (const candidate of standardApps) {
    try {
      candidates.add(await appPath(candidate));
    } catch (error) {
      if (error.code !== 'mac_app_missing') throw error;
    }
  }
  const verified = [];
  let rejected;
  for (const candidate of candidates) {
    try {
      await verify(candidate, { allowLocalBuild: false });
      verified.push(candidate);
    } catch (error) {
      if (error.code !== 'mac_app_unverified') throw error;
      rejected ??= error;
    }
  }
  if (verified.length === 1) return verified[0];
  if (verified.length > 1) {
    throw new CliError('mac_app_ambiguous', 'More than one verified Tormie app was found.',
      'Run the intended app’s CLI or specify auth connect --app PATH.', 409);
  }
  if (rejected) throw rejected;
  throw new CliError('mac_app_missing', 'No verified Tormie app was found.',
    'Install the signed Tormie app or use auth connect --app PATH.', 404);
}

export async function cliVersion() {
  if (bundledApp) {
    try {
      const { stdout } = await exec('/usr/bin/plutil', ['-convert', 'json', '-o', '-', join(bundledApp, 'Contents/Info.plist')],
        { timeout: 5000, maxBuffer: 32768 });
      const { CFBundleIdentifier, CFBundleShortVersionString: version, CFBundleVersion: build } = JSON.parse(stdout);
      if (CFBundleIdentifier === bundleIdentifier &&
          typeof version === 'string' && /^\d+(?:\.\d+){1,3}$/.test(version) &&
          typeof build === 'string' && /^\d+(?:\.\d+){0,2}$/.test(build)) {
        return { version, build };
      }
    } catch { /* Diagnostics can still report the installation and PATH. */ }
    return { version: null, build: null };
  }
  try {
    const { version } = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'));
    if (typeof version === 'string' && /^\d+\.\d+\.\d+(?:[-+][a-z0-9.+-]+)?$/i.test(version)) {
      return { version, build: null };
    }
  } catch { /* A standalone source copy may omit its package metadata. */ }
  return { version: null, build: null };
}

async function pathCommand() {
  if (process.env.PATH === undefined) return null;
  for (const directory of process.env.PATH.split(delimiter)) {
    const command = resolve(directory, 'tormie');
    try {
      await access(command, constants.X_OK);
      if ((await stat(command)).isFile()) return { command, target: await realpath(command) };
    } catch { /* Match executable PATH lookup and skip stale links. */ }
  }
  return null;
}

export async function cliDoctor() {
  const app = bundledApp;
  const entry = app ? join(app, 'Contents/MacOS/tormie') : sourceEntry;
  const scope = !app ? 'source' : app === systemApp ? 'system' : app === userApp() ? 'user' : 'custom';
  const [version, hit, entryTarget] = await Promise.all([
    cliVersion(), pathCommand(), realpath(entry).catch(() => null),
  ]);
  const state = !hit ? 'missing' : hit.target === entryTarget ? 'ready' : 'shadowed';
  const nextAction = {
    missing: 'Install the Mac package or add your CLI installation directory to PATH.',
    shadowed: 'Review type -a tormie and put the intended CLI first on PATH.',
    ready: null,
  }[state];
  return {
    schema_version: 1,
    ...version,
    installation: { scope, app, entry },
    path: { state, command: hit?.command ?? null, target: hit?.target ?? null },
    next_action: nextAction,
  };
}
