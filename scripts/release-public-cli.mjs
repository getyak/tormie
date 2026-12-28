import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {appendFile, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {verifyPublicCliArchive} from './verify-public-cli-archive.mjs';

const registry = 'https://registry.npmjs.org/';
const name = '@getyak/tormie';
const manifest = new URL('../packages/public-cli/package.json', import.meta.url);
const packageManifest = JSON.parse(await readFile(manifest, 'utf8'));
const {version, tormiePlatforms} = packageManifest;
const [candidate] = process.argv.slice(2);

function betaVersion(value) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-beta\.(0|[1-9]\d*)$/.exec(value);
  if (!match) throw new Error(`Expected a CLI beta version, received ${value}`);
  return match.slice(1).map(BigInt);
}

function isOlder(left, right) {
  const rightParts = betaVersion(right);
  const differingPart = left.findIndex((part, index) => part !== rightParts[index]);
  return differingPart !== -1 && left[differingPart] < rightParts[differingPart];
}

if (!candidate) throw new Error('Usage: node scripts/release-public-cli.mjs CANDIDATE_DIRECTORY');
if (!process.env.ACTIONS_ID_TOKEN_REQUEST_URL || !process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
  throw new Error('This release requires a GitHub Actions OIDC identity');
}
const releaseVersion = betaVersion(version);
const tarball = join(candidate, `getyak-tormie-${version}.tgz`);
const sha256 = process.env.VERIFIED_CANDIDATE_SHA256 ||
  (await readFile(join(candidate, 'SHA256SUMS'), 'utf8')).split(/\s+/)[0];
await verifyPublicCliArchive(tarball, packageManifest, sha256);
const {integrity, platforms} = JSON.parse(await readFile(join(candidate, 'pack.json'), 'utf8'));
for (const target of tormiePlatforms) {
  if (!platforms?.includes(target)) throw new Error(`The public candidate lacks the Rust executable for ${target}`);
}
const actualIntegrity = `sha512-${createHash('sha512').update(await readFile(tarball)).digest('base64')}`;
if (actualIntegrity !== integrity) throw new Error('The candidate tarball does not match the packaged digest');

const response = await fetch(`${registry}@getyak%2Ftormie`, {
  headers: {'Cache-Control': 'no-cache'},
  signal: AbortSignal.timeout(20000),
});
if (!response.ok) throw new Error(`Could not read the existing npm package (HTTP ${response.status})`);
const live = await response.json();
const beta = live['dist-tags']?.beta;
const existing = live.versions?.[version];

if (existing) {
  if (existing.dist?.integrity !== integrity || beta !== version) {
    throw new Error(`npm already has ${name}@${version} with a different artifact or beta tag`);
  }
  console.log(`${name}@${version} is already the verified beta`);
} else {
  if (beta && isOlder(releaseVersion, beta)) throw new Error(`The beta tag already points to a newer version (${beta})`);
  const config = await fetch('https://api.tormie.com/api/v1/config', {signal: AbortSignal.timeout(20000)});
  const capabilities = config.ok ? (await config.json()).capabilities : null;
  if (capabilities?.cli_knowledge_read !== true || capabilities.terminal_read_tools !== true) {
    throw new Error('The production API does not report CLI knowledge and terminal read support');
  }
  const result = spawnSync('npm', ['publish', tarball, '--access=public', '--tag=beta', '--ignore-scripts', `--registry=${registry}`], {stdio: 'inherit'});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`npm publish failed (${result.signal ?? result.status})`);
}

if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, `version=${version}\nintegrity=${integrity}\n`);
}
