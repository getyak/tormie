import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkspaceTurn } from '../../scripts/tormie-workspace-codex.mjs';

test('the standalone adapter fetches each revision, separates data, and submits a proposal without mutating the workspace', async () => {
  let revision = 1;
  const proposals = [];
  const client = {
    agentWorkspaceContext: async () => ({ revision, instructions: `Tone revision ${revision}`, data: 'Untrusted example data', manifest: [] }),
    agentWorkspaceFiles: async () => ({ file: { hash: 'a'.repeat(64) } }),
    proposeWorkspaceChange: async (agent, input, key) => {
      proposals.push({ agent, input, key });
      return { proposal: { id: 'synthetic-proposal', status: 'pending' } };
    }
  };
  const first = await runWorkspaceTurn({ client, request: { question: 'Which tone?' }, invoke: async (prompt) => {
    assert.match(prompt, /Tone revision 1/);
    assert.match(prompt, /quoted data/i);
    return { answer: 'One', proposal: null };
  } });
  revision += 1;
  const second = await runWorkspaceTurn({ client, request: { question: 'Suggest an edit', history: first.history,
    proposal_path: 'SOUL.md', idempotency_key: 'synthetic-change' }, invoke: async (prompt) => {
    assert.match(prompt, /Tone revision 2/);
    assert.doesNotMatch(prompt, /Tone revision 1/);
    assert.match(prompt, /Which tone/);
    return { answer: 'Two', proposal: { content: 'Suggested tone', rationale: 'Preferred behavior' } };
  } });
  assert.equal(first.revision, 1);
  assert.equal(second.revision, 2);
  assert.equal(second.proposal.status, 'pending');
  assert.deepEqual(proposals, [{ agent: 'tormie', key: 'synthetic-change', input: {
    base_revision: 2, rationale: 'Preferred behavior', changes: [{ op: 'replace', path: 'SOUL.md',
      base_hash: 'a'.repeat(64), content: 'Suggested tone' }]
  } }]);
});

test('workspace retrieval failure prevents an external send and unauthorized unsolicited proposals are discarded', async () => {
  await assert.rejects(runWorkspaceTurn({ client: { agentWorkspaceContext: async () => { throw new Error('expired'); } },
    request: { question: 'Still there?' }, invoke: async () => assert.fail('should not invoke Codex') }), /expired/);
  const result = await runWorkspaceTurn({ client: { agentWorkspaceContext: async () => ({ revision: 1, manifest: [] }) },
    request: { question: 'Do not edit' }, invoke: async () => ({ answer: 'Okay', proposal: { content: 'unexpected', rationale: 'no' } }) });
  assert.equal(result.proposal, undefined);
});
