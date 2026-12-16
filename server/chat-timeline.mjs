import { createHash } from 'node:crypto';
import { fail } from './store.mjs';

// A tag describes the exact authorized representation, including mutable
// reactions, quotes, citations and status. It never selects a database row.
export function stamped(row) {
  const sync_tag = createHash('sha256').update(JSON.stringify(row)).digest('base64url').slice(0,22);
  return {...row, sync_tag};
}

// A bounded, ordered inventory also covers empty pages, removals and gaps
// after offline use. The caller has already applied normal history policy.
export function timelineDelta(result, inventory) {
  if (inventory !== '0' && !/^[\w-]{22}(?:\.[\w-]{22}){0,99}$/.test(inventory))
    fail(400,'invalid_timeline','Refresh the conversation without saved versions.');
  const known = new Set(inventory.split('.'));
  const messages = result.messages.map(stamped);
  const runs = result.runs.map(stamped);
  const missing = row => !known.has(row.sync_tag);
  return {
    conversation_id:result.conversation_id, server_time:result.server_time, next_cursor:result.next_cursor,
    timeline:{messages:messages.map(m=>m.sync_tag),runs:runs.map(r=>r.sync_tag)},
    messages:messages.filter(missing), runs:runs.filter(missing)
  };
}
