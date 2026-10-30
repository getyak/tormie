import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForInternalDistribution } from './internal-distribution.mjs';

const group = { id: 'synthetic-private', attributes: {
  isInternalGroup: true, hasAccessToAllBuilds: true, publicLinkEnabled: false,
} };
test('waits through group indexing and readiness without manually assigning an automatic internal group', async () => {
  let round = 0;
  const result = await waitForInternalDistribution({ group, buildID: 'synthetic-build',
    wait: async () => { round++; },
    api: async (method, path) => {
      assert.equal(method, 'GET');
      if (path.includes('/betaGroups/')) return { data: round === 0 ? [] : [{ id: 'synthetic-build' }] };
      return { data: { attributes: { internalBuildState: round < 2 ? 'READY_FOR_BETA_TESTING' : 'IN_BETA_TESTING' } } };
    },
  });
  assert.equal(result, 'IN_BETA_TESTING');
  assert.equal(round, 2);
});
test('fails when group membership never arrives, even if the build reports testing', async () => {
  await assert.rejects(waitForInternalDistribution({ group, buildID: 'synthetic-build', attempts: 2,
    wait: async () => {}, api: async (_method, path) => path.includes('/betaGroups/') ? { data: [] }
      : { data: { attributes: { internalBuildState: 'IN_BETA_TESTING' } } },
  }), /not available in the private internal group/);
});
test('requires the configured automatic private internal group without changing access', async () => {
  for (const attrs of [{ isInternalGroup: false }, { hasAccessToAllBuilds: false }, { publicLinkEnabled: true }]) {
    await assert.rejects(waitForInternalDistribution({ group: { ...group, attributes: { ...group.attributes, ...attrs } },
      buildID: 'synthetic-build', api: async () => assert.fail('Must fail before an API request'),
    }), /automatic private internal group/);
  }
});
