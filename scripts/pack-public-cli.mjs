import {execFile} from 'node:child_process';
import {chmod, copyFile, mkdir, mkdtemp, readFile, rm} from 'node:fs/promises';
import {dirname, resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {buildPublicMcp} from './build-public-cli-mcp.mjs';
import {buildRustCli} from './build-rust-cli.mjs';
import {verifyPublicCliArchiveLicense} from './verify-public-cli-archive.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = 'packages/public-cli';
const bins = ['run.mjs', 'mcp.mjs'];
const metadata = ['package.json', 'README.md'];
const [output, nativeDirectory, ...extra] = process.argv.slice(2);
if (!output || extra.length) {
  process.stderr.write('Usage: node scripts/pack-public-cli.mjs OUTPUT_DIRECTORY [NATIVE_BINARIES_DIRECTORY]\n');
  process.exit(2);
}
const destination = resolve(output);
await mkdir(destination, {recursive: true});
const {tormiePlatforms: releaseTargets} = JSON.parse(await readFile(join(root, source, 'package.json'), 'utf8'));
if (!Array.isArray(releaseTargets) || releaseTargets.length === 0
    || new Set(releaseTargets).size !== releaseTargets.length
    || releaseTargets.some(target => !/^(darwin|linux|win32)-(x64|arm64)$/.test(target))) {
  throw new Error('The package must declare its release platforms.');
}
const targets = nativeDirectory ? releaseTargets : [`${process.platform}-${process.arch}`];
const stage = await mkdtemp(join(destination, '.cli-stage-'));
try {
  await buildPublicMcp(stage);
  for (const file of metadata) await copyFile(join(root, source, file), join(stage, file));
  await copyFile(join(root, 'LICENSE'), join(stage, 'LICENSE'));
  await copyFile(join(root, source, 'run.mjs'), join(stage, 'run.mjs'));
  for (const file of bins) await chmod(join(stage, file), 0o755);
  const nativeFiles = [];
  for (const target of targets) {
    const filename = target.startsWith('win32-') ? 'tormie.exe' : 'tormie';
    const directory = join(stage, 'bin', target);
    const input = nativeDirectory ? join(resolve(nativeDirectory), target, filename) : await buildRustCli();
    await mkdir(directory, {recursive: true});
    await copyFile(input, join(directory, filename));
    await chmod(join(directory, filename), 0o755);
    nativeFiles.push(`bin/${target}/${filename}`);
  }

  const npm = process.platform === 'win32'
    ? [process.execPath, join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')]
    : ['npm'];
  const {stdout} = await promisify(execFile)(npm[0], [...npm.slice(1), 'pack', stage, '--json', '--ignore-scripts', '--pack-destination', stage], {cwd: stage});
  const [artifact] = Object.values(JSON.parse(stdout));
  const allowedFiles = new Set([...bins, ...metadata, 'LICENSE', ...nativeFiles]);
  if (artifact?.files?.length !== allowedFiles.size || artifact.files.some(file => !allowedFiles.delete(file.path))) {
    throw new Error('The npm tarball did not match the public file list.');
  }
  const tarball = join(stage, artifact.filename);
  await verifyPublicCliArchiveLicense(tarball);
  const path = join(destination, artifact.filename);
  await copyFile(tarball, path);
  process.stdout.write(`${JSON.stringify({path, integrity: artifact.integrity, platforms: targets, files: artifact.files.map(file => file.path)})}\n`);
} finally {
  await rm(stage, {recursive: true, force: true});
}
