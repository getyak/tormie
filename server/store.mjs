import {privateAnswerView} from './answer-view.mjs';
import { capturePlaceContext, replaceCapturePlace } from '../apps/web/note-location.mjs';
import { installNoteIndex, noteFeedAliasPlan, noteFeedConceptFilter, noteFeedTextFilter } from './note-index.mjs';
import { conceptQuery } from '../apps/web/retrieval-concepts.mjs';
import { parseRelativeTimeQuery, validTimeZone, localTimeZone } from '../apps/web/retrieval-time.mjs';
import { installPlaces, recordPlaceFilter } from './record-places.mjs';
import { extractAttachmentText } from './attachment-text.mjs';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate as yieldToRequests } from 'node:timers/promises';
import { noteFilterTerms } from '../apps/web/note-filter-terms.mjs';
import { supportsSpellingTolerance } from './card-search.mjs';
import { mediaCondition, mediaQueryKind, mixedMediaQuery } from './media-query.mjs';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, chmodSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { reactionEmoji } from './message-reactions.mjs';
import { normalizeTag, extractTags, mergeTags } from './tags.mjs';
import {RecordTrash} from './record-trash.mjs';
import {SessionDevices} from './session-devices.mjs';
import {projectCitationSources} from './citation-sources.mjs';
import {recordTextLayer} from './record-text.mjs';
import { derivedRecordBody } from '../apps/web/record-text-layer.mjs';
import {completedNoteEdit} from './note-edit-proposal.mjs';
import {admittedRunContextRevision} from './conversation-context-schema.mjs';

export const sha = value => createHash('sha256').update(value).digest('hex');
export const MAX_ASSISTANT_BYTES=1024*1024;
const SYNC_PAGE_BYTES = 2 * 1024 * 1024;

export class Fault extends Error {
  constructor(status, code, message, retryable = false) { super(message); Object.assign(this, { status, code, retryable }); }
}
export const fail = (status, code, message, retryable = false) => { throw new Fault(status, code, message, retryable); };
export function expectedRecordUpdate(input) {
  if (!Object.hasOwn(input, 'expected_updated_at')) return undefined;
  const stamp = input.expected_updated_at;
  if (typeof stamp !== 'string' || stamp.length > 64 || !Number.isFinite(Date.parse(stamp))) {
    fail(400, 'invalid_updated_at', 'Choose a saved record timestamp.');
  }
  return stamp;
}
const json = value => JSON.stringify(value);
const orderedJSON = value => Array.isArray(value) ? value.map(orderedJSON)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, orderedJSON(value[key])])) : value;
const parsed = value => JSON.parse(value);
const now = () => new Date().toISOString();
const contentSnapshot = record => { const { voice_processing, ...content } = record; return content; };
const hasDerivedBody = record => derivedRecordBody(record);
function matchesSourceRange(text, quote, range) {
  if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isSafeInteger)) return false;
  const [start, end] = range;
  if (start < 0 || end > text.length || !quote || end - start !== [...quote].length) return false;
  let points = 0, offset = 0;
  for (const char of text) {
    if (points === start) break;
    points++;
    offset += char.length;
  }
  return points === start && text.startsWith(quote, offset);
}
const SESSION_DAYS = 400;
const DAY_MS = 86400000;
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export const validateID = value => { if (!uuid(value)) fail(400, 'invalid_id', 'A UUID is required.'); return value; };
export const emailAddress = value => {
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) fail(400, 'invalid_email', 'Enter a valid email address.');
  return value.trim().toLowerCase();
};
export function passwordHash(value, salt = randomBytes(16).toString('hex')) {
  if (typeof value !== 'string' || value.length < 6 || value.length > 1024) fail(400, 'invalid_password', 'Use a password between 6 and 1024 characters.');
  return { salt, hash: scryptSync(value, salt, 64).toString('hex') };
}

export class Store {
  constructor(directory,options={}) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.directory = directory;
    this.db = new DatabaseSync(join(directory, 'tormie.sqlite'));
    const tagIndexExisted = !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='record_tags'").get();
    chmodSync(join(directory, 'tormie.sqlite'), 0o600);
    // Rebuild only legacy tables whose expiry column was declared NOT NULL.
    // Disable FK enforcement during the swap so dependent tables keep their rows.
    for (const table of ['sessions', 'token_activity']) {
      const columns = this.db.prepare(`PRAGMA table_info(${table})`).all();
      if (!columns.some(column => column.name === 'expires_at' && column.notnull)) continue;
      const definition = this.db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table).sql;
      const objects = this.db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name=? AND type IN ('index','trigger') AND sql IS NOT NULL").all(table);
      const replacement = definition.replace(/expires_at\s+TEXT\s+NOT\s+NULL/i, 'expires_at TEXT').replace(new RegExp(`^(CREATE TABLE(?: IF NOT EXISTS)?\\s+)["\\x60\\[]?${table}["\\x60\\]]?`, 'i'), '$1' + table + '_expiry_new');
      const names = columns.map(column => '"' + column.name.replaceAll('"', '""') + '"').join(',');
      this.db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
      try {
        this.db.exec(`${replacement}; INSERT INTO ${table}_expiry_new (${names}) SELECT ${names} FROM ${table}; DROP TABLE ${table}; ALTER TABLE ${table}_expiry_new RENAME TO ${table};`);
        for (const object of objects) this.db.exec(object.sql);
        this.db.exec('COMMIT');
      } catch (error) { this.db.exec('ROLLBACK'); throw error; }
      finally { this.db.exec('PRAGMA foreign_keys=ON'); }
    }
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,password_hash TEXT,salt TEXT,email_verified INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS account_avatars(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,revision INTEGER NOT NULL,photo TEXT NOT NULL,tone TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS identities(provider TEXT,subject TEXT,realm TEXT DEFAULT '',user_id TEXT NOT NULL REFERENCES users(id),email TEXT,PRIMARY KEY(provider,subject,realm));
      CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,scopes TEXT NOT NULL,expires_at TEXT,name TEXT,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS token_activity(
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        id TEXT NOT NULL,created_at TEXT NOT NULL,last_used_at TEXT,
        revoked_at TEXT,name TEXT,scopes TEXT,expires_at TEXT,
        PRIMARY KEY(user_id,id,created_at)
      );
      CREATE TRIGGER IF NOT EXISTS token_revoked AFTER DELETE ON sessions WHEN OLD.kind='api'
      BEGIN
        INSERT INTO token_activity(user_id,id,created_at,revoked_at,name,scopes,expires_at)
        VALUES(OLD.user_id,substr(OLD.hash,1,24),OLD.created_at,strftime('%Y-%m-%dT%H:%M:%fZ','now'),OLD.name,OLD.scopes,OLD.expires_at)
        ON CONFLICT(user_id,id,created_at) DO UPDATE SET revoked_at=excluded.revoked_at,
          name=excluded.name,scopes=excluded.scopes,expires_at=excluded.expires_at;
      END;
      CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),text TEXT NOT NULL,kind TEXT NOT NULL,captured_at TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,version INTEGER NOT NULL,tags TEXT NOT NULL,assets TEXT NOT NULL,meta TEXT NOT NULL,deleted_at TEXT);
      CREATE INDEX IF NOT EXISTS record_owner_time ON records(user_id,captured_at DESC,id DESC);
      CREATE TABLE IF NOT EXISTS record_sources(user_id TEXT,source TEXT,source_id TEXT,record_id TEXT NOT NULL REFERENCES records(id),PRIMARY KEY(user_id,source,source_id));
      CREATE TABLE IF NOT EXISTS revisions(record_id TEXT NOT NULL,user_id TEXT NOT NULL,version INTEGER NOT NULL,snapshot TEXT NOT NULL,hash TEXT NOT NULL,PRIMARY KEY(record_id,version));
      CREATE TABLE IF NOT EXISTS record_bundle_imports(record_id TEXT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,user_id TEXT NOT NULL,source_realm TEXT NOT NULL,source_user_id TEXT NOT NULL,source_record_id TEXT NOT NULL,source_version INTEGER NOT NULL,source_hash TEXT NOT NULL,target_version INTEGER NOT NULL,target_seq INTEGER NOT NULL,media_complete INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,sha256 TEXT NOT NULL,filename TEXT NOT NULL,mime_type TEXT NOT NULL,size_bytes INTEGER NOT NULL,path TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(user_id,sha256,filename));
      CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,title TEXT NOT NULL,updated_at TEXT NOT NULL,is_primary INTEGER NOT NULL DEFAULT 0);
      CREATE UNIQUE INDEX IF NOT EXISTS primary_conversation ON conversations(user_id) WHERE is_primary=1;
      CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,conversation_id TEXT NOT NULL REFERENCES conversations(id),role TEXT NOT NULL,text TEXT NOT NULL,sources TEXT NOT NULL,created_at TEXT NOT NULL,status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS message_voice_calls(
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        model TEXT NOT NULL,seconds INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS message_agent_authors(message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,user_id TEXT NOT NULL,agent_id TEXT NOT NULL,name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS message_replies(message_id TEXT PRIMARY KEY REFERENCES messages(id),user_id TEXT NOT NULL, target_id TEXT NOT NULL REFERENCES messages(id), evidence TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS message_reactions(message_id TEXT NOT NULL REFERENCES messages(id),user_id TEXT NOT NULL,actor TEXT NOT NULL,emoji TEXT,updated_at TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(message_id,actor));
      CREATE INDEX IF NOT EXISTS message_owner_time ON messages(user_id,conversation_id,created_at DESC,id DESC);
      CREATE TABLE IF NOT EXISTS changes(seq INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT NOT NULL,entity TEXT NOT NULL,id TEXT NOT NULL,operation TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS changes_owner ON changes(user_id,seq);
      CREATE INDEX IF NOT EXISTS changes_notes_revision ON changes(user_id,seq) WHERE entity='record';
      CREATE INDEX IF NOT EXISTS changes_record_sequence ON changes(user_id,entity,id,seq);
      CREATE TABLE IF NOT EXISTS receipts(user_id TEXT,route TEXT,key TEXT,payload_hash TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(user_id,route,key));
      CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,conversation_id TEXT,kind TEXT NOT NULL,input TEXT NOT NULL,status TEXT NOT NULL,attempt INTEGER NOT NULL DEFAULT 0,lease TEXT,error TEXT,message_id TEXT,partial_text TEXT DEFAULT '',metrics TEXT NOT NULL DEFAULT '{}',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS pending_runs ON runs(status,created_at);
      CREATE TABLE IF NOT EXISTS summaries(conversation_id TEXT PRIMARY KEY,user_id TEXT NOT NULL,body TEXT NOT NULL,message_ids TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runs_message_owner ON runs(user_id,message_id);
      CREATE TABLE IF NOT EXISTS oauth_flows(hash TEXT PRIMARY KEY,data TEXT NOT NULL,expires_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS exchange_codes(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS email_tokens(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS record_tags(record_id TEXT NOT NULL REFERENCES records(id),user_id TEXT NOT NULL REFERENCES users(id),tag TEXT NOT NULL,PRIMARY KEY(record_id,tag));
      CREATE INDEX IF NOT EXISTS tag_owner_path ON record_tags(user_id,tag,record_id);
      CREATE TABLE IF NOT EXISTS record_tag_indexed(record_id TEXT PRIMARY KEY REFERENCES records(id),user_id TEXT NOT NULL REFERENCES users(id),version INTEGER NOT NULL,index_version INTEGER NOT NULL);`);
    // Only the device approval flow can attest to a grant's origin. Legacy
    // names and scopes can also belong to manually created API credentials.
    this.db.exec('CREATE TABLE IF NOT EXISTS cli_device_grants(hash TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE)');
    // The index is rebuildable; original records, revisions and source hashes
    // remain untouched. A marker commits only after a complete backfill.
    this.transaction(() => {
      if (!tagIndexExisted) this.db.exec('DELETE FROM record_tag_indexed');
      for (const row of this.db.prepare('SELECT r.id,r.user_id,r.text,r.tags,r.meta,r.version FROM records r LEFT JOIN record_tag_indexed i ON i.record_id=r.id AND i.user_id=r.user_id WHERE r.deleted_at IS NULL AND (i.record_id IS NULL OR i.version!=r.version OR i.index_version!=2)').all()) {
        const record = { ...row, tags: parsed(row.tags), meta: parsed(row.meta) };
        this.indexTags(record);
      }
    });
    installPlaces(this);
    installNoteIndex(this);
    this.sessionDevices=new SessionDevices(this.db);
    this.recordTrash=new RecordTrash(this,options);
  }
  close() { this.words?.close(); this.db.close(); }
  transaction(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      // SQLite can roll back a transaction itself after a storage failure.
      try { if (this.db.isTransaction !== false) this.db.exec('ROLLBACK'); }
      catch { /* Keep the original database failure for the caller. */ }
      throw error;
    }
  }
  event(user, entity, id, data, operation = 'upsert') {
    if(entity==='record')this.words?.changed(user);
    if(entity==='run'){
      this.runEvents?.changed(id);
      // Step text belongs to the reauthorized run projection. Do not copy
      // it into historical sync rows at every tool transition.
      if(data?.commentary){data={...data};delete data.commentary;}
    }
    return Number(this.db.prepare('INSERT INTO changes(user_id,entity,id,operation,data,created_at) VALUES(?,?,?,?,?,?)').run(user, entity, id, operation, json(data), now()).lastInsertRowid); }
  recordChangeSequence(user,id){return this.db.prepare("SELECT max(seq) seq FROM changes WHERE user_id=? AND entity='record' AND id=?").get(user,id).seq||0;}
  lookupReceipt(user, route, key, payload) {
    if (typeof key !== 'string' || !key || key.length > 200) fail(400, 'idempotency_required', 'A bounded Idempotency-Key is required.');
    const prior = this.db.prepare('SELECT * FROM receipts WHERE user_id=? AND route=? AND key=?').get(user, route, key);
    if (!prior) return undefined;
    const serialized = json(payload);
    if (prior.payload_hash !== sha(json(orderedJSON(JSON.parse(serialized)))) && prior.payload_hash !== sha(serialized)) fail(409, 'idempotency_mismatch', 'Idempotency key was used for different content.');
    return this.receiptResult(user,route,parsed(prior.result));
  }
  receiptHash(payload){return sha(json(orderedJSON(payload)));}
  receiptResult(user,route,value){
    if(value?.record_expired)fail(410,'record_expired','This original has passed its recovery period.');
    if(route==='records:create'||/^records:(?:edit|transcript):/.test(route)){
      const row=value?.id?this.db.prepare('SELECT deleted_at FROM records WHERE id=? AND user_id=?').get(value.id,user):null;
      if(row?.deleted_at)fail(409,'record_in_trash','This original is in Trash. Restore it before continuing.');
    }
    return value;
  }
  receipt(user, route, key, payload, work) {
    if (typeof key !== 'string' || !key || key.length > 200) fail(400, 'idempotency_required', 'A bounded Idempotency-Key is required.');
    const serialized = json(payload);
    const hash = sha(json(orderedJSON(JSON.parse(serialized))));
    const legacyHash = sha(serialized);
    return this.transaction(() => {
      const prior = this.db.prepare('SELECT * FROM receipts WHERE user_id=? AND route=? AND key=?').get(user, route, key);
      if (prior) { if (prior.payload_hash !== hash && prior.payload_hash !== legacyHash) fail(409, 'idempotency_mismatch', 'Idempotency key was used for different content.'); return this.receiptResult(user,route,parsed(prior.result)); }
      const result = work();
      this.db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?)').run(user, route, key, hash, json(result));
      return result;
    });
  }
  requireObservedSource(user, id, stamp, requireUnrestored, errorCode) {
    // Called only for a new delivery, inside its receipt transaction.
    if (stamp ? this.db.prepare('SELECT updated_at FROM records WHERE user_id=? AND id=? AND deleted_at IS NULL').get(user, id)?.updated_at !== stamp
      : requireUnrestored && this.db.prepare('SELECT 1 FROM record_trash WHERE user_id=? AND record_id=? AND restored_at IS NOT NULL').get(user, id)) {
      fail(409, errorCode, 'This original changed. Review it before continuing.');
    }
  }
  captureFeedbackReceipt(user, recordID, agentID, version, key, payload, create) {
    const deliveryRoute = 'feedback:' + recordID;
    const eventRoute = 'feedback:note.created:' + recordID + ':' + agentID;
    const eventKey = 'note.created';
    const eventPayload = { ...payload, agent_id: agentID, expected_version: version };
    // A device's freshness check belongs to its delivery, not to the
    // account-wide note.created event shared with existing clients.
    delete eventPayload.expected_updated_at;
    return this.transaction(() => {
      let delivered;
      try {
        delivered = this.lookupReceipt(user, deliveryRoute, key, payload);
      } catch (error) {
        if (!(error instanceof Fault) || error.code !== 'idempotency_mismatch' || !Object.hasOwn(payload, 'expected_version')) throw error;
        const {expected_version, ...legacyPayload} = payload;
        delivered = this.lookupReceipt(user, deliveryRoute, key, legacyPayload);
      }
      const event = this.lookupReceipt(user, eventRoute, eventKey, eventPayload);
      if (event && delivered && event.id !== delivered.id)
        fail(409, 'idempotency_mismatch', 'This delivery already confirmed a different feedback request.');
      if (delivered && !event) {
        const source = this.db.prepare("SELECT json_extract(input,'$.sources[0].version') AS version FROM runs WHERE user_id=? AND id=? AND kind='feedback'").get(user, delivered.id);
        if (source?.version !== version) fail(409, 'version_conflict', 'This delivery already used a different original version.');
      }
      const run = event ?? delivered ?? create();
      const insert = this.db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?)');
      if (!event) insert.run(user, eventRoute, eventKey, this.receiptHash(eventPayload), json(run));
      if (!delivered) insert.run(user, deliveryRoute, key, this.receiptHash(payload), json(run));
      return run;
    });
  }
  createUser(email, password, verified = false) {
    email = emailAddress(email); const { salt, hash } = passwordHash(password); const id = randomUUID();
    try { this.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?)').run(id, email, hash, salt, verified ? 1 : 0, now()); }
    catch (error) { if (String(error).includes('UNIQUE')) fail(409, 'email_exists', 'This email already has an account. Sign in to link a provider.'); throw error; }
    return this.publicUser(id);
  }
  publicUser(id) {
    const row = this.db.prepare('SELECT id,email,email_verified,password_hash FROM users WHERE id=?').get(id);
    if (!row) fail(401, 'unauthorized', 'Sign in to continue.');
    const providers = this.db.prepare('SELECT provider FROM identities WHERE user_id=?').all(id).map(x => x.provider);
    if (row.password_hash) providers.unshift('email');
    return { id: row.id, email: row.email, email_verified: !!row.email_verified, providers: [...new Set(providers)] };
  }
  login(email, password) {
    email = emailAddress(email);
    const row = this.db.prepare('SELECT * FROM users WHERE email=?').get(email);
    // A dummy derivation makes unknown-email timing less distinguishable.
    const result = passwordHash(password, row?.salt || '00000000000000000000000000000000');
    if (!row?.password_hash || !timingSafeEqual(Buffer.from(result.hash, 'hex'), Buffer.from(row.password_hash, 'hex'))) fail(401, 'invalid_credentials', 'Email or password is incorrect.');
    return this.publicUser(row.id);
  }
  setPassword(user, password) { const { salt, hash } = passwordHash(password); this.db.prepare('UPDATE users SET password_hash=?,salt=? WHERE id=?').run(hash, salt, user); return this.publicUser(user); }
  resolveIdentity(identity, linkUser = null) {
    const { provider, subject, email, email_verified } = identity;
    if (!['google', 'apple'].includes(provider) || typeof subject !== 'string' || !subject || !email_verified) fail(401, 'unverified_identity', 'Provider identity must be verified.');
    const realm = identity.realm || provider;
    return this.transaction(() => {
      const normalized = emailAddress(typeof email === 'string' ? email.trim() : email);
      const previous = this.db.prepare('SELECT user_id,email FROM identities WHERE provider=? AND subject=? AND realm=?').get(provider, subject, realm);
      if (previous) {
        if (linkUser && previous.user_id !== linkUser) fail(409, 'identity_in_use', 'This provider is linked to another account.');
        const user = this.publicUser(previous.user_id);
        if (emailAddress(user.email) !== normalized || !previous.email || emailAddress(previous.email.trim()) !== normalized) fail(409, 'identity_email_mismatch', 'Different email addresses require separate accounts. Sign in with this provider separately.');
        return user;
      }
      let user;
      if (linkUser) {
        user = this.publicUser(linkUser);
        if (emailAddress(user.email) !== normalized) fail(409, 'identity_email_mismatch', 'Different email addresses require separate accounts. Sign in with this provider separately.');
      }
      else {
        const existing = this.db.prepare('SELECT * FROM users WHERE email=?').get(normalized);
        if (existing) fail(409, 'explicit_link_required', 'Sign in to your existing account, then explicitly link this provider. An email match does not merge accounts.');
        const id = randomUUID(); this.db.prepare('INSERT INTO users(id,email,email_verified,created_at) VALUES(?,?,1,?)').run(id, normalized, now()); user = this.publicUser(id);
        this.initializeAccount?.(id);
      }
      this.db.prepare('INSERT INTO identities VALUES(?,?,?,?,?)').run(provider, subject, realm, user.id, normalized);
      return this.publicUser(user.id);
    });
  }
  issueSession(user, { kind = 'session', scopes = ['*'], days = kind === 'api' ? 30 : SESSION_DAYS, name = '', device = {}, previousHash, apiTokenHash } = {}) {
    if (apiTokenHash !== undefined && (kind !== 'api' || typeof apiTokenHash !== 'string' || apiTokenHash.length !== 64 || !/^[0-9a-f]+$/.test(apiTokenHash))) {
      throw new TypeError('A precommitted hash belongs only to an API token.');
    }
    if (days === null && kind !== 'api') throw new TypeError('Sessions must expire.');
    const token = apiTokenHash === undefined ? (kind === 'api' ? 'tmk_' : 'tms_') + randomBytes(32).toString('base64url') : null;
    const hash = apiTokenHash ?? sha(token);
    const expires_at = days === null ? null : new Date(Date.now() + days * 86400000).toISOString();
    const createdAt=now();
    this.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?,?,?)').run(hash, user, kind, json(scopes), expires_at, name, createdAt);
    if(kind==='session' && !(previousHash && this.sessionDevices.rotate(previousHash,hash,user)))this.sessionDevices.create(hash,user,createdAt,device);
    return { ...(token ? {token} : {}), ...(kind==='api'?{created_at:createdAt}:{}), expires_at, never_expires: expires_at === null, id: hash.slice(0, 24), scopes };
  }
  developerGrants(user) {
    // Revoked entries are informational only. Keep them out of the live token
    // list used by clients to reconcile revocation or an interrupted issuance.
    const decode = row => ({ ...row, scopes: JSON.parse(row.scopes), never_expires: row.expires_at === null });
    const tokens = this.db.prepare(`SELECT substr(s.hash,1,24) AS id,s.name,s.scopes,s.expires_at,s.created_at,a.last_used_at
      FROM sessions s LEFT JOIN token_activity a ON a.user_id=s.user_id AND a.id=substr(s.hash,1,24) AND a.created_at=s.created_at
      WHERE s.user_id=? AND s.kind='api' ORDER BY s.created_at DESC`).all(user).map(decode);
    const revoked = this.db.prepare(`SELECT id,name,scopes,expires_at,created_at,last_used_at,revoked_at
      FROM token_activity WHERE user_id=? AND revoked_at IS NOT NULL ORDER BY revoked_at DESC`).all(user).map(decode);
    return { tokens, revoked };
  }
  authenticate(token) {
    if (typeof token !== 'string' || !/^tm[sk]_/.test(token)) fail(401, 'unauthorized', 'Sign in to continue.');
    const row = this.db.prepare('SELECT * FROM sessions WHERE hash=? AND (expires_at IS NULL OR expires_at>?)').get(sha(token), now());
    if (!row) fail(401, 'session_expired', 'Your session has expired. Sign in again.');
    if (row.kind === 'api') {
      // Only one timestamp per grant. A busy terminal should not force a
      // synchronous disk write for every request or poll.
      const key = [row.user_id, row.hash.slice(0,24), row.created_at];
      const last = this.db.prepare('SELECT last_used_at FROM token_activity WHERE user_id=? AND id=? AND created_at=?').get(...key);
      if (!last || Date.now() - Date.parse(last.last_used_at) >= 60_000) {
        this.db.prepare(`INSERT INTO token_activity(user_id,id,created_at,last_used_at) VALUES(?,?,?,?)
          ON CONFLICT(user_id,id,created_at) DO UPDATE SET last_used_at=excluded.last_used_at WHERE revoked_at IS NULL`).run(...key,now());
      }
    }
    return { ...row, scopes: parsed(row.scopes), user: this.publicUser(row.user_id) };
  }
  renewSession(session) {
    // Keep a stable credential: simultaneous tabs and lost acknowledgements must
    // not revoke each other's session. API tokens always retain fixed expiry.
    const current = Date.now();
    if (session.kind !== 'session' || Date.parse(session.expires_at) >= current + (SESSION_DAYS - 1) * DAY_MS) return false;
    const expires = new Date(current + SESSION_DAYS * DAY_MS).toISOString();
    const renewed = this.db.prepare("UPDATE sessions SET expires_at=? WHERE hash=? AND kind='session' AND expires_at>? RETURNING expires_at").get(expires, session.hash, new Date(current).toISOString());
    if (!renewed) fail(401, 'session_expired', 'Your session has expired. Sign in again.');
    session.expires_at = renewed.expires_at;
    return true;
  }
  revoke(token) { this.sessionDevices.end(sha(token));this.db.prepare('DELETE FROM sessions WHERE hash=?').run(sha(token)); }
  record(row) {
    if (!row) return null;
    const record = { ...row, tags: parsed(row.tags), assets: parsed(row.assets), meta: parsed(row.meta) };
    const processing = this.voiceJobs?.latest(row.user_id, row.id);
    if (processing) record.voice_processing = processing;
    return record;
  }
  indexTags(record) {
    this.db.prepare('DELETE FROM record_tags WHERE record_id=? AND user_id=?').run(record.id, record.user_id);
    const values = record.meta.source === 'flomo' ? record.tags : mergeTags(record.tags, extractTags(record.text, record.tags));
    const insert = this.db.prepare('INSERT OR IGNORE INTO record_tags VALUES(?,?,?)');
    for (const value of values) { const tag = normalizeTag(value); if (tag) insert.run(record.id, record.user_id, tag); }
    this.db.prepare('INSERT INTO record_tag_indexed VALUES(?,?,?,2) ON CONFLICT(record_id) DO UPDATE SET user_id=excluded.user_id,version=excluded.version,index_version=2').run(record.id, record.user_id, record.version);
  }
  listTags(user) {
    // Citation paths are internal provenance, never personal tag navigation.
    const rows = this.db.prepare("SELECT t.record_id,t.tag,r.captured_at FROM record_tags t JOIN records r ON r.id=t.record_id AND r.user_id=t.user_id WHERE t.user_id=? AND r.deleted_at IS NULL AND t.tag<>'#tormie-source' AND t.tag NOT LIKE '#tormie-source/%'").all(user);
    const nodes = new Map();
    for (const { record_id, tag, captured_at } of rows) {
      const parts = tag.slice(1).split('/');
      for (let i = 1; i <= parts.length; i++) {
        const path = '#' + parts.slice(0, i).join('/');
        let node = nodes.get(path);
        if (!node) { node = { path, name: parts[i - 1], parent: i > 1 ? '#' + parts.slice(0, i - 1).join('/') : null, records: new Set(), direct: new Set(), lastUsed: null }; nodes.set(path, node); }
        node.records.add(record_id);
        if (i === parts.length) {
          node.direct.add(record_id);
          if (node.lastUsed === null || captured_at > node.lastUsed) node.lastUsed = captured_at;
        }
      }
    }
    const tags = [...nodes.values()].sort((a, b) => a.path.localeCompare(b.path)).map(node => ({ path: node.path, name: node.name, parent: node.parent, count: node.records.size, direct_count: node.direct.size, implicit: node.direct.size === 0, last_used_at: node.lastUsed }));
    return { tags, total: tags.length, server_time: now() };
  }
  validateRecord(input) {
    const text = input.text ?? '';
    if (typeof text !== 'string' || Buffer.byteLength(text) > 1024 * 1024) fail(413, 'record_too_large', 'Record text must be at most 1 MiB.');
    if (!text.trim() && !input.assets?.length) fail(400, 'empty_record', 'Add original text or a file.');
    const kind = input.kind || 'text'; if (!['text', 'audio', 'image', 'video', 'file'].includes(kind)) fail(400, 'invalid_kind', 'Unknown record kind.');
    if (input.tags && (!Array.isArray(input.tags) || input.tags.length > 200 || input.tags.some(x => typeof x !== 'string' || x.length > 200))) fail(400, 'invalid_tags', 'Tags must be a bounded list of strings.');
    const meta = input.meta || {};
    if (!meta || typeof meta !== 'object' || Array.isArray(meta) || Buffer.byteLength(json(meta)) > 1024 * 1024) fail(400, 'invalid_meta', 'Record metadata is invalid or too large.');
    const captured_at = input.captured_at || now(); if (!Number.isFinite(Date.parse(captured_at))) fail(400, 'invalid_time', 'Use a valid ISO capture timestamp.');
    if (!Array.isArray(input.assets || []) || (input.assets || []).length > 100) fail(400, 'invalid_assets', 'Assets must be a bounded list.');
    return { text, kind, captured_at: new Date(captured_at).toISOString(), tags: input.tags || [], assets: input.assets || [], meta: { ...meta, schema_version: 1, source: meta.source || 'web', source_id: meta.source_id || null, source_hash: meta.source_hash || sha(text), text_sha256: sha(text), timezone: meta.timezone || 'UTC' } };
  }
  prepareRecord(input) {
    const value = this.validateRecord(input);
    delete value.meta.text_restoration;
    delete value.meta.transcript_restoration;
    delete value.meta.note_edit;
    if (Object.hasOwn(value.meta.transcript || {}, 'cues') || Object.hasOwn(value.meta.transcript || {}, 'review')) {
      const { cues, review, ...transcript } = value.meta.transcript;
      value.meta.transcript = transcript;
    }
    if (value.meta.transcripts && typeof value.meta.transcripts === 'object' && !Array.isArray(value.meta.transcripts)) {
      value.meta.transcripts = Object.fromEntries(Object.entries(value.meta.transcripts).map(([id, original]) => {
        if (!Object.hasOwn(original || {}, 'cues')) return [id, original];
        const { cues, ...transcript } = original;
        return [id, transcript];
      }));
    }
    if (value.meta.source !== 'flomo') {
      value.tags = mergeTags(value.tags, extractTags(value.text, value.tags));
      if (value.tags.length > 200) fail(400, 'invalid_tags', 'Tags must be a bounded list of strings.');
    }
    return value;
  }
  resolveRecordAssets(user, assets) {
    return assets.map(value => {
      const id = typeof value === 'string' ? value : value?.id;
      if (!uuid(id)) fail(400, 'invalid_assets', 'Each original asset needs its UUID.');
      const asserted = typeof value === 'object' && (Object.hasOwn(value, 'sha256') || Object.hasOwn(value, 'size_bytes'));
      let stored;
      try { stored = this.asset(user, id); }
      catch (error) {
        if (asserted && error instanceof Fault && error.status === 404)
          fail(404, 'asset_not_found', 'An original from this saved capture is unavailable.');
        throw error;
      }
      const { path, ...asset } = stored;
      // An upload receipt is an assertion about the original. Resolve the
      // owned asset before comparing so foreign IDs reveal no file metadata.
      if (asserted && ((Object.hasOwn(value, 'sha256') && value.sha256 !== asset.sha256) ||
          (Object.hasOwn(value, 'size_bytes') && value.size_bytes !== asset.size_bytes)))
        fail(409, 'asset_mismatch', 'The saved receipt does not match the original upload.');
      return asset;
    });
  }
  insertRecord(user, input, { saveOnly = false } = {}) {
    const value = this.prepareRecord(input); const id = input.id ? validateID(input.id) : randomUUID();
    // Set this on the validated copy. A previously frozen request must retain
    // exactly the same input for its idempotency receipt after an upgrade.
    // System extension journals (including older clients) freeze the
    // importing channel in the body before the app receives the handoff.
    const channel = value.meta.system_capture?.channel;
    if (saveOnly || channel === 'share' || (channel === 'quick-editor' && value.assets.length > 0)) {
      value.meta.capture_mode = 'save_only';
    }
    if (this.db.prepare('SELECT id FROM records WHERE id=?').get(id)) fail(409, 'record_exists', 'This record ID already exists. Reuse the original idempotency key.');
    value.assets = this.resolveRecordAssets(user, value.assets);
    const date = now();
    this.db.prepare('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL)').run(id, user, value.text, value.kind, value.captured_at, date, date, 1, json(value.tags), json(value.assets), json(value.meta));
    if (value.meta.source_id) this.db.prepare('INSERT INTO record_sources VALUES(?,?,?,?)').run(user, value.meta.source, String(value.meta.source_id), id);
    return this.saveRecordRevision(user, id, 1);
  }
  saveRecordRevision(user, id, version, { refreshLibrary = false } = {}) {
    const record = this.record(this.db.prepare('SELECT * FROM records WHERE id=? AND user_id=?').get(id, user));
    this.indexTags(record);
    const snapshot = contentSnapshot(record);
    this.db.prepare('INSERT INTO revisions VALUES(?,?,?,?,?)').run(id, user, version, json(snapshot), sha(json(snapshot)));
    if (refreshLibrary) this.library?.onRecordEdited(user, record);
    if (version > 1) this.recordRevised(user, record);
    this.event(user, 'record', id, record); return record;
  }
  insertCapture(user, input, { saveOnly = false, interactive = false, organizePanel = false, bindWriting = false } = {}) {
    const record = this.insertRecord(user, input, { saveOnly });
    if (record.meta.capture_mode === 'save_only') return { record, automatic:false };
    if (bindWriting && interactive && record.meta.source === 'macos') this.cardContexts?.bindWriting(user, record);
    if (this.proactive?.paused(user)) return { record, automatic:false };
    if (interactive) {
      this.personalMemory?.enqueue(user,'notes',record);
      this.taskInbox?.capture(user, record, input.task_capture);
      this.proactive?.capture(user, record, input.task_capture);
    }
    if (organizePanel) this.panels?.enqueue(user, record);
    return { record, automatic:true };
  }
  createRecord(user, input, key, options = {}) {
    return this.receipt(user, 'records:create', key, input, () =>
      this.insertCapture(user, input, { ...options, bindWriting:true }).record);
  }
  importRecords(user, records, batch) {
    if (!Array.isArray(records) || records.length > 100 || !records.length) fail(400, 'invalid_batch', 'Import 1 to 100 records per batch.');
    return this.receipt(user, 'records:import', batch, records, () => {
      let imported = 0, duplicates = 0, first_imported_id; const record_ids = [];
      for (const input of records) {
        const {source,source_id}=input?.meta||{};
        if (source !== 'flomo') {
          if (!['markdown','google-keep','day-one'].includes(source) ||
              typeof source_id!=='string'|| !/^[a-f0-9]{64}$/.test(source_id))
            fail(400,'source_id_required','Choose a supported export with a stable note ID.');
          if (input.kind!=='text'||typeof input.captured_at!=='string'||input.assets?.length||input.id)
            fail(400,'invalid_import','Choose dated text notes without attachments.');
        } else if (!source_id) fail(400,'source_id_required','Each import requires its stable flomo source ID.');
        const existing = this.db.prepare('SELECT record_id FROM record_sources WHERE user_id=? AND source=? AND source_id=?').get(user,source,String(source_id));
        if (existing) { duplicates++; record_ids.push(existing.record_id); }
        else { const row = this.insertRecord(user, input); imported++; record_ids.push(row.id); if(source!=="flomo")first_imported_id??=row.id; }
      }
      return { imported, duplicates, record_ids, ...(first_imported_id?{first_imported_id}:{}) };
    });
  }
  getCurrentRecord(user, id) {
    validateID(id); const record = this.record(this.db.prepare('SELECT * FROM records WHERE id=? AND user_id=? AND deleted_at IS NULL').get(id, user));
    if (!record) fail(404, 'not_found', 'Record not found.');
    return record;
  }
  getRecord(user, id) {
    const record = this.getCurrentRecord(user, id);
    const versions = this.db.prepare('SELECT snapshot FROM revisions WHERE record_id=? AND user_id=? ORDER BY version').all(id, user).map(row => parsed(row.snapshot));
    return { record, versions };
  }
  getRecordVersionPage(user, id, before = null) {
    validateID(id);
    if (before !== null && (!Number.isSafeInteger(before) || before < 1)) fail(400, 'invalid_version', 'Choose a saved record version.');
    const record = before === null ? this.getCurrentRecord(user, id) : null;
    const currentVersion = record?.version ?? this.db.prepare('SELECT version FROM records WHERE id=? AND user_id=? AND deleted_at IS NULL').get(id, user)?.version;
    if (currentVersion === undefined) fail(404, 'not_found', 'Record not found.');
    const pageSize = 100;
    const rows = before === null
      ? this.db.prepare('SELECT version FROM revisions WHERE record_id=? AND user_id=? ORDER BY version DESC LIMIT ?').all(id, user, pageSize + 1)
      : this.db.prepare('SELECT version FROM revisions WHERE record_id=? AND user_id=? AND version<? ORDER BY version DESC LIMIT ?').all(id, user, before, pageSize + 1);
    const versions = rows.slice(0, pageSize).map(row => row.version);
    return { ...(record ? { record } : {}), current_version: currentVersion, versions, next_before_version: rows.length > pageSize ? versions.at(-1) : null };
  }
  getRecordVersion(user, id, version, { currentTextMetadataOnly = false } = {}) {
    if (!Number.isSafeInteger(version) || version < 1) fail(400, 'invalid_version', 'Choose a saved record version.');
    const current = currentTextMetadataOnly ? this.#currentRecordTextMetadata(user, id) : this.getCurrentRecord(user, id);
    return { record: this.#savedRecordVersion(user, id, version), current };
  }
  #currentRecordTextMetadata(user, id) {
    validateID(id);
    const row = this.db.prepare('SELECT version,kind,meta FROM records WHERE id=? AND user_id=? AND deleted_at IS NULL').get(id, user);
    if (!row) fail(404, 'not_found', 'Record not found.');
    return { ...row, meta: parsed(row.meta) };
  }
  #savedRecordVersion(user, id, version) {
    const revision = this.db.prepare('SELECT snapshot FROM revisions WHERE record_id=? AND user_id=? AND version=?').get(id, user, version);
    if (!revision) fail(404, 'source_version_missing', 'The cited source version is unavailable.');
    return parsed(revision.snapshot);
  }
  agentSourcePredicate(alias) {
    return this.library ? `NOT EXISTS(SELECT 1 FROM library_exclusions lx WHERE lx.user_id=${alias}.user_id AND lx.record_id=${alias}.id)` : '1';
  }
  requireAgentSource(user, id) {
    if (this.library?.isExcluded(user, id)) fail(404, 'source_unavailable', 'This source is unavailable for Agent use.');
  }
  excludedAgentAssets(user) {
    if (!this.library || !this.db.prepare('SELECT 1 FROM library_exclusions WHERE user_id=? LIMIT 1').get(user)) return new Set();
    const assetID = "CASE WHEN a.type='text' THEN a.value ELSE json_extract(a.value,'$.id') END";
    const rows = this.db.prepare(`WITH hidden(id) AS (
      SELECT ${assetID} FROM library_exclusions x JOIN revisions v ON v.user_id=x.user_id AND v.record_id=x.record_id
      JOIN json_each(v.snapshot,'$.assets') a WHERE x.user_id=?
      UNION
      SELECT json_extract(v.snapshot,'$.meta.viewing_copy.asset_id') FROM library_exclusions x
      JOIN revisions v ON v.user_id=x.user_id AND v.record_id=x.record_id WHERE x.user_id=?
    ), visible(id) AS (
      SELECT ${assetID} FROM records r JOIN json_each(r.assets) a
      WHERE r.user_id=? AND r.deleted_at IS NULL AND ${this.agentSourcePredicate('r')}
      UNION
      SELECT json_extract(r.meta,'$.viewing_copy.asset_id') FROM records r
      WHERE r.user_id=? AND r.deleted_at IS NULL AND ${this.agentSourcePredicate('r')}
    ) SELECT id FROM hidden WHERE id IS NOT NULL EXCEPT SELECT id FROM visible`).all(user,user,user,user);
    return new Set(rows.map(row=>row.id));
  }
  shareStats(user) {
    const row = this.db.prepare('SELECT count(*) AS total, min(captured_at) AS first_captured_at FROM records WHERE user_id=? AND deleted_at IS NULL').get(user);
    return { ...row, as_of: now() };
  }
  recordFeedFilter(user, { q = '', tag = '', captured_from, captured_before, sort = 'newest' } = {}, { agent = false } = {}) {
    if (!['newest', 'oldest'].includes(sort)) fail(400, 'invalid_record_order', 'Choose newest or oldest record order.');
    q = String(q).slice(0, 500);
    const where = ['user_id=?', 'deleted_at IS NULL']; const args = [user];
    if (agent) where.push(this.agentSourcePredicate('records'));
    let tagScope = null;
    if (tag !== '') {
      const path = normalizeTag(tag);
      if (!path) fail(400, 'invalid_tag', 'Use a complete tag path.');
      tagScope = path;
      // Under BINARY collation slash immediately precedes zero. This gives
      // descendant paths a bounded range on the existing owner/tag index.
      where.push(`id IN (SELECT t.record_id FROM record_tags t WHERE t.user_id=? AND t.tag=? COLLATE BINARY
        UNION ALL SELECT t.record_id FROM record_tags t WHERE t.user_id=? AND t.tag>=? COLLATE BINARY AND t.tag<? COLLATE BINARY)`);
      args.push(user, path, user, path + '/', path + '0');
    }
    const captureBounds = { captured_from, captured_before };
    for (const [name, bound] of Object.entries(captureBounds)) {
      if (bound === undefined) continue;
      const parts = typeof bound === 'string' && /^(\d{4})-(\d\d)-(\d\d)T.*(?:Z|[+-]\d\d:\d\d)$/i.exec(bound);
      const calendar = new Date(0);
      if (parts) calendar.setUTCFullYear(Number(parts[1]), Number(parts[2]), 0);
      if (!parts || Number(parts[2]) < 1 || Number(parts[2]) > 12 ||
          Number(parts[3]) < 1 || Number(parts[3]) > calendar.getUTCDate() || !Number.isFinite(Date.parse(bound)))
        fail(400, 'invalid_record_date', 'Use valid absolute ISO timestamps for the capture range.');
      captureBounds[name] = new Date(bound).toISOString();
      where.push(name === 'captured_from' ? 'captured_at >= ?' : 'captured_at < ?');
      args.push(captureBounds[name]);
    }
    if (captureBounds.captured_from >= captureBounds.captured_before) fail(400, 'invalid_record_date', 'Choose a positive capture range.');
    const responseScope = { tag_scope: tagScope, sort_scope: sort,
      ...(captured_from || captured_before ? { capture_scope: { from: captureBounds.captured_from ?? null, before: captureBounds.captured_before ?? null } } : {}) };
    return { where, args, q, responseScope, includePlaces: !agent };
  }
  addRecordFeedQuery(user, filter, match, { exact = false } = {}) {
    const { where, args, q } = filter;
    if (!q) return filter;
    const place = filter.includePlaces ? recordPlaceFilter(user, q) : null;
    if (match === 'keywords') {
      const text = noteFeedTextFilter(this, user, q, { spelling: !exact, includePlaces: filter.includePlaces });
      const mediaKind = mediaQueryKind(q), mediaSql = mediaKind ? mediaCondition(mediaKind, 'records.assets') : null;
      const mixed = mixedMediaQuery(q);
      const branches = text.where.length ? ['(' + text.where.join(' AND ') + ')'] : [];
      if (place && text.where.length) branches.push('(' + place.sql + ')');
      if (mediaSql && text.where.length) branches.push('(' + mediaSql + ')');
      const parameters = [...text.parameters, ...(place && text.where.length ? place.parameters : [])];
      let spelling = text.spelling;
      if (mixed) {
        const mixedText = noteFeedTextFilter(this, user, mixed.terms.join(' '), { spelling: !exact, includePlaces: filter.includePlaces });
        const mixedMedia = mediaCondition(mixed.mediaKind, 'records.assets');
        if (mixedMedia && mixedText.where.length) {
          branches.push('((' + mixedText.where.join(' AND ') + ') AND ' + mixedMedia + ')');
          parameters.push(...mixedText.parameters);
        }
        spelling = spelling || mixedText.spelling;
      }
      if (branches.length) where.push(branches.length === 1 ? branches[0] : '(' + branches.join(' OR ') + ')');
      args.push(...parameters);
      filter.spelling = spelling;
    } else {
      const literal = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
      const text = "text LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\' OR json_extract(meta,'$.transcript.text') LIKE ? ESCAPE '\\'";
      where.push(`(${text}${place ? ' OR (' + place.sql + ')' : ''})`);
      args.push(literal, literal, literal, ...(place?.parameters ?? []));
    }
    return filter;
  }
  noteResearchRecords(user, scope) {
    // In an explicitly bound question session q is the seed, not a hard
    // substring. The owner, grant, exclusions, kind, tag and dates still apply.
    if(scope.mode==='question')scope={...scope,q:''};
    const {where,args} = this.addRecordFeedQuery(user, this.recordFeedFilter(user, scope, {agent:true}),
      scope.match === 'literal' ? '' : 'keywords');
    if (scope.kind === 'text') where.push("kind='text' AND json_array_length(assets)=0");
    else if (scope.kind) {
      where.push(`(kind=? OR EXISTS (SELECT 1 FROM json_each(records.assets) item
        LEFT JOIN assets saved ON item.type='text' AND saved.id=item.value AND saved.user_id=records.user_id
        WHERE lower(COALESCE(CASE WHEN item.type='object' THEN json_extract(item.value,'$.mime_type') END,saved.mime_type,'')) LIKE ?))`);
      args.push(scope.kind, scope.kind+'/%');
    }
    return {sql:`SELECT id,version FROM records WHERE ${where.join(' AND ')}`,args};
  }
  listRecords(user, { limit = 60, cursor = null, match = '', sort = 'newest', if_revision, search_order, timezone, ...scope } = {}, { agent = false, revisionEpoch, canContinue, now: nowMs = Date.now(), skipTimeClue = false } = {}) {
    if (timezone !== undefined && !validTimeZone(timezone)) fail(400, 'invalid_record_timezone', 'Use an IANA timezone.');
    const rawQuery = typeof scope.q === 'string' ? scope.q : '';
    const baseScope = { ...scope };
    const clue = !skipTimeClue && match === 'keywords' && rawQuery.trim() &&
      scope.captured_from === undefined && scope.captured_before === undefined
      ? parseRelativeTimeQuery(rawQuery, { acceptedAt: nowMs, timeZone: timezone ?? localTimeZone() })
      : null;
    if (clue) scope = { ...scope, q: clue.query, captured_from: clue.gte, captured_before: clue.lt };
    // The inner cursor still belongs to the original keyword search, including
    // its exact/spelling/concept phase. Keep capture-date and content pages apart.
    const contentPrefix = clue?.explicit ? 'date_' + sha(json([user, Object.entries(baseScope).sort(), sort, search_order, timezone, agent])) + '_' : null;
    const contentPage = (inner, empty) => {
      const page = this.listRecords(user, { limit, cursor: inner, match, sort, search_order, timezone, ...baseScope },
        { agent, revisionEpoch, canContinue, now: nowMs, skipTimeClue: true });
      const mark = result => {
        if (!result) return result;
        if (empty && !result.records?.length) return empty;
        return { ...result, time_clue_fallback: 'content_date',
          next_cursor: result.next_cursor ? contentPrefix + result.next_cursor : null };
      };
      return page instanceof Promise ? page.then(mark) : mark(page);
    };
    if (typeof cursor === 'string' && cursor.startsWith('date_')) {
      if (!contentPrefix || !cursor.startsWith(contentPrefix) || cursor.length === contentPrefix.length)
        fail(400, 'invalid_cursor', 'Invalid event date cursor for this search.');
      return contentPage(cursor.slice(contentPrefix.length));
    }
    const fallbackToContent = result => !cursor && contentPrefix && !result?.unchanged && !result?.records?.length
      ? contentPage(null, result) : result;
    const filter = this.recordFeedFilter(user, { ...scope, sort }, { agent });
    const { where, args, q, responseScope } = filter;
    const feedAlias = match === 'keywords' && q.trim() ? noteFeedAliasPlan(this, user, q) : null;
    const keywordMedia = match === 'keywords' && q.trim() ? mediaQueryKind(q) : null;
    const keywordMixed = match === 'keywords' && q.trim() ? mixedMediaQuery(q) : null;
    const concept = match === 'keywords' && q.trim()
      ? (keywordMixed ? conceptQuery(keywordMixed.terms.join(' ')) : keywordMedia ? null : conceptQuery(q))
      : null;
    const conceptMedia = keywordMixed?.mediaKind ?? null;
    const direction = sort === 'oldest' ? 'ASC' : 'DESC';
    const comparison = sort === 'oldest' ? '>' : '<';
    limit = Math.min(100, Math.max(1, Number(limit) || 60));
    const progressive = search_order === 'exact_first' && match === 'keywords' && !!q.trim();
    const hasSpelling = progressive && noteFilterTerms(q).some(supportsSpellingTolerance);
    const searchKey = progressive && sha(json([user, q, responseScope, agent]));
    let notesRevision;
    if (revisionEpoch) {
      if (if_revision !== undefined && !/^[a-f0-9]{64}$/u.test(if_revision)) fail(400, 'invalid_notes_revision', 'Use a confirmed Notes revision.');
      // Chat and run activity do not change Notes. Record events also cover
      // derived voice-job state returned on the record, without a version edit.
      const { seq } = this.db.prepare("SELECT max(seq) AS seq FROM (SELECT max(seq) AS seq FROM changes WHERE user_id=? AND entity='record' UNION ALL SELECT max(seq) AS seq FROM changes WHERE user_id=? AND entity='record_place')").get(user, user);
      notesRevision = sha(json([revisionEpoch, user, seq, limit, q, match === 'keywords', responseScope, ...(progressive ? ['exact_first'] : []), ...(feedAlias ? ['alias', feedAlias.alternate] : []), ...(concept ? ['concept'] : [])]));
      if (!cursor && if_revision === notesRevision) return { unchanged: true, notes_revision: notesRevision, server_time: now(), ...responseScope };
    }
    let cursorSQL = '';
    let cursorPosition = null;
    const cursorArgs = [];
    const phasedCursor = (stage, row) => Buffer.from(json([row?.captured_at || '', row?.id || '', stage, searchKey])).toString('base64url');
    if (cursor) {
      let position; try { position = parsed(Buffer.from(cursor, 'base64url').toString()); } catch { fail(400, 'invalid_cursor', 'Invalid record cursor.'); }
      if (!Array.isArray(position) || position.some(value => typeof value !== 'string'))
        fail(400, 'invalid_cursor', 'Invalid record cursor.');
      if (progressive) {
        const [captured, id, stage, key] = position;
        if (position.length !== 4 || key !== searchKey || (captured === '') !== (id === '') ||
            !['exact', 'spelling', 'concept'].includes(stage) ||
            (stage === 'exact' && !captured) || (stage === 'spelling' && !hasSpelling) ||
            (stage === 'concept' && (!concept || !captured)))
          fail(400, 'invalid_cursor', 'Invalid cursor for this search.');
        if (stage === 'spelling') return this.spellingRecordPage(user, filter, {
          position: captured ? [captured, id] : null, comparison, direction, limit, notesRevision, phasedCursor, canContinue, concept, mediaKind: conceptMedia,
        });
        if (stage === 'concept') return this.conceptRecordPage(user, filter, {
          concept, mediaKind: conceptMedia, position: [captured, id], comparison, direction, limit, notesRevision, phasedCursor, canContinue, progressive: true, sort,
        });
      } else if (![2, 3].includes(position.length) || (position[2] ?? 'newest') !== sort) {
        fail(400, 'invalid_cursor', 'Invalid record cursor for this order.');
      }
      cursorPosition = [position[0], position[1]];
      cursorSQL = `(captured_at,id) ${comparison} (?,?)`;
      cursorArgs.push(position[0], position[1]);
    }
    this.addRecordFeedQuery(user, filter, match, { exact: progressive });
    let total, rows;
    if (filter.spelling || progressive) {
      // Count and page the same matched IDs without re-running the query
      // or carrying full note bodies through the temporary table.
      const found = this.db.prepare(`WITH matched AS MATERIALIZED (
        SELECT id,captured_at FROM records WHERE ${where.join(' AND ')}
      ), page AS (
        SELECT id,captured_at FROM matched ${cursorSQL ? 'WHERE ' + cursorSQL : ''}
        ORDER BY captured_at ${direction},id ${direction} LIMIT ?
      )
      SELECT records.*,counts.n AS match_total FROM (SELECT count(*) AS n FROM matched) counts
      LEFT JOIN page ON 1 LEFT JOIN records ON records.id=page.id
      ORDER BY page.captured_at ${direction},page.id ${direction}`).all(...args, ...cursorArgs, limit + 1);
      total = found[0].match_total;
      rows = found.flatMap(({match_total,...row}) => row.id ? [row] : []);
    } else {
      total = this.db.prepare(`SELECT count(*) AS n FROM records WHERE ${where.join(' AND ')}`).get(...args).n;
      if (cursorSQL) where.push(cursorSQL);
      rows = this.db.prepare(`SELECT * FROM records WHERE ${where.join(' AND ')} ORDER BY captured_at ${direction},id ${direction} LIMIT ?`).all(...args, ...cursorArgs, limit + 1);
    }
    const has = rows.length > limit; const records = rows.slice(0, limit).map(row => this.record(row)); const last = records.at(-1);
    if (concept && total === 0 && (!progressive || (!cursor && !hasSpelling))) {
      const conceptFilter = this.recordFeedFilter(user, { ...scope, sort }, { agent });
      return fallbackToContent(this.conceptRecordPage(user, conceptFilter, {
        concept, mediaKind: conceptMedia, position: progressive ? null : cursorPosition, comparison, direction, limit, notesRevision, phasedCursor, canContinue, progressive, sort,
      }));
    }
    const nextStage = has ? 'exact' : hasSpelling ? 'spelling' : null;
    const nextCursor = progressive
      ? nextStage && phasedCursor(nextStage, has ? last : null)
      : has ? Buffer.from(json([last.captured_at, last.id, ...(sort === 'oldest' ? [sort] : [])])).toString('base64url') : null;
    return fallbackToContent({ records, total, next_cursor: nextCursor, server_time: now(), ...responseScope,
      ...(progressive ? { search_stage:'exact', next_search_stage:nextStage } : {}),
      ...(notesRevision ? { notes_revision: notesRevision } : {}) });
  }
  async spellingRecordPage(user, filter, { position, comparison, direction, limit, notesRevision, phasedCursor, canContinue = () => true, concept = null, mediaKind = null }) {
    const { q, where, args, responseScope } = filter;
    const initialPosition = position;
    const fuzzy = noteFeedTextFilter(this, user, q, { indexed:false, includePlaces:filter.includePlaces });
    const exact = noteFeedTextFilter(this, user, q, { spelling:false, indexed:false, includePlaces:filter.includePlaces });
    const place = filter.includePlaces ? recordPlaceFilter(user, q) : null;
    const spellingOnly = `(${fuzzy.where.join(' AND ')}) AND NOT ((${exact.where.join(' AND ')})${place ? ' OR (' + place.sql + ')' : ''})`;
    const order = `ORDER BY captured_at ${direction},id ${direction} LIMIT 192`;
    const sameScope = where.join(' AND ');
    const candidates = `SELECT id,captured_at,(${spellingOnly}) AS matches FROM records WHERE ${sameScope}`;
    const first = this.db.prepare(`${candidates} ${order}`);
    const next = this.db.prepare(`${candidates} AND (captured_at,id) ${comparison} (?,?) ${order}`);
    const values = [...fuzzy.parameters, ...exact.parameters, ...(place?.parameters || []), ...args];
    const found = [];
    // Bound synchronous SQLite work and yield to exact lookups and other requests
    // between slices, including for a miss in a large account.
    while (canContinue()) {
      const batch = position ? next.all(...values, ...position) : first.all(...values);
      for (const row of batch) if (row.matches) found.push(row);
      if (found.length > limit || batch.length < 192) break;
      const last = batch.at(-1);
      position = [last.captured_at,last.id];
      await yieldToRequests();
    }
    if (!canContinue()) return null;
    if (!initialPosition && !found.length && concept) {
      const exactSQL = `(${exact.where.join(' AND ')})${place ? ' OR (' + place.sql + ')' : ''}`;
      const hasExact = Boolean(this.db.prepare(`SELECT 1 FROM records WHERE ${sameScope} AND (${exactSQL}) LIMIT 1`).get(...args, ...exact.parameters, ...(place?.parameters || [])));
      if (!hasExact) return this.conceptRecordPage(user, filter, {
        concept, mediaKind, position: null, comparison, direction, limit, notesRevision, phasedCursor, progressive: true,
      });
    }
    const ids = found.slice(0,limit).map(row=>row.id);
    const rows = ids.length ? this.db.prepare(`SELECT * FROM records WHERE user_id=? AND deleted_at IS NULL AND id IN (${ids.map(()=>'?').join(',')})`).all(user,...ids) : [];
    const byId = new Map(rows.map(row=>[row.id,row]));
    const hasMore = found.length > limit;
    return { records:ids.filter(id=>byId.has(id)).map(id=>this.record(byId.get(id))), total:null,
      next_cursor:hasMore ? phasedCursor('spelling',found[limit-1]) : null, server_time:now(), ...responseScope,
      search_stage:'spelling',next_search_stage:hasMore ? 'spelling' : null,
      ...(notesRevision ? { notes_revision:notesRevision } : {}) };
  }
  conceptRecordPage(user, filter, { concept, mediaKind = null, position, comparison, direction, limit, notesRevision, phasedCursor, progressive = false, sort = 'newest' }) {
    if (!concept) return null;
    const { where, args, responseScope } = filter;
    const condition = noteFeedConceptFilter(concept, { includePlaces: filter.includePlaces });
    const mediaSql = mediaKind ? mediaCondition(mediaKind, 'records.assets') : null;
    const matchWhere = [...where, condition.where, ...(mediaSql ? [mediaSql] : [])];
    const values = [...args, ...condition.parameters];
    const cursorSQL = position ? ` AND (captured_at,id) ${comparison} (?,?)` : '';
    const rows = this.db.prepare(`SELECT * FROM records WHERE ${matchWhere.join(' AND ')}${cursorSQL} ORDER BY captured_at ${direction},id ${direction} LIMIT ?`)
      .all(...values, ...(position || []), limit + 1);
    const records = rows.slice(0, limit).map(row => this.record(row));
    const has = rows.length > limit;
    const total = progressive ? null : this.db.prepare(`SELECT count(*) AS n FROM records WHERE ${matchWhere.join(' AND ')}`).get(...values).n;
    const last = records.at(-1);
    const nextCursor = has
      ? progressive ? phasedCursor('concept', last)
        : Buffer.from(json([last.captured_at, last.id, ...(sort === 'oldest' ? [sort] : [])])).toString('base64url')
      : null;
    return { records, total, next_cursor: nextCursor, server_time: now(), ...responseScope,
      ...(progressive ? { search_stage: 'concept', next_search_stage: has ? 'concept' : null } : {}),
      ...(notesRevision ? { notes_revision: notesRevision } : {}) };
  }
  recordRevised(user, record, {voiceCompletion=false}={}) {
    this.cardContexts?.advanceCard(user,record);
    if (voiceCompletion) this.proactive?.completeVoice(user,record);
    else this.proactive?.cancelVoice(user,record.id);
    this.proactive?.revised(user,record);
  }
  updateRecord(user, id, input, key, { requireUnrestored = false } = {}) {
    return this.receipt(user, 'records:edit:' + id, key, input, () =>
      this.updateRecordInTransaction(user, id, input, null, requireUnrestored));
  }
  updateRecordInTransaction(user, id, input, reviewedVoice = null, requireUnrestored = false) {
    if (!this.db.isTransaction) throw new Error('Record updates require an active transaction.');
    const record = this.getCurrentRecord(user, id);
    if (input.expected_version !== record.version) fail(409, 'version_conflict', 'This original has a newer version. Review it before saving.');
    // Restore changes updated_at without incrementing the version. A previous
    // receipt above still wins, including for an unstamped legacy request.
    const addingCaption = Object.hasOwn(input, 'audio_caption');
    const isRestoration = Object.hasOwn(input, 'restore_text_from_version');
    this.requireObservedSource(user, id, expectedRecordUpdate(input), requireUnrestored || addingCaption || isRestoration, 'version_conflict');
    const replacesMetadataTags = Object.hasOwn(input, 'metadata_tags');
    if (replacesMetadataTags && (!Object.hasOwn(input, 'text') || Object.hasOwn(input, 'tags') || !Array.isArray(input.metadata_tags))) {
      fail(400, 'invalid_metadata_tags', 'Supply replacement metadata tags with edited text.');
    }
    const appliesNoteEdit = Object.hasOwn(input, 'apply_note_edit_message_id');
    const bodyDerived = !isRestoration && !appliesNoteEdit && hasDerivedBody(record);
    if (addingCaption) {
      const { asset_id: source, text } = input.audio_caption ?? {};
      const allowed = ['audio_caption','expected_version','expected_updated_at','remove_image_asset_ids','append_asset_ids'];
      if (!uuid(source) || typeof text !== 'string' || Object.keys(input).some(field => !allowed.includes(field))) {
        fail(400, 'invalid_edit', 'Save a caption separately from a transcript correction.');
      }
      const speech = record.meta.transcript;
      const recordings = record.assets.filter(asset => /^(audio|video)\//.test(asset.mime_type));
      if (!bodyDerived || record.kind !== 'audio' || !speech?.derived || speech.original_asset_id !== source ||
          speech.original_asset_ids != null || recordings.length !== 1 || recordings[0].id !== source ||
          !recordings[0].mime_type.startsWith('audio/') || (speech.text != null && speech.text !== record.text)) {
        fail(409, 'version_conflict', 'Check the current recording and transcript before adding a caption.');
      }
      input = { ...input, text };
    }
    let textRestoration, restoredSpeech, noteEdit;
    if (Object.hasOwn(input, 'restore_transcript_from_version')) {
      const version = input.restore_transcript_from_version;
      const assetID = input.original_asset_id;
      if (!Number.isSafeInteger(version) || version < 1 || version >= record.version || !uuid(assetID) ||
          !expectedRecordUpdate(input) || Object.keys(input).length !== 4) {
        fail(400, 'invalid_restoration', 'Choose an earlier transcript and confirm the current recording.');
      }
      const source = this.#savedRecordVersion(user, id, version);
      for (const snapshot of [source,record]) {
        const media = snapshot.assets.filter(asset => /^(audio|video)\//.test(asset.mime_type));
        const speech = snapshot.meta?.transcript;
        if (!speech?.derived || speech.original_asset_id !== assetID || speech.original_asset_ids != null ||
            media.length !== 1 || media[0].id !== assetID || !media[0].mime_type.startsWith('audio/')) {
          fail(409, 'voice_source_changed', 'Both versions must refer to the same single recording.');
        }
      }
      const {text} = recordTextLayer(source, 'derived_transcript');
      if (text === recordTextLayer(record, 'derived_transcript').text) {
        fail(400, 'unchanged_restoration', 'The current transcript already has these words.');
      }
      restoredSpeech = {version, assetID, transcript:{...source.meta.transcript,text}};
      input = {transcript_text:text};
    } else if (isRestoration) {
      const version = input.restore_text_from_version;
      if (!Number.isSafeInteger(version) || version < 1 || version >= record.version ||
          Object.keys(input).length !== (expectedRecordUpdate(input) ? 3 : 2)) {
        fail(400, 'invalid_restoration', 'Choose one earlier version to restore its written text.');
      }
      const source = this.#savedRecordVersion(user, id, version);
      const { text } = recordTextLayer(source, 'original_text');
      const currentText = recordTextLayer(record, 'original_text').text;
      if (text === currentText) fail(400, 'unchanged_restoration', 'The current version already has these words.');
      textRestoration = { from_version: version, to_version: record.version + 1 };
      input = { text };
    } else if (appliesNoteEdit) {
      if (Object.keys(input).length !== 2) fail(400, 'invalid_note_edit', 'Choose the suggested update and reviewed version.');
      const edit = this.getNoteEditProposal(user, input.apply_note_edit_message_id);
      if (edit.target.record_id !== id || edit.target.version !== record.version) fail(409, 'note_edit_target_changed', 'This suggestion was drafted for a different note version.');
      if (edit.text === recordTextLayer(record, 'original_text').text) fail(400, 'unchanged_note_edit', 'The current version already has these words.');
      noteEdit = { message_id: edit.message.id, message_sha256: sha(edit.message.text), conversation_id: edit.message.conversation_id,
        from_version: record.version, to_version: record.version + 1 };
      input = { text: edit.text };
    }
    let assets = record.assets;
    const removesImages = Object.hasOwn(input, 'remove_image_asset_ids');
    if (removesImages) {
      const ids = input.remove_image_asset_ids;
      if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => !uuid(id)) || Object.hasOwn(input, 'assets')) {
        fail(400, 'invalid_assets', 'Choose saved images to remove from this note.');
      }
      const byID = new Map(assets.map(asset => [typeof asset === 'string' ? asset : asset.id, asset]));
      const removed = new Set(ids);
      for (const assetID of removed) {
        const asset = byID.get(assetID);
        const mime = typeof asset === 'string' ? this.asset(user, asset).mime_type : asset?.mime_type;
        if (!mime?.startsWith('image/')) fail(400, 'invalid_assets', 'Choose saved images to remove from this note.');
      }
      assets = assets.filter(asset => !removed.has(typeof asset === 'string' ? asset : asset.id));
    }
    if (Object.hasOwn(input, 'append_asset_ids')) {
      const ids = input.append_asset_ids;
      if (!Array.isArray(ids) || !ids.length || ids.length > 20 || ids.some(id => !uuid(id))) fail(400, 'invalid_assets', 'Choose 1 to 20 uploaded original assets.');
      const known = new Set(assets.map(asset => typeof asset === 'string' ? asset : asset.id));
      assets = [...assets];
      for (const assetID of new Set(ids)) {
        const { path, ...asset } = this.asset(user, assetID);
        if (!known.has(assetID)) assets.push(asset);
      }
    }
    const value = this.validateRecord({ ...record, ...input, ...(replacesMetadataTags ? { tags: input.metadata_tags } : {}),
      meta: record.meta, assets: removesImages || input.append_asset_ids ? assets : (input.assets ?? assets) });
    const version = record.version + 1; const updated_at = now();
    if (Object.hasOwn(input, 'text')) {
      const catalog = [...record.tags, ...value.tags];
      let metadata = value.tags;
      if (!replacesMetadataTags) {
        const previousInline = new Set(extractTags(record.text, record.tags));
        metadata = metadata.filter(tag => !previousInline.has(normalizeTag(tag)));
      }
      value.tags = mergeTags(metadata, extractTags(value.text, catalog));
      if (value.tags.length > 200) fail(400, 'invalid_tags', 'Tags must be a bounded list of strings.');
    } else if (Object.hasOwn(input, 'tags')) {
      value.tags = mergeTags(value.tags, extractTags(record.text, record.tags));
      if (value.tags.length > 200) fail(400, 'invalid_tags', 'Tags must be a bounded list of strings.');
    }
    const meta = { ...value.meta, text_sha256: sha(value.text), parent_version: record.version };
    if (Object.hasOwn(input, 'capture_place')) {
      const place = input.capture_place === null ? null : capturePlaceContext(input.capture_place);
      if (input.capture_place !== null && !place) fail(400, 'invalid_capture_place', 'Choose a valid capture place or clear it.');
      const context = replaceCapturePlace(meta.capture_context, place);
      if (context) meta.capture_context = context;
      else delete meta.capture_context;
      // Inline capture edits replace the explicit recorded-at override, if
      // present. The independently curated mentioned role remains separate.
      this.db.prepare("DELETE FROM record_places WHERE user_id=? AND record_id=? AND role='captured'").run(user, id);
    }
    if (value.text !== record.text || Object.hasOwn(input, 'transcript_text') && bodyDerived) {
      delete meta.text_restoration;
      delete meta.note_edit;
    }
    // Pin a legacy caption before an edit can erase the only distinction
    // between the written words and a separately attached transcript.
    if (!meta.text_layer && meta.source === 'ios' && record.kind === 'audio' &&
        meta.transcript?.derived === true && !bodyDerived &&
        (Object.hasOwn(input, 'text') || Object.hasOwn(input, 'transcript_text'))) {
      meta.text_layer = 'original_text';
    }
    if (textRestoration) meta.text_restoration = textRestoration;
    if (noteEdit) meta.note_edit = noteEdit;
    if (removesImages && input.remove_image_asset_ids.includes(meta.viewing_copy?.source_asset_id)
      && !assets.some(asset => (typeof asset === 'string' ? asset : asset.id) === meta.viewing_copy.source_asset_id)) {
      delete meta.viewing_copy;
    }
    if (addingCaption) {
      // The old body was speech. Move those exact words into its existing
      // provenance, including timing and any corrections, before replacing it.
      meta.text_layer = 'original_text';
      meta.transcript = { ...record.meta.transcript, text:record.text };
    } else if (Object.hasOwn(input, 'transcript_text')) {
      if (Object.hasOwn(input, 'text')) fail(400, 'invalid_edit', 'Edit either the original words or the transcript at a time.');
      if (typeof input.transcript_text !== 'string' || Buffer.byteLength(input.transcript_text) > 1024 * 1024) fail(413, 'transcript_too_large', 'Transcript text must be at most 1 MiB.');
      if (!record.meta.transcript?.derived || (!bodyDerived && typeof record.meta.transcript.text !== 'string')) fail(409, 'transcript_missing', 'Create a transcript before correcting it.');
      meta.transcript = { ...record.meta.transcript, text: input.transcript_text, edited: true };
      if (bodyDerived) value.text = input.transcript_text;
      meta.text_sha256 = sha(value.text);
    } else if (Object.hasOwn(input, 'text') && value.text !== record.text && bodyDerived && record.meta.transcript?.derived) {
      meta.transcript = { ...record.meta.transcript, text: value.text, edited: true };
    }
    if (Object.hasOwn(input, 'voice_correction_asset_id')) {
      const source = input.voice_correction_asset_id;
      const audio = record.assets.filter(asset => asset.mime_type?.startsWith('audio/'));
      if (!Object.hasOwn(input, 'text') || record.text || record.meta.transcript || audio.length !== 1 ||
          !uuid(source) || audio[0].id !== source || !assets.some(a => a.id === source))
        fail(409, 'voice_source_changed', 'Review the saved recording before correcting its text.');
      meta.text_layer = 'derived_transcript';
      meta.transcript = {text:value.text, derived:true, edited:true, provider:'user-edited', original_asset_id:source};
    }
    if (Object.hasOwn(input, 'append_transcripts')) {
      // Bind each new transcript to an audio original admitted by this edit.
      const additions = input.append_transcripts;
      const invalid = () => fail(400, 'invalid_transcripts', 'Choose newly attached audio and a transcript for each recording.');
      if (!Array.isArray(additions) || !additions.length || additions.length > 20 || !input.append_asset_ids) invalid();
      const prior = meta.transcript;
      const sources = { ...meta.transcripts };
      if (prior?.original_asset_id) sources[prior.original_asset_id] = { ...prior, text: prior.text ?? record.text };
      const ids = new Set(Array.isArray(prior?.original_asset_ids) ? prior.original_asset_ids : (prior?.original_asset_id ? [prior.original_asset_id] : []));
      const texts = [prior?.text ?? (bodyDerived ? value.text : '')];
      let edited = !!prior?.edited;
      for (const entry of additions) {
        const id = entry?.original_asset_id;
        if (!uuid(id) || !input.append_asset_ids.includes(id) || ids.has(id) ||
            record.assets.some(asset => (asset.id || asset) === id) ||
            !assets.some(asset => asset.id === id && asset.mime_type?.startsWith('audio/')) ||
            typeof entry.text !== 'string' || !entry.text.trim() || !['doubao','user-edited'].includes(entry.provider)) invalid();
        ids.add(id);
        const corrected = entry.edited === true || entry.provider === 'user-edited';
        edited ||= corrected;
        sources[id] = { text: entry.text, provider: entry.provider, original_asset_id: id, derived: true, stream: true, ...(corrected ? {edited:true} : {}) };
        texts.push(entry.text);
      }
      meta.transcript = ids.size === 1 && !prior ? sources[[...ids][0]] : {
        text: texts.filter(Boolean).join('\n\n'), provider: 'multiple', derived: true, original_asset_ids: [...ids], ...(edited ? {edited:true} : {})
      };
      if (ids.size > 1) meta.transcripts = sources;
      if (bodyDerived || !value.text) {
        value.text = meta.transcript.text;
        meta.text_layer = 'derived_transcript';
        meta.text_sha256 = sha(value.text);
      } else {
        meta.text_layer = 'original_text';
      }
    }
    if (restoredSpeech) {
      meta.transcript = restoredSpeech.transcript;
      meta.transcript_restoration = {from_version:restoredSpeech.version, to_version:version, original_asset_id:restoredSpeech.assetID};
    } else if (reviewedVoice || Object.hasOwn(input, 'transcript_text') || Object.hasOwn(input, 'append_transcripts') ||
        (bodyDerived && value.text !== record.text && !addingCaption)) {
      delete meta.transcript_restoration;
    }
    if (reviewedVoice) {
      meta.transcript = reviewedVoice.transcript;
      if (reviewedVoice.transcripts) meta.transcripts = reviewedVoice.transcripts;
      meta.transcription_failed = false;
    }
    if (meta.transcript?.edited && meta.transcript.cues) {
      const { cues, ...correctedTranscript } = meta.transcript;
      meta.transcript = correctedTranscript;
    }
    if (Buffer.byteLength(json(meta)) > 1024 * 1024) fail(400, 'invalid_meta', 'Record metadata is invalid or too large.');
    this.db.prepare('UPDATE records SET text=?,tags=?,meta=?,assets=?,version=?,updated_at=? WHERE id=? AND user_id=?').run(value.text, json(value.tags), json(meta), json(assets), version, updated_at, id, user);
    return this.saveRecordRevision(user, id, version, { refreshLibrary: true });
  }
  getNoteEditProposal(user, messageId) {
    validateID(messageId);
    const message = this.db.prepare(`SELECT m.id,m.text,m.sources,m.conversation_id,r.input FROM messages m
      JOIN runs r ON r.user_id=m.user_id AND r.conversation_id=m.conversation_id AND r.message_id=m.id
      WHERE m.user_id=? AND m.id=? AND m.role='assistant' AND m.status='complete' AND r.status='complete' AND r.kind='conversation'
      ORDER BY r.rowid DESC LIMIT 1`).get(user, messageId);
    const input = message && parsed(message.input);
    const text = input && completedNoteEdit(message.text, input, parsed(message.sources));
    if (!text) fail(404, 'note_edit_unavailable', 'This reply has no confirmed note suggestion.');
    const target = input.note_edit_target;
    this.requireAgentSource(user, target.record_id);
    const original = this.#savedRecordVersion(user, target.record_id, target.version);
    if (sha(json(original)) !== target.source_hash) fail(409, 'note_edit_source_changed', 'The original version for this suggestion is unavailable.');
    const {text:baseText}=recordTextLayer(original, 'original_text');
    return { message, target, text, baseText };
  }
  deleteRecord(user, id, input = {}, key) {
    const payload = Object.hasOwn(input, 'expected_version') ? { expected_version: input.expected_version } : {};
    const expectedUpdate = expectedRecordUpdate(input);
    if (expectedUpdate) payload.expected_updated_at = expectedUpdate;
    if (Object.hasOwn(input, 'cancel_voice_job_id')) {
      if (payload.expected_version == null || typeof input.cancel_voice_job_id !== 'string' ||
          !/^[a-f0-9-]{36}$/i.test(input.cancel_voice_job_id)) {
        fail(400, 'invalid_voice_job', 'Choose the exact transcription and note version.');
      }
      payload.cancel_voice_job_id = input.cancel_voice_job_id;
    }
    let retired = false;
    if (Object.hasOwn(payload, 'expected_version') && (!Number.isSafeInteger(payload.expected_version) || payload.expected_version < 1)) fail(400, 'invalid_version', 'Choose a saved record version.');
    const result=this.receipt(user, 'records:delete:' + id, key, payload, () => {
      const record = this.getCurrentRecord(user, id);
      if (Object.hasOwn(payload, 'expected_version') && payload.expected_version !== record.version) fail(409, 'version_conflict', 'This original has a newer version. Review it before deleting.');
      if (expectedUpdate && record.updated_at !== expectedUpdate) fail(409, 'stale_deletion', 'This original was restored. Review it before deleting.');
      if (this.activeRecordTranscriptions?.has(user + ':' + id)) fail(409, 'record_busy', 'Finish transcription of this original before deleting it.');
      if (this.voiceJobs?.retireForTrash) {
        retired = this.voiceJobs.retireForTrash(user, id, payload.expected_version, payload.cancel_voice_job_id);
      } else if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='record_voice_jobs'").get() &&
          this.db.prepare("SELECT 1 FROM record_voice_jobs WHERE user_id=? AND record_id=? AND status IN ('queued','processing')").get(user,id)) {
        fail(409, 'record_busy', 'Finish transcription of this original before deleting it.');
      }
      const pending = this.db.prepare("SELECT input FROM runs WHERE user_id=? AND status IN ('pending','running','awaiting_approval','waiting_for_agent')").all(user);
      for (const row of pending) {
        const value = parsed(row.input);
        const references = [...(value.sources || []), ...(value.context_sources || []), ...(value.memory_sources || []),
          ...(value.space_references || []), ...(value.conversation_record_sources || []), ...(value.card_record_sources || [])];
        if (value.record_id === id || references.some(source => source.record_id === id)) fail(409, 'record_busy', 'Finish active work on this original before deleting it.');
      }
      const deleted_at = this.recordTrash.deletionTime(id);
      this.voiceJobs?.detachTerminalJobs?.(user, id);
      const retention=this.recordTrash.admit(user,id,deleted_at);
      this.db.prepare('UPDATE records SET deleted_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL').run(deleted_at, id, user);
      const sync_seq=this.event(user, 'record', id, { id, deleted_at, version: record.version }, 'delete');
      return { deleted: true, record_id: id, version: record.version,...retention,sync_seq };
    });
    // Do not interrupt recognition on a failed or rolled-back deletion.
    if (retired) this.voiceJobs.abortRetired(payload.cancel_voice_job_id);
    const current=this.db.prepare('SELECT deleted_at FROM records WHERE id=? AND user_id=?').get(id,user);
    if(result.deleted_at&&current?.deleted_at!==result.deleted_at)fail(409,'stale_deletion','This deletion was already restored or replaced. Refresh your notes.');
    if(result.expires_at&&Date.parse(result.expires_at)<=this.recordTrash.clock().getTime())fail(410,'trash_expired','The seven-day recovery period has ended.');
    return result;
  }
  listTrashedRecords(user,options,view){return this.recordTrash.list(user,options,view);}
  restoreRecord(user,id,input,key){validateID(id);return this.recordTrash.restore(user,id,input,key);}
  beginRecordTranscription(user, id, expectedVersion) {
    // Validation and acquisition are synchronous with deletion's transaction;
    // no provider await can leave a saved original unprotected between them.
    const record = this.voiceRecord(user, id, expectedVersion);
    const identity = user + ':' + id;
    this.activeRecordTranscriptions ||= new Set();
    if (this.activeRecordTranscriptions.has(identity)) fail(429, 'voice_busy', 'This recording is already being transcribed. Try again shortly.', true);
    this.activeRecordTranscriptions.add(identity);
    let released = false;
    return { record, release: () => { if (!released) { released = true; this.activeRecordTranscriptions.delete(identity); } } };
  }
  voiceRecord(user, id, expectedVersion) {
    const record = this.getCurrentRecord(user, id);
    if (record.version !== expectedVersion) fail(409, 'version_conflict', 'This recording has a newer version. Open it before transcribing.');
    if (record.meta.transcript?.edited || String(record.meta.transcript?.provider || '').endsWith('-edited'))
      fail(409, 'edited_transcript', 'Keep your correction. Request a separate transcription for review.');
    if (record.kind !== 'audio' || !record.assets?.length) fail(422, 'voice_required', 'Choose an original audio recording.');
    // The direct endpoint replaces the body. Legacy inference alone cannot authorize that write.
    if (record.meta.transcript_placement === 'attachment' ||
        (record.text && record.meta.text_layer !== 'derived_transcript')) fail(409, 'original_caption', 'Keep the original written caption. Transcription cannot replace it.');
    return record;
  }
  saveRecordTranscript(user, id, expectedVersion, transcript, assetID, key, expectedUpdate) {
    return this.receipt(user, 'records:transcript:' + id, key, { expected_version: expectedVersion, ...(expectedUpdate ? { expected_updated_at: expectedUpdate } : {}) }, () => {
      const record = this.voiceRecord(user, id, expectedVersion);
      if (!record.assets.some(asset => asset.id === assetID)) fail(422, 'invalid_asset', 'The transcript must belong to this recording.');
      if (transcript?.derived !== true || typeof transcript.text !== 'string' || !transcript.text.trim() || !['doubao', 'whisper'].includes(transcript.provider)) fail(422, 'voice_no_speech', 'No speech was found. The original recording is saved.');
      const meta = { ...record.meta, text_layer: 'derived_transcript', transcription_failed: false, transcript: { provider: transcript.provider, derived: true, original_asset_id: assetID }, text_sha256: sha(transcript.text), parent_version: record.version };
      delete meta.transcript_restoration;
      const result = { ...record, text: transcript.text, meta, version: record.version + 1, updated_at: now() };
      this.db.prepare('UPDATE records SET text=?,meta=?,version=?,updated_at=? WHERE id=? AND user_id=?').run(result.text, json(meta), result.version, result.updated_at, id, user);
      this.indexTags(result);
      const snapshot = contentSnapshot(result);
      this.db.prepare('INSERT INTO revisions VALUES(?,?,?,?,?)').run(id, user, result.version, json(snapshot), sha(json(snapshot)));
      this.recordRevised(user,result,{voiceCompletion:true});
      this.event(user, 'record', id, result);
      return result;
    });
  }
  asset(user, id) { const row = this.db.prepare('SELECT * FROM assets WHERE id=? AND user_id=?').get(id, user); if (!row) fail(404, 'not_found', 'Asset not found.'); return { ...row, url: '/api/v1/assets/' + row.id }; }
  refreshAssetTextNotes(user, assetId) {
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='note_fulltext_pending'").get()) return;
    const affected = this.db.prepare(`SELECT DISTINCT r.id FROM records r, json_each(r.assets) a
      WHERE r.user_id=? AND r.deleted_at IS NULL
        AND (CASE WHEN json_type(a.value)='object' THEN json_extract(a.value,'$.id') ELSE a.value END)=?`).all(user, assetId);
    for (const row of affected) {
      this.db.prepare(`DELETE FROM note_fulltext WHERE note_fulltext MATCH 'record_id : "'||?||'"' AND record_id=? AND user_id=?`).run(row.id, row.id, user);
      this.db.prepare('INSERT OR IGNORE INTO note_fulltext_pending(record_id,user_id) VALUES(?,?)').run(row.id, user);
    }
  }
  saveAssetText(user, assetId, provider, text) {
    const asset = this.asset(user, assetId);
    const prior = this.db.prepare('SELECT provider,text FROM asset_texts WHERE asset_id=? AND user_id=?').get(asset.id, user);
    this.db.prepare(`INSERT INTO asset_texts(asset_id,user_id,provider,text,updated_at) VALUES(?,?,?,?,?)
      ON CONFLICT(asset_id) DO UPDATE SET provider=excluded.provider,text=excluded.text,updated_at=excluded.updated_at`)
      .run(asset.id, user, provider, text, now());
    this.refreshAssetTextNotes(user, asset.id);
    if (!prior || prior.provider !== provider || prior.text !== text) {
      this.event(user, 'asset_text', asset.id, { asset_id: asset.id, user_id: user, provider, text });
    }
    return { asset_id: asset.id, provider, characters: [...text].length };
  }
  deleteAssetText(user, assetId) {
    const asset = this.asset(user, assetId);
    const result = this.db.prepare('DELETE FROM asset_texts WHERE asset_id=? AND user_id=?').run(asset.id, user);
    if (result.changes) {
      this.refreshAssetTextNotes(user, asset.id);
      this.event(user, 'asset_text', asset.id, { asset_id: asset.id, user_id: user }, 'delete');
    }
    return result.changes > 0;
  }
  captureAssetText(user, id, bytes) {
    try {
      const asset = this.asset(user, id);
      const extracted = extractAttachmentText({ filename: asset.filename, mimeType: asset.mime_type, bytes });
      if (!extracted) return null;
      this.saveAssetText(user, id, extracted.provider, extracted.text);
      return extracted;
    } catch { return null; }
  }
  createAsset(user, { filename, mimeType = 'application/octet-stream', bytes } = {}) {
    if (typeof filename !== 'string' || !filename || filename.length > 512 || /[\r\n\0]/.test(filename)) fail(400, 'invalid_filename', 'Use a short original filename.');
    if (!Buffer.isBuffer(bytes) || !bytes.length) fail(400, 'empty_asset', 'The original file is empty.');
    const mime = String(mimeType).split(';')[0].trim().slice(0, 120) || 'application/octet-stream';
    const hash = sha(bytes);
    const find = this.db.prepare('SELECT id FROM assets WHERE user_id=? AND sha256=? AND filename=?');
    const finish = asset => { this.captureAssetText(user, asset.id, bytes); this.recordTrash?.holdUpload?.(user, asset.id); return asset; };
    const existing = find.get(user, hash, filename);
    if (existing) return finish(this.asset(user, existing.id));
    const directory = join(this.directory, 'assets', user); mkdirSync(directory, { recursive: true, mode: 0o700 });
    const target = join(directory, hash), temporary = target + '.' + randomUUID() + '.tmp';
    let promoted = false;
    try {
      writeFileSync(temporary, bytes, { mode: 0o600, flag: 'wx' });
      renameSync(temporary, target); promoted = true;
      const prior = find.get(user, hash, filename);
      if (prior) return finish(this.asset(user, prior.id));
      const id = randomUUID();
      this.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(id, user, hash, filename, mime, bytes.length, target, now());
      return finish(this.asset(user, id));
    } finally {
      if (!promoted) try { unlinkSync(temporary); } catch {}
    }
  }
  primaryConversation(user) {
    let row = this.db.prepare('SELECT * FROM conversations WHERE user_id=? AND is_primary=1').get(user);
    if (!row) { const id = randomUUID(); this.db.prepare('INSERT INTO conversations VALUES(?,?,?,?,1)').run(id, user, 'With Tormie', now()); row = this.db.prepare('SELECT * FROM conversations WHERE id=?').get(id); this.event(user, 'conversation', id, row); }
    return row;
  }
  conversation(user, id) { const row = id ? this.db.prepare('SELECT * FROM conversations WHERE user_id=? AND id=?').get(user, id) : this.primaryConversation(user); if (!row) fail(404, 'not_found', 'Conversation not found.'); return row; }
  validateSources(user, sources = [], { includeInspectedRange = false } = {}) {
    if (!Array.isArray(sources) || sources.length > 20) fail(400, 'invalid_sources', 'Use at most 20 source references.');
    return sources.map(source => this.#validatedSource(user, source, includeInspectedRange).reference);
  }
  readAgentSourceRevision(user, recordID, version) {
    return this.#validatedSource(user, { record_id: recordID, version, quote: '' }, false);
  }
  #validatedSource(user, source, includeInspectedRange) {
    this.requireAgentSource(user, source.record_id);
    const record = this.getCurrentRecord(user, source.record_id);
    const version = source.version || record.version;
    const row = this.db.prepare('SELECT snapshot,hash FROM revisions WHERE user_id=? AND record_id=? AND version=?').get(user, record.id, version);
    if (!row) fail(409, 'source_version_missing', 'The cited source version is unavailable.');
    const original = parsed(row.snapshot);
    const bodyDerived = derivedRecordBody(original);
    const derived = bodyDerived || source.coordinate === 'derived_transcript';
    const sourceText = derived && !bodyDerived ? original.meta?.transcript?.text : original.text;
    const quote = source.quote ?? sourceText;
    const range = includeInspectedRange ? source.range_codepoints : undefined;
    if (typeof sourceText !== 'string' || typeof quote !== 'string' || (range === undefined && !sourceText.includes(quote))) fail(400, 'invalid_source_quote', 'A source quote must match the cited version.');
    if (range !== undefined && !matchesSourceRange(sourceText, quote, range)) fail(409, 'invalid_source_range', 'The inspected passage does not match this saved version.');
    const purpose = source.purpose || 'reference';
    if (!['reference', 'attachment'].includes(purpose)) fail(400, 'invalid_source_purpose', 'Unknown source purpose.');
    if (purpose === 'attachment' && !original.assets?.length) fail(400, 'invalid_attachment', 'An attachment needs an original media file.');
    let viewingAsset;
    const view = original.meta?.viewing_copy;
    if (view?.derived === true && original.assets?.some(asset => asset.id === view.source_asset_id)) {
      const {path, ...ownedView} = this.asset(user, view.asset_id); viewingAsset = ownedView;
    }
    const reference = { ...(viewingAsset ? {viewing_asset: viewingAsset} : {}), record_id: record.id, version, quote, source_hash: row.hash, coordinate: derived ? 'derived_transcript' : 'original_text',
      ...(range === undefined ? {} : { range_codepoints: range.slice(), captured_at: original.captured_at }),
      kind: original.kind, purpose, ...(original.assets?.length ? { assets: original.assets.map(({path, ...asset}) => asset) } : {}) };
    return { original, reference };
  }
  message(row) {
    if (!row) return null;
    const actions = this.db.prepare('SELECT actor,emoji,updated_at,revision FROM message_reactions WHERE user_id=? AND message_id=? ORDER BY actor').all(row.user_id,row.id)
      .map(action => ({...action, type:action.emoji === null ? 'message.reaction.remove' : 'message.reaction.set', message_id:row.id}));
    const message = { ...row, sources: typeof row.sources === 'string' ? parsed(row.sources) : row.sources,
      reaction_version:Math.max(0,...actions.map(action=>action.revision)), reactions:actions.filter(action=>action.emoji !== null), reaction_actions:actions };
    if (row.role !== 'assistant') {
      const reply=this.db.prepare("SELECT target_id,json_extract(evidence,'$.requiresSpace') requires_space,json_extract(evidence,'$.card_handoff') card_handoff FROM message_replies WHERE user_id=? AND message_id=?").get(row.user_id,row.id);
      if(reply){message.reply_to_message_id=reply.target_id;if(reply.requires_space)message.context_requires_space=true;if(reply.card_handoff)message.card_handoff=true;}
      return message;
    }
    const call=this.db.prepare('SELECT model,seconds FROM message_voice_calls WHERE user_id=? AND message_id=?').get(row.user_id,row.id);
    if(call)message.voice_call=call;
    const author=this.db.prepare('SELECT agent_id,name FROM message_agent_authors WHERE message_id=? AND user_id=?').get(row.id,row.user_id);
    const authored=author?{...message,agent_id:author.agent_id,agent_name:author.name}:message;
    const run = this.db.prepare("SELECT id,input FROM runs WHERE user_id=? AND message_id=? AND status='complete' ORDER BY rowid DESC LIMIT 1").get(row.user_id,row.id);
    if (!run) return authored;
    const input = parsed(run.input);
    let remotePayload,remoteCalls;
    if (input.remote_chat === true && this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='remote_chat_tasks'").get()) {
      const task=this.db.prepare('SELECT id,payload FROM remote_chat_tasks WHERE user_id=? AND run_id=?').get(row.user_id,run.id);
      if (task) {
        remotePayload=parsed(task.payload);
        if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='remote_agent_tool_calls'").get()) remoteCalls=this.db.prepare("SELECT name,status,result FROM remote_agent_tool_calls WHERE user_id=? AND task_id=? AND status='complete'").all(row.user_id,task.id);
      }
    }
    const citationSources=projectCitationSources({sources:message.sources,input,remotePayload,remoteCalls});
    if (completedNoteEdit(message.text, input, message.sources)) authored.note_edit_proposal = true;
    return {...authored,
      ...(input.answer_view ? {[privateAnswerView]:input.answer_view} : {}),
      ...(Array.isArray(input.voice_replies) && input.voice_replies.length ? {voice_replies:input.voice_replies.filter(item=>item&&typeof item.asset_id==='string').slice(0,4)} : {}),
      ...(input.message_id ? {trigger_message_id:input.message_id} : {}),
      ...(input.note_grounding_receipt?.source_scope==='reply' ? {source_scope:'reply'} : {}),
      ...(input.scoped_analysis?{analysis_coverage:input.scoped_analysis.coverage}:{}),...(citationSources !== undefined ? {citation_sources:citationSources} : {}),context_revision:admittedRunContextRevision(input)??null,memory_space_version:input.memory_space_version??null,history_sources:input.history_sources||[],...(input.context_requires_space?{context_requires_space:true}:{}),conversation_sources:input.conversation_sources||[],memory_manifest:input.memory_manifest||[],agent_id:author?.agent_id || input.agent_id || 'tormie',agent_name:author?.name || input.agent_name || (input.agent_id && input.agent_id!=='tormie'?null:'Tormie'),space_version:input.space_version ?? null,memory_sources:input.memory_sources || []};
  }
  setMessageReaction(user, id, emoji, actor = 'user') {
    validateID(id); emoji = reactionEmoji(emoji);
    if (!['user','assistant'].includes(actor)) fail(400,'invalid_reaction_actor','Unknown reaction author.');
    const row = this.db.prepare('SELECT * FROM messages WHERE id=? AND user_id=?').get(id,user);
    if (!row) fail(404,'not_found','Message not found.');
    const date = now();
    const revision = Number(this.db.prepare('SELECT COALESCE(MAX(revision),0)+1 AS next FROM message_reactions WHERE user_id=? AND message_id=?').get(user,id).next);
    this.db.prepare(`INSERT INTO message_reactions(message_id,user_id,actor,emoji,updated_at,revision) VALUES(?,?,?,?,?,?)
      ON CONFLICT(message_id,actor) DO UPDATE SET emoji=excluded.emoji,updated_at=excluded.updated_at,revision=excluded.revision WHERE message_reactions.user_id=excluded.user_id`).run(id,user,actor,emoji,date,revision);
    const message = this.message(row);
    this.event(user,'message',id,message);
    return {message,action:{type:emoji === null ? 'message.reaction.remove':'message.reaction.set',message_id:id,actor,emoji,updated_at:date}};
  }
  insertMessage(user, input, role = 'user', reply = null, options) {
    const id = this.#insertMessage(user, input, role, reply, options);
    return this.#publishMessage(user, id);
  }
  insertAssistantResult(user, input, bindRun, options) {
    if (!this.db.isTransaction) throw new Error('An assistant result requires a run transaction.');
    const id = this.#insertMessage(user, input, 'assistant', null, options);
    bindRun(id);
    return this.#publishMessage(user, id);
  }
  #publishMessage(user, id) {
    const message = this.message(this.db.prepare('SELECT * FROM messages WHERE id=? AND user_id=?').get(id, user));
    this.event(user, 'message', id, message);
    return message;
  }
  #insertMessage(user, input, role, reply, { includeInspectedRange = false } = {}) {
    const text = input.text ?? ''; if (typeof text !== 'string' || Buffer.byteLength(text) > (role==='assistant'?MAX_ASSISTANT_BYTES:256000) || (!text.trim() && !input.sources?.length)) fail(400, 'invalid_message', 'A message needs bounded text or a reference.');
    const conversation = this.conversation(user, input.conversation_id); const sources = this.validateSources(user, input.sources, { includeInspectedRange });
    // Only the server's grounded answer may designate a media match. Never
    // persist a display hint submitted on a user message or a stale revision.
    if(role==='assistant')sources.forEach((source,index)=>{
      const ref=input.sources[index];
      if(source.assets?.length && ref.source_hash===source.source_hash &&
          ['image','audio','video','file','attachment'].includes(ref.matched_media))source.matched_media=ref.matched_media;
    });
    const id = input.id ? validateID(input.id) : randomUUID();
    // All clients and cursors order by (created_at, id). Random UUIDs cannot
    // break ties in acceptance order, so advance the conversation clock on collision.
    const last = this.db.prepare('SELECT created_at FROM messages WHERE user_id=? AND conversation_id=? ORDER BY created_at DESC,id DESC LIMIT 1').get(user, conversation.id);
    const wallTime = now();
    const created_at = last?.created_at >= wallTime ? new Date(Date.parse(last.created_at) + 1).toISOString() : wallTime;
    this.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?)').run(id, user, conversation.id, role, text, json(sources), created_at, 'complete');
    if(role==='assistant'&&typeof input.agent_id==='string'&&typeof input.agent_name==='string'&&input.agent_name.trim()&&Buffer.byteLength(input.agent_name)<=120) {
      if(input.agent_id!=='tormie')validateID(input.agent_id);
      this.db.prepare('INSERT INTO message_agent_authors(message_id,user_id,agent_id,name) VALUES(?,?,?,?)').run(id,user,input.agent_id,input.agent_name);
    }
    if(reply)this.db.prepare('INSERT INTO message_replies(message_id,user_id,target_id,evidence) VALUES(?,?,?,?)').run(id,user,reply.target_id,json(reply.evidence));
    this.db.prepare('UPDATE conversations SET updated_at=? WHERE id=?').run(created_at, conversation.id);
    return id;
  }
  createMessage(user, input, key) { return this.receipt(user, 'messages:create', key, input, () => this.insertMessage(user, input)); }
  listMessages(user, { conversation_id, limit = 60, cursor = null, around = null } = {}) {
    const conversation = this.conversation(user, conversation_id); limit = Math.min(100, Math.max(1, Number(limit) || 60));
    const where = ['user_id=?', 'conversation_id=?']; const args = [user, conversation.id];
    let offset = 0;
    if (around) {
      if (cursor) fail(400, 'invalid_message_context', 'Choose a message context or an earlier page.');
      validateID(around);
      const anchor = this.db.prepare('SELECT created_at,id FROM messages WHERE id=? AND user_id=? AND conversation_id=?').get(around, user, conversation.id);
      if (!anchor) fail(404, 'not_found', 'Message not found in this conversation.');
      const newer = this.db.prepare('SELECT count(*) n FROM messages WHERE user_id=? AND conversation_id=? AND (created_at > ? OR (created_at = ? AND id > ?))').get(user, conversation.id, anchor.created_at, anchor.created_at, anchor.id).n;
      offset = Math.max(0, newer - Math.floor(limit / 2));
    }
    if (cursor) { let p; try { p = parsed(Buffer.from(cursor, 'base64url').toString()); } catch { fail(400, 'invalid_cursor', 'Invalid message cursor.'); } if (!Array.isArray(p) || p.length !== 2) fail(400, 'invalid_cursor', 'Invalid message cursor.'); where.push('(created_at < ? OR (created_at = ? AND id < ?))'); args.push(p[0], p[0], p[1]); }
    const rows = this.db.prepare(`SELECT * FROM messages WHERE ${where.join(' AND ')} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`).all(...args, limit + 1, offset);
    const list = rows.slice(0, limit); const last = list.at(-1);
    return { conversation_id: conversation.id, ...(around ? { around_message: around } : {}), messages: list.reverse().map(row => this.message(row)), next_cursor: rows.length > limit ? Buffer.from(json([last.created_at, last.id])).toString('base64url') : null };
  }
  sync(user, cursor = '0', limit = 100, { compactLargeMessages = false } = {}) {
    if (!/^\d+$/.test(String(cursor)) || !Number.isSafeInteger(Number(cursor))) fail(400, 'invalid_cursor', 'Invalid sync cursor.');
    limit = Math.min(100, Math.max(1, Number(limit) || 100));
    const rows = this.db.prepare(`SELECT c.*, r.deleted_at current_record_deleted_at, t.restored_at current_restore
      FROM changes c
      LEFT JOIN records r ON c.entity='record' AND r.id=c.id AND r.user_id=c.user_id
      LEFT JOIN record_trash t ON c.operation='delete' AND r.deleted_at IS NULL
        AND t.record_id=r.id AND t.user_id=r.user_id AND t.purged_at IS NULL
      WHERE c.user_id=? AND c.seq>? ORDER BY c.seq LIMIT ?`).iterate(user, Number(cursor), limit + 1);
    const changes = [];
    let bytes = 0;
    let hasMore = false;
    for (const row of rows) {
      if (changes.length >= limit) { hasMore = true; break; }
      const deleted=row.current_record_deleted_at;
      // Mac applies only records and asset text here. A single message can
      // expand many full citations beyond its decoder limit. Keep its sequence.
      const compact = compactLargeMessages && row.entity === 'message' && Buffer.byteLength(row.data) > SYNC_PAGE_BYTES;
      const data = deleted ? { id: row.id, deleted_at: deleted }
        : compact ? { id: row.id, invalidated: true } : parsed(row.data);
      // A separate records read can already have observed an Undo beyond
      // this page. Keep the historical event and cursor, never its old body.
      if (row.current_restore && !deleted) data.restored_at=row.current_restore;
      const change = {seq:row.seq,entity:row.entity,id:row.id,operation:deleted?'delete':row.operation,data};
      // The native client limits decoded JSON. Keep events atomic and always
      // return the first one so an unusually large event cannot stall a cursor.
      bytes += Buffer.byteLength(json(change));
      if (changes.length && bytes > SYNC_PAGE_BYTES) { hasMore = true; break; }
      changes.push(change);
    }
    return { changes, cursor: String(changes.at(-1)?.seq || cursor), has_more: hasMore, server_time: now() };
  }
  run(row) { return row ? { ...row, input: undefined, metrics: parsed(row.metrics), error: row.error ? parsed(row.error) : null } : null; }
}
