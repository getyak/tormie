import { appendFileSync, readFileSync } from 'node:fs';
import { asc } from './asc.mjs';

const { RELEASE_VERSION: version, RELEASE_BUILD: number } = process.env;
if (!/^\d+\.\d+\.\d+$/.test(version ?? '') || !/^\d+$/.test(number ?? '')) throw new Error('A semantic version and numeric build are required.');
const app = '6828768708';
const deadline = Date.now() + Number(process.env.ASC_PROCESSING_TIMEOUT_MS ?? 1800000);
let build;
let lastState;
async function findBuild() {
  const result = await asc('GET', `/v1/builds?filter[app]=${app}&filter[version]=${number}&include=preReleaseVersion&limit=10`);
  return result.data.find(candidate => result.included?.some(v => v.id === candidate.relationships?.preReleaseVersion?.data?.id && v.attributes?.version === version));
}
if (process.argv.includes('--uploaded')) process.exit(await findBuild() ? 0 : 3);
while (Date.now() < deadline) {
  build = await findBuild();
  const state = build?.attributes.processingState ?? 'AWAITING_UPLOAD';
  if (state !== lastState) { console.log(`Apple processing: ${state}`); lastState = state; }
  if (['FAILED', 'INVALID'].includes(state)) throw new Error('Apple rejected this build. Check its processing details in App Store Connect.');
  if (state === 'VALID') break;
  await new Promise(resolve => setTimeout(resolve, 30000));
}
if (build?.attributes.processingState !== 'VALID') throw new Error('Apple processing timed out. Re-run this workflow; it will resume the existing build.');

const notes = readFileSync(new URL('../../apps/ios/Release/WhatToTest.txt', import.meta.url), 'utf8').trim();
const localizations = await asc('GET', `/v1/builds/${build.id}/betaBuildLocalizations`);
const existing = localizations.data.find(item => item.attributes.locale === 'en-US');
if (existing) await asc('PATCH', `/v1/betaBuildLocalizations/${existing.id}`, { data: { type: 'betaBuildLocalizations', id: existing.id, attributes: { whatsNew: notes } } });
else await asc('POST', '/v1/betaBuildLocalizations', { data: { type: 'betaBuildLocalizations', attributes: { locale: 'en-US', whatsNew: notes }, relationships: { build: { data: { type: 'builds', id: build.id } } } } });
const groups = await asc('GET', `/v1/apps/${app}/betaGroups`);
const group = groups.data.find(item => item.attributes.name === 'Private Preview' && item.attributes.isInternalGroup);
if (!group || group.attributes.publicLinkEnabled) throw new Error('The private internal TestFlight group is missing or has a public link.');
const included = await asc('GET', `/v1/betaGroups/${group.id}/builds?limit=200`);
if (!included.data.some(item => item.id === build.id)) await asc('POST', `/v1/betaGroups/${group.id}/relationships/builds`, { data: [{ type: 'builds', id: build.id }] });
const verified = await asc('GET', `/v1/betaGroups/${group.id}/builds?limit=200`);
if (!verified.data.some(item => item.id === build.id)) throw new Error('TestFlight distribution could not be verified.');
let state;
for (let attempt = 0; attempt < 12; attempt++) {
  const details = await asc('GET', `/v1/builds/${build.id}/buildBetaDetail`);
  state = details.data.attributes.internalBuildState;
  if (state === 'IN_BETA_TESTING') break;
  await new Promise(resolve => setTimeout(resolve, 10000));
}
if (state !== 'IN_BETA_TESTING') throw new Error(`The internal build is not installable yet (${state}). Check export compliance and TestFlight status.`);
console.log(`Tormie ${version} (${number}) is available in Private Preview.`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Tormie ${version} (${number})\n\nApple processing passed. The build is available to the existing **Private Preview** internal group. No public link or external review was created.\n`);
