import {execFile} from 'node:child_process';
import {chmod, copyFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {build} from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = 'packages/public-cli';
const bins = ['cli.mjs', 'mcp.mjs'];
const metadata = ['package.json', 'README.md'];
const allowedInputs = new Set([
  ...bins.map(name => `${source}/${name}`),
  `${source}/package.json`,
  `${source}/knowledge.mjs`,
  'packages/cli/client.mjs',
  'packages/knowledge/card-schema.mjs',
]);

const [output, ...extra] = process.argv.slice(2);
if (!output || extra.length) {
  process.stderr.write('Usage: node scripts/pack-public-cli.mjs OUTPUT_DIRECTORY\n');
  process.exit(2);
}
const destination = resolve(output);
await mkdir(destination, {recursive: true});
const stage = await mkdtemp(join(destination, '.cli-stage-'));
try {
  const {metafile} = await build({
    absWorkingDir: root,
    entryPoints: Object.fromEntries(bins.map(name => [name.slice(0, -4), `${source}/${name}`])),
    outdir: stage,
    outExtension: {'.js': '.mjs'},
    bundle: true,
    packages: 'external',
    platform: 'node',
    format: 'esm',
    target: 'node22',
    metafile: true,
    legalComments: 'eof',
    sourcemap: false,
  });
  for (const path of Object.keys(metafile.inputs)) {
    if (!allowedInputs.has(path)) throw new Error(`Unexpected public CLI input: ${path}`);
  }
  for (const file of metadata) await copyFile(join(root, source, file), join(stage, file));
  for (const file of bins) await chmod(join(stage, file), 0o755);

  const {stdout} = await promisify(execFile)('npm', ['pack', stage, '--json', '--ignore-scripts', '--pack-destination', stage], {cwd: stage});
  const [artifact] = Object.values(JSON.parse(stdout));
  const allowedFiles = new Set([...bins, ...metadata]);
  if (artifact?.files?.length !== allowedFiles.size || artifact.files.some(file => !allowedFiles.has(file.path))) {
    throw new Error('The npm tarball did not match the public file list.');
  }
  const path = join(destination, artifact.filename);
  await copyFile(join(stage, artifact.filename), path);
  process.stdout.write(`${JSON.stringify({path, integrity: artifact.integrity, files: artifact.files.map(file => file.path)})}\n`);
} finally {
  await rm(stage, {recursive: true, force: true});
}
