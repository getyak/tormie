import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { serviceOrigin, serviceRequest, defaultServiceOrigin } from './service-transport.mjs';
import { SessionVault } from './session-vault.mjs';
import { LocalStore } from './local-store.mjs';
import { ClientDraftStore } from './client-drafts.mjs';
import { clearLibraryBrowseCache, hasLibraryBrowseCache } from './library-browse-cache.mjs';
// Packaged builds put the shared desktop assets inside prototype/web.
const desktopRoot = existsSync(new URL('./web/desktop-assets.json', import.meta.url)) ? './web/' : '../web/';
const { derivedRecordBody, observedSource, mergeRecordProgress } = await import(new URL(desktopRoot + 'record-text-layer.mjs', import.meta.url));

const normalizedEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const equalIdentity = (a, b) => a?.id === b?.id && normalizedEmail(a?.email) && normalizedEmail(a?.email) === normalizedEmail(b?.email);
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
// Sequence numbers are global across owners. Gaps are legitimate, but a
// cursor can only acknowledge changes actually present in this page.
function verifySyncPage(page, cursor, ownerID) {
  const invalid = () => failure('The synchronization cursor could not be verified.', 502);
  let last = Number(cursor);
  if (!Array.isArray(page.changes) || !Number.isSafeInteger(last) || last < 0 ||
      !/^\d+$/.test(String(page.cursor)) || typeof page.has_more !== 'boolean') throw invalid();
  for (const change of page.changes) {
    if (!Number.isSafeInteger(change?.seq) || change.seq <= last) throw invalid();
    if (change.entity === 'record' && (!validUUID(change.id) ||
        (change.data?.id !== undefined && change.data.id !== change.id) ||
        (change.data?.user_id !== undefined && change.data.user_id !== ownerID))) throw invalid();
    if (change.entity === 'asset_text' && (!validUUID(change.id) ||
        change.data?.asset_id !== change.id ||
        (change.data?.user_id !== undefined && change.data.user_id !== ownerID) ||
        (change.operation !== 'upsert' && change.operation !== 'delete') ||
        (change.operation === 'upsert' && (typeof change.data?.text !== 'string' || !change.data.text.trim() || [...change.data.text].length > 120000)))) throw invalid();
    last = change.seq;
  }
  if (String(last) !== String(page.cursor) || (!page.changes.length && page.has_more)) throw invalid();
}

const offlineCapabilityNames = ['desktop_application','shared_library','library_pages','library_collections','note_words','image_previews','exact_record_versions','record_version_pages','note_attachment_edits','note_voice_edits','note_image_removal','note_capture_place_edits','conversation_context_management','focused_card_discussions','shared_agent_conversation','typed_replies'];
function durableCapabilities(configuration) {
  const caps = configuration?.capabilities || {};
  const offline = Object.fromEntries(offlineCapabilityNames.filter(key => caps[key] === true).map(key => [key,true]));
  // Preserve the service's send contract on restart, including AI explicitly
  // disabled. These describe supported features, never the owner's consent.
  for (const name of ['ai','privacy_consent','continuous_chat','note_create_review','calendar_note_search','dsh_interactions']) {
    if (typeof caps[name] === 'boolean') offline[name] = caps[name];
  }
  return offline;
}
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validUUID = value => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);

export function normalizeRecord(remote) {
  if (!validUUID(remote?.id) || typeof remote.text !== 'string' || !Number.isSafeInteger(remote.version) || remote.version < 1) throw failure('An unreadable record was received.', 502);
  const meta = remote.meta && typeof remote.meta === 'object' ? remote.meta : {};
  const layerMeta = meta.text_layer === undefined && meta.textLayer !== undefined ? { ...meta, text_layer: meta.textLayer } : meta;
  const derivedTranscript = derivedRecordBody({ ...remote, meta: layerMeta });
  return { ...structuredClone(remote), id: remote.id, text: remote.text, version: remote.version, versions: [], kind: remote.kind || 'text',
    createdAt: remote.captured_at || remote.created_at, updatedAt: remote.updated_at || remote.created_at,
    tags: Array.isArray(remote.tags) ? remote.tags : [], assets: Array.isArray(remote.assets) ? remote.assets : [],
    derivedTranscript, sourceLayer: derivedTranscript ? 'derived_transcript' : 'original_text',
    cloud: true, syncState: 'synced', synthetic: ['macos-acceptance', 'macos-example'].includes(remote.meta?.source) };
}

function observeRecordSeq(store,id,seq){
  if(!Number.isSafeInteger(seq)||seq<0)return;
  const state=store.data.cardState ||= {pins:{},deleted:{},deleteReceipts:{}};state.observedSeq ||= {};state.observedSeq[id]=Math.max(state.observedSeq[id]||0,seq);
}
function applyAssetText(store, change) {
  const assetId = change.id;
  const text = change.operation === 'upsert' && typeof change.data?.text === 'string' ? change.data.text : '';
  if (!text) {
    if (store.data.assetTexts) delete store.data.assetTexts[assetId];
    for (const record of store.data.records || []) for (const asset of record.assets || []) {
      if (asset?.id === assetId) { delete asset.derived_text; delete asset.derivedText; }
    }
    return;
  }
  store.data.assetTexts ||= {};
  store.data.assetTexts[assetId] = { provider: typeof change.data?.provider === 'string' ? change.data.provider : '', text };
  for (const record of store.data.records || []) for (const asset of record.assets || []) {
    if (asset?.id === assetId) asset.derived_text = text;
  }
}

export function mergeRemoteRecord(store, remote, seq = null, {authoritative=false}={}) {
  if (!remote || !validUUID(remote.id)) return;
  if (store.data.owner?.id && remote.user_id !== store.data.owner.id) throw failure('A record could not be verified for this workspace.', 502);
  let incoming = normalizeRecord(remote);
  for (const asset of incoming.assets || []) {
    const saved = store.data.assetTexts?.[asset?.id];
    if (saved?.text) asset.derived_text = saved.text;
  }
  const barrier=store.data.cardState?.mutationSeq?.[remote.id];
  if(!authoritative&&seq!==null&&Number.isSafeInteger(barrier)&&seq<=barrier)return;
  const marker=store.data.cardState?.deleted?.[remote.id];
  if(marker&&incoming.version<(marker.version||1))return;
  if(marker){if(!authoritative&&(seq===null||!Number.isSafeInteger(barrier)||seq<=Number(marker.seq||0)))return;delete store.data.cardState.deleted[remote.id];delete store.data.cardState.trash?.[remote.id];}
  observeRecordSeq(store,remote.id,seq);
  const index = store.data.records.findIndex(record => record.id === incoming.id);
  const current = store.data.records[index];
  if (current?.cloudSeq && seq !== null && current.cloudSeq >= seq) return;
  if (current && current.version > incoming.version) { if (seq !== null) current.cloudSeq = seq; return; }
  incoming = mergeRecordProgress(current, incoming);
  if (incoming === current) {
    if (seq !== null) current.cloudSeq = seq;
    return;
  }
  if(current?.localDemo===true)incoming.localDemo=true;else delete incoming.localDemo;
  if (current?.pendingEdit) incoming.pendingEdit = current.pendingEdit;
  const rejected = store.data.outbox?.find(item => item.recordId === remote.id && item.kind === 'create' && item.status === 'conflict');
  if (rejected) { incoming.pendingOriginal = rejected.payload.text; incoming.syncState = 'conflict'; }
  incoming.versions = structuredClone(current?.versions || []);
  if (current && current.version < incoming.version) { const snapshot = structuredClone(current); delete snapshot.versions; delete snapshot.pendingEdit; delete snapshot.pendingOriginal; incoming.versions.push(snapshot); }
  if (seq !== null) incoming.cloudSeq = seq;
  else if (current?.cloudSeq) incoming.cloudSeq = current.cloudSeq;
  if (index < 0) store.data.records.push(incoming); else store.data.records[index] = incoming;
}

export class AccountSync {
  constructor({ directory, activate, changed, checked = async () => {}, removed = async () => {}, vault, origin, request }) {
    this.directory = directory; this.activate = activate; this.changed = changed; this.checked = checked; this.removed = removed; this.origin = serviceOrigin(origin || process.env.TORMIE_SERVICE_URL || defaultServiceOrigin);
    this.request = request || serviceRequest; this.vault = vault || new SessionVault(process.env.TORMIE_KEYCHAIN_HELPER, this.origin, {namespace:process.env.TORMIE_SESSION_NAMESPACE});
    this.settingsPath = join(directory, 'account-state.json'); this.settings = existsSync(this.settingsPath) ? JSON.parse(readFileSync(this.settingsPath, 'utf8')) : { mode: 'signed_out', requiresSignIn: false };
    this.epoch = 0; this.session = null; this.store = null; this.controller = new AbortController(); this.vaultQueue = Promise.resolve();
    this.providers = {}; this.configurationLoading = true; this.status = 'restoring'; this.syncStatus = 'idle'; this.error = null; this.oauthAttempt = null;
  }
  saveSettings() { mkdirSync(this.directory, { recursive: true, mode: 0o700 }); writeFileSync(this.settingsPath, JSON.stringify(this.settings), { mode: 0o600 }); }
  // Keep the old owner key so saved drafts and receipts remain isolated.
  get hasLocalArchive() { return existsSync(join(this.directory, 'workspace.json')); }
  get workspaceKey() { return this.status === 'local_archive' ? 'demo' : this.session && this.store ? 'account:' + createHash('sha256').update(this.origin + '\n' + this.session.user.id).digest('hex').slice(0, 32) : 'signed-out'; }
  get syncing() { return this.syncFlight?.epoch === this.epoch; }
  public() {
    const capabilities = this.configuration ? this.configuration.capabilities || {}
      : { ...(hasLibraryBrowseCache(this.store) ? { desktop_application: true, shared_library: true } : {}),
        ...this.store?.data.offlineCapabilities };
    return { hasLocalNotes:this.status==='signed_in'&&this.hasLocalArchive, hasLocalArchive: this.status === 'signed_out' && this.hasLocalArchive, origin: this.origin, user: this.session?.user || null, userId: this.session?.user.id || null, id: this.session?.user.id || null, configuration: this.configuration || null, capabilities: this.status==='local_archive'?{desktop_application:true}:capabilities, status: this.status, workspaceKey: this.workspaceKey, generation: this.epoch, email: this.session?.user.email || null, lastEmail: this.settings.lastEmail || '', providers: this.providers, restoreBlocked:this.restoreBlocked===true, configurationLoading: this.configurationLoading,
    syncStatus: this.syncStatus, error: this.error, total: this.store?.data.cloudSync?.total || 0, loaded: this.store?.data.records.length || 0,
    pendingUploads: this.store?.data.outbox?.filter(item => item.status !== 'conflict').length || 0, needsReview: this.store?.data.outbox?.filter(item => item.status === 'conflict').length || 0, lastSyncedAt: this.store?.data.cloudSync?.lastSyncedAt || null };
  }
  notify() { this.changed(); }
  current(epoch, store = this.store) { return this.epoch === epoch && (!store || store === this.store); }
  async discover({ background = false } = {}) {
    this.configurationLoading = true;
    if (!background) this.notify();
    try {
      const result = await this.request(this.origin, 'config');
      this.configuration = result;
      this.providers = result.auth?.providers || {};
      if(this.store){
        const cached=durableCapabilities(result);
        if(JSON.stringify(cached)!==JSON.stringify(this.store.data.offlineCapabilities)){
          this.store.data.offlineCapabilities=cached;this.store.save();
        }
      }
    }
    catch { if (!background) this.error = 'Couldn’t connect to Tormie. Check your connection and try again.'; }
    finally { this.configurationLoading = false; if (!background || this.configuration) this.notify(); }
  }
  async vaultAction(action, value, epoch) {
    const operation = this.vaultQueue.then(() => this.epoch === epoch ? this.vault[action](value) : null);
    this.vaultQueue = operation.catch(() => {}); return operation;
  }
  async begin(status) {
    this.restoreBlocked=false;this.epoch++; this.controller.abort(); this.controller = new AbortController(); this.oauthAttempt = null;
    clearLibraryBrowseCache(this.store);
    this.status = status; this.session = null; this.store = null; this.error = null; this.syncStatus = 'idle';
    this.settings.mode = 'signed_out'; this.settings.requiresSignIn = true; this.saveSettings();
    const epoch = this.epoch; await this.activate(null, epoch); if (epoch === this.epoch) this.notify(); return epoch;
  }
  async start({localFirst=false}={}) {
    void this.discover();
    // Only an unconfigured Mac starts locally. Explicit sign-out and an
    // invalid session must keep the authentication boundary on restart.
    if(localFirst&&!existsSync(this.settingsPath)){
      if(!this.hasLocalArchive)new LocalStore(this.directory);
      this.settings.mode='local_archive';
    }
    if (['local_archive', 'demo'].includes(this.settings.mode) && this.hasLocalArchive) {
      // A damaged archive cannot block the sign-in screen.
      await this.openLocalArchive().catch(() => {});
      return;
    }
    if (this.settings.mode !== 'account' || this.settings.requiresSignIn) { this.status = 'signed_out'; this.notify(); return; }
    const epoch = this.epoch;
    try {
      const cached = await this.vault.read(); if (!this.current(epoch)) return;
      if (!cached || cached.origin !== this.origin || !validUUID(cached.user?.id) || !normalizedEmail(cached.verifiedEmail) || normalizedEmail(cached.verifiedEmail) !== normalizedEmail(cached.user.email)) throw failure('Sign in to open your workspace.', 401);
      const unexpired = cached.expiresAt && Date.parse(cached.expiresAt) > Date.now();
      if (!cached.token || !unexpired) throw failure('Sign in to open your workspace.', 401);
      // Keychain owner proof permits immediate local restore; network verification
      // runs separately and can revoke authority without removing saved originals.
      await this.accept(cached, epoch, true, false, false);
      void this.verifySession(epoch, true).then(() => {
        if (this.current(epoch)) return this.synchronize();
      }).catch(error => {
        if (this.current(epoch) && this.session) {
          this.syncStatus = 'offline'; this.error = 'Showing saved records. Sync will resume when the connection returns.'; this.notify();
        }
      });
    } catch (error) {
      if (!this.current(epoch)) return;
      if(error.status!==401){this.restoreBlocked=true;this.status='signed_out';this.error='Your saved account could not be opened. Your local desk is kept; retry or sign in again.';this.notify();return;}
      this.settings.requiresSignIn = true; this.settings.mode = 'signed_out'; this.saveSettings(); this.status = 'signed_out'; this.error = 'Sign in to open your saved workspace.'; this.notify();
    }
  }
  async accept(session, epoch, offline = false, synchronize = true, persistSession = true) {
    this.restoreBlocked=false;
    if (!this.current(epoch)) return;
    if (persistSession) await this.vaultAction('save', session, epoch); if (!this.current(epoch)) return;
    const cacheKey = createHash('sha256').update(this.origin + '\n' + session.user.id).digest('hex');
    const directory = join(this.directory, 'accounts', cacheKey); mkdirSync(directory, { recursive: true, mode: 0o700 });
    const store = new LocalStore(directory, { owner: { origin: this.origin, id: session.user.id, email: session.user.email } });
    store.data.owner = { origin: this.origin, id: session.user.id, email: session.user.email };
    store.data.cloudSync ||= { cursor: '0', total: 0, ready: false }; store.data.outbox ||= [];
    if(this.configuration)store.data.offlineCapabilities=durableCapabilities(this.configuration);
    store.save();
    await this.activate(store, epoch); if (!this.current(epoch)) return;
    this.session = session; this.store = store; this.status = 'signed_in'; this.syncStatus = offline ? 'offline' : 'loading';
    this.settings = { mode: 'account', requiresSignIn: false, lastEmail: session.user.email }; this.saveSettings(); this.notify();
    if (synchronize) void this.synchronize(); this.schedule();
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
    await this.accept({ origin: this.origin, user: proof.user, token: result.access_token, expiresAt: proof.session?.expires_at || result.expires_at, verifiedEmail: normalizedEmail(proof.user.email), verifiedAt: new Date().toISOString() }, epoch);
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
  async openLocalArchive({create=false}={}) {
    if(create&&this.status==='signed_out'&&!this.hasLocalArchive)new LocalStore(this.directory);
    if (!this.hasLocalArchive || !(this.status === 'signed_out' || (this.status === 'restoring' && ['local_archive','demo'].includes(this.settings.mode)))) throw failure('No earlier local workspace is available.', 404);
    const epoch = await this.begin('restoring'); if (!this.current(epoch)) throw failure('The workspace changed.', 409);
    try {
      await this.activate('local_archive', epoch);
      if (!this.current(epoch)) throw failure('The workspace changed.', 409);
      this.settings.mode = 'local_archive';
      this.saveSettings();
      this.status = 'local_archive';
      this.notify();
    } catch (error) {
      if (this.current(epoch)) {
        this.status = 'signed_out';
        this.error = 'The earlier workspace could not be opened. Its files are kept.';
        this.notify();
      }
      throw error;
    }
  }
  async verifySession(epoch = this.epoch, force = false) {
    const session = this.session;
    if (!session || this.epoch !== epoch) throw failure('The account changed.', 409);
    if (!(Date.parse(session.expiresAt) > Date.now())) { await this.signOut(); throw failure('Your saved session expired. Sign in again; your local originals are kept.', 401); }
    if (!force && Date.now() - Date.parse(session.verifiedAt || '') < 86400000) return;
    if (this.verification?.session === session) return this.verification.promise;
    const promise = (async () => {
      const proof = await this.request(this.origin, 'auth/session', { token: session.token, owner: session.user.id, signal: this.controller.signal });
      if (this.epoch !== epoch || this.session !== session) throw failure('The account changed.', 409);
      if (!equalIdentity(session.user, proof.user)) throw Object.assign(failure('Your session ended. Sign in again.', 401), { authenticationLost: true });
      const expiry = proof.session?.expires_at || proof.expires_at;
      if (!expiry || !(Date.parse(expiry) > Date.now())) throw failure('The service returned an invalid session expiry.', 502);
      const next = { ...session, user: structuredClone(proof.user), expiresAt: expiry, verifiedAt: new Date().toISOString() };
      await this.vaultAction('save', next, epoch);
      if (this.epoch !== epoch || this.session !== session) throw failure('The account changed.', 409);
      Object.assign(session, next); this.notify();
    })().catch(async error => {
      if (this.epoch === epoch && this.session === session && (error.authenticationLost || error.status === 401)) {
        await this.signOut(); this.error = 'Your session expired. Sign in again; your local originals are kept.'; this.notify();
      }
      throw error;
    });
    this.verification = { session, promise };
    try { return await promise; } finally { if (this.verification?.promise === promise) this.verification = null; }
  }
  async signedInRequest(path, options = {}, epoch = this.epoch) {
    const session = this.session; if (!session) throw failure('Sign in to continue.', 401);
    if (this.epoch !== epoch) throw failure('The account changed.', 409);
    const signal = options.signal?AbortSignal.any([this.controller.signal,options.signal]):this.controller.signal;
    await this.verifySession(epoch);
    if (this.epoch !== epoch || this.session !== session || signal.aborted) throw failure('The account changed.', 409);
    try {
      const result = await this.request(this.origin, path, { ...options, token: session.token, owner: session.user.id, signal });
      if (this.epoch !== epoch || this.session !== session) throw failure('The account changed before this request finished.', 409);
      if (path === 'auth/session' && !equalIdentity(session.user, result?.user)) throw Object.assign(failure('Your session ended. Sign in again.', 401), { authenticationLost: true });
      const expiry = result?.session?.expires_at;
      if (expiry && Date.parse(expiry) > Date.parse(session.expiresAt)) {
        const next = { ...session, expiresAt: expiry }; await this.vaultAction('save', next, epoch);
        if (this.epoch !== epoch || this.session !== session) throw failure('The account changed.', 409);
        Object.assign(session, next);
      }
      return result;
    } catch (error) { if (this.epoch !== epoch || this.session !== session || signal.aborted) throw failure('The account changed before this request finished.', 409); if (this.epoch === epoch && error.authenticationLost) { await this.signOut(); this.error = 'Your session expired. Sign in again; your local originals are kept.'; this.notify(); } throw error; }
  }
  schedule() { clearInterval(this.timer); this.timer = setInterval(() => { if (this.status === 'signed_in') void this.synchronize(); }, 4000); this.timer.unref(); }
  async synchronize() {
    const epoch = this.epoch, store = this.store;
    if (!this.session || !store) return;
    if (this.syncFlight?.epoch === epoch) return this.syncFlight.promise;
    const flight = { epoch, promise: Promise.resolve().then(() => this.syncRecords(store, epoch)) };
    this.syncFlight = flight;
    try { await flight.promise; }
    finally { if (this.syncFlight === flight) this.syncFlight = null; }
  }
  async syncRecords(store, epoch) {
    const valid = () => this.current(epoch, store) && this.session;
    if (!valid()) return;
    try {
      const status = store.data.cloudSync.ready ? (store.data.outbox.some(item => item.status !== 'conflict') ? 'syncing' : 'synced') : 'loading';
      if (this.syncStatus !== status) { this.syncStatus = status; this.notify(); }
      // A fresh desk needs the newest notes immediately. A warm cache already
      // holds them, so re-reading the first page would only repeat a slow transfer.
      if (!store.data.cloudSync.ready && !store.data.records.length) {
        const page = await this.signedInRequest('records?limit=60', { timeout: 30000 }, epoch); if (!valid()) return;
        for (const record of page.records || []) mergeRemoteRecord(store, record);
        store.data.cloudSync.total = page.total; this.persist(store); this.notify();
      }
      // A temporary create/edit failure leaves its original pending. Still
      // pull independent changes with the same authenticated session.
      const writeDeferred = await this.flushOutbox(store, epoch);
      if (!valid()) return;
      await this.flushEditTranscriptions(store, epoch); if (!valid()) return;
      let more = true; let notifiedAt = Date.now();
      while (more && valid()) {
        const mutationGeneration={...store.data.cardState?.mutationGeneration};
        const page = await this.syncPage(store, epoch, valid); if (!page || !valid()) return;
        verifySyncPage(page, store.data.cloudSync.cursor, store.data.owner.id);
        // A warm empty poll has no durable or visual changes. In particular,
        // do not sort, serialize, hash and republish thousands of originals.
        if (store.data.cloudSync.ready && !page.has_more && !(page.changes || []).length
          && String(page.cursor) === store.data.cloudSync.cursor) break;
        for (let change of page.changes || []) {
          if (change.entity === 'asset_text') { applyAssetText(store, change); continue; }
          if (change.entity !== 'record') continue;
          const generation=store.data.cardState?.mutationGeneration?.[change.id]||0;
          const barrier=store.data.cardState?.mutationSeq?.[change.id];
          if(!Number.isSafeInteger(barrier)&&(mutationGeneration[change.id]||0)!==generation)continue;
          if(Number.isSafeInteger(barrier)&&change.seq<=barrier)continue;
          let authoritative=false;
          // Older fixtures/services omit acknowledgement seq. Resolve this
          // record's current canonical state instead of trusting backlog order.
          if(barrier===null||(!Number.isSafeInteger(barrier)&&store.data.cardState?.deleted?.[change.id])){
            try{
              const result=await this.signedInRequest('records/'+change.id,{},epoch);if(!valid())return;
              if((store.data.cardState?.mutationGeneration?.[change.id]||0)!==generation)continue;
              if(result.record?.id!==change.id)throw failure('The synchronized record identity could not be verified.',502);
              change={...change,operation:'upsert',data:result.record};authoritative=true;
            }catch(error){
              if(!valid())return;if((store.data.cardState?.mutationGeneration?.[change.id]||0)!==generation)continue;
              if(error.status!==404)throw error;
              change={...change,operation:'delete',data:{id:change.id,deleted_at:store.data.cardState?.deleted?.[change.id]?.deleted_at}};
            }
          }
          if (change.operation === 'delete' || change.data?.deleted_at) {
            await this.removed(change.id, store); if (!valid()) return;
            const latestBarrier=store.data.cardState?.mutationSeq?.[change.id];
            if(Number.isSafeInteger(latestBarrier)?change.seq<=latestBarrier:(store.data.cardState?.mutationGeneration?.[change.id]||0)!==generation)continue;
            observeRecordSeq(store,change.id,change.seq);
            const pending = store.data.outbox.some(item => item.recordId === change.id);
            if(!pending){
              store.data.cardState ||= {pins:{},deleted:{},deleteReceipts:{}};store.data.cardState.deleted ||= {};
              store.data.cardState.deleted[change.id]={...store.data.cardState.deleted[change.id],seq:change.seq,deleted_at:change.data?.deleted_at||store.data.cardState.deleted[change.id]?.deleted_at};
            }
            if (pending) { for (const item of store.data.outbox.filter(item => item.recordId === change.id)) { item.status = 'conflict'; item.error = 'This record was removed on another device. Your local original is kept.'; } const record = store.data.records.find(record => record.id === change.id); if (record) { record.remoteDeleted = true; record.syncState = 'conflict'; if (record.pendingEdit) record.pendingEdit.status = 'conflict'; } }
            else store.data.records = store.data.records.filter(record => record.id !== change.id);
          } else {
            let record = change.data;
            if (!record || typeof record.text !== 'string') { record = (await this.signedInRequest('records/' + change.id, {}, epoch)).record; if (!valid()) return;const latestBarrier=store.data.cardState?.mutationSeq?.[change.id];if(Number.isSafeInteger(latestBarrier)?change.seq<=latestBarrier:(store.data.cardState?.mutationGeneration?.[change.id]||0)!==generation)continue; }
            if (record?.id !== change.id || typeof record.text !== 'string')
              throw failure('The synchronized record identity could not be verified.', 502);
            mergeRemoteRecord(store, record, change.seq,{authoritative});
          }
        }
        const previous = store.data.cloudSync;
        store.data.cloudSync = { ...previous, cursor: String(page.cursor) };
        more = page.has_more;
        if (!more) { store.data.cloudSync.ready = true; store.data.cloudSync.total = store.data.records.length; store.data.cloudSync.lastSyncedAt = new Date().toISOString(); }
        // Replaying from the old cursor is safe. Never let an uncommitted
        // cursor become the basis for an empty successful poll.
        try { this.persist(store); }
        catch (error) { store.data.cloudSync = previous; throw error; }
        if (!more || Date.now() - notifiedAt >= 3000) { this.notify(); notifiedAt = Date.now(); }
      }
      if (valid()) {
        if (writeDeferred) {
          this.syncStatus = 'syncing';
          this.error = 'Some changes are saved on this device and will retry automatically.';
          this.notify();
          return;
        }
        const changed = this.syncStatus !== 'synced' || this.error !== null;
        this.syncStatus = 'synced'; this.error = null;
        if (changed) this.notify();
        // A failed startup config read must not hide Spaces until the next launch.
        // Retry only after a successful sync and keep a failing endpoint off the hot poll path.
        if (!this.configuration && !this.configurationLoading && Date.now() >= (this.nextDiscoveryAt ?? 0)) {
          this.nextDiscoveryAt = Date.now() + 30000;
          void this.discover({ background: true });
        }
        // Account capability freshness has its own bounded read path. It must
        // not depend on broadcasting an unchanged record workspace.
        await this.checked(store, epoch);
      }
    } catch (error) { if (valid()) { this.syncStatus = 'offline'; this.error = error.status === 409 ? error.message : 'Showing saved records. Sync will resume when the connection returns.'; this.notify(); } }
  }
  // One change-stream page with bounded transport retries. A slow or interrupted
  // transfer must not discard the pages already merged into this desk.
  async syncPage(store, epoch, valid) {
    const path = 'sync?cursor=' + encodeURIComponent(store.data.cloudSync.cursor) + '&limit=100';
    let lastError = null;
    for (const delay of [0, 1000, 3000, 6000]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (!valid()) return null;
      try { return await this.signedInRequest(path, { timeout: 60000 }, epoch); }
      catch (error) {
        if (!valid()) return null;
        // Definitive answers belong to the caller; only unconfirmed transfers are retried.
        if (error.authenticationLost || [400, 401, 403, 404, 409, 422].includes(error.status)) throw error;
        lastError = error;
      }
    }
    throw lastError;
  }
  persist(store) { store.data.records.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id.localeCompare(a.id)); store.save(); }
  rememberNoteRead(store, epoch, { records = [], versions = [], recordID = null }) {
    if (!this.current(epoch, store) || !this.session) return;
    const owned = note => note?.user_id === store.data.owner.id && validUUID(note.id) && !note.deleted_at
      && typeof note.text === 'string' && Number.isSafeInteger(note.version) && note.version > 0
      && (!recordID || note.id === recordID);
    const existing = new Map(store.data.records.map(note => [note.id, note]));
    const incoming = records.filter(note => owned(note) && !store.data.cardState?.deleted?.[note.id]
      && (!existing.has(note.id) || existing.get(note.id).version < note.version));
    for (const note of incoming) mergeRemoteRecord(store, note);
    const current = versions.length && store.data.records.find(note => note.id === recordID && !note.remoteDeleted);
    const known = new Set(current?.versions?.map(note => note.version));
    const historical = current ? versions.filter(note => owned(note) && note.version < current.version && !known.has(note.version)) : [];
    if (historical.length) current.versions.push(...historical.map(note => normalizeRecord(note)));
    if (incoming.length || historical.length) this.persist(store);
  }
  queueCapture(record, source = 'macos', organizeInLibrary = false, { deferSync = false, taskCapture } = {}) {
    if (!this.store || !this.session) return;
    record.cloud = true; record.syncState = 'pending';
    const captureContext=record.meta?.capture_context;
    const payload = { id: record.id, text: record.text, ...(taskCapture ? { task_capture:taskCapture } : {}), kind: 'text', captured_at: record.createdAt, tags: record.tags || [], assets: [], meta: { source, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(captureContext?{capture_context:captureContext}:{}) } };
    this.store.data.outbox.push({ id: randomUUID(), kind: 'create', recordId: record.id, receipt: 'mac-create-' + record.id, payload, status: 'pending', ...(organizeInLibrary ? { organizeInLibrary:true } : {}) });
    this.store.save();
    if (!deferSync) { this.notify(); void this.synchronize(); }
  }
  queueEdit(record, text, { receipt = 'mac-edit-' + randomUUID(), expectedVersion = record.version, uploads = [], removed = [], capturePlace, voiceCorrection, preserveTags = false } = {}) {
    if (!this.store || !this.session) throw failure('Sign in to save this edit.');
    const store=this.store;
    const signature=hash([record.id,text,expectedVersion,uploads,removed,...(voiceCorrection?[voiceCorrection]:[]),...(capturePlace!==undefined?[capturePlace]:[])]);
    const edits=store.data.noteEditReceipts ||= {};
    if(Object.hasOwn(edits,receipt)){
      if(edits[receipt].signature!==signature)throw failure('This edit identity already belongs to another draft.',409);
      return record;
    }
    if (record.version!==expectedVersion) throw failure('This record changed. Review the current version before editing.',409);
    // Offline-first: a later edit replaces this note's unsent pending edit so
    // repeated local edits keep one durable draft. An edit already on the wire
    // or awaiting conflict review still requires that attempt to settle.
    const pending=store.data.outbox.filter(item => item.recordId === record.id);
    if (pending.length > 1 || pending.some(item => item.kind !== 'edit' || item.status !== 'pending' || item.sending))
      throw failure('Finish syncing this record before editing it again.', 409);
    const prior=pending[0];
    const previousEdit=record.pendingEdit?structuredClone(record.pendingEdit):null;
    const place=capturePlace!==undefined?capturePlace:prior?.payload.capture_place;
    const payload={text,expected_version:expectedVersion,...(voiceCorrection?{voice_correction_asset_id:voiceCorrection}:{}),...(!preserveTags?{tags:record.tags||[]}:{}),...(place!==undefined?{capture_place:place}:{}),...(removed.length?{remove_image_asset_ids:removed}:{})};
    const entry={...(prior || {id:randomUUID(),kind:'edit',recordId:record.id}),receipt,payload,status:'pending',...(uploads.length?{uploads}:{})};
    delete entry.sending; delete entry.error;
    record.pendingEdit={text,expectedVersion,status:'pending',receipt,...(uploads.length?{uploads}:{}),...(removed.length?{removed}:{}),...(place!==undefined?{capturePlace:place}:{})};
    const index=prior?store.data.outbox.indexOf(prior):-1;
    if(prior)store.data.outbox[index]=entry;else store.data.outbox.push(entry);
    edits[receipt]={signature,recordId:record.id};
    try{store.save();}catch(error){
      if(prior)store.data.outbox[index]=prior;else store.data.outbox.pop();
      delete edits[receipt];
      if(previousEdit)record.pendingEdit=previousEdit;else delete record.pendingEdit;
      throw error;
    }
    this.notify();void this.synchronize();
    return record;
  }
  async stagedEditPayload(store,epoch,item){
    if(!item.uploads?.length)return {payload:item.payload,transcriptionAssets:[]};
    const current=()=>this.current(epoch,store);
    const files=new ClientDraftStore(store,{isCurrent:current});
    const ids=new Set(),transcriptionAssets=new Set(),append_transcripts=[];
    for(const file of item.uploads){
      const {bytes}=files.readAsset(file.localID);
      const result=await this.signedInRequest('assets',{method:'POST',body:bytes,
        filename:encodeURIComponent(file.filename),contentType:file.type,sha256:file.sha256,receipt:file.key},epoch);
      if(!current())throw failure('The account changed.',409);
      const uploaded=result.asset;
      if(!validUUID(uploaded?.id)||uploaded.sha256!==file.sha256||(uploaded.user_id&&uploaded.user_id!==store.data.owner.id))
        throw failure('The uploaded original could not be verified.',502);
      if(file.transcript&&!ids.has(uploaded.id))append_transcripts.push({...file.transcript,original_asset_id:uploaded.id});
      ids.add(uploaded.id);
      if(file.transcribe)transcriptionAssets.add(uploaded.id);
    }
    return {payload:{...item.payload,append_asset_ids:[...ids],
      ...(append_transcripts.length?{append_transcripts}:{}),
      ...(item.payload.remove_image_asset_ids?{remove_image_asset_ids:item.payload.remove_image_asset_ids.filter(id=>!ids.has(id))}:{})},
      transcriptionAssets:[...transcriptionAssets]};

  }
  resolveEdit(record, text, expectedVersion) {
    if (!this.store || !this.session || record.version !== expectedVersion) throw failure('The current version changed. Review it again before saving.', 409);
    const data = this.store.data, outbox = data.outbox;
    const conflict = outbox.find(item => item.recordId === record.id && item.status === 'conflict' && item.kind === 'edit');
    if (!conflict) throw failure('This edit no longer needs review.', 409);
    data.editHistory ||= [];
    data.editHistory.push({ recordId: record.id, text: conflict.payload.text, expectedVersion: conflict.payload.expected_version, resolvedAt: new Date().toISOString() });
    data.outbox = outbox.filter(item => item !== conflict);
    try {
      this.queueEdit(record, text, { uploads: conflict.uploads || [], capturePlace:conflict.payload.capture_place, preserveTags: !Object.hasOwn(conflict.payload, 'tags'),
        removed: (conflict.payload.remove_image_asset_ids || []).filter(id => record.assets?.some(asset => asset.id === id)) });
    } catch (error) {
      data.outbox = outbox;
      data.editHistory.pop();
      throw error;
    }
  }
  recoverAsNew(record, text) {
    if (!this.store || !this.session) throw failure('Sign in to save this original.');
    const rejected = this.store.data.outbox.filter(item => item.recordId === record.id && item.status === 'conflict');
    if (!rejected.length || !(rejected.some(item => item.kind === 'create') || record.remoteDeleted)) throw failure('Review the current version before saving.', 409);
    const captureContext=record.meta?.capture_context;
    const replacement = { id: randomUUID(), text, version: 1, versions: [], createdAt: new Date().toISOString(), recoveryOf: record.id, synthetic: record.synthetic === true, ...(captureContext?{meta:{capture_context:captureContext}}:{}) };
    this.store.data.outboxHistory ||= [];
    this.store.data.outboxHistory.push(...rejected.map(item => ({ ...structuredClone(item), recoveredAt: new Date().toISOString(), replacementId: replacement.id })));
    this.store.data.outbox = this.store.data.outbox.filter(item => !rejected.includes(item));
    record.syncState = 'local-only'; record.cloud = false; record.recoveredTo = replacement.id; delete record.pendingEdit; delete record.pendingOriginal;
    this.store.data.records.unshift(replacement); this.queueCapture(replacement); return replacement;
  }
  async flushOutbox(store, epoch) {
    for (const item of [...store.data.outbox]) {
      if (!this.current(epoch, store) || item.status === 'conflict') continue;
      // A later offline edit can replace an unsent entry while this pass waits.
      if (!store.data.outbox.includes(item)) continue;
      try {
        const path = item.kind === 'edit' ? 'records/' + item.recordId : item.organizeInLibrary ? 'library/captures' : 'records';
        const {payload,transcriptionAssets}=await this.stagedEditPayload(store,epoch,item);
        if(!this.current(epoch,store))return;
        let result;
        if(item.kind==='edit')item.sending=true;
        try {
          result = await this.signedInRequest(path, { method: item.kind === 'create' ? 'POST' : 'PATCH', body: payload, receipt: item.receipt }, epoch);
        } catch (error) {
          if (!error.authenticationLost && error.name !== 'AbortError' &&
              ([408, 429].includes(error.status) || error.status >= 500)) return true;
          throw error;
        } finally {
          delete item.sending;
        }
        if (!this.current(epoch, store)) return;
        if(!store.data.outbox.includes(item))continue;
        if(result.record?.id!==item.recordId)throw failure('The saved record identity could not be verified.',502);
        if(item.kind==='edit'&&transcriptionAssets.length){
          if(result.record.version!==item.payload.expected_version+1
            ||transcriptionAssets.some(id=>!result.record.assets?.some(asset=>asset.id===id)))throw failure('The saved recording could not be verified.',502);
          store.data.noteEditTranscriptions ||= {};
          store.data.noteEditTranscriptions[item.receipt]={recordId:item.recordId,version:result.record.version,...observedSource(result.record),assetIds:transcriptionAssets};
        }
        mergeRemoteRecord(store, result.organization ? { ...result.record, library_organization:result.organization } : result.record);
        const record = store.data.records.find(record => record.id === item.recordId); if (record) { delete record.pendingEdit; record.syncState = 'synced'; }
        store.data.outbox = store.data.outbox.filter(row => row.id !== item.id);
        if(store.data.noteEditReceipts?.[item.receipt]){
          store.data.noteEditReceipts[item.receipt].confirmed=true;
          const completed=Object.keys(store.data.noteEditReceipts).filter(key=>store.data.noteEditReceipts[key].confirmed);
          for(const key of completed.slice(0,-256))delete store.data.noteEditReceipts[key];
        }
        this.persist(store); this.notify();
      } catch (error) {
        if (!this.current(epoch, store)) return;
        if ([400, 403, 404, 409, 413, 422].includes(error.status)) { item.status = 'conflict'; item.error = error.status === 404 ? 'This original is no longer available. Your local draft is kept.' : 'This record needs review. Your local original is kept.'; const record = store.data.records.find(row => row.id === item.recordId); if (record) { if (record.pendingEdit) record.pendingEdit.status = 'conflict'; else record.syncState = 'conflict'; if (error.status === 404) record.remoteDeleted = true; } this.persist(store); this.notify(); continue; }
        throw error;
      }
    }
  }
  async flushEditTranscriptions(store, epoch) {
    const requests=store.data.noteEditTranscriptions;
    for(const [receipt,job] of Object.entries(requests||{})){
      if(!this.current(epoch,store))return;
      if(job.needsReview)continue;
      try{
        await this.signedInRequest('records/'+job.recordId+'/transcription',{
          method:'POST',body:{expected_version:job.version,...observedSource({updated_at:job.expected_updated_at}),asset_ids:job.assetIds},
          ...(!job.expected_updated_at?{requireUnrestored:true}:{}),receipt:'edit-transcription-'+receipt,
        },epoch);
        if(!this.current(epoch,store))return;
        delete requests[receipt];
        this.persist(store);
      }catch(error){
        if(!this.current(epoch,store))return;
        if([400,404,409,422].includes(error.status)){
          job.needsReview=true;
          this.persist(store);
        }
        // The original version is already saved. Retain requests blocked by
        // consent or connectivity and retry against the exact version.
      }
    }
  }
  close() { clearInterval(this.timer); this.controller.abort(); }
}
