import { randomUUID } from 'node:crypto';
import { recordTextLayer } from './record-text.mjs';
import { fail, validateID } from './store.mjs';

export const NOTE_PROPOSAL_SCOPE = 'notes:propose';
const route = '/note-action-requests';
const lifetime = 24 * 60 * 60 * 1000;
const maxNoteBytes = 16 * 1024;
const now = () => new Date().toISOString();

const assertFields = (value, keys) => {
  if (Object.keys(value).some(key => !keys.includes(key))) fail(400, 'invalid_note_action', 'Use the supported note request fields.');
};
function validText(text) {
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > maxNoteBytes) {
    fail(400, 'invalid_note_text', 'Use nonempty note text up to 16 KiB.');
  }
  return text;
}

export class ExternalNoteActions {
  constructor(store, appOrigin) {
    this.store = store;
    this.appOrigin = appOrigin;
    store.db.exec(`CREATE TABLE IF NOT EXISTS external_note_actions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      requester_hash TEXT NOT NULL, requester_name TEXT NOT NULL,
      action TEXT NOT NULL, record_id TEXT, expected_version INTEGER, proposed_text TEXT,
      request_key TEXT NOT NULL, input_hash TEXT NOT NULL, decision_hash TEXT,
      status TEXT NOT NULL, saved_version INTEGER, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
      UNIQUE(user_id, requester_hash, request_key)
    );
    CREATE INDEX IF NOT EXISTS external_note_actions_recent ON external_note_actions(user_id, created_at);`);
  }

  requesterActive(row) {
    return !!this.store.db.prepare("SELECT 1 FROM sessions WHERE user_id=? AND hash=? AND kind='api' AND expires_at>?")
      .get(row.user_id, row.requester_hash, now());
  }

  owned(session, id) {
    const row = this.store.db.prepare('SELECT * FROM external_note_actions WHERE id=? AND user_id=?').get(validateID(id), session.user_id);
    if (!row || session.kind === 'api' && row.requester_hash !== session.hash) fail(404, 'not_found', 'Note request not found.');
    return row;
  }

  byKey(session, key, origin) {
    if (session.kind !== 'api') fail(403, 'note_proposal_token_required', 'Use the credential that submitted this note proposal.');
    if (typeof key !== 'string' || !/^[\x21-\x7e]{1,200}$/u.test(key)) fail(400, 'idempotency_required', 'Provide the original request key.');
    const row = this.store.db.prepare('SELECT * FROM external_note_actions WHERE user_id=? AND requester_hash=? AND request_key=?')
      .get(session.user_id, session.hash, key);
    if (!row) fail(404, 'not_found', 'Note request not found.');
    return this.view(row, origin);
  }

  status(row) {
    if (row.status !== 'awaiting_review') return row.status;
    if (row.expires_at <= now()) return 'expired';
    if (!this.requesterActive(row)) return 'revoked';
    return row.status;
  }

  view(row, origin, owner = false) {
    const status = this.status(row);
    const request = { id: row.id, action: row.action, status, expires_at: row.expires_at,
      review_url: (this.appOrigin || origin) + '/api/v1' + route + '/' + row.id + '/review' };
    if (status === 'saved') {
      const link = new URL('/', this.appOrigin || origin);
      link.searchParams.set('record', row.record_id);
      link.searchParams.set('version', String(row.saved_version));
      request.result = { record_id: row.record_id, version: row.saved_version, url: link.href };
    }
    if (owner) {
      request.requested_by = row.requester_name;
      if (status === 'awaiting_review') {
        request.text = row.proposed_text;
        if (row.action === 'update') {
          const current = this.store.getCurrentRecord(row.user_id, row.record_id);
          request.record_id = current.id;
          request.expected_version = row.expected_version;
          request.current_version = current.version;
          request.current_text = recordTextLayer(current, 'original_text').text;
        }
      }
    }
    return { request };
  }

  propose(session, origin, input, key) {
    if (session.kind !== 'api') fail(403, 'note_proposal_token_required', 'Use a scoped Agent credential to submit a proposal.');
    if (typeof key !== 'string' || !/^[\x21-\x7e]{1,200}$/u.test(key)) fail(400, 'idempotency_required', 'Provide a stable request key.');
    const { action } = input;
    if (!['create', 'update'].includes(action)) fail(400, 'invalid_note_action', 'Choose create or update.');
    assertFields(input, action === 'create' ? ['action', 'text'] : ['action', 'text', 'record_id', 'expected_version']);
    const text = validText(input.text);
    const user = session.user_id;
    const target = action === 'update' ? validateID(input.record_id) : null;
    const version = action === 'update' ? input.expected_version : null;
    if (target && (!Number.isSafeInteger(version) || version < 1)) fail(400, 'invalid_version', 'Choose the exact reviewed note version.');
    const fingerprint = this.store.receiptHash({ action, text, target, version });
    const id = this.store.transaction(() => {
      const prior = this.store.db.prepare('SELECT id,input_hash FROM external_note_actions WHERE user_id=? AND requester_hash=? AND request_key=?')
        .get(user, session.hash, key);
      if (prior) {
        if (prior.input_hash !== fingerprint) fail(409, 'idempotency_mismatch', 'This request key was used for different note content.');
        return prior.id;
      }
      if (!this.requesterActive({ user_id: user, requester_hash: session.hash })) fail(401, 'session_expired', 'The requesting Agent token ended.');
      const created = now();
      const cutoff = new Date(Date.now() - lifetime).toISOString();
      const recent = this.store.db.prepare('SELECT count(*) AS count FROM external_note_actions WHERE user_id=? AND created_at>?').get(user, cutoff);
      if (recent.count >= 40) fail(429, 'note_proposal_limit', 'Review the existing note requests before submitting more.');
      if (target) {
        if (!session.scopes.includes('records:read')) fail(403, 'scope_denied', 'Note updates require permission to read the original.');
        this.currentOriginal(user, target, version);
      }
      this.store.db.prepare("UPDATE external_note_actions SET proposed_text=NULL,status='expired' WHERE user_id=? AND status='awaiting_review' AND expires_at<=?")
        .run(user, created);
      const id = randomUUID();
      this.store.db.prepare(`INSERT INTO external_note_actions(id,user_id,requester_hash,requester_name,action,record_id,
        expected_version,proposed_text,request_key,input_hash,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,'awaiting_review',?,?)`)
        .run(id, user, session.hash, session.name || 'Connected Agent', action, target, version, text, key, fingerprint, created,
          new Date(Date.now() + lifetime).toISOString());
      return id;
    });
    return this.view(this.owned(session, id), origin);
  }

  currentOriginal(user, id, version) {
    this.store.requireAgentSource(user, id);
    const record = this.store.getCurrentRecord(user, id);
    if (record.version !== version) fail(409, 'version_conflict', 'The original changed. Request an update for the current note version.');
    const original = recordTextLayer(record, 'original_text').text;
    if (!original.trim()) fail(409, 'note_text_unavailable', 'Choose a note with saved original words.');
    return original;
  }

  decide(session, id, origin, input) {
    const approve = input.decision === 'approve';
    if (!approve && input.decision !== 'reject') fail(400, 'invalid_note_decision', 'Choose Save or Decline.');
    assertFields(input, approve ? ['decision', 'text'] : ['decision']);
    const text = approve ? validText(input.text) : null;
    const decisionHash = this.store.receiptHash({ decision: input.decision, text });
    const row = this.store.transaction(() => {
      const active = this.store.db.prepare("SELECT 1 FROM sessions WHERE user_id=? AND hash=? AND kind='session' AND expires_at>?")
        .get(session.user_id, session.hash, now());
      if (!active) fail(401, 'session_expired', 'Sign in again to review this note.');
      const owned = this.owned(session, id);
      if (owned.decision_hash === decisionHash) return owned;
      if (this.status(owned) !== 'awaiting_review') fail(409, 'note_request_closed', 'This note request can no longer be approved.');
      const user = owned.user_id;
      if (!approve) {
        this.store.db.prepare("UPDATE external_note_actions SET proposed_text=NULL,status='declined',decision_hash=? WHERE id=? AND user_id=?")
          .run(decisionHash, id, user);
        return this.owned(session, id);
      }
      let saved;
      if (owned.action === 'create') {
        saved = this.store.insertRecord(user, { text, meta: { source: 'external_note_action', request_id: id } });
      } else {
        const original = this.currentOriginal(user, owned.record_id, owned.expected_version);
        if (original === text) fail(400, 'unchanged_note_edit', 'The current version already has these words.');
        saved = this.store.updateRecordInTransaction(user, owned.record_id, { text, expected_version: owned.expected_version });
      }
      this.store.db.prepare(`UPDATE external_note_actions SET proposed_text=NULL,status='saved',decision_hash=?,record_id=?,saved_version=?
        WHERE id=? AND user_id=?`).run(decisionHash, saved.id, saved.version, id, user);
      return this.owned(session, id);
    });
    return this.view(row, origin, true);
  }
}
