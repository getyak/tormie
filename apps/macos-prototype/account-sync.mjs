import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { serviceOrigin, serviceRequest, defaultServiceOrigin } from './service-transport.mjs';
import { SessionVault } from './session-vault.mjs';
import { LocalStore } from './local-store.mjs';

const normalizedEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const equalIdentity = (a, b) => a?.id === b?.id && normalizedEmail(a?.email) && normalizedEmail(a?.email) === normalizedEmail(b?.email);
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
const validUUID = value => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);

export function normalizeRecord(remote) {
  if (!validUUID(remote?.id) || typeof remote.text !== 'string' || !Number.isSafeInteger(remote.version) || remote.version < 1) throw failure('An unreadable record was received.', 502);
  const derivedTranscript = remote.meta?.text_layer === 'derived_transcript' || remote.meta?.textLayer === 'derived_transcript' || (remote.meta?.source === 'ios' && remote.kind === 'audio' && remote.meta?.transcript?.derived === true && !remote.meta?.text_layer && !remote.meta?.textLayer);
  return { id: remote.id, text: remote.text, version: remote.version, versions: [], kind: remote.kind || 'text',
    createdAt: remote.captured_at || remote.created_at, updatedAt: remote.updated_at || remote.created_at,
    tags: Array.isArray(remote.tags) ? remote.tags : [], assets: Array.isArray(remote.assets) ? remote.assets : [],
    derivedTranscript, sourceLayer: derivedTranscript ? 'derived_transcript' : 'original_text',
    cloud: true, syncState: 'synced', synthetic: ['macos-acceptance', 'macos-example'].includes(remote.meta?.source) };
}

export function mergeRemoteRecord(store, remote, seq = null) {
  if (!remote || !validUUID(remote.id)) return;
  if (store.data.owner?.id && remote.user_id !== store.data.owner.id) throw failure('A record could not be verified for this workspace.', 502);
  const incoming = normalizeRecord(remote); const index = store.data.records.findIndex(record => record.id === incoming.id);
  const current = store.data.records[index];
  if (current?.cloudSeq && seq !== null && current.cloudSeq >= seq) return;
  if (current && current.version > incoming.version) { if (seq !== null) current.cloudSeq = seq; return; }
  if (current?.pendingEdit) incoming.pendingEdit = current.pendingEdit;
  const rejected = store.data.outbox?.find(item => item.recordId === remote.id && item.kind === 'create' && item.status === 'conflict');
  if (rejected) { incoming.pendingOriginal = rejected.payload.text; incoming.syncState = 'conflict'; }
  incoming.versions = current?.versions || [];
  if (current && current.version < incoming.version) incoming.versions.push({ text: current.text, version: current.version });
  if (seq !== null) incoming.cloudSeq = seq;
  else if (current?.cloudSeq) incoming.cloudSeq = current.cloudSeq;
  if (index < 0) store.data.records.push(incoming); else store.data.records[index] = incoming;
}

export class AccountSync {
  constructor({ directory, activate, changed, checked = async () => {}, removed = async () => {}, vault, origin, request, startDemo = false }) {
    this.directory = directory; this.activate = activate; this.changed = changed; this.checked = checked; this.removed = removed; this.origin = serviceOrigin(origin || process.env.TORMIE_SERVICE_URL || defaultServiceOrigin);
    this.request = request || serviceRequest; this.vault = vault || new SessionVault(process.env.TORMIE_KEYCHAIN_HELPER, this.origin);
    this.settingsPath = join(directory, 'account-state.json'); this.settings = existsSync(this.settingsPath) ? JSON.parse(readFileSync(this.settingsPath, 'utf8')) : { mode: startDemo ? 'demo' : 'signed_out', requiresSignIn: false };
    this.epoch = 0; this.session = null; this.store = null; this.controller = new AbortController(); this.vaultQueue = Promise.resolve(); this.syncing = false;
    this.providers = {}; this.configurationLoading = true; this.status = this.settings.mode === 'demo' ? 'demo' : 'restoring'; this.syncStatus = 'idle'; this.error = null; this.oauthAttempt = null;
  }
  saveSettings() { writeFileSync(this.settingsPath, JSON.stringify(this.settings), { mode: 0o600 }); }
  get workspaceKey() { return this.status === 'demo' ? 'demo' : this.session && this.store ? 'account:' + createHash('sha256').update(this.origin + '\n' + this.session.user.id).digest('hex').slice(0, 32) : 'signed-out'; }
  public() { return { status: this.status, workspaceKey: this.workspaceKey, generation: this.epoch, email: this.session?.user.email || null, lastEmail: this.settings.lastEmail || '', providers: this.providers, configurationLoading: this.configurationLoading,
    syncStatus: this.syncStatus, error: this.error, total: this.store?.data.cloudSync?.total || 0, loaded: this.store?.data.records.length || 0,
    pendingUploads: this.store?.data.outbox?.filter(item => item.status !== 'conflict').length || 0, needsReview: this.store?.data.outbox?.filter(item => item.status === 'conflict').length || 0, lastSyncedAt: this.store?.data.cloudSync?.lastSyncedAt || null };
  }
  notify() { this.changed(); }
  current(epoch, store = this.store) { return this.epoch === epoch && (!store || store === this.store); }
  async discover() {
    this.configurationLoading = true; this.notify();
    try { const result = await this.request(this.origin, 'config'); this.providers = result.auth?.providers || {}; }
    catch { this.error = 'Couldn’t connect to Tormie. Check your connection and try again.'; }
    finally { this.configurationLoading = false; this.notify(); }
  }
  async vaultAction(action, value, epoch) {
    const operation = this.vaultQueue.then(() => this.epoch === epoch ? this.vault[action](value) : null);
    this.vaultQueue = operation.catch(() => {}); return operation;
  }
  async begin(status) {
    this.epoch++; this.controller.abort(); this.controller = new AbortController(); this.oauthAttempt = null;
    this.status = status; this.session = null; this.store = null; this.error = null; this.syncStatus = 'idle';
    this.settings.mode = status === 'demo' ? 'demo' : 'signed_out'; this.settings.requiresSignIn = true; this.saveSettings();
    const epoch = this.epoch; await this.activate(null, epoch); if (epoch === this.epoch) this.notify(); return epoch;
  }
  async start() {
    void this.discover();
    if (this.settings.mode === 'demo') { await this.demo(); return; }
    if (this.settings.mode !== 'account' || this.settings.requiresSignIn) { this.status = 'signed_out'; this.notify(); return; }
    const epoch = this.epoch;
    try {
      const cached = await this.vault.read(); if (!this.current(epoch)) return;
      if (!cached || cached.origin !== this.origin || !validUUID(cached.user?.id) || normalizedEmail(cached.verifiedEmail) !== normalizedEmail(cached.user.email)) throw failure('Sign in to open your workspace.', 401);
      const unexpired = cached.expiresAt && Date.parse(cached.expiresAt) > Date.now();
      try {
        const proof = await this.request(this.origin, 'auth/session', { token: cached.token, owner: cached.user.id, signal: this.controller.signal });
        if (!this.current(epoch)) return;
        if (!equalIdentity(cached.user, proof.user)) throw failure('The account changed. Sign in again.', 401);
        await this.accept({ ...cached, expiresAt: proof.session?.expires_at || proof.expires_at || cached.expiresAt }, epoch);
      } catch (error) {
        if (!this.current(epoch)) return;
        if (error.authenticationLost || error.status === 401 || !unexpired) throw error;
        await this.accept(cached, epoch, true);
      }
    } catch {
      if (!this.current(epoch)) return;
      this.settings.requiresSignIn = true; this.settings.mode = 'signed_out'; this.saveSettings(); this.status = 'signed_out'; this.error = 'Sign in to open your saved workspace.'; this.notify();
    }
  }
  async accept(session, epoch, offline = false) {
    if (!this.current(epoch)) return;
    await this.vaultAction('save', session, epoch); if (!this.current(epoch)) return;
    const cacheKey = createHash('sha256').update(this.origin + '\n' + session.user.id).digest('hex');
    const directory = join(this.directory, 'accounts', cacheKey); mkdirSync(directory, { recursive: true, mode: 0o700 });
    const store = new LocalStore(directory, { seed: false, owner: { origin: this.origin, id: session.user.id, email: session.user.email } });
    store.data.owner = { origin: this.origin, id: session.user.id, email: session.user.email };
    store.data.cloudSync ||= { cursor: '0', total: 0, ready: false }; store.data.outbox ||= []; store.save();
    await this.activate(store, epoch); if (!this.current(epoch)) return;
    this.session = session; this.store = store; this.status = 'signed_in'; this.syncStatus = offline ? 'offline' : 'loading';
    this.settings = { mode: 'account', requiresSignIn: false, lastEmail: session.user.email }; this.saveSettings(); this.notify();
    void this.synchronize(); this.schedule();
  }
  async authenticate(body, exchange = false, epoch = this.epoch) {
    if (!exchange && (!normalizedEmail(body.email) || typeof body.password !== 'string' || !body.password)) throw failure('Enter your email and password.');
    const result = await this.request(this.origin, exchange ? 'auth/exchange' : 'auth/email/' + (body.register ? 'register' : 'login'), { method: 'POST', body: exchange ? { code: body.code, client: 'native' } : { email: body.email.trim(), password: body.password, client: 'native' }, signal: this.controller.signal });
    if (!this.current(epoch)) throw failure('This sign-in attempt is no longer active.', 409);
    if (result.confirmation_required) { this.status = 'signed_out'; this.error = 'Check your email to finish creating the account.'; this.notify(); return; }
    if (!validUUID(result.user?.id) || !normalizedEmail(result.user.email) || typeof result.access_token !== 'string' || (!exchange && normalizedEmail(result.user.email) !== normalizedEmail(body.email))) throw failure('The returned account could not be verified.', 401);
    const proof = await this.request(this.origin, 'auth/session', { token: result.access_token, owner: result.user.id, signal: this.controller.signal });
    if (!this.current(epoch)) throw failure('This sign-in attempt is no longer active.', 409);
    if (!equalIdentity(result.user, proof.user)) throw failure('The account changed while signing in.', 401);
    await this.accept({ origin: this.origin, user: proof.user, token: result.access_token, expiresAt: proof.session?.expires_at || result.expires_at, verifiedEmail: normalizedEmail(proof.user.email) }, epoch);
  }
  async login(input) {
    const epoch = await this.begin('signing_in');
    try { if (this.current(epoch)) await this.authenticate(input, false, epoch); if (!this.current(epoch)) throw failure('This sign-in attempt ended.', 409); }
    catch (error) { if (this.epoch === epoch && this.status === 'signing_in') { this.status = 'signed_out'; this.error = error.status === 401 ? 'Email or password didn’t match. Try again.' : 'Couldn’t sign in. Check your connection and try again.'; this.notify(); } throw failure(this.epoch === epoch ? this.error || 'This sign-in attempt ended.' : 'This sign-in attempt ended.', error.status || 503); }
  }
  async oauthStart(provider) {
    if (!['apple', 'google'].includes(provider) || !this.providers[provider]) throw failure('This sign-in method is unavailable.');
    const epoch = await this.begin('signing_in'); const id = randomUUID(); this.oauthAttempt = { id, epoch };
    if (!this.current(epoch)) throw failure('This sign-in attempt ended.', 409);
    const url = new URL('/api/v1/auth/' + provider + '/start', this.origin); url.searchParams.set('client', 'native'); url.searchParams.set('redirect_uri', 'tormie://auth-callback');
    return { attempt: id, url: url.href, account: this.public() };
  }
  async oauthExchange(input) {
    if (!this.oauthAttempt || input.attempt !== this.oauthAttempt.id || this.oauthAttempt.epoch !== this.epoch || typeof input.code !== 'string') throw failure('This sign-in attempt ended. Start again.', 409);
    this.oauthAttempt = null; const epoch = this.epoch;
    try { await this.authenticate(input, true, epoch); if (!this.current(epoch)) throw failure('This sign-in attempt ended.', 409); } catch { if (this.epoch === epoch && this.status === 'signing_in') { this.status = 'signed_out'; this.error = 'Couldn’t complete sign-in. Try again.'; this.notify(); } throw failure('This sign-in attempt could not finish.', 503); }
  }
  async oauthCancel(attempt) { if (this.oauthAttempt?.id === attempt) { await this.begin('signed_out'); } }
  async signOut() {
    const old = this.session; const epoch = await this.begin('signed_out');
    if (!this.current(epoch)) throw failure('The workspace changed before sign-out finished.', 409);
    this.settings.mode = 'signed_out'; this.settings.requiresSignIn = true; this.saveSettings();
    await this.vaultAction('clear', undefined, epoch).catch(() => {});
    if (old) void this.request(this.origin, 'auth/logout', { method: 'POST', body: {}, token: old.token, owner: old.user.id }).catch(() => {});
    if (!this.current(epoch)) throw failure('The workspace changed before sign-out finished.', 409);
  }
  async demo() {
    const epoch = await this.begin('restoring'); if (!this.current(epoch)) throw failure('The workspace changed.', 409);
    this.settings.mode = 'demo'; this.saveSettings(); await this.activate('demo', epoch); if (!this.current(epoch)) throw failure('The workspace changed.', 409); this.status = 'demo'; this.notify();
  }
  async signedInRequest(path, options = {}, epoch = this.epoch) {
    const session = this.session; if (!session) throw failure('Sign in to continue.', 401);
    try {
      const result = await this.request(this.origin, path, { ...options, token: session.token, owner: session.user.id, signal: this.controller.signal });
      if (this.epoch !== epoch || this.session !== session) throw failure('The account changed before this request finished.', 409);
      return result;
    } catch (error) { if (this.epoch === epoch && error.authenticationLost) { await this.signOut(); this.error = 'Your session expired. Sign in again; your local originals are kept.'; this.notify(); } throw error; }
  }
  schedule() { clearInterval(this.timer); this.timer = setInterval(() => { if (this.status === 'signed_in') void this.synchronize(); }, 4000); this.timer.unref(); }
  async synchronize() {
    if (this.syncing || !this.session || !this.store) return;
    this.syncing = true; const epoch = this.epoch; const store = this.store;
    const valid = () => this.current(epoch, store) && this.session;
    try {
      const status = store.data.cloudSync.ready ? (store.data.outbox.some(item => item.status !== 'conflict') ? 'syncing' : 'synced') : 'loading';
      if (this.syncStatus !== status) { this.syncStatus = status; this.notify(); }
      if (!store.data.cloudSync.ready) {
        const page = await this.signedInRequest('records?limit=60', {}, epoch); if (!valid()) return;
        for (const record of page.records || []) mergeRemoteRecord(store, record);
        store.data.cloudSync.total = page.total; this.persist(store); this.notify();
      }
      await this.flushOutbox(store, epoch); if (!valid()) return;
      let more = true; let pages = 0;
      while (more && valid()) {
        const page = await this.signedInRequest('sync?cursor=' + encodeURIComponent(store.data.cloudSync.cursor) + '&limit=100', {}, epoch); if (!valid()) return;
        if (!/^\d+$/.test(String(page.cursor)) || !Number.isSafeInteger(Number(page.cursor)) || Number(page.cursor) < Number(store.data.cloudSync.cursor) || (page.has_more && Number(page.cursor) === Number(store.data.cloudSync.cursor))) throw failure('The synchronization cursor could not be verified.', 502);
        // A warm empty poll has no durable or visual changes. In particular,
        // do not sort, serialize, hash and republish thousands of originals.
        if (store.data.cloudSync.ready && !page.has_more && !(page.changes || []).length
          && String(page.cursor) === store.data.cloudSync.cursor) break;
        for (const change of page.changes || []) {
          if (change.entity !== 'record') continue;
          if (change.operation === 'delete' || change.data?.deleted_at) {
            await this.removed(change.id, store); if (!valid()) return;
            const pending = store.data.outbox.some(item => item.recordId === change.id);
            if (pending) { for (const item of store.data.outbox.filter(item => item.recordId === change.id)) { item.status = 'conflict'; item.error = 'This record was removed on another device. Your local original is kept.'; } const record = store.data.records.find(record => record.id === change.id); if (record) { record.remoteDeleted = true; record.syncState = 'conflict'; if (record.pendingEdit) record.pendingEdit.status = 'conflict'; } }
            else store.data.records = store.data.records.filter(record => record.id !== change.id);
          } else {
            let record = change.data;
            if (!record || typeof record.text !== 'string') { record = (await this.signedInRequest('records/' + change.id, {}, epoch)).record; if (!valid()) return; }
            mergeRemoteRecord(store, record, change.seq);
          }
        }
        store.data.cloudSync.cursor = String(page.cursor); more = !!page.has_more; pages++;
        if (!more) { store.data.cloudSync.ready = true; store.data.cloudSync.total = store.data.records.length; store.data.cloudSync.lastSyncedAt = new Date().toISOString(); }
        this.persist(store); if (pages % 3 === 0 || !more) this.notify();
      }
      if (valid()) {
        const changed = this.syncStatus !== 'synced' || this.error !== null;
        this.syncStatus = 'synced'; this.error = null;
        if (changed) this.notify();
        // Account capability freshness has its own bounded read path. It must
        // not depend on broadcasting an unchanged record workspace.
        await this.checked(store, epoch);
      }
    } catch (error) { if (valid()) { this.syncStatus = 'offline'; this.error = error.status === 409 ? error.message : 'Showing saved records. Sync will resume when the connection returns.'; this.notify(); } }
    finally { this.syncing = false; }
  }
  persist(store) { store.data.records.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id.localeCompare(a.id)); store.save(); }
  queueCapture(record, source = 'macos') {
    if (!this.store || !this.session) return;
    record.cloud = true; record.syncState = 'pending';
    const payload = { id: record.id, text: record.text, kind: 'text', captured_at: record.createdAt, tags: [], assets: [], meta: { source, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } };
    this.store.data.outbox.push({ id: randomUUID(), kind: 'create', recordId: record.id, receipt: 'mac-create-' + record.id, payload, status: 'pending' }); this.store.save(); this.notify(); void this.synchronize();
  }
  queueEdit(record, text) {
    if (!this.store || !this.session) throw failure('Sign in to save this edit.');
    if (this.store.data.outbox.some(item => item.recordId === record.id)) throw failure('Finish syncing this record before editing it again.', 409);
    const id = randomUUID(); record.pendingEdit = { text, status: 'pending' };
    this.store.data.outbox.push({ id, kind: 'edit', recordId: record.id, receipt: 'mac-edit-' + id, payload: { text, expected_version: record.version, tags: record.tags || [] }, status: 'pending' }); this.store.save(); this.notify(); void this.synchronize();
  }
  resolveEdit(record, text, expectedVersion) {
    if (!this.store || !this.session || record.version !== expectedVersion) throw failure('The current version changed. Review it again before saving.', 409);
    const conflict = this.store.data.outbox.find(item => item.recordId === record.id && item.status === 'conflict' && item.kind === 'edit');
    if (!conflict) throw failure('This edit no longer needs review.', 409);
    this.store.data.editHistory ||= []; this.store.data.editHistory.push({ recordId: record.id, text: conflict.payload.text, expectedVersion: conflict.payload.expected_version, resolvedAt: new Date().toISOString() });
    this.store.data.outbox = this.store.data.outbox.filter(item => item !== conflict); delete record.pendingEdit;
    this.queueEdit(record, text);
  }
  recoverAsNew(record, text) {
    if (!this.store || !this.session) throw failure('Sign in to save this original.');
    const rejected = this.store.data.outbox.filter(item => item.recordId === record.id && item.status === 'conflict');
    if (!rejected.length || !(rejected.some(item => item.kind === 'create') || record.remoteDeleted)) throw failure('Review the current version before saving.', 409);
    const replacement = { id: randomUUID(), text, version: 1, versions: [], createdAt: new Date().toISOString(), recoveryOf: record.id, synthetic: record.synthetic === true };
    this.store.data.outboxHistory ||= [];
    this.store.data.outboxHistory.push(...rejected.map(item => ({ ...structuredClone(item), recoveredAt: new Date().toISOString(), replacementId: replacement.id })));
    this.store.data.outbox = this.store.data.outbox.filter(item => !rejected.includes(item));
    record.syncState = 'local-only'; record.cloud = false; record.recoveredTo = replacement.id; delete record.pendingEdit; delete record.pendingOriginal;
    this.store.data.records.unshift(replacement); this.queueCapture(replacement); return replacement;
  }
  async flushOutbox(store, epoch) {
    for (const item of [...store.data.outbox]) {
      if (!this.current(epoch, store) || item.status === 'conflict') continue;
      try {
        const result = await this.signedInRequest(item.kind === 'create' ? 'records' : 'records/' + item.recordId, { method: item.kind === 'create' ? 'POST' : 'PATCH', body: item.payload, receipt: item.receipt }, epoch);
        if (!this.current(epoch, store)) return;
        mergeRemoteRecord(store, result.record);
        const record = store.data.records.find(record => record.id === item.recordId); if (record) { delete record.pendingEdit; record.syncState = 'synced'; }
        store.data.outbox = store.data.outbox.filter(row => row.id !== item.id); this.persist(store); this.notify();
      } catch (error) {
        if (!this.current(epoch, store)) return;
        if ([400, 403, 404, 409, 413, 422].includes(error.status)) { item.status = 'conflict'; item.error = error.status === 404 ? 'This original is no longer available. Your local draft is kept.' : 'This record needs review. Your local original is kept.'; const record = store.data.records.find(row => row.id === item.recordId); if (record) { if (record.pendingEdit) record.pendingEdit.status = 'conflict'; else record.syncState = 'conflict'; if (error.status === 404) record.remoteDeleted = true; } this.persist(store); this.notify(); continue; }
        throw error;
      }
    }
  }
  close() { clearInterval(this.timer); this.controller.abort(); }
}
