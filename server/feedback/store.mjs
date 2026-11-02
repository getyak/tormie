import { randomUUID } from 'node:crypto';
import { fail, sha } from '../store.mjs';

export class FeedbackStore {
  constructor(store, project) {
    this.store = store; this.db = store.db; this.project = project;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS feedback_drafts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,project TEXT NOT NULL,payload TEXT NOT NULL,created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS feedback_subjects(project TEXT NOT NULL,subject TEXT NOT NULL,kind TEXT NOT NULL,issue_id TEXT,PRIMARY KEY(project,subject));
      CREATE TABLE IF NOT EXISTS feedback_reports(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,project TEXT NOT NULL,subject TEXT NOT NULL,draft_id TEXT,payload TEXT NOT NULL,ordinal INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS feedback_report_subject ON feedback_reports(project,subject,created_at);
      CREATE TABLE IF NOT EXISTS feedback_limits(project TEXT NOT NULL,user_id TEXT NOT NULL,operation TEXT NOT NULL,slot INTEGER NOT NULL,n INTEGER NOT NULL,PRIMARY KEY(project,user_id,operation,slot));
    `);
  }
  limit(user, operation, max, now = Date.now()) {
    const slot = Math.floor(now / 3600000);
    const n = this.db.prepare('SELECT n FROM feedback_limits WHERE project=? AND user_id=? AND operation=? AND slot=?').get(this.project, user, operation, slot)?.n || 0;
    if (n >= max) fail(429, 'feedback_rate_limited', 'Too many feedback requests. Try again later.', true);
    this.db.prepare('INSERT INTO feedback_limits VALUES(?,?,?,?,1) ON CONFLICT(project,user_id,operation,slot) DO UPDATE SET n=n+1').run(this.project, user, operation, slot);
    this.db.prepare('DELETE FROM feedback_limits WHERE slot<?').run(slot - 24);
  }
  reference(user, ref) {
    if (!ref) return;
    const [, , id, version] = ref.split(':');
    if (!this.db.prepare('SELECT 1 FROM revisions v JOIN records r ON r.id=v.record_id WHERE v.user_id=? AND v.record_id=? AND v.version=? AND r.deleted_at IS NULL').get(user, id, Number(version.slice(1)))) fail(404, 'feedback_context_not_found', 'The local source version is not available in this account.');
  }
  draft(user, input, key, metadata) {
    return this.store.receipt(user, 'product-feedback:draft', key, input, () => {
      this.limit(user, 'write', 20); this.reference(user, input.context_ref);
      const { action, ...report } = input;
      const value = { id: randomUUID(), ...report, context_ref: report.context_ref || null, ...metadata, project: this.project };
      this.db.prepare('INSERT INTO feedback_drafts VALUES(?,?,?,?,?)').run(value.id, user, this.project, JSON.stringify(value), Date.now());
      return { draft: value, filed: false };
    });
  }
  ownedDraft(user, id) {
    const row = this.db.prepare('SELECT payload FROM feedback_drafts WHERE id=? AND user_id=? AND project=?').get(id, user, this.project);
    if (!row) fail(404, 'feedback_draft_not_found', 'This draft is not available in this account.');
    return JSON.parse(row.payload);
  }
  accept(user, input, key, payload) {
    return this.store.receipt(user, 'product-feedback:file', key, input, () => {
      const existing = payload.id && this.db.prepare('SELECT id FROM feedback_reports WHERE draft_id=? AND user_id=? AND project=?').get(payload.id, user, this.project);
      if (existing) return { report_id: existing.id, deduped: true };
      const subject = this.subject(payload.subject);
      if (subject && (subject.kind === 'positive-feedback') !== (payload.kind === 'positive-feedback')) fail(409, 'feedback_kind_conflict', 'Positive feedback and work reports must use distinct topics.');
      this.limit(user, 'write', 20); this.limit(user, 'file', 5); this.reference(user, payload.context_ref);
      this.db.prepare('INSERT OR IGNORE INTO feedback_subjects VALUES(?,?,?,NULL)').run(this.project, payload.subject, payload.kind);
      const id = randomUUID(), ordinal = this.count(payload.subject) + 1;
      this.db.prepare('INSERT INTO feedback_reports VALUES(?,?,?,?,?,?,?,\'pending\',?)').run(id, user, this.project, payload.subject, payload.id || null, JSON.stringify(payload), ordinal, Date.now());
      return { report_id: id, deduped: false };
    });
  }
  subject(subject) { return this.db.prepare('SELECT * FROM feedback_subjects WHERE project=? AND subject=?').get(this.project, subject); }
  count(subject) { return this.db.prepare('SELECT COUNT(*) AS n FROM feedback_reports WHERE project=? AND subject=?').get(this.project, subject).n; }
  counts(subject) {
    const rows = this.db.prepare('SELECT status,COUNT(*) AS n FROM feedback_reports WHERE project=? AND subject=? GROUP BY status').all(this.project, subject);
    return { pending_count: rows.find(row => row.status === 'pending')?.n || 0, filed_count: rows.find(row => row.status === 'filed')?.n || 0 };
  }
  report(id) { const row = this.db.prepare('SELECT * FROM feedback_reports WHERE id=? AND project=?').get(id, this.project); return row && { ...row, payload: JSON.parse(row.payload) }; }
  pending() { return this.db.prepare("SELECT id FROM feedback_reports WHERE project=? AND status='pending' ORDER BY created_at,rowid").all(this.project); }
  mapped(subject, issue) { this.db.prepare('UPDATE feedback_subjects SET issue_id=? WHERE project=? AND subject=?').run(issue, this.project, subject); }
  delivered(id) { this.db.prepare("UPDATE feedback_reports SET status='filed' WHERE id=? AND project=?").run(id, this.project); }
}

// Stable UUID-shaped IDs make retries refer to the same provider resource.
// Linear IssueCreateInput explicitly validates the v4 version/variant bits.
export function feedbackID(project, subject) {
  const hex = sha(`tormie-feedback:v1:${project}:${subject}`).slice(0, 32).split(''); hex[12] = '4'; hex[16] = '8';
  const s = hex.join(''); return `${s.slice(0,8)}-${s.slice(8,12)}-${s.slice(12,16)}-${s.slice(16,20)}-${s.slice(20)}`;
}
