// Apple may expose a valid build before its automatic internal group finishes
// indexing. Manual assignment to that group can return 422 even while Apple is
// distributing it. Verify the eventual relationship and installable state.
export async function waitForInternalDistribution({ api, group, buildID, attempts = 60,
  wait = () => new Promise(resolve => setTimeout(resolve, 10000)), onState = () => {} }) {
  if (!group?.attributes.isInternalGroup || !group.attributes.hasAccessToAllBuilds
    || group.attributes.publicLinkEnabled) {
    throw new Error('An automatic private internal group is required. Check Private Preview settings.');
  }
  let last;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const builds = await api('GET', `/v1/betaGroups/${group.id}/builds?limit=200`);
    const details = await api('GET', `/v1/builds/${buildID}/buildBetaDetail`);
    const member = builds.data.some(item => item.id === buildID);
    const state = details.data.attributes.internalBuildState;
    const status = member ? state : `WAITING_FOR_INTERNAL_GROUP (${state})`;
    if (status !== last) { onState(status); last = status; }
    if (member && state === 'IN_BETA_TESTING') return state;
    if (attempt + 1 < attempts) await wait();
  }
  throw new Error('The build is not available in the private internal group yet. Check TestFlight and re-run to resume.');
}
