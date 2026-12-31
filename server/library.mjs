import {ContactCards} from './contact-cards.mjs';
import {CollectionCards} from './collection-cards.mjs';
import { RunFailure } from './run-failure.mjs';
import { LibraryCollections } from './library-collections.mjs';
import { LibraryPages } from './library-pages.mjs';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { fail } from './store.mjs';
import { LIBRARY_TEXT_LIMIT, libraryNameKey, libraryTypes, validateLibraryCandidates } from './library-types.mjs';
import { aliasQueryPlan } from './card-search.mjs';
import { aliasPattern, conceptQuery, conceptTextMatches } from '../apps/web/retrieval-concepts.mjs';
import { foldCardText } from '../apps/web/note-filter-terms.mjs';
import { parseRelativeTimeQuery, validTimeZone, localTimeZone } from '../apps/web/retrieval-time.mjs';

const LEASE_MS = 30_000;
const REVIEW_MS = 24 * 60 * 60 * 1000;
const ATTEMPTS = 3;
const ACTIVE_SOURCE = `r.deleted_at IS NULL AND NOT EXISTS(
  SELECT 1 FROM library_exclusions x WHERE x.user_id=r.user_id AND x.record_id=r.id)`;
const ENTRY_SOURCE = `JOIN records r ON r.user_id=e.user_id AND r.id=e.record_id AND r.version=e.version
  JOIN revisions v ON v.user_id=e.user_id AND v.record_id=e.record_id AND v.version=e.version`;
const ENTRY_CONCEPT_TEXT = `COALESCE(e.summary,'') || char(10) || COALESCE((SELECT group_concat(CAST(f.value AS TEXT), char(10)) FROM json_each(e.fields) f),'') || char(10) || COALESCE((SELECT group_concat(cn.name || ' ' || cn.qualifier, char(10)) FROM library_links cl JOIN library_entities cn ON cn.user_id=cl.user_id AND cn.id=cl.entity_id WHERE cl.user_id=e.user_id AND cl.entry_id=e.id),'')`;
const iso = value => new Date(value).toISOString();
const json = JSON.stringify;
const parse = JSON.parse;
const bytes = value => Buffer.byteLength(json(value));
const placeholders = values => values.map(() => '?').join(',');
const entityView = ({ id, type, name, revision, qualifier }) => ({ id,type,name,revision,...(qualifier ? { qualifier } : {}) });
const span = (start, end) => ({ start, end, unit:'utf16' });
const escapePattern = value => value.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&');
function containsName(text, name) {
  return /\p{Script=Han}/u.test(name) ? text.includes(name)
    : new RegExp(`(?<![\\p{L}\\p{N}])${escapePattern(name)}(?![\\p{L}\\p{N}])`,'u').test(text);
}

const searchTextKey = value => foldCardText(libraryNameKey(value));
function sourceOffset(text, folded, index) {
  if (!Number.isFinite(index) || index < 0) return 0;
  if (folded.length === text.length) return index;
  const sourceChars = [...text], foldedChars = [...folded];
  if (sourceChars.length !== foldedChars.length) return 0;
  return sourceChars.slice(0, [...folded.slice(0, index)].length).join('').length;
}
function conceptEvidenceIndex(text, concept) {
  const source = String(text ?? ''), folded = foldCardText(source);
  let earliest = -1;
  for (const aliases of concept.groups) for (const alias of aliases) {
    const match = aliasPattern(foldCardText(alias), 'iu').exec(folded);
    if (match && (earliest < 0 || match.index < earliest)) earliest = match.index;
  }
  for (const term of concept.primary) {
    const index = folded.indexOf(foldCardText(String(term)));
    if (index >= 0 && (earliest < 0 || index < earliest)) earliest = index;
  }
  return earliest < 0 ? 0 : sourceOffset(source, folded, earliest);
}

function createSchema(db) {
  const bumpNoteRevision = row => `INSERT INTO library_note_revisions(user_id, revision) VALUES(${row}.user_id, 1)
    ON CONFLICT(user_id) DO UPDATE SET revision=library_note_revisions.revision+1;`;
  db.exec(`
    CREATE TABLE IF NOT EXISTS library_settings(
      user_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, agent_read_enabled INTEGER NOT NULL DEFAULT 0,
      organization_disclosure TEXT);
    CREATE TABLE IF NOT EXISTS library_exclusions(
      user_id TEXT NOT NULL, record_id TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY(user_id,record_id));
    CREATE TABLE IF NOT EXISTS library_jobs(
      user_id TEXT NOT NULL, record_id TEXT NOT NULL, version INTEGER NOT NULL,
      status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      lease TEXT, lease_until TEXT, available_at TEXT NOT NULL, review TEXT NOT NULL DEFAULT '[]',
      PRIMARY KEY(user_id,record_id,version),
      FOREIGN KEY(record_id,version) REFERENCES revisions(record_id,version) ON DELETE CASCADE);
    CREATE INDEX IF NOT EXISTS library_jobs_pending ON library_jobs(status,available_at,lease_until);
    CREATE TABLE IF NOT EXISTS library_note_revisions(
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, revision INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS library_note_revision_insert AFTER INSERT ON library_jobs
      BEGIN ${bumpNoteRevision('new')} END;
    CREATE TRIGGER IF NOT EXISTS library_note_revision_status AFTER UPDATE OF status ON library_jobs
      WHEN old.status IS NOT new.status BEGIN ${bumpNoteRevision('new')} END;
    CREATE TRIGGER IF NOT EXISTS library_note_revision_delete AFTER DELETE ON library_jobs
      BEGIN ${bumpNoteRevision('old')} END;
    CREATE TABLE IF NOT EXISTS library_entities(
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL,
      name TEXT NOT NULL, name_key TEXT NOT NULL, qualifier TEXT NOT NULL, qualifier_key TEXT NOT NULL,
      revision INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS library_entities_identity ON library_entities(user_id,type,name_key,qualifier_key);
    CREATE TABLE IF NOT EXISTS library_entries(
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, record_id TEXT NOT NULL, version INTEGER NOT NULL,
      type TEXT NOT NULL, type_version INTEGER NOT NULL, revision INTEGER NOT NULL, summary TEXT NOT NULL,
      evidence_kind TEXT NOT NULL, fields TEXT NOT NULL, occurred_at TEXT NOT NULL,
      start INTEGER NOT NULL, end INTEGER NOT NULL, created_at TEXT NOT NULL, corrected_at TEXT,
      FOREIGN KEY(user_id,record_id,version) REFERENCES library_jobs(user_id,record_id,version) ON DELETE CASCADE);
    CREATE INDEX IF NOT EXISTS library_entries_timeline ON library_entries(user_id,occurred_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS library_entries_source ON library_entries(user_id,record_id,version);
    CREATE TABLE IF NOT EXISTS library_links(
      user_id TEXT NOT NULL, entry_id TEXT NOT NULL REFERENCES library_entries(id) ON DELETE CASCADE,
      entity_id TEXT NOT NULL REFERENCES library_entities(id) ON DELETE CASCADE, role TEXT NOT NULL,
      PRIMARY KEY(user_id,entry_id,entity_id,role));
    CREATE INDEX IF NOT EXISTS library_links_entity ON library_links(user_id,entity_id,entry_id);
    CREATE TRIGGER IF NOT EXISTS library_links_delete_unused_entity AFTER DELETE ON library_links
      BEGIN
        DELETE FROM library_entities WHERE user_id=old.user_id AND id=old.entity_id
          AND NOT EXISTS(SELECT 1 FROM library_links WHERE user_id=old.user_id AND entity_id=old.entity_id);
      END;
    CREATE TABLE IF NOT EXISTS library_changes(
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, operation TEXT NOT NULL, target_id TEXT NOT NULL,
      expected_revision INTEGER NOT NULL, entity_id TEXT, summary TEXT, requester TEXT,
      record_id TEXT NOT NULL, source_version INTEGER NOT NULL, status TEXT NOT NULL, expires_at TEXT NOT NULL,
      FOREIGN KEY(record_id,source_version) REFERENCES revisions(record_id,version) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS library_applied_changes(
      id TEXT PRIMARY KEY REFERENCES library_changes(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL, result TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS library_cursor_key(key TEXT PRIMARY KEY);
  `);
  const settings = db.prepare('PRAGMA table_info(library_settings)').all().map(column => column.name);
  if (!settings.includes('agent_read_enabled')) {
    db.exec('ALTER TABLE library_settings ADD COLUMN agent_read_enabled INTEGER NOT NULL DEFAULT 0');
  }
  if (!settings.includes('organization_disclosure')) db.exec('ALTER TABLE library_settings ADD COLUMN organization_disclosure TEXT');
  if (!db.prepare('PRAGMA table_info(library_jobs)').all().some(column => column.name === 'agent_disclosure')) {
    db.exec(`ALTER TABLE library_jobs ADD COLUMN agent_disclosure TEXT;
      UPDATE library_jobs SET status='not_requested',lease=NULL,lease_until=NULL WHERE status IN ('queued','processing');`);
  }
  // Cancel upgrade leftovers from builds that enqueued every subsequent edit.
  db.exec("UPDATE library_jobs SET status='not_requested',lease=NULL,lease_until=NULL WHERE version>1 AND status IN ('queued','processing')");
  db.prepare('INSERT INTO library_cursor_key SELECT ? WHERE NOT EXISTS(SELECT 1 FROM library_cursor_key)').run(randomBytes(32).toString('hex'));
}

const relativeDays = new Map([
  ['前天',-2],['昨天',-1],['昨日',-1],['昨晚',-1],['今天',0],['今日',0],['今晚',0],
  ['明天',1],['明日',1],['后天',2],['yesterday',-1],['last night',-1],['today',0],['tonight',0],['tomorrow',1]
]);
function occurrence(record, date, relative) {
  if (!date) return { occurred_at:record.captured_at, date_precision:'capture' };
  // Use the capture calendar for unambiguous words, even if a model supplied
  // a contradictory offset. A broad period cannot justify an exact day.
  const phrase=date.trim().toLowerCase();
  if (/^(?:[上这本下去今明](?:周|星期|个月|月|年)|最近|[前这]几天|(?:last|this|next) (?:week|month|year)|recently)$/u.test(phrase))
    return { occurred_at:record.captured_at, date_precision:'capture' };
  relative=relativeDays.get(phrase)??relative;
  let timezone = record.meta?.timezone || 'UTC', formatter;
  try { formatter = new Intl.DateTimeFormat('en-CA', { timeZone:timezone, year:'numeric', month:'2-digit', day:'2-digit' }); }
  catch { timezone = 'UTC'; formatter = new Intl.DateTimeFormat('en-CA', { timeZone:timezone, year:'numeric', month:'2-digit', day:'2-digit' }); }
  const match = date.match(/^\d{4}-\d{2}-\d{2}$/u);
  if (!match && relative === undefined) return { occurred_at:record.captured_at, date_precision:'capture' };
  const local = formatter.format(new Date(record.captured_at));
  const dayTime = Date.parse((match ? date : local) + 'T00:00:00Z');
  if (!Number.isFinite(dayTime) || match && iso(dayTime).slice(0,10) !== date) return { occurred_at:record.captured_at, date_precision:'capture' };
  const instant = dayTime + (match ? 0 : relative) * 86_400_000;
  if (!Number.isFinite(new Date(instant).getTime())) return { occurred_at:record.captured_at, date_precision:'capture' };
  const day = iso(instant).slice(0,10);
  // Within the capture day, keep save order across plans and completed events.
  if (day === local) return { occurred_at:record.captured_at, date_precision:'day', occurred_on:day, timezone };
  // Find local midnight with the time-zone offset on the reported day.
  const origin = Date.parse(day + 'T00:00:00Z');
  const offset = new Intl.DateTimeFormat('en-US', { timeZone:timezone, timeZoneName:'longOffset' });
  let stamp = origin;
  for (let index = 0; index < 2; index++) {
    const zone = offset.formatToParts(new Date(stamp)).find(part => part.type === 'timeZoneName').value;
    const hours = zone.match(/^GMT([+-])(\d{2}):(\d{2})$/u);
    stamp = hours ? origin - (hours[1] === '+' ? 1 : -1) * (Number(hours[2]) * 60 + Number(hours[3])) * 60_000 : origin;
  }
  return { occurred_at:iso(stamp), date_precision:'day', occurred_on:day, timezone };
}

export class Library {
  constructor(store, { organize, types = libraryTypes, clock = () => new Date(), privacy } = {}) {
    Object.assign(this, { store, db:store.db, organize, types, clock, privacy });
    this.active = new Map();
    store.transaction(() => createSchema(this.db));
    this.db.function('tormie_library_concept', { deterministic: true }, (value, encoded) => {
      try { return Number(conceptTextMatches(String(value ?? ''), [], JSON.parse(encoded))); } catch { return 0; }
    });
    this.pages = new LibraryPages(store);
    this.pages.library = this;
    this.collections = new LibraryCollections(this);
    this.contacts = new ContactCards(this);
    this.collectionCards = new CollectionCards(this.collections);
    this.cursorKey = this.db.prepare('SELECT key FROM library_cursor_key').get().key;
  }

  settings(user) {
    const row = this.db.prepare('SELECT agent_read_enabled FROM library_settings WHERE user_id=?').get(user);
    return { enabled:Boolean(this.organizationConsent(user)), agent_read_enabled:Boolean(row?.agent_read_enabled) };
  }

  settingsView(user) {
    const privacy = this.privacy.read(user);
    return { ...this.settings(user), organization: {
      supported:Boolean(this.organize), ai_allowed:privacy.ai_processing,
      provider:privacy.disclosure.ai.provider, disclosure_version:privacy.disclosure.version,
    } };
  }

  organizationConsent(user) {
    if (!this.organize || this.privacy.deleting.has(user)) return null;
    const enrollment = this.db.prepare('SELECT organization_disclosure FROM library_settings WHERE user_id=? AND enabled=1').get(user);
    if (!enrollment?.organization_disclosure) return null;
    const consent = this.privacy.read(user);
    return consent.ai_processing && consent.disclosure.version === enrollment.organization_disclosure ? consent : null;
  }

  setSettings(user, { enabled, agent_read_enabled, disclosure_version }) {
    if (enabled === true) {
      if (!this.organize) fail(503, 'library_agent_unavailable', 'Library organization requires a configured AI provider.');
      this.privacy.requireRun(user, { privacy_disclosure_version:disclosure_version });
    }
    this.store.transaction(() => {
      const current = this.db.prepare('SELECT * FROM library_settings WHERE user_id=?').get(user);
      const nextDisclosure = enabled === undefined ? current?.organization_disclosure ?? null : enabled ? disclosure_version : null;
      this.db.prepare(`INSERT INTO library_settings(user_id,enabled,agent_read_enabled,organization_disclosure) VALUES(?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,agent_read_enabled=excluded.agent_read_enabled,
          organization_disclosure=excluded.organization_disclosure`)
        .run(user, Number(enabled ?? current?.enabled ?? false), Number(agent_read_enabled ?? current?.agent_read_enabled ?? false), nextDisclosure);
      if (enabled === false) this.db.prepare(`UPDATE library_jobs SET status='not_requested',lease=NULL,lease_until=NULL
        WHERE user_id=? AND status IN ('queued','processing')`).run(user);
    });
    if (enabled === false) {
      for (const [controller, owner] of this.active) if (owner === user) controller.abort();
    }
    return this.settings(user);
  }

  isExcluded(user, id) {
    return Boolean(this.db.prepare('SELECT 1 FROM library_exclusions WHERE user_id=? AND record_id=?').get(user,id));
  }

  notesRevision(user) {
    return this.db.prepare('SELECT revision FROM library_note_revisions WHERE user_id=?').get(user)?.revision ?? 0;
  }

  queue(user, record, consent) {
    this.db.prepare(`INSERT OR IGNORE INTO library_jobs(user_id,record_id,version,status,available_at,agent_disclosure)
      VALUES(?,?,?,'queued',?,?)`).run(user, record.id, record.version, this.clock().toISOString(), consent.disclosure.version);
    this.wake();
  }

  onRecordEdited(user, record) {
    this.db.prepare(`UPDATE library_jobs SET status='not_requested',lease=NULL,lease_until=NULL
      WHERE user_id=? AND record_id=? AND version<? AND status IN ('queued','processing')`).run(user,record.id,record.version);
  }

  isOriginalText(record) {
    return record.kind === 'text' && record.meta?.source !== 'flomo' && record.meta?.text_layer !== 'derived_transcript'
      && record.meta?.transcript?.derived !== true && !record.assets?.length && Boolean(record.text.trim());
  }

  capture(user, input, key, { ownerView = true, canOrganize = ownerView, saveOnly = false } = {}) {
    if ((input.kind && input.kind !== 'text') || input.assets?.length || input.meta?.source === 'flomo'
      || input.meta?.text_layer === 'derived_transcript' || input.meta?.transcript?.derived === true) {
      fail(400, 'invalid_library_capture', 'Library capture supports original text.');
    }
    const receipt = this.store.receipt(user,'library:capture',key,input,() => {
      const { record, automatic } = this.store.insertCapture(user, input, {
        saveOnly, interactive:ownerView, organizePanel:ownerView
      });
      const consent = automatic && canOrganize && this.isOriginalText(record) && this.organizationConsent(user);
      const organization = { status:consent ? 'queued' : 'not_requested' };
      if (consent) this.queue(user,record,consent);
      return { id:record.id, version:record.version, organization };
    });
    if (!ownerView && this.isExcluded(user,receipt.id)) fail(404,'not_found','Record not found.');
    const row = this.db.prepare(`SELECT v.snapshot,r.deleted_at FROM revisions v JOIN records r ON r.id=v.record_id AND r.user_id=v.user_id
      WHERE v.user_id=? AND v.record_id=? AND v.version=?`).get(user,receipt.id,receipt.version);
    if (!row) fail(410,'record_expired','This original has passed its recovery period.');
    if (row.deleted_at) fail(409,'record_in_trash','This original is in Trash. Restore it before continuing.');
    const organization = this.status(user,receipt.id,receipt.version) === 'not_requested'
      ? { status:'not_requested' } : receipt.organization;
    return { record:parse(row.snapshot), organization, feedback:{ status:'not_requested', text:null } };
  }

  status(user, id, version) {
    if (this.isExcluded(user,id)) return 'not_requested';
    return this.db.prepare('SELECT status FROM library_jobs WHERE user_id=? AND record_id=? AND version=?').get(user,id,version)?.status || 'not_requested';
  }

  organizedCount(user,id,version) {
    return this.db.prepare(`SELECT
      (SELECT count(*) FROM library_entries WHERE user_id=? AND record_id=? AND version=?) +
      (SELECT count(*) FROM collection_events WHERE user_id=? AND record_id=? AND version=? AND actor='organizer') AS n`)
      .get(user,id,version,user,id,version).n;
  }

  decorate(user, record) {
    if (this.isExcluded(user,record.id)) return { ...record, library_organization:{ status:'not_requested', excluded:true } };
    const status = this.status(user,record.id,record.version);
    if (status === 'not_requested') return record;
    const completed = status === 'ready' || status === 'needs_review';
    const entry_count = completed && this.organizedCount(user,record.id,record.version);
    return { ...record, library_organization:{ status, ...(completed ? { entry_count } : {}) } };
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.wake(),1000);
    this.timer.unref();
    this.wake();
  }

  async stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.workerController?.abort();
    await this.worker;
  }

  wake() {
    if (!this.timer || this.worker) return;
    // Always defer until the caller's write transaction has committed.
    const controller = new AbortController();
    this.workerController = controller;
    this.worker = Promise.resolve().then(async () => {
      while (!controller.signal.aborted && await this.processNext(controller.signal)) await setImmediate();
    }).catch(error => { console.error('Library worker stopped before processing a job.', error.code || error.name); })
      .finally(() => { this.worker = null; this.workerController = null; });
  }

  claim() {
    const now = this.clock().toISOString();
    return this.store.transaction(() => {
      const job = this.db.prepare(`SELECT j.*,v.snapshot FROM library_jobs j
        JOIN revisions v ON v.record_id=j.record_id AND v.user_id=j.user_id AND v.version=j.version
        WHERE (j.status='queued' AND j.available_at<=?) OR (j.status='processing' AND j.lease_until<=?)
        ORDER BY j.available_at,j.record_id,j.version LIMIT 1`).get(now,now);
      if (!job) return null;
      if (job.attempts >= ATTEMPTS) {
        this.updateJob(job,'failed');
        return { skipped:true };
      }
      const lease = randomUUID();
      this.db.prepare(`UPDATE library_jobs SET status='processing', attempts=attempts+1,lease=?,lease_until=?
        WHERE user_id=? AND record_id=? AND version=?`).run(lease,iso(this.clock().getTime()+LEASE_MS),job.user_id,job.record_id,job.version);
      return { ...job, lease, attempts:job.attempts+1 };
    });
  }

  liveJob(job) {
    return Boolean(this.db.prepare(`SELECT 1 FROM records r JOIN library_jobs j
      ON j.record_id=r.id AND j.user_id=r.user_id AND j.version=r.version
      WHERE j.user_id=? AND j.record_id=? AND j.version=? AND j.status='processing' AND j.lease=?
      AND j.lease_until>? AND ${ACTIVE_SOURCE}`).get(job.user_id,job.record_id,job.version,job.lease,this.clock().toISOString()))
      && job.agent_disclosure && this.organizationConsent(job.user_id)?.disclosure.version === job.agent_disclosure;
  }

  updateJob(job, status, review = [], delay = 0, refundAttempt = false) {
    const changed = this.db.prepare(`UPDATE library_jobs SET status=?,review=?,lease=NULL,lease_until=NULL,available_at=?,attempts=attempts-?
      WHERE user_id=? AND record_id=? AND version=? AND lease IS ?`).run(
      status,json(review),iso(this.clock().getTime()+delay),Number(refundAttempt),job.user_id,job.record_id,job.version,job.lease);
    if (changed.changes && status === 'failed') {
      const row = this.db.prepare(`SELECT r.* FROM records r WHERE r.user_id=? AND r.id=? AND r.version=? AND ${ACTIVE_SOURCE}`)
        .get(job.user_id,job.record_id,job.version);
      if (row) this.store.event(job.user_id,'record',job.record_id,this.decorate(job.user_id,this.store.record(row)));
    }
  }

  abandonStaleJob(job) {
    const lease = this.db.prepare('SELECT lease_until FROM library_jobs WHERE user_id=? AND record_id=? AND version=? AND lease=?')
      .get(job.user_id,job.record_id,job.version,job.lease);
    if (lease?.lease_until > this.clock().toISOString()) this.updateJob(job,'not_requested');
  }

  async processNext(signal) {
    if (signal?.aborted) return false;
    const job = this.claim();
    if (!job) return false;
    if (job.skipped) return true;
    const controller = new AbortController();
    this.active.set(controller, job.user_id);
    try {
      if (!this.liveJob(job)) {
        this.abandonStaleJob(job);
        return true;
      }
      const record = parse(job.snapshot), text = record.text.slice(0,LIBRARY_TEXT_LIMIT);
      const bounded = AbortSignal.any([controller.signal, AbortSignal.timeout(LEASE_MS - 1000), ...(signal ? [signal] : [])]);
      bounded.throwIfAborted();
      const categories = this.collections.organizerCategories(job.user_id);
      const output = categories.length ? await this.organize({
        text, categories, capturedAt:record.captured_at, timezone:record.meta?.timezone, signal:bounded, recordID:job.record_id, version:job.version,
        stillAuthorized:()=>this.liveJob(job) && json(categories)===json(this.collections.organizerCategories(job.user_id))
      }) : {entries:[],collections:[]};
      bounded.throwIfAborted();
      const candidates = validateLibraryCandidates(output.entries,text,this.types);
      this.store.transaction(() => {
        if (!this.liveJob(job)) { this.abandonStaleJob(job); return; }
        if (signal?.aborted) { this.updateJob(job,'queued',[],0,true); return; }
        // Recheck the category grants and schemas after provider latency. All
        // calls share the current job lease and commit together with its status.
        const current = this.collections.organizerCategories(job.user_id);
        const allowed = id => categories.some(t=>t.id===id && current.some(c=>c.id===id && c.revision===t.revision));
        const seen = new Set();
        for (const entry of candidates) {
          if (!allowed(entry.primary.type)) throw new Error('Unavailable Library category.');
          entry.participants = entry.participants.filter(person=>allowed(person.type));
          seen.add(json([entry.primary.type,libraryNameKey(entry.primary.name)]));
        }
        for (const entry of output.collections) {
          if (!allowed(entry.category)) throw new Error('Unavailable collection.');
          const key = json([entry.category,libraryNameKey(entry.title)]);
          if (seen.has(key)) continue;
          this.collections.appendFromNote(job.user_id,record,text,entry);
          seen.add(key);
        }
        this.publish(job,record,candidates);
      });
    } catch (error) {
      this.store.transaction(() => {
        if (!this.liveJob(job)) this.abandonStaleJob(job);
        else if (signal?.aborted) this.updateJob(job,'queued',[],0,true);
        // Replaying an unchanged request after an explicit provider refusal
        // cannot repair it. Leave the failure visible for owner-initiated retry.
        else if (error instanceof RunFailure && !error.retryable) this.updateJob(job,'failed',[],0);
        else this.updateJob(job,job.attempts >= ATTEMPTS ? 'failed' : 'queued',[],1000*2**(job.attempts-1));
      });
    } finally { this.active.delete(controller); }
    return true;
  }

  publish(job, record, candidates) {
    const { user_id:user, record_id:recordID, version } = job;
    const review = [], localEntities = new Map();
    const createEntry = this.db.prepare(`INSERT INTO library_entries VALUES(?,?,?,?,?,?,1,?,?,?,?,?,?,?,NULL)`);
    const addLink = this.db.prepare('INSERT OR IGNORE INTO library_links VALUES(?,?,?,?)');
    for (const candidate of candidates) {
      const id = randomUUID();
      const { occurred_at, ...date } = occurrence(record, candidate.date, candidate.day_offset);
      createEntry.run(id,user,recordID,version,candidate.type,candidate.type_version,candidate.summary,
        candidate.evidence_kind,json({ ...candidate.fields, ...date }),occurred_at,
        candidate.start,candidate.end,this.clock().toISOString());
      const mentions = [[candidate.primary,'primary'], ...candidate.participants.map(entity => [entity,'participant'])];
      for (const [mention,role] of mentions) {
        const key = json([mention.type,libraryNameKey(mention.name),libraryNameKey(mention.qualifier || '')]);
        if (!localEntities.has(key)) localEntities.set(key,this.resolveMention(user,mention));
        const resolved = localEntities.get(key);
        if (resolved.id) addLink.run(user,id,resolved.id,role);
        else review.push({ entry_id:id, type:mention.type, name:mention.name, role, reason:'ambiguous_identity', candidate_ids:resolved.candidate_ids });
      }
    }
    this.updateJob(job,review.length ? 'needs_review' : 'ready',review);
    this.store.event(user,'record',recordID,this.decorate(user,record));
  }

  entityExistsSQL() {
    return `EXISTS(SELECT 1 FROM library_links l JOIN library_entries e ON e.user_id=l.user_id AND e.id=l.entry_id
      ${ENTRY_SOURCE} WHERE l.user_id=n.user_id AND l.entity_id=n.id AND ${ACTIVE_SOURCE})`;
  }

  resolveMention(user, mention) {
    const key = libraryNameKey(mention.name), qualifier = mention.qualifier || '', qualifierKey = libraryNameKey(qualifier);
    const matches = this.db.prepare(`SELECT id FROM library_entities n WHERE user_id=? AND type=? AND name_key=?
      AND (?='' OR qualifier_key=?) AND ${this.entityExistsSQL()} ORDER BY id LIMIT 10`).all(user,mention.type,key,qualifierKey,qualifierKey);
    if (matches.length > 1) return { candidate_ids:matches.map(row => row.id) };
    if (matches.length) return { id:matches[0].id };
    const id = randomUUID();
    this.db.prepare('INSERT INTO library_entities VALUES(?,?,?,?,?,?,?,1)').run(id,user,mention.type,mention.name,key,qualifier,qualifierKey);
    return { id };
  }

  entityRow(user, id) {
    return this.db.prepare(`SELECT * FROM library_entities n WHERE user_id=? AND id=? AND ${this.entityExistsSQL()}`).get(user,id);
  }

  entryRows(user, clauses = [], args = [], limit = 21) {
    return this.db.prepare(`SELECT e.*,r.text,r.created_at saved_at,v.hash source_hash FROM library_entries e ${ENTRY_SOURCE}
      WHERE e.user_id=? AND ${ACTIVE_SOURCE} ${clauses.map(clause => 'AND ' + clause).join(' ')}
      ORDER BY e.occurred_at DESC,e.id DESC LIMIT ?`).all(user,...args,limit);
  }

  entryRow(user, id) {
    return this.entryRows(user,['e.id=?'],[id],1)[0];
  }

  entryView(row) {
    const entities = this.db.prepare(`SELECT n.*,l.role FROM library_links l JOIN library_entities n ON n.user_id=l.user_id AND n.id=l.entity_id
      WHERE l.user_id=? AND l.entry_id=? ORDER BY l.role DESC,n.name_key,n.id`).all(row.user_id,row.id)
      .map(entity => ({ ...entityView(entity), role:entity.role }));
    return {
      id:row.id, type:row.type, type_version:row.type_version, revision:row.revision, summary:row.summary, occurred_at:row.occurred_at,
      evidence_kind:row.evidence_kind, fields:parse(row.fields), entities,
      source:{ record_id:row.record_id, version:row.version, coordinate:'original_text', source_hash:row.source_hash,
        quote:row.text.slice(row.start,row.end), span:span(row.start,row.end) },
      ...(row.corrected_at ? { corrected_at:row.corrected_at } : {}),
    };
  }

  currentRecord(user, id) {
    const row = this.db.prepare('SELECT * FROM records WHERE user_id=? AND id=? AND deleted_at IS NULL').get(user,id);
    if (!row) fail(404,'not_found','Record not found.');
    return this.store.record(row);
  }

  organization(user, id) {
    const { version } = this.currentRecord(user,id);
    const excluded = this.isExcluded(user,id);
    const job = !excluded && this.db.prepare('SELECT status,review FROM library_jobs WHERE user_id=? AND record_id=? AND version=?').get(user,id,version);
    const { status = 'not_requested' } = job || {};
    const entries = !excluded && job ? this.entryRows(user,['e.record_id=?'],[id],-1).map(row => this.entryView(row)) : [];
    const entities = [...new Map(entries.flatMap(entry => entry.entities).map(({role,...entity}) => [entity.id,entity])).values()];
    const review = job ? parse(job.review).map(({candidate_ids,...item}) => ({
      ...item, candidates:candidate_ids.map(id => this.entityRow(user,id)).filter(Boolean).map(entityView),
    })) : [];
    return { record_id:id, version, organization:{
      status, entries, entities, ...(!excluded && job ? {entry_count:this.organizedCount(user,id,version)} : {}), ...(excluded ? { excluded:true } : {}),
      ...(review.length ? { review } : {}),
      ...(status === 'failed' ? { error:{ code:'organization_failed', message:'The original is saved. Library organization could not finish.' } } : {}),
    } };
  }

  cursorState(user) {
    return this.db.prepare("SELECT coalesce(max(seq),0) AS revision FROM changes WHERE user_id=? AND entity IN ('record','library')").get(user).revision;
  }

  cursorSignature(value) {
    return createHmac('sha256',this.cursorKey).update(value).digest('base64url');
  }

  pagination(user, cursor, filters) {
    const signature = this.cursorSignature(json([user,filters]));
    const state = this.cursorState(user);
    let position;
    if (cursor) {
      const [value, mac, ...unexpected] = cursor.split('.');
      if (!value || !mac || unexpected.length || this.cursorSignature(value) !== mac) fail(400,'invalid_cursor','Start a new Library search.');
      let binding, revision;
      try { [binding,revision,position] = parse(Buffer.from(value,'base64url').toString()); }
      catch { fail(400,'invalid_cursor','Start a new Library search.'); }
      if (binding !== signature) fail(400,'invalid_cursor','Start a new Library search.');
      if (revision !== state) fail(409,'cursor_expired','The Library changed. Refresh this search to continue.');
    }
    return {
      position,
      next:row => {
        const value = Buffer.from(json([signature,state,[row.occurred_at,row.id]])).toString('base64url');
        return value + '.' + this.cursorSignature(value);
      },
    };
  }

  filters(input, { requirePrimary = true, aliasQuery = null, concept = null } = {}) {
    const clauses = [], args = [];
    const add = (clause,...values) => { clauses.push(clause); args.push(...values); };
    const linked = expression => `EXISTS(SELECT 1 FROM library_links l
      JOIN library_entities n ON n.user_id=l.user_id AND n.id=l.entity_id
      WHERE l.user_id=e.user_id AND l.entry_id=e.id AND ${expression})`;
    if (requirePrimary) add(linked("l.role='primary'"));
    if (input.entry_type) add('e.type=?',input.entry_type);
    if (input.entry_types?.length) add(`e.type IN (${placeholders(input.entry_types)})`,...input.entry_types);
    if (input.entity_id) add(linked('n.id=?'),input.entity_id);
    if (input.entity_ids?.length) add(linked(`n.id IN (${placeholders(input.entity_ids)})`),...input.entity_ids);
    if (input.entity_type) add(linked('n.type=?'),input.entity_type);
    if (input.occurred_from) add('e.occurred_at>=?',iso(input.occurred_from));
    if (input.occurred_until) add('e.occurred_at<?',iso(input.occurred_until));
    if (input.known_before) {
      const cutoff = iso(input.known_before);
      add("r.created_at<? AND json_extract(v.snapshot,'$.updated_at')<? AND (e.corrected_at IS NULL OR e.corrected_at<?)",cutoff,cutoff,cutoff);
    }
    if (concept) {
      add(`tormie_library_concept(${ENTRY_CONCEPT_TEXT}, ?)`, json(concept));
    } else if (input.query) {
      const terms = value => {
        const raw = String(value ?? '').trim();
        if (!raw) return [];
        const words = [...new Set(raw.split(/\s+/u).map(searchTextKey).filter(Boolean))].slice(0, 20);
        return words.length ? words : [searchTextKey(raw)];
      };
      const groups = [terms(input.query), ...(aliasQuery ? [terms(aliasQuery)] : [])].filter(group => group.length);
      const term = value => `(instr(tormie_search_fold(e.summary),?)>0 OR EXISTS(SELECT 1 FROM json_each(e.fields) WHERE instr(tormie_search_fold(CAST(value AS TEXT)),?)>0) OR ${linked("instr(tormie_search_fold(n.name_key),?)>0 OR (n.qualifier_key!='' AND instr(tormie_search_fold(n.qualifier_key),?)>0)")})`;
      if (groups.length) {
        const clause = groups.length === 1 ? `(${groups[0].map(term).join(' AND ')})` :
          `(${groups.map(group => '(' + group.map(term).join(' AND ') + ')').join(' OR ')})`;
        add(clause, ...groups.flatMap(group => group.flatMap(value => [value, value, value, value])));
      }
    }
    return { clauses,args,add };
  }

  search(user, { cursor, limit = 20, ...input } = {}) {
    limit = Math.min(20,Math.max(1,limit));
    if (input.timezone !== undefined && !validTimeZone(input.timezone)) fail(400, 'invalid_library_time', 'Use an IANA timezone.');
    if (input.query && !input.occurred_from && !input.occurred_until) {
      const timeClue = parseRelativeTimeQuery(input.query, { timeZone: input.timezone ?? localTimeZone() });
      if (timeClue) {
        input.query = timeClue.query;
        input.occurred_from = timeClue.gte;
        input.occurred_until = timeClue.lt;
        input.timezone = timeClue.timeZone;
      }
    }
    const alias = input.query ? this.queryAlias(user,input.query) : { plan:null };
    const concept = input.query ? conceptQuery(input.query) : null;
    const page = this.pagination(user,cursor,{ ...input, ...(alias.plan ? { aliasQuery: alias.plan.alternate } : {}) });
    const { clauses,args,add } = this.filters(input, { aliasQuery: alias.plan?.alternate ?? null });
    if (page.position) add('(e.occurred_at<? OR (e.occurred_at=? AND e.id<?))',page.position[0],...page.position);
    let rows = this.entryRows(user,clauses,args,limit+1);
    let matchKind = null;
    if (!rows.length && concept) {
      const fallback = this.filters(input, { concept });
      if (page.position) fallback.add('(e.occurred_at<? OR (e.occurred_at=? AND e.id<?))',page.position[0],...page.position);
      const matches = this.entryRows(user,fallback.clauses,fallback.args,limit+1);
      if (matches.length) { rows = matches; matchKind = 'concept'; }
    }
    const matching = entity => (!input.entity_type || entity.type === input.entity_type) && (!input.entity_id || entity.id === input.entity_id);
    let response = { entities:[], entries:[], next_cursor:null };
    const related = new Map();
    for (const row of rows.slice(0,limit)) {
      const entry = { ...this.entryView(row), ...(matchKind ? { match_kind: matchKind } : {}) };
      for (const {role,...entity} of entry.entities.filter(matching)) related.set(entity.id,entity);
      const result = { entities:[...related.values()].slice(0,20), entries:[...response.entries,entry], next_cursor:page.next(row) };
      if (response.entries.length && bytes(result) > 22000) break;
      response = result;
    }
    if (response.entries.length === rows.length) response.next_cursor = null;
    return response;
  }

  entity(user, id, input = {}) {
    const entity = this.entityRow(user,id);
    if (!entity) fail(404,'not_found','Library entity not found.');
    const { entries,next_cursor } = this.search(user,{ ...input,entity_id:id });
    return { entity:entityView(entity), entries, next_cursor };
  }

  validateEvidence(user, items) {
    return Array.isArray(items) && items.every(item => {
      const id = item?.entry_id ?? item?.id;
      const entry = id ? this.entryRow(user,id) : null;
      const source = item?.source;
      if (!source || source.coordinate !== 'original_text') return false;
      if (!entry && !item.entry_id && !item.id && item.evidence_kind === 'original_note') {
        const current = this.db.prepare(`SELECT v.hash,r.text FROM records r JOIN revisions v
          ON v.user_id=r.user_id AND v.record_id=r.id AND v.version=r.version
          WHERE r.user_id=? AND r.id=? AND r.version=? AND ${ACTIVE_SOURCE}`).get(user,source.record_id,source.version);
        return Boolean(current && source.source_hash === current.hash && current.text.slice(source.span?.start,source.span?.end) === source.quote);
      }
      return Boolean(entry && item.revision === entry.revision
        && source.record_id === entry.record_id && source.version === entry.version && source.source_hash === entry.source_hash
        && source.quote === entry.text.slice(entry.start,entry.end));
    });
  }

  questionEntities(user, question) {
    const value = searchTextKey(question);
    const matches = this.db.prepare(`SELECT n.* FROM library_entities n WHERE n.user_id=?
      AND length(n.name_key)>1 AND instr(?,tormie_search_fold(n.name_key))>0 AND ${this.entityExistsSQL()}
      ORDER BY length(n.name_key) DESC,n.name_key,n.qualifier_key,n.id LIMIT 24`).all(user,value)
      .filter(entity => containsName(value,foldCardText(entity.name_key)));
    const groups = Map.groupBy(matches,entity => json([entity.type,entity.name_key]));
    return [...groups.values()].flatMap(group => {
      const qualified = group.filter(entity => entity.qualifier_key && containsName(value,foldCardText(entity.qualifier_key)));
      return qualified.length ? qualified : group;
    });
  }

  rawEvidence(user, input, terms, occupied) {
    if (!terms.length) return [];
    const needles = terms.map(foldCardText);
    const clauses = [
      ACTIVE_SOURCE, "r.kind='text'", "coalesce(json_extract(r.meta,'$.text_layer'),'')!='derived_transcript'",
      `NOT EXISTS(SELECT 1 FROM library_entries e WHERE e.user_id=r.user_id AND e.record_id=r.id AND e.version=r.version)`,
      `(${needles.map(() => 'instr(tormie_search_fold(r.text),?)>0').join(' OR ')})`,
    ];
    const args = [...needles];
    if (input.occurred_from) { clauses.push('r.captured_at>=?'); args.push(iso(input.occurred_from)); }
    if (input.occurred_until) { clauses.push('r.captured_at<?'); args.push(iso(input.occurred_until)); }
    if (input.known_before) {
      clauses.push("r.created_at<? AND json_extract(v.snapshot,'$.updated_at')<?");
      args.push(iso(input.known_before),iso(input.known_before));
    }
    if (occupied.length) {
      clauses.push(`r.id NOT IN (${placeholders(occupied)})`);
      args.push(...occupied);
    }
    const rows = this.db.prepare(`SELECT r.id,r.version,r.text,r.captured_at,v.hash FROM records r
      JOIN revisions v ON v.record_id=r.id AND v.user_id=r.user_id AND v.version=r.version
      WHERE r.user_id=? AND ${clauses.join(' AND ')} ORDER BY r.captured_at DESC,r.id DESC LIMIT 5`).all(user,...args);
    return rows.map(row => {
      const folded = foldCardText(row.text);
      const hit = Math.min(...needles.map(term => folded.indexOf(term)).filter(index => index >= 0));
      let start = Math.max(0,sourceOffset(row.text,folded,hit)-80), end = Math.min(row.text.length,start+260);
      if (/^[\uDC00-\uDFFF]$/u.test(row.text.charAt(start))) start--;
      if (/^[\uDC00-\uDFFF]$/u.test(row.text.charAt(end))) end++;
      const quote = row.text.slice(start,end);
      return { evidence_kind:'original_note', captured_at:row.captured_at, source:{
        record_id:row.id, version:row.version, coordinate:'original_text', source_hash:row.hash, quote, span:span(start,end),
      } };
    });
  }

  rawConceptEvidence(user, input, concept, occupied) {
    const clauses = [
      ACTIVE_SOURCE, "r.kind='text'", "coalesce(json_extract(r.meta,'$.text_layer'),'')!='derived_transcript'",
      `NOT EXISTS(SELECT 1 FROM library_entries e WHERE e.user_id=r.user_id AND e.record_id=r.id AND e.version=r.version)`,
      "tormie_search_concept(COALESCE(r.text,''), ?)",
    ];
    const args = [json(concept)];
    if (input.occurred_from) { clauses.push('r.captured_at>=?'); args.push(iso(input.occurred_from)); }
    if (input.occurred_until) { clauses.push('r.captured_at<?'); args.push(iso(input.occurred_until)); }
    if (input.known_before) {
      clauses.push("r.created_at<? AND json_extract(v.snapshot,'$.updated_at')<?");
      args.push(iso(input.known_before),iso(input.known_before));
    }
    if (occupied.length) {
      clauses.push(`r.id NOT IN (${placeholders(occupied)})`);
      args.push(...occupied);
    }
    const rows = this.db.prepare(`SELECT r.id,r.version,r.text,r.captured_at,v.hash FROM records r
      JOIN revisions v ON v.record_id=r.id AND v.user_id=r.user_id AND v.version=r.version
      WHERE r.user_id=? AND ${clauses.join(' AND ')} ORDER BY r.captured_at DESC,r.id DESC LIMIT 5`).all(user,...args);
    return rows.map(row => {
      let start = Math.max(0, conceptEvidenceIndex(row.text, concept) - 80), end = Math.min(row.text.length, start + 260);
      if (/^[\uDC00-\uDFFF]$/u.test(row.text.charAt(start))) start--;
      if (/^[\uDC00-\uDFFF]$/u.test(row.text.charAt(end))) end++;
      const quote = row.text.slice(start,end);
      return { evidence_kind:'original_note', captured_at:row.captured_at, source:{
        record_id:row.id, version:row.version, coordinate:'original_text', source_hash:row.hash, quote, span:span(start,end),
      } };
    });
  }

  queryAlias(user, value) {
    if (this.collections.settings(user).mode === 'off') return { plan: null, directory: [] };
    const directory = this.contacts.identities(user);
    return { plan: aliasQueryPlan(value, directory), directory };
  }
  questionAlias(user, value) {
    const { plan, directory } = this.queryAlias(user, value);
    return { question: plan?.alternate ?? value, directory };
  }
  recall(user, input, { includeOriginals = true } = {}) {
    if (input.timezone !== undefined && !validTimeZone(input.timezone)) fail(400, 'invalid_library_time', 'Use an IANA timezone.');
    if (input.question && !input.occurred_from && !input.occurred_until) {
      const timeClue = parseRelativeTimeQuery(input.question, { timeZone: input.timezone ?? localTimeZone() });
      if (timeClue) input = { ...input, question: timeClue.query, occurred_from: timeClue.gte, occurred_until: timeClue.lt, timezone: timeClue.timeZone };
    }
    const budget = Math.min(4000,Math.max(512,input.byte_budget || 4000));
    const selections = input.entity_ids || [];
    const { question, directory } = this.questionAlias(user, input.question);
    const named = selections.length ? selections.map(id => this.entityRow(user,id)).filter(Boolean) : this.questionEntities(user,question);
    const byName = Map.groupBy(named,entity => json([entity.type,entity.name_key]));
    const ambiguous = selections.length ? [] : [...byName.values()].filter(group => group.length > 1)
      .map(group => ({ type:group[0].type, name:group[0].name, candidates:group.map(entityView) }));
    const gaps = [];
    const coverage = {
      occurred_from:input.occurred_from ?? null, occurred_until:input.occurred_until ?? null, known_before:input.known_before ?? null,
      entries:0, original_notes:0, truncated:false,
    };
    if (ambiguous.length) {
      if (!includeOriginals) return { evidence:[], coverage, ambiguous:[{}],
        known_gaps:['More than one entity matches. Ask the owner to clarify in the Library.'] };
      const { type,name,candidates } = ambiguous[0];
      const result = { evidence:[], coverage, known_gaps:['More than one entity matches. Choose the intended entity before using its evidence.'],
        ambiguous:[{type,name,candidates:candidates.slice(0,3)}] };
      if (bytes(result) > budget) result.ambiguous = [{ type,candidates:candidates.slice(0,3).map(({id}) => ({id})) }];
      return result;
    }
    if (selections.length && !named.length) return { evidence:[], coverage, known_gaps:['The requested entities are unavailable in this workspace.'] };
    const entity_ids = named.map(entity => entity.id);
    const typed = input.entry_types || [];
    const filters = this.filters({ ...input, entity_ids, entry_types:typed });
    const structured = entity_ids.length || typed.length || input.occurred_from || input.occurred_until
      ? this.entryRows(user,filters.clauses,filters.args,21) : [];
    const evidence = structured.slice(0,20).map(row => {
      const {id,type,summary,revision,occurred_at,evidence_kind,fields,entities,source,corrected_at} = this.entryView(row);
      const { date_precision, occurred_on, timezone } = fields;
      return { entry_id:id, entry_type:type, revision, summary, occurred_at, date_precision,
        ...(occurred_on ? { occurred_on, timezone } : {}), ...(corrected_at ? { corrected_at } : {}), evidence_kind, entities, source };
    });
    // A Library grant can exclude unorganized notes. A literal name in an
    // old note also cannot establish a specifically selected entity identity.
    let raw = [];
    if (includeOriginals && !selections.length) {
      // The caller chooses search terms. Never infer titles or intent from punctuation or a vocabulary.
      const requested = input.terms?.length ? input.terms.map(searchTextKey) : null;
      const terms = requested ? [...new Set(requested.flatMap(term => {
          const alias = directory.length ? aliasQueryPlan(term, directory)?.alternate : null;
          return alias ? [term, searchTextKey(alias)] : [term];
        }))]
        : named.length ? [...new Set(named.map(entity => foldCardText(entity.name_key)))] : [searchTextKey(question)];
      raw = this.rawEvidence(user,input,terms,evidence.map(item => item.source.record_id));
      if (!raw.length && !evidence.length && !requested && !named.length && !typed.length) {
        const concept = conceptQuery(question);
        if (concept) raw = this.rawConceptEvidence(user,input,concept,evidence.map(item => item.source.record_id));
      }
    }
    const result = { evidence:[], coverage, known_gaps:gaps };
    if (!evidence.length) gaps.push('No organized evidence matched. Coverage is limited to this workspace.');
    if (input.known_before) gaps.push('Later original versions and later corrections are omitted.');
    for (const item of [...evidence,...raw]) {
      result.evidence.push(item);
      const counter = item.entry_id ? 'entries' : 'original_notes';
      coverage[counter]++;
      if (bytes(result) > budget) { result.evidence.pop(); coverage[counter]--; coverage.truncated = true; }
    }
    if (structured.length > 20 || raw.length === 5) coverage.truncated = true;
    return result;
  }

  proposalRow(user, id) {
    const row = this.db.prepare('SELECT * FROM library_changes WHERE user_id=? AND id=?').get(user,id);
    if (!row) fail(404,'not_found','Library proposal not found.');
    return row;
  }

  reviewItems(user, recordID, version) {
    const job = this.db.prepare('SELECT review FROM library_jobs WHERE user_id=? AND record_id=? AND version=?').get(user,recordID,version);
    return job ? parse(job.review) : [];
  }

  relinkSlot(entry, destination) {
    const type = this.types.find(type => type.key === entry.type);
    const links = this.db.prepare(`SELECT l.role,n.id,n.type FROM library_links l JOIN library_entities n
      ON n.user_id=l.user_id AND n.id=l.entity_id WHERE l.user_id=? AND l.entry_id=?`).all(entry.user_id,entry.id);
    const role = destination.type === type?.primary ? 'primary' : 'participant';
    const matching = links.filter(link => link.role === role && link.type === destination.type);
    const missing = this.reviewItems(entry.user_id,entry.record_id,entry.version)
      .filter(item => item.entry_id === entry.id && item.role === role && item.type === destination.type);
    if (matching.length + missing.length !== 1) fail(409,'invalid_relink','Choose a destination that identifies one entity on this entry.');
    return { role, previous:matching[0]?.id };
  }

  proposalStatus(row) {
    if (row.status === 'applied') return row.status;
    if (row.expires_at <= this.clock().toISOString()) return 'expired';
    const record = this.db.prepare('SELECT version FROM records WHERE user_id=? AND id=? AND deleted_at IS NULL').get(row.user_id,row.record_id);
    if (!record || record.version !== row.source_version || this.isExcluded(row.user_id,row.record_id)) return 'stale';
    if (row.operation !== 'exclude_source' && this.entryRow(row.user_id,row.target_id)?.revision !== row.expected_revision) return 'stale';
    if (row.operation === 'relink' && !this.entityRow(row.user_id,row.entity_id)) return 'stale';
    return row.status;
  }

  change(user, id, { ownerView = true } = {}) {
    const row = this.proposalRow(user,id);
    const { operation,target_id,expected_revision,expires_at } = row;
    const live = this.db.prepare('SELECT 1 FROM records WHERE user_id=? AND id=? AND deleted_at IS NULL').get(user,row.record_id);
    if (!live || (!ownerView && this.isExcluded(user,row.record_id))) fail(404,'not_found','Library proposal not found.');
    const result = { id, status:this.proposalStatus(row), operation, target_id, expected_revision, expires_at };
    if (row.entity_id) {
      result.entity_id = row.entity_id;
      const entity = this.entityRow(user,row.entity_id);
      if (entity) result.entity = entityView(entity);
    }
    if (row.summary !== null) result.summary = row.summary;
    if (operation === 'exclude_source') result.record = { id:row.record_id,version:row.source_version };
    else {
      const entry = this.entryRow(user,target_id);
      if (entry) result.entry = this.entryView(entry);
    }
    return result;
  }

  propose(user, input, key, requester = null, { ownerView = true } = {}) {
    const receipt = this.store.receipt(user,'library:propose',key,{ ...input, requester },() => {
      const { operation,target_id,expected_revision,entity_id,summary } = input;
      let recordID, version;
      if (operation === 'exclude_source') {
        if (entity_id || summary) fail(400,'invalid_library_input','Provide only the original and its current version.');
        const record = this.currentRecord(user,target_id);
        if (record.version !== expected_revision || this.isExcluded(user,record.id)) fail(409,'version_conflict','Refresh the original and review its current version.');
        recordID = record.id;
        version = record.version;
      } else {
        const entry = this.entryRow(user,target_id);
        if (!entry) fail(404,'not_found','Library entry not found.');
        if (entry.revision !== expected_revision) fail(409,'version_conflict','Refresh the Library entry and review its current revision.');
        recordID = entry.record_id;
        version = entry.version;
        if (operation === 'relink') {
          if (!entity_id || summary) fail(400,'invalid_library_input','Choose one destination entity.');
          const entity = this.entityRow(user,entity_id);
          if (!entity) fail(404,'not_found','Library entity not found.');
          this.relinkSlot(entry,entity);
        } else if (operation !== 'correct' || !summary || entity_id) {
          fail(400,'invalid_library_input','Provide a corrected summary.');
        }
      }
      const id = randomUUID();
      this.db.prepare("INSERT INTO library_changes VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?)").run(
        id,user,operation,target_id,expected_revision,entity_id ?? null,summary ?? null,requester,recordID,version,iso(this.clock().getTime()+REVIEW_MS));
      return { id };
    });
    return this.change(user,receipt.id,{ ownerView });
  }

  confirm(user, id, key, verifyRequester = () => false) {
    this.store.receipt(user,'library:confirm:' + id,key,{ id },() => {
      const row = this.proposalRow(user,id);
      const status = this.proposalStatus(row);
      if (status === 'applied') return { id };
      if (status === 'expired') fail(410,'library_proposal_expired','This proposal expired. Ask for a new proposal.');
      if (status !== 'pending') fail(409,'version_conflict','The proposal target changed. Review the current version and try again.');
      if (row.requester && !verifyRequester(row.requester)) fail(403,'scope_denied','The requesting connection is no longer authorized. Create a new proposal.');
      const record = this.currentRecord(user,row.record_id);
      if (row.operation === 'exclude_source') {
        this.store.proactive?.cancelVoice(user,row.record_id);
        if(this.store.proactive)this.db.prepare('DELETE FROM proactive_notes WHERE user_id=? AND record_id=?').run(user,row.record_id);
        this.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(user,row.record_id,this.clock().toISOString());
        this.db.prepare(`UPDATE library_jobs SET status='not_requested',lease=NULL,lease_until=NULL
          WHERE user_id=? AND record_id=? AND status IN ('queued','processing')`).run(user,row.record_id);
      } else {
        const entry = this.entryRow(user,row.target_id);
        if (row.operation === 'correct') {
          this.db.prepare('UPDATE library_entries SET summary=?,revision=revision+1,corrected_at=? WHERE user_id=? AND id=?')
            .run(row.summary,this.clock().toISOString(),user,row.target_id);
        } else {
          this.applyRelink(entry,this.entityRow(user,row.entity_id));
        }
      }
      this.db.prepare("UPDATE library_changes SET status='applied' WHERE user_id=? AND id=?").run(user,id);
      this.store.event(user,'record',record.id,this.decorate(user,record));
      this.db.prepare('INSERT INTO library_applied_changes VALUES(?,?,?)').run(id,user,json(this.change(user,id)));
      return { id };
    });
    // The owner can retry an uncertain confirmation after a later correction.
    // A live target is still required to return the original applied receipt.
    const current = this.change(user,id);
    const applied = this.db.prepare('SELECT result FROM library_applied_changes WHERE user_id=? AND id=?').get(user,id);
    return applied ? parse(applied.result) : current;
  }

  applyRelink(entry, destination) {
    const { role,previous } = this.relinkSlot(entry,destination);
    const { user_id:user,id,record_id:recordID,version } = entry;
    if (previous && previous !== destination.id) this.db.prepare('DELETE FROM library_links WHERE user_id=? AND entry_id=? AND role=? AND entity_id=?').run(user,id,role,previous);
    this.db.prepare('INSERT OR IGNORE INTO library_links VALUES(?,?,?,?)').run(user,id,destination.id,role);
    const fields = parse(entry.fields);
    if (role === 'primary') {
      if (Object.hasOwn(fields,'subject')) fields.subject = destination.name;
      if (Object.hasOwn(fields,'title')) fields.title = destination.name;
    }
    this.db.prepare('UPDATE library_entries SET fields=?,revision=revision+1,corrected_at=? WHERE user_id=? AND id=?')
      .run(json(fields),this.clock().toISOString(),user,id);
    const review = this.reviewItems(user,recordID,version).filter(item => !(item.entry_id === id && item.role === role && item.type === destination.type));
    this.db.prepare('UPDATE library_jobs SET status=?,review=? WHERE user_id=? AND record_id=? AND version=?')
      .run(review.length ? 'needs_review' : 'ready',json(review),user,recordID,version);
  }
}
