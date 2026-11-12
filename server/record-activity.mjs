import { fail, validateID } from './store.mjs';

// Interactive record reading only. Do not widen API-token provenance scopes.
export function recordActivity(store, runs, user, value) {
  const requested = String(value || '').split(',');
  if (!value || requested.length > 50) fail(400, 'invalid_record_activity', 'Choose between one and 50 records.');
  const ids = [...new Set(requested.map(validateID))];
  for (const id of ids) store.getRecord(user, id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = store.db.prepare(`SELECT r.* FROM runs r WHERE r.user_id=? AND EXISTS (
    SELECT 1 FROM json_each(r.input,'$.sources') s
    WHERE json_extract(s.value,'$.record_id') IN (${placeholders})
  ) ORDER BY CASE WHEN status IN ('pending','running','awaiting_approval') THEN 0 ELSE 1 END,
    created_at DESC,r.rowid DESC LIMIT 100`).all(user, ...ids);
  return { activity: rows.map(row => {
    const input = JSON.parse(row.input);
    const message = row.message_id && store.db.prepare("SELECT * FROM messages WHERE id=? AND user_id=? AND role='assistant'").get(row.message_id, user);
    return { agent_name: runs.agents.resolve(user, input.agent_id || 'tormie').name, run: runs.get(user, row.id), sources: input.sources.map(({ record_id, version, coordinate }) => ({ record_id, version, ...(coordinate ? { coordinate } : {}) })), message: message ? store.message(message) : null };
  }) };
}
