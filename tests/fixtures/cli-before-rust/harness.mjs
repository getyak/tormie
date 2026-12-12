import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/** Explicit, deterministic synthetic agent harness. It never reads private note
 * text into its report and requests a provider run only when callAgent is set. */
export async function runHarness(client, { write = false, callAgent = false } = {}) {
  const configuration = await client.config();
  assert.equal(configuration.product, 'Tormie');
  const session = await client.session();
  assert.ok(session.user?.id, 'The harness requires a signed-in workspace.');
  const checks = ['configuration', 'authenticated_workspace'];
  const records = await client.notes({ limit: 1 });
  assert.ok(Array.isArray(records.records));
  checks.push('record_pagination');
  const conversations = await client.conversations();
  assert.ok(Array.isArray(conversations.conversations));
  checks.push('conversation_list');
  const changes = await client.sync({ cursor: '0', limit: 1 });
  assert.ok(Array.isArray(changes.changes));
  checks.push('sync_cursor');
  if (write) {
    const marker = randomUUID();
    const created = await client.createNote({ text: `Synthetic Tormie harness record ${marker}.`, tags: ['synthetic/harness'], meta: { synthetic: true } }, `harness-note:${marker}`);
    const record = (await client.note(created.record.id)).record;
    assert.equal(record.text, created.record.text);
    assert.equal(record.version, 1);
    checks.push('synthetic_record_persistence');
    const conversation = (await client.createConversation('Synthetic harness')).conversation;
    const sources = [{ record_id: record.id, version: record.version, quote: record.text }];
    const sent = await client.createMessage({ conversation_id: conversation.id, text: 'Synthetic harness reference check.', sources, request_ai: false }, `harness-message:${marker}`);
    assert.equal(sent.message.role, 'user');
    const read = await client.messages({ conversation_id: conversation.id });
    assert.ok(read.messages.some(message => message.id === sent.message.id));
    checks.push('synthetic_conversation_message_persistence');
    if (callAgent) {
      const result = await client.agentRun({ conversation_id: conversation.id, text: 'Reply with a brief acknowledgement of this synthetic harness test.', sources }, `harness-agent:${marker}`);
      assert.ok(result.message?.id && result.run?.id);
      checks.push('synthetic_agent_dispatch');
      return { ok: true, synthetic: true, checks, providerCompletionVerified: false, runId: result.run.id };
    }
  } else if (callAgent) {
    throw new Error('Agent dispatch requires explicit --write for synthetic records.');
  }
  return { ok: true, synthetic: write, checks, providerCompletionVerified: false };
}
