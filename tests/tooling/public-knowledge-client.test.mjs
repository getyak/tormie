import test from 'node:test';
import assert from 'node:assert/strict';
import {createKnowledgeClient} from '../../packages/public-cli/knowledge.mjs';

const id = '616691e2-aa7b-46b4-9f23-49a02920c317';
const env = {TORMIE_TOKEN: 'tmk_' + 'x'.repeat(43), TORMIE_EXPECTED_USER_ID: id};

test('knowledge-only search attaches the local IANA timezone when omitted and preserves explicit filters', async () => {
  const calls = [];
  const client = createKnowledgeClient(env, async (url, request) => {
    calls.push({path: new URL(url).pathname, body: JSON.parse(request.body)});
    return Response.json({result: {items: []}});
  });
  await client.read('search', {query: '昨天 预算'});
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  assert.deepEqual(calls[0].body.arguments.filters, {timezone: zone});
  await client.read('search', {query: '预算', filters: {tags: ['#a']}});
  assert.deepEqual(calls[1].body.arguments.filters, {tags: ['#a'], timezone: zone});
  await client.read('search', {query: '预算', filters: {timezone: 'Asia/Tokyo'}});
  assert.deepEqual(calls[2].body.arguments.filters, {timezone: 'Asia/Tokyo'});
});
