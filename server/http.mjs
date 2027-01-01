import {readingLinks} from './reading-links.mjs';
import {createNoteLinks} from './note-links.mjs';
import {withHistoryReads} from './history-reads.mjs';
import {visibleAnswerView} from './answer-view.mjs';
import { searchCuratedMemory } from './memory-search.mjs';
import { createTranscriptReview } from './transcript-review.mjs';
import {seedReflectionGuide} from './proactive-guide.mjs';
import {searchBinding} from './notes-research.mjs';
import {RunEvents} from './run-events.mjs';
import { recordTextLayer } from './record-text.mjs';
import { SemanticIndex } from './semantic-index.mjs';
import {CapabilityLibrary} from './capability-library.mjs';
import {capabilityRoute} from './capability-routes.mjs';
import {createLinkImport} from './link-import.mjs';
import {createWritingReferences} from './writing-references.mjs';
import {createSqlTools} from './sql-tools.mjs';
import {clientAddress} from './client-address.mjs';
import {RemoteAgentTools} from './remote-agent-tools.mjs';
import {replyExcerpt} from '../apps/web/reply-excerpt.mjs';
import { NativeLinkTickets } from './native-link.mjs';
import { phonePairing } from './phone-pairing.mjs';
import { CliDeviceLogin } from './cli-device.mjs';
import { FeedbackService } from './feedback/service.mjs';
import { stamped, timelineDelta } from './chat-timeline.mjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import {renameSync} from 'node:fs';
import { join } from 'node:path';
import { Store, Fault, fail, sha, validateID, expectedRecordUpdate } from './store.mjs';
import { configuration } from './config.mjs';
import { RecordPlaces } from './record-places.mjs';
import { OAuthBroker } from './oauth.mjs';
import { RunService } from './runs.mjs';
import { recordActivity } from './record-activity.mjs';
import { AgentTaskService } from './agent-tasks.mjs';
import { terminalToolScopes } from './run-tools.mjs';
import {configurationHash} from './agent-space.mjs';
import { AgentModule } from './agents.mjs';
import { personalityVersion } from './personality.mjs';
import { supportsSentenceTiming, transcribeStoredAudio } from './voice.mjs';
import { VoiceJobService } from './voice-jobs.mjs';
import { AudioWaveformService } from './audio-waveform.mjs';
import { sendAsset } from './asset-stream.mjs';
import { ImagePreviewService, sendImagePreview } from './image-previews.mjs';
import { MAX_VISION_IMAGES } from './vision.mjs';
import {voiceChat} from './voice-chat.mjs';
import {createLiveCalls} from './live-calls.mjs';
import { createVoiceBridge, LIVE_LEAD_FRAMES } from './voice-stream.mjs';
import { acquireInstance } from './instance.mjs';
import { sharedSignIn } from './shared-sign-in.mjs';
import { installAccountDefaults } from './account-defaults.mjs';
import { OnboardingStore } from './onboarding.mjs';
import { createConnectionRoutes } from './connections.mjs';
import { ConversationTools } from './conversation-tools.mjs';
import { CardToolRoutes } from './card-tool-routes.mjs';
import { chatReferenceDay, previousMonthNotes } from './card-tools.mjs';
import {AgentCollaboration} from './agent-collaboration.mjs';
import {WebSearchTools} from './web-search.mjs';
import {collaborationRoute} from './collaboration-http.mjs';
import {RemoteAgentChat} from './remote-agent-chat.mjs';
import {RemoteAgentSettings} from './remote-agent-settings.mjs';
import { requireIdentityContext, assertIdentityEmailIntegrity } from './identity-context.mjs';
import {TrashCleanupService,TRASH_RETENTION_DAYS} from './record-trash.mjs';
import { recordReplySummaries, recordReplies } from './record-replies.mjs';
import {accountAvatar,validateAvatar} from './account-avatar.mjs';
import {AccountPrivacy} from './privacy.mjs';
import {deviceMetadata} from './session-devices.mjs';
import {ConnectionManagement} from './connection-management.mjs';
import { ExternalNoteActions, NOTE_PROPOSAL_SCOPE } from './external-note-actions.mjs';
import { noteReviewPage } from './external-note-review-page.mjs';
import { AgentRoomCredentials } from './agentroom-credentials.mjs';
import {WritingCompanion} from './writing-companion.mjs';
import {SetupSuggestions} from './setup-suggestions.mjs';
import { PersonalMemory } from './personal-memory.mjs';
import { personalMemoryRoute } from './personal-memory-routes.mjs';
import { ReminderCards } from './reminder-cards.mjs';
import { Library } from './library.mjs';
import { libraryOrganizer } from './library-organizer.mjs';
import { Panels, panelRoute } from './panels.mjs';
import { libraryRoute } from './library-routes.mjs';
import { createOriginalVerifier, importBundleRecords } from './record-bundle-import.mjs';
import { AgentWorkspace } from './agent-workspace.mjs';
import { AgentWorkspaceRoutes, workspaceCredential, workspaceCredentialRoute } from './agent-workspace-routes.mjs';

const KNOWLEDGE_SCOPE = 'knowledge:read';
const SCOPES = ['feedback:read', 'feedback:write', 'records:read', 'records:write', 'library:read', 'library:write', 'pages:read', 'pages:write', 'collections:write', 'messages:read', 'messages:write', 'agent:run', 'space:read', 'connections:read', 'connections:write', 'tools:run', NOTE_PROPOSAL_SCOPE, KNOWLEDGE_SCOPE];
const isKnowledgeToken = session => session?.kind === 'api' && session.scopes.includes(KNOWLEDGE_SCOPE);
const CALLBACK_FAULT_CODES = new Set(['oauth_state_mismatch', 'oauth_expired', 'oauth_invalid_flow', 'oauth_cancelled', 'oauth_code_missing', 'oauth_exchange_failed', 'oauth_token_invalid', 'oauth_unverified_email', 'oauth_jwks_invalid', 'oauth_verification_failed', 'link_session_expired', 'identity_email_mismatch', 'identity_in_use', 'explicit_link_required', 'unverified_identity', 'session_expired', 'unauthorized', 'too_large', 'invalid_origin', 'invalid_host', 'invalid_email']);
const date = () => new Date().toISOString();
const cookieName = 'tormie_session';
const json = (response, status, body) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' }).end(JSON.stringify(body)); };
async function body(request, max = 4 * 1024 * 1024) {
  if (Number(request.headers['content-length']) > max) fail(413, 'too_large', 'This upload exceeds the request limit.');
  let size = 0; const chunks = [];
  for await (const chunk of request) { size += chunk.length; if (size > max) fail(413, 'too_large', 'This upload exceeds the request limit.'); chunks.push(chunk); }
  request.assertActive?.();
  return Buffer.concat(chunks);
}
async function data(request, max) {
  if (!(request.headers['content-type'] || '').startsWith('application/json')) fail(415, 'json_required', 'Use application/json.');
  const bytes = await body(request, max); let value;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { fail(400, 'invalid_json', 'The request is not valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'invalid_json', 'The request must be a JSON object.');
  return value;
}
const cookies = request => Object.fromEntries((request.headers.cookie || '').split(';').map(part => { const index = part.indexOf('='); return index < 0 ? [] : [part.slice(0, index).trim(), part.slice(index + 1)]; }).filter(pair => pair.length === 2));
const bearer = request => request.headers.authorization?.startsWith('Bearer ') ? request.headers.authorization.slice(7) : cookies(request)[cookieName];
const key = request => request.headers['idempotency-key'] || null;

export function createApplication({ config = configuration(), store = null, fetchImpl = fetch, ...options } = {}) {
  const apiOrigin = config.public_url ? new URL(config.public_url).origin : null;
  const webOrigin = config.web_url ? new URL(config.web_url) : null;
  if (config.personal_server && (!apiOrigin?.startsWith('https://') || config.public_url !== apiOrigin || webOrigin || config.shared_service_url)) {
    throw new Error('A personal server requires one exact HTTPS origin.');
  }
  const releaseInstance = acquireInstance(config.directory);
  const ownsStore = store == null;
  let connections;
  try {
    store ||= new Store(config.directory);
    assertIdentityEmailIntegrity(store);
    const agents = new AgentModule(store);
    connections = createConnectionRoutes({ store, agents, config, fetchImpl });
    return assembleApplication({ ...options, config, store, agents, connections, fetchImpl, releaseInstance, apiOrigin, webOrigin });
  } catch (error) {
    void connections?.close().catch(() => {});
    if (ownsStore) {
      try { store?.close(); } catch { /* Preserve the original initialization error. */ }
    }
    releaseInstance();
    throw error;
  }
}

function assembleApplication({
  config, store, agents, connections, fetchImpl, releaseInstance, apiOrigin, webOrigin, oauth = null, runs = null,
  voiceProvider, liveProvider, startBackgroundWork = true, callbackDiagnostic = metadata => console.error(JSON.stringify(metadata))
}) {
  const originalVerifier = createOriginalVerifier();
  const recordPlaces = new RecordPlaces(store, config.photon_url, fetchImpl);
  store.recordPlaces = recordPlaces;
  const privacy = new AccountPrivacy({store,config}); store.privacy=privacy;
  const snapshots = readingLinks(store);
  const library = new Library(store, { privacy, organize: libraryOrganizer(config.ai, fetchImpl) });
  library.pages.scriptHashes = new Set(config.page_script_hashes || []);
  store.library = library;
  const personalMemory = new PersonalMemory(store,config.ai,fetchImpl);
  store.personalMemory = personalMemory;
  store.reminderCards = new ReminderCards(store);
  const noteLinks = createNoteLinks(store);
  store.noteLinks = noteLinks;
  store.noteLinkOrigins = [apiOrigin,webOrigin?.origin].filter(Boolean);
  const panels = new Panels({ store, privacy, config, fetchImpl });
  store.panels = panels;
  const feedback = new FeedbackService({ store, config: config.feedback, fetchImpl });
  oauth ||= new OAuthBroker({ store, config, fetchImpl });
  const nativeLinks = new NativeLinkTickets({ store, oauth });
  const cliDevices = new CliDeviceLogin(store);
  const onboarding = new OnboardingStore(store);
  const semantics = new SemanticIndex(store, { config, fetchImpl });
  const cardTools = new CardToolRoutes({ store, agents, defaultTormieAccess: config.default_tormie_note_access !== false, semantics });
  library.words = cardTools.executor;
  const conversationTools=new ConversationTools(store,agents,library);
  const capabilities = new CapabilityLibrary({store,agents,connections,cardTools,conversationTools});
  capabilities.linkImport=createLinkImport({config,fetchImpl,skills:capabilities.skills,previewMCP:url=>connections.previewTools(url)});
  const sqlTools=createSqlTools({store,capabilities,directory:config.directory,roots:config.sql_source_roots});
  const writingReferences=createWritingReferences({store,agents,connections,capabilities,sqlTools,config,fetchImpl});
  const connectionManagement = new ConnectionManagement({store,agents,connections,capabilities,config});
  const noteActions = new ExternalNoteActions(store, webOrigin?.origin);
  const agentRoom = new AgentRoomCredentials(store, agents);
  const writingCompanion=new WritingCompanion({store,agents,cardTools,conversationTools,config,fetchImpl});
  const setupSuggestions=new SetupSuggestions({config,capabilities,connectionManagement,agents,privacy,fetchImpl});
  const agentTools = new AgentCollaboration({store,agents,config});
  capabilities.hostCatalogs=user=>[...agentTools.hostCapabilities(user),...sqlTools.catalog(user)];
  const remoteSettings = new RemoteAgentSettings({store,agents,hosts:agentTools});
  agentTools.remoteSettings=remoteSettings;
  const webTools = new WebSearchTools({config,fetchImpl});
  const spaces = agents.spaces;
  const imagePreviews = new ImagePreviewService(store, { heifConvertPath: config.heif_convert_path });
  store.runEvents = new RunEvents();
  runs ||= new RunService({ store, config, fetchImpl, spaces, agents, onboarding, connections, cardTools, conversationTools, agentTools, webTools, capabilities, imagePreviews });
  agentTools.setRuns(runs);
  runs.connectionManagement=connectionManagement;
  runs.library=library;
  const remoteChat=new RemoteAgentChat({store,agents,hosts:agentTools,runs,capabilities,skills:capabilities.skills,connections});
  agentTools.remoteChat=remoteChat;
  capabilities.remoteContacts=user=>remoteChat.list(user);
  const remoteAgentTools=new RemoteAgentTools({store,remoteChat,cardTools,agentTools,runs,capabilities,skills:capabilities.skills,connections});
  remoteAgentTools.connectionManagement=connectionManagement;
  remoteChat.tools=remoteAgentTools;
  runs.remoteTools=remoteAgentTools;
  const tasks = new AgentTaskService({store,runs});
  installAccountDefaults(store);
  const workspace = config.agent_markdown_workspace === false ? null : new AgentWorkspace({store,agents});
  const workspaceRoutes = workspace && new AgentWorkspaceRoutes({store,workspace,tasks,capabilities,remoteChat});
  if (workspace) {
    runs.workspace = workspace;
    remoteChat.workspace = workspace;
    remoteSettings.workspace = workspace;
    agents.contexts.agentWorkspace = workspace;
    workspace.tasks = tasks;
    workspace.capabilities = capabilities;
    workspace.conversationEvidence = conversationTools.evidence;
    workspace.onHeartbeatChange = (user, agent, file) => tasks.reconcileWorkspaceHeartbeat(user, agent, file);
  }
  const phone = config.personal_server ? phonePairing(store, apiOrigin, { pin: config.local_certificate_pin }) : null;
  const discoverSharedSignIn = !config.public_url && config.shared_service_url ? sharedSignIn(config.shared_service_url, fetchImpl) : null;
  // Warm only the public configuration while the local preview starts.
  if (discoverSharedSignIn) void discoverSharedSignIn();
  const rates = new Map(); const metrics = [];
  const notesRevisionEpoch = randomUUID();
  const voiceActive = new Set();
  const voiceOwners = new Map();
  const voiceShutdown = new AbortController();
  const voiceControllers = new Map();
  function acquireVoice(kind = 'file', user) {
    if (voiceActive.has(kind)) return null;
    voiceActive.add(kind); if(user)voiceOwners.set(user,(voiceOwners.get(user)||0)+1);
    let released = false;
    return () => { if (!released) { released = true; voiceActive.delete(kind);if(user)voiceOwners.set(user,Math.max(0,(voiceOwners.get(user)||0)-1)); } };
  }
  async function recognize(user, asset, { signal, includeTimestamps } = {}) {
    const controller = new AbortController();
    const activeControllers=voiceControllers.get(user)||new Set();
    const allowed = () => !voiceShutdown.signal.aborted && !signal?.aborted && !controller.signal.aborted;
    const requireActive = () => { privacy.require(user,'voice_transcription'); if (!allowed()) fail(503, 'voice_unavailable', 'Transcription stopped. The original is retained.', true); };
    requireActive();
    const release = acquireVoice('file',user);
    if (!release) fail(429, 'voice_busy', 'Another recording is being transcribed. Try again shortly.', true);
    try {
      activeControllers.add(controller);voiceControllers.set(user,activeControllers);
      const original = store.asset(user, asset.id);
      requireActive();
      const providerFetch = (url, options = {}) => {
        requireActive();
        return fetchImpl(url, { ...options, signal: AbortSignal.any([voiceShutdown.signal, controller.signal, signal, options.signal].filter(Boolean)) });
      };
      const result = await transcribeStoredAudio(original.path, { filename: asset.filename, mime: asset.mime_type, userId: user, includeTimestamps }, config.voice, providerFetch);
      requireActive();return result;
    } finally { activeControllers.delete(controller);if(!activeControllers.size)voiceControllers.delete(user);release(); }
  }
  const voiceJobs = new VoiceJobService({ store, recognize });
  const reviews = createTranscriptReview({ store, voiceJobs, privacy, ai:config.ai, fetchImpl, shutdown:voiceShutdown.signal });
  const waveforms = new AudioWaveformService({ store, ffmpegPath: config.voice.ffmpeg_path, autoStart:startBackgroundWork });
  const trashCleanup=new TrashCleanupService(store);
  try {
    if (startBackgroundWork) {
      store.words.start();
      library.start(); personalMemory.start(); panels.start(); trashCleanup.start(); runs.start(); tasks.start(); voiceJobs.start(); reviews.resume(); agentTools.start(); remoteChat.start();
    }
  } catch (error) {
    remoteChat.close();
    agentTools.close();
    trashCleanup.close();
    tasks.close();
    void personalMemory.stop().catch(() => {});
    void library.stop().catch(() => {});
    void panels.stop().catch(() => {});
    void voiceJobs.close().catch(() => {});
    void waveforms.close().catch(() => {});
    try { void runs.close()?.catch(() => {}); } catch { /* Preserve the startup error. */ }
    throw error;
  }
  const originOf = request => {
    if (webOrigin && request.headers.host === webOrigin.host) return webOrigin.origin;
    if (apiOrigin) return apiOrigin;
    const host = request.headers.host || '127.0.0.1';
    if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) fail(400, 'invalid_host', 'Use the configured service origin.');
    return 'http://' + host;
  };
  const scope = (session, required) => { if (session.kind === 'api' && !session.scopes.includes(required)) fail(403, 'scope_denied', 'This token does not allow that action.'); };
  const sessionOnly = session => { if (session.kind !== 'session') fail(403, 'session_required', 'Use an interactive sign-in for account administration.'); };
  const requireRunRead = (session,row,input) => {
    scope(session,'agent:run');
    scope(session,'messages:read');
    if(session.kind!=='api')return;
    if(input.workspace_manifest || input.workspace_selection)fail(403,'session_required','Use an interactive sign-in to inspect this Agent workspace run.');
    if(input.tools_authorized && !input.terminal_read_tools)fail(403,'session_required','Use an interactive sign-in to inspect tool-enabled runs.');
    if(input.terminal_read_tools)for(const required of terminalToolScopes)scope(session,required);
    if(Number.isInteger(input.space_version)||input.context_requires_space||input.memory_manifest?.length)scope(session,'space:read');
    if(row.kind==='scheduled'||[input.sources,input.context_sources,input.card_record_sources,input.conversation_record_sources,input.memory_sources,input.space_references].some(group=>group?.length))
      scope(session,'records:read');
  };
  const voiceBridge = createVoiceBridge({ voice: config.voice, acquire: user => acquireVoice('live',user), Provider: voiceProvider,
    authenticate: request => {
      const origin = originOf(request);
      if (request.headers.origin && request.headers.origin !== origin) fail(403, 'invalid_origin', 'Use the signed-in service.');
      const bearer=request.headers.authorization?.startsWith('Bearer ') ? request.headers.authorization.slice(7) : null;
      if(!bearer&&request.headers.origin!==origin) fail(403,'invalid_origin','Open live text from your signed-in workspace.');
      const session = store.authenticate(bearer || cookies(request).tormie_session);
      if (isKnowledgeToken(session)) fail(403, 'scope_denied', 'This token allows only note search and exact text reads.');
      if(!bearer&&session.kind!=='session') fail(403,'session_required','Open an interactive workspace before recording.');
      const expected=bearer?request.headers['x-tormie-user-id']:new URL(request.url,origin).searchParams.get('owner');
      if (expected !== session.user_id) fail(409, 'user_context_mismatch', 'Sign in again before recording.');
      scope(session, 'records:write'); scope(session, 'agent:run'); privacy.require(session.user_id,'voice_transcription');
      return session.user_id;
    },
  });
  const callUsers = config.liveCalls?.users;
  const mayCall = user => !callUsers || (!!user && callUsers.has(user));
  function callConfigOwner(supplied) {
    if (!supplied || (!callUsers && !config.liveCalls?.seedKey)) return;
    try {
      const session = store.authenticate(supplied);
      if (session.kind === 'session') return session.user_id;
    } catch (error) {
      if (error.status !== 401) throw error;
    }
  }
  const liveCalls = createLiveCalls({config:config.liveCalls,store,agents,Provider:liveProvider,authenticate(request){
    const origin=originOf(request);
    const native=request.headers.authorization?.startsWith('Bearer ');
    if ((!native || request.headers.origin) && request.headers.origin!==origin)
      fail(403,'invalid_origin','Open the signed-in service.');
    const token=bearer(request);
    const session=store.authenticate(token);
    sessionOnly(session);
    const owner=native?request.headers['x-tormie-user-id']:new URL(request.url,origin).searchParams.get('owner');
    if(owner!==session.user_id)fail(409,'user_context_mismatch','Sign in again.');
    if (!mayCall(owner)) fail(403,'call_unavailable','Calls are not enabled for this account.');
    limitRate(request,'voice_call',12,session.user_id);
    const proof=store.db.prepare("SELECT 1 FROM sessions WHERE hash=? AND user_id=? AND kind='session' AND expires_at>?");
    return {user:owner,
      chat:native && config.ai.enabled ? voiceChat({runs,store,agents,user:owner,sessionHash:session.hash,origin}) : null,
      verify(light=false){
        if (!mayCall(owner)) fail(403,'call_revoked','Call access ended.');
        if(!proof.get(session.hash,owner,new Date().toISOString()))fail(401,'session_expired','Sign in again.');
        if(light)return;
        privacy.assertOpen(owner);
        privacy.require(owner,'ai_processing');
        privacy.require(owner,'voice_transcription');
      }
    };
  }});
  const upgrade=(request,socket,head)=>{
    if(request.url?.split('?')[0]==='/api/v1/voice/call')liveCalls.upgrade(request,socket,head);
    else voiceBridge.upgrade(request,socket,head);
  };
  privacy.onRevoke = (user, { ai, voice, modelChanged }) => {
    if(ai||voice||modelChanged)liveCalls.stopUser(user);
    if (ai || voice || modelChanged) reviews.cancel(user);
    if(modelChanged && !ai) runs.cancelActiveForOwner(user);
    if (ai) {
      tasks.inbox.revoke(user);
      store.proactive.clear(user);
      setupSuggestions.revoke(user);
      writingCompanion.revoke(user);
      panels.revoke(user);
      personalMemory.revoke(user);
      library.setSettings(user, { enabled:false });
      runs.cancelActiveForOwner(user);
      remoteChat.reconcile();
    }
    if (voice) {
      for (const controller of voiceControllers.get(user) || []) controller.abort('consent_revoked');
      voiceBridge.stopUser(user);
      voiceJobs.revokeConsent(user);
    }
  };
  const hasExcludedSource = (user, groups) => groups.flat().some(ref => typeof ref?.record_id === 'string' && library.isExcluded(user,ref.record_id));
  const localReminderCardStates = (user, conversationId, value) => {
    if (!Array.isArray(value)) return [];
    const states = [], seen = new Set();
    for (const item of value.slice(0, 8)) {
      if (!item || typeof item !== 'object' || typeof item.card_id !== 'string' || item.card_id.length > 64 || seen.has(item.card_id)) continue;
      if (!['pending', 'saved', 'dismissed'].includes(item.state)) continue;
      let at;
      if (typeof item.at === 'string' && item.at.length <= 40) {
        const time = Date.parse(item.at);
        if (Number.isFinite(time)) at = new Date(time).toISOString();
      }
      if (item.state === 'saved' && !at) continue;
      const row = store.db.prepare(`SELECT rc.data FROM reminder_cards rc
        JOIN messages m ON m.id = rc.message_id AND m.user_id = rc.user_id
        WHERE rc.user_id = ? AND rc.id = ? AND m.conversation_id = ?`).get(user, item.card_id, conversationId);
      if (!row) continue;
      const card = JSON.parse(row.data);
      seen.add(item.card_id);
      states.push({ kind: 'reminder', card_id: item.card_id, state: item.state, ...(at ? { at } : {}),
        source: { record_id: card.source.record_id, version: card.source.version } });
    }
    return states;
  };
  const contextView = (session, value) => {
    if(session.kind!=='api'||!value)return value;
    const visible = ref => !hasExcludedSource(session.user_id,[[ref]]);
    return { ...value, ...(value.anchor&&!visible(value.anchor)?{anchor:null}:{}),
      ...(Array.isArray(value.sources)?{sources:value.sources.filter(visible)}:{}) };
  };
  const memoryItemsView = (session, items) => session.kind==='api' ?
    items.filter(item=>!hasExcludedSource(session.user_id,[item.sources||[]])) : items;
  const provenanceView=(session,value)=>{
    if(session.kind==='api' && value?.commentary){
      value={...value};
      delete value.commentary;
    }
    if(session.kind==='session' && value?.role==='assistant'){
      const answer_view=visibleAnswerView(store,session.user_id,value);
      if(answer_view)value={...value,answer_view};
      const contacts=value.evidence_withheld?[]:library.contacts.cards(session.user_id,value.id);
      if(contacts.length)value={...value,contact_cards:contacts};
      const collectionCards=value.evidence_withheld?[]:library.collectionCards.cards(session.user_id,value.id);
      if(collectionCards.length)value={...value,collection_cards:collectionCards};
      const memoryCards=value.evidence_withheld?[]:store.personalMemory?.cards?.cards(session.user_id,value.id)||[];
      if(memoryCards.length)value={...value,memory_cards:memoryCards};
      const placeCards=value.evidence_withheld?[]:store.recordPlaces?.cards?.cards(session.user_id,value.id)||[];
      if(placeCards.length)value={...value,place_cards:placeCards};
      const reminderCards=value.evidence_withheld?[]:store.reminderCards?.cards(session.user_id,value.id)||[];
      if(reminderCards.length)value={...value,reminder_cards:reminderCards};
      const spaces=library.pages.attachments(session.user_id,value.id);
      const cards=tasks.messageCards(session.user_id,value.id);
      if(spaces.length||cards.length)return {...value,...(spaces.length?{spaces}:{}),...(cards.length?{schedule_cards:cards}:{})};
    }
    if(value?.reply_to_message_id && session.kind==='session'){
      let quoted=store.db.prepare('SELECT role,text FROM messages WHERE user_id=? AND conversation_id=? AND id=?')
        .get(session.user_id,value.conversation_id,value.reply_to_message_id) || agents.contexts.hiddenFeedback(session.user_id,value.reply_to_message_id);
      if(!quoted && value.card_handoff===true){
        const user=session.user_id;
        const recipient=store.db.prepare("SELECT json_extract(evidence,'$.recipient_agent_id') agent_id FROM message_replies WHERE user_id=? AND message_id=?").get(user,value.id);
        const context={...agents.contexts.state(user,value.conversation_id),agent_id:recipient?.agent_id||'tormie'};
        try{quoted=conversationTools.evidence.cardHandoff(user,value.conversation_id,value.reply_to_message_id,undefined,context).message;}
        catch(error){if(!(error instanceof Fault))throw error;}
      }
      if(quoted){
        const author=quoted.role==='user'?'You':store.db.prepare('SELECT name FROM message_agent_authors WHERE user_id=? AND message_id=?')
          .get(session.user_id,value.reply_to_message_id)?.name||'Tormie';
        const selected=store.db.prepare("SELECT json_extract(evidence,'$.reply_space_id') id FROM message_replies WHERE user_id=? AND message_id=?").get(session.user_id,value.id);
        const space=selected?.id && library.pages.attachments(session.user_id,value.reply_to_message_id).find(item=>item.id===selected.id);
        return {...value,reply_to:{message_id:value.reply_to_message_id,role:quoted.role,author,
          ...(space?{space_id:space.id}:{}),quote:space?'Space · '+space.title:replyExcerpt(quoted.text)}};
      }
    }
    if(session.kind!=='api'||!value)return value;
    const user=session.user_id;
    const groups=[value.sources||[],value.history_sources||[],value.memory_sources||[],value.citation_sources||[]];
    let workspacePrivate = false;
    if (value.role && value.id) {
      groups.push(...Object.values(agents.contexts.messageEvidence(user,value.id)));
      workspacePrivate = value.role === 'assistant' && Boolean(store.db.prepare(`SELECT 1 FROM runs WHERE user_id=? AND message_id=?
        AND conversation_id=? AND json_extract(input,'$.workspace_manifest') IS NOT NULL`).get(user,value.id,value.conversation_id));
    }
    if (value.kind && value.id && !value.role) {
      const row=store.db.prepare('SELECT input FROM runs WHERE user_id=? AND id=?').get(user,value.id);
      if(row){const input=JSON.parse(row.input);workspacePrivate=Boolean(input.workspace_manifest || input.workspace_selection);groups.push(input.sources||[],input.context_sources||[],input.card_record_sources||[],
        input.conversation_record_sources||[],input.memory_sources||[],input.space_references||[]);}
    }
    if(workspacePrivate || hasExcludedSource(user,groups)){
      const {id,conversation_id,agent_id,role,status,kind,created_at}=value;
      return {id,conversation_id,agent_id,role,status,kind,created_at,...(role?{text:'',evidence_state:'unavailable'}:{partial_text:''}),sources:[],evidence_withheld:true,
        ...(workspacePrivate?{history_sources:[],history_sources_redacted:true,memory_sources:[],memory_sources_redacted:true}:{})};
    }
    const view={...value};
    if(!session.scopes.includes('space:read')){
      if(value.memory_manifest?.length)view.memory_manifest=[];
      if(value.memory_space_version!=null)view.memory_space_version=null;
      delete view.workspace_manifest;
    }
    if(value.history_sources?.length&&(!session.scopes.includes('records:read')||((value.context_requires_space||value.memory_manifest?.length)&&!session.scopes.includes('space:read'))))Object.assign(view,{history_sources:[],history_sources_redacted:true});
    if(value.memory_sources?.length&&(!session.scopes.includes('space:read')||!session.scopes.includes('records:read')))Object.assign(view,{memory_sources:[],memory_sources_redacted:true});
    if(Array.isArray(value.citation_sources)&&!session.scopes.includes('records:read'))Object.assign(view,{citation_sources:[],citation_sources_redacted:true});
    return view;
  };
  const workView = (session, items) => session.kind==='api'?items.map(item=>{
    const view=provenanceView(session,{id:item.run_id,kind:item.kind});
    return view.evidence_withheld?{...item,text:'',truncated:false,text_redacted:true}:item;
  }):items;
  const taskView=(session,task)=>{
    if(session.kind!=='api')return task;
    if(task.trigger==='space.monthly'&&!['records:read','library:read','pages:read'].every(name=>session.scopes.includes(name)))
      return {id:task.id,enabled:task.enabled,version:task.version,output_redacted:true};
    if(!session.scopes.includes('records:read')){const {sources,...metadata}=task;task=metadata;}
    const latest=task.last_run;
    if(latest&&session.scopes.includes('messages:read')&&session.scopes.includes('records:read'))
      return {...task,last_run:{...latest,run:provenanceView(session,latest.run)}};
    return {...task,last_run:latest?{slot:latest.slot,created_at:latest.created_at,output_redacted:true,run:{id:latest.run.id,status:latest.run.status,kind:latest.run.kind,agent_id:latest.run.agent_id,space_version:latest.run.space_version}}:null};
  };
  function setCookie(response, origin, token, expires) {
    response.setHeader('Set-Cookie', `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor((Date.parse(expires) - Date.now()) / 1000))}${origin.startsWith('https:') ? '; Secure' : ''}`);
  }
  function workspaceConfiguration(owner) {
    return {
      voice: { provider: config.voice.provider, record_transcript: true, live_captions: voiceBridge.enabled, live_lead_frames: voiceBridge.enabled ? LIVE_LEAD_FRAMES : 0 },
      // Older status clients retain the first 64 capability flags. Append new flags.
      capabilities: {
        shared_library: true, image_previews: true, note_attachment_edits: true, note_image_removal: true,
        desktop_application: true, unified_capabilities: true, portable_skills: true, workspace_setup: true,
        setup_suggestions: setupSuggestions.supported, note_stats: true, conversation_contexts: true,
        conversation_context_management: true, focused_card_discussions: true, shared_card_discussions: true,
        card_handoff: true, terminal_read_tools: true, deepseek_harness: !!config.ai.dsh,
        conversation_run_retry: true, feedback_quotation: true, conversation_tools: true, message_evidence: true,
        typed_replies: true, feedback_run_retry: true, privacy_consent: true, account_deletion: true,
        session_devices: true, record_trash: true, voice_jobs: true, voice_waveforms: true, record_deletion: true,
        capture_context: true, shared_workspace: true, message_reactions: true, agent_space: true,
        agent_module: true, scheduled_tasks: true, scheduled_note_watch: true, identity_context: true,
        record_tags: true, record_activity: true, message_context: true, chat_tools: true, card_tools: true,
        cli_knowledge_read: true, cli_device_login: true, agent_collaboration: true, remote_agent_chat: true,
        shared_agent_conversation: true, remote_agent_settings: true, note_eval: true, note_grounding: true,
        note_research: true, web_search: webTools.available, onboarding: true, mcp_connections: true,
        shared_connections: true, connection_management: true, external_tool_review: true, chat_media: true,
        ai: !!config.ai.enabled, vision: !!config.ai.vision,
        voice: config.voice.provider === 'doubao' ? !!(config.voice.doubao?.app_id && config.voice.doubao?.access_token) : !!config.voice.key,
        sync: true, voice_sentence_timing: supportsSentenceTiming(config.voice), exact_record_versions: true, personal_context_v1:true,
        record_version_pages: true, record_text_restoration: true, related_note_sources: true, note_connections: true,
        notes_page_revisions: true, note_edit_proposals: true, note_edit_review: true, continuous_chat: true, chat_steering: true, note_research_scope: true, verbatim_note_research: true, note_research_sessions: true, scoped_note_research_sessions: true, agent_note_search: true, agent_search_start: true,
        card_vision: !!config.ai.vision, image_tools: !!config.ai.vision, card_text_layers: true, reference_day_context: true,
        note_places: true, note_create_review: true, external_note_actions: true, agent_markdown_workspace: !!workspace, agent_markdown_memory_safe_edits: !!workspace,
        message_only_chat: true, writing_draft_context: true,
        calendar_note_search: true, spaces_panel: true, conversation_directory_scopes: true, remote_note_research_scope: true,
        note_capture_place_edits: true,
        // Appended, never inserted: existing capability keys keep their order.
        link_import: true, writing_references: true, agent_harness: 1, action_permissions: true,
        dsh_interactions:!!config.ai.dsh, memory_history:true, terminal_dsh:!!config.ai.dsh,
        library_pages:true, library_collections:true, main_writing_draft:true,
        ...(phone ? { phone_code_v1: true } : {}),
        contact_cards:true, answer_view_v1:true, chat_timeline:true, chat_run_events:true, card_reflection:true, proactive_mode:true, agenda:true, agent_task_triggers:true, note_words:true,
        note_voice_edits: true, transcript_review: true, transcript_chat: true, writing_companion:true, writing_sessions:true, note_import:true,
        connector_credentials_v1:true,
        voice_caption_edits: true, record_layer_restoration: true, voice_attachment_transcripts: true, reading_links:true,
        ...(callUsers ? {live_call_session:true} : {}),
        ...(liveCalls.openai && mayCall(owner) ? {live_calls:true} : {}),
        ...(liveCalls.seed && mayCall(owner) ? {live_seeduplex:true} : {}),
        ...(liveCalls.seed && owner && mayCall(owner) && config.ai.enabled ? {live_seeduplex_tools:true} : {}),
        collection_cards:true, memory_cards:true, place_cards:true, reminder_cards:true,
        memory_search_aliases: true,
      },
    };
  }
  function sessionResult(user, token, origin, client = 'web') {
    return { user, session: { expires_at: token.expires_at, realm: origin }, ...(['native', 'cli'].includes(client)
      ? { access_token: token.token, expires_at: token.expires_at }
      : { workspace: workspaceConfiguration(user.id) }) };
  }
  function limitRate(request, namespace, max = 20, address = clientAddress(request, config.trust_cloudflare_proxy)) {
    const id = namespace + ':' + address; const previous = rates.get(id);
    const bucket = previous && previous.until > Date.now() ? previous : { count: 0, until: Date.now() + 60000 };
    if (++bucket.count > max) fail(429, 'rate_limited', 'Too many attempts. Wait a minute and try again.', true);
    rates.set(id, bucket);
    if (rates.size > 10000) for (const [id, value] of rates) if (value.until <= Date.now()) rates.delete(id);
  }
  async function putAsset(user, request) {
    let filename; try { filename = decodeURIComponent(request.headers['x-filename'] || 'original'); } catch { fail(400, 'invalid_filename', 'Invalid encoded filename.'); }
    if (!filename || filename.length > 512 || /[\r\n\0]/.test(filename)) fail(400, 'invalid_filename', 'Use a short original filename.');
    const bytes = await body(request, 100 * 1024 * 1024); if (!bytes.length) fail(400, 'empty_asset', 'The original file is empty.');
    const hash = sha(bytes); const expected = request.headers['x-content-sha256'];
    if (expected && (!/^[0-9a-f]{64}$/.test(expected) || expected !== hash)) fail(422, 'asset_hash_mismatch', 'Original bytes do not match their checksum.');
    const find = store.db.prepare('SELECT id FROM assets WHERE user_id=? AND sha256=? AND filename=?');
    const owned = () => { const row = find.get(user, hash, filename); return row && store.asset(user, row.id); };
    const finish = asset => {
      store.captureAssetText(user, asset.id, bytes);
      store.recordTrash.holdUpload(user, asset.id);
      delete asset.path;
      return asset;
    };
    const previous = owned();
    if (previous && await originalVerifier.verify(previous)) {
      request.assertActive?.();
      return finish(previous);
    }
    const directory = join(config.directory, 'assets', user); await mkdir(directory, { recursive: true, mode: 0o700 });request.assertActive?.();
    const target = join(directory, hash); const temporary = target + '.' + randomUUID() + '.tmp';
    let promoted = false;
    try {
      await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx' });
      request.assertActive?.();
      const existing = owned();
      if (existing && (existing.path !== target || existing.size_bytes !== bytes.length)) fail(409, 'asset_storage_mismatch', 'The saved original information does not match this upload.');
      renameSync(temporary, target);
      promoted = true;
      if (existing) { originalVerifier.rememberWrite(existing); return finish(existing); }
      const id = randomUUID();
      store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(id, user, hash, filename, String(request.headers['content-type'] || 'application/octet-stream').split(';')[0].slice(0, 120), bytes.length, target, date());
      const asset = store.asset(user, id);
      originalVerifier.rememberWrite(asset);
      if (/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/i.test(asset.mime_type)) void imagePreviews.read(user, id).catch(() => {});
      return finish(asset);
    } finally {
      if (!promoted) await unlink(temporary).catch(() => {});
    }
  }
  async function route(request, response) {
    const origin = originOf(request); const url = new URL(request.url, origin); let path = url.pathname.slice('/api/v1'.length); const method = request.method;
    const cliDeviceAction = method === 'POST' ? /^\/auth\/cli\/device\/(start|inspect|approve|poll|cancel)$/.exec(path)?.[1] : undefined;
    const publicCliDevice = ['start', 'poll', 'cancel'].includes(cliDeviceAction);
    const agentPath = path.match(/^\/agents\/([^/]+)(?:\/(space|tasks|conversation)(.*))?$/);
    const agentID = agentPath ? agentPath[1] : 'tormie';
    if(agentPath?.[2]==='space') path='/agent-space'+agentPath[3];
    if(agentPath?.[2]==='tasks') path='/agent-space/tasks'+agentPath[3];
    const requestID = randomUUID(); response.setHeader('X-Request-ID', requestID); response.setHeader('Cache-Control', 'private, no-store'); response.setHeader('X-Content-Type-Options', 'nosniff'); response.setHeader('Referrer-Policy', 'no-referrer');
    const start = performance.now();
    response.once('finish', () => { metrics.push({ route: path.replace(/[0-9a-f-]{36}/g, ':id'), status: response.statusCode, duration_ms: performance.now() - start }); if (metrics.length > 2000) metrics.splice(0, 1000); });
    const supplied = bearer(request);
    let session = null;
    // Apply the ceiling before public handlers and OAuth callbacks as well as
    // authenticated routes. Unknown and expired credentials keep their normal
    // unauthenticated behavior on public routes.
    if (supplied?.startsWith('tmk_')) {
      try { session = store.authenticate(supplied); }
      catch (error) { if (error.status !== 401) throw error; }
    }
    if (method === 'POST' && path === '/auth/cli/device/refresh') {
      if (!request.headers.authorization?.startsWith('Bearer ')) fail(401, 'unauthorized', 'Sign in to continue.');
      const grant = store.authenticate(supplied);
      if (grant.kind !== 'api' || !store.db.prepare('SELECT 1 FROM cli_device_grants WHERE hash=?').get(grant.hash)) fail(403, 'scope_denied', 'This credential cannot be refreshed.');
      let expires_at = grant.expires_at;
      if (expires_at && Date.parse(expires_at) <= Date.now() + 7 * 86400000) {
        expires_at = new Date(Date.now() + 30 * 86400000).toISOString();
        store.db.prepare('UPDATE sessions SET expires_at=? WHERE hash=?').run(expires_at, grant.hash);
      }
      return json(response, 200, { expires_at });
    }
    const agentRoomBinding = agentRoom.binding(session);
    agentRoom.route(agentRoomBinding, request, path, url);
    if (workspaceCredential(session) && (!request.headers.authorization?.startsWith('Bearer ') || !workspaceCredentialRoute(method, path))) {
      fail(403, 'scope_denied', 'This credential only allows workspace reads and proposals.');
    }
    const profileOnly=session?.kind==='api'&&session.scopes.includes('profile:read');
    if(profileOnly&&(!request.headers.authorization?.startsWith('Bearer ')||session.scopes.length!==1||
      method!=='GET'||!['/auth/session','/config','/profile'].includes(path)))
      fail(403,'scope_denied','This credential only allows reading a shared profile.');
    const knowledge = isKnowledgeToken(session);
    const knowledgeCall = method === 'POST' && path === '/card-tools/call';
    if (knowledge && (session.scopes.length !== 1 || !request.headers.authorization?.startsWith('Bearer ') ||
      !(knowledgeCall || method === 'GET' && ['/auth/session', '/config'].includes(path)))) {
      fail(403, 'scope_denied', 'This token allows only note search and exact text reads.');
    }
    if (method==='GET' && /^\/reading(?:\/|$)/.test(path)) return snapshots.read(response,path,request.headers['accept-language']);
    const noteActionPath = /^\/note-action-requests\/([0-9a-f-]{36})(?:\/(review|decision))?$/u.exec(path);
    if (method === 'GET' && noteActionPath?.[2] === 'review') return noteReviewPage(response);
    if(method==='GET'&&/^\/connection-requests\/[0-9a-f-]{36}\/review$/.test(path))return connectionManagement.reviewPage(response);
    if (method === 'GET' && path === '/health') return json(response, 200, { status: 'ok', product: 'Tormie', storage: 'sqlite-wal', version: '1', server_time: date() });
    if (method === 'GET' && path === '/config') return json(response, 200, { product: 'Tormie', api_version: '1', auth: { mode: 'server', providers: { email: true, google: !phone && oauth.isConfigured('google'), apple: !phone && oauth.isConfigured('apple') }, identity_linking: true, native_identity_linking: true, identity_policy: 'email-scoped-v1', ...(discoverSharedSignIn ? { shared_sign_in: await discoverSharedSignIn() } : {}) }, ...workspaceConfiguration(callConfigOwner(supplied)), limits: { record_page: 100, message_page: 100, trash_retention_days: TRASH_RETENTION_DAYS }, privacy: { imported_history_ai: false, disclosure:privacy.disclosure() } });
    // Connection OAuth is bound to its own state, flow cookie and initiating session.
    // A stale unrelated browser login must not override a valid native flow.
    if(path.startsWith('/connections/oauth/')&&await connections.handle(request,response,{path,method,session:null,origin,url,json,data,key}))return;
    // The public homepage can see only whether its first-party Web session is active.
    if (method === 'GET' && path === '/auth/web-status') {
      response.setHeader('Vary', 'Origin');
      const website = webOrigin?.origin === origin ? 'https://tormie.com' : !apiOrigin ? config.website_preview_url : null;
      if (!website || request.headers.origin !== website) return json(response, 403, { signed_in: false });
      response.setHeader('Access-Control-Allow-Origin', website);
      response.setHeader('Access-Control-Allow-Credentials', 'true');
      let signedIn = false;
      const token = cookies(request)[cookieName];
      if (token?.startsWith('tms_')) {
        try {
          const session = store.authenticate(token);
          privacy.assertOpen(session.user_id);
          signedIn = session.kind === 'session';
        } catch (error) {
          if (![401, 404, 409].includes(error.status)) throw error;
        }
      }
      return json(response, 200, { signed_in: signedIn });
    }
    if (phone && /^\/auth\/(?:email\/register|google|apple|callback|link|exchange)(?:\/|$)/.test(path)) {
      fail(403, 'private_server', 'Registration is closed on this personal server.');
    }
    const publicAuth = publicCliDevice || ['/auth/link/native/start', '/auth/session', '/auth/email/login', '/auth/email/register', '/auth/exchange', '/auth/callback'].includes(path)
      || (/^\/auth\/(google|apple)\/start$/.test(path) && url.searchParams.get('link') !== 'true');
    if (!session && supplied) { try { session = store.authenticate(supplied); } catch (error) { if (error.status !== 401 || !publicAuth) throw error; } }
    if(session){ privacy.assertOpen(session.user_id); request.assertActive=()=>{store.authenticate(supplied);privacy.assertOpen(session.user_id);}; if(path!=='/auth/account')request.releasePrivacy=privacy.track(session.user_id,response); }
    const renew = (browser = false) => {
      if (!session) return;
      store.renewSession(session);
      store.sessionDevices.touch(session,deviceMetadata(request.headers));
      // Slow uploads/provider work must never reissue an old browser identity
      // after another tab has signed out or selected a replacement account.
      if (browser && session.kind === 'session' && !request.headers.authorization?.startsWith('Bearer ')) setCookie(response, origin, supplied, session.expires_at);
    };
    if (path === '/auth/link/native/start' && method === 'GET') {
      limitRate(request, 'oauth');
      if (url.searchParams.size !== 1 || !url.searchParams.has('ticket')) fail(400, 'link_ticket_invalid', 'Start linking again from Tormie.');
      const started = nativeLinks.consume(url.searchParams.get('ticket'), origin, session);
      response.setHeader('Set-Cookie', `tormie_flow=${started.state}; Path=/api/v1/auth; HttpOnly; SameSite=${origin.startsWith('https:') ? 'None; Secure' : 'Lax'}; Max-Age=600`);
      response.writeHead(302, { Location: started.url }).end(); return;
    }
    if (path === '/auth/callback' && ['GET', 'POST'].includes(method)) {
      const callback = method === 'POST' ? new URLSearchParams((await body(request, 65536)).toString('utf8')) : url.searchParams;
      const result = await oauth.callback({ code: callback.get('code'), state: callback.get('state'), error: callback.get('error'), origin, cookieState: cookies(request).tormie_flow });
      response.setHeader('Set-Cookie', `tormie_flow=; Path=/api/v1/auth; HttpOnly; SameSite=${origin.startsWith('https:') ? 'None; Secure' : 'Lax'}; Max-Age=0`);
      if (result.client === 'native') {
        let code;
        if (result.linkSessionHash) code = nativeLinks.finish(result, origin);
        else { code = randomBytes(32).toString('base64url'); store.db.prepare('INSERT INTO exchange_codes VALUES(?,?,?)').run(sha(code), result.user.id, new Date(Date.now() + 60000).toISOString()); }
        const destination = new URL(result.nativeRedirect); destination.searchParams.set('code', code); response.writeHead(302, { Location: destination.href }).end(); return;
      }
      const token = store.issueSession(result.user.id,{device:{...deviceMetadata(request.headers),sign_in_method:result.provider}});
      setCookie(response, origin, token.token, token.expires_at);
      const destination = result.noteReviewId ? '/api/v1/note-action-requests/' + validateID(result.noteReviewId) + '/review' : '/';
      response.writeHead(302, { Location: origin + destination }).end();
      return;
    }
    const authStart = path.match(/^\/auth\/(google|apple)\/start$/);
    if (method === 'GET' && authStart) {
      limitRate(request, 'oauth');
      const linking = url.searchParams.get('link') === 'true'; if (linking && !session) fail(401, 'session_required', 'Sign in before linking a provider.'); if (linking) sessionOnly(session);
      if (linking) requireIdentityContext(request, session, path, url);
      const started = oauth.start(authStart[1], { origin, linkUserId: linking ? session.user_id : null, linkSessionHash: linking ? session.hash : null, client: url.searchParams.get('client') || 'web', nativeRedirect: url.searchParams.get('redirect_uri') || null, noteReviewId: url.searchParams.get('review_note') });
      response.setHeader('Set-Cookie', `tormie_flow=${started.state}; Path=/api/v1/auth; HttpOnly; SameSite=${origin.startsWith('https:') ? 'None; Secure' : 'Lax'}; Max-Age=600`);
      response.writeHead(302, { Location: started.url }).end(); return;
    }
    // Callback POST is the sole cross-origin exception; the broker checks one-use state, nonce and its flow cookie.
    if (!['GET', 'HEAD'].includes(method) && request.headers.origin && request.headers.origin !== origin) fail(403, 'origin_denied', 'This request came from another origin.');
    if (phone && method === 'POST' && ['/auth/phone/redeem', '/auth/phone/cancel'].includes(path)) {
      if (supplied || request.headers.origin) fail(403, 'native_only', 'Connect from a signed-out phone.');
      limitRate(request, 'phone-proof', 24);
      limitRate(request, 'phone-server', 60, origin);
      const input = await data(request, 1024);
      if (path.endsWith('/cancel')) return json(response, 200, phone.cancel(input));
      const token = phone.redeem(input, deviceMetadata(request.headers, 'native'), id => privacy.assertOpen(id));
      return json(response, 200, sessionResult(store.authenticate(token.token).user, token, origin, 'native'));
    }
    if (publicCliDevice) {
      if (cliDeviceAction === 'start') {
        limitRate(request, 'cli-device-start', 12);
        return json(response, 201, cliDevices.start(await data(request, 4096)));
      }
      limitRate(request, 'cli-device-proof', 300);
      const input = await data(request, 4096);
      return json(response, 200, cliDeviceAction === 'poll' ? cliDevices.poll(input) : cliDevices.cancel(input));
    }
    if (method === 'GET' && path === '/auth/session') {
      if (session && request.headers['x-tormie-user-id'] !== undefined) requireIdentityContext(request, session, path, url);
      renew(true);
      if (!session) return json(response, 200, { user: null });
      const extra = session.kind === 'api'
        ? { token: { kind: 'api', scopes: session.scopes, expires_at: session.expires_at, ...agentRoomBinding } }
        : request.headers.authorization === undefined ? { workspace: workspaceConfiguration(session.user_id) } : {};
      const result = { user: profileOnly?{id:session.user_id}:session.user, session: { expires_at: session.expires_at, realm: origin }, ...extra };
      // Representation equality only. The live cookie, account checks, device
      // tracking and renewal above are mandatory even on a bodyless response.
      const revision = request.headers['x-tormie-if-session'];
      if (session.kind === 'session' && request.headers.authorization === undefined &&
          typeof revision === 'string' && /^[a-f0-9]{64}$/.test(revision) &&
          revision === sha(JSON.stringify(result))) {
        response.writeHead(204, { 'X-Tormie-Session-Revision': revision }).end();
        return;
      }
      return json(response, 200, result);
    }
    if (method === 'POST' && ['/auth/email/login', '/auth/email/register'].includes(path)) {
      limitRate(request, 'password', 20); const input = await data(request);
      if (!['web', 'native', 'cli', undefined].includes(input.client)) fail(400, 'invalid_client', 'Unknown sign-in client.');
      const user = path.endsWith('register') ? store.transaction(() => {
        const created = store.createUser(input.email, input.password);
        store.initializeAccount(created.id);
        return created;
      }) : store.login(input.email, input.password);
      const token = store.issueSession(user.id,{device:{...deviceMetadata(request.headers,input.client),sign_in_method:'email'}}); setCookie(response, origin, token.token, token.expires_at);
      return json(response, path.endsWith('register') ? 201 : 200, sessionResult(user, token, origin, input.client));
    }
    if (method === 'POST' && path === '/auth/exchange') {
      limitRate(request, 'exchange'); const input = await data(request);
      if (typeof input.code !== 'string' || input.code.length > 100) fail(400, 'invalid_code', 'Invalid one-use sign-in code.');
      const row = store.db.prepare('DELETE FROM exchange_codes WHERE hash=? RETURNING user_id,expires_at').get(sha(input.code));
      if (!row || Date.parse(row.expires_at) <= Date.now()) fail(401, 'code_expired', 'This one-use code expired or was already used.');
      const token = store.issueSession(row.user_id,{device:deviceMetadata(request.headers,'native')}); return json(response, 200, sessionResult(store.publicUser(row.user_id), token, origin, 'native'));
    }
    requireIdentityContext(request, session, path, url);
    if (!session) fail(401, 'unauthorized', 'Sign in to continue.');
    if (phone && method === 'POST' && ['/auth/phone/issue', '/auth/phone/status'].includes(path)) {
      sessionOnly(session);
      if (!request.headers.authorization?.startsWith('Bearer ') && request.headers.origin !== origin) fail(403, 'origin_denied', 'Open Devices on your own server.');
      const input = await data(request, 1024);
      request.assertActive();
      if (path.endsWith('/status')) return json(response, 200, phone.status(session, input.id));
      limitRate(request, 'phone-issue', 6, session.user_id);
      limitRate(request, 'phone-issuer', 12);
      return json(response, 201, await phone.issue(session));
    }
    if (cliDeviceAction === 'inspect' || cliDeviceAction === 'approve') {
      sessionOnly(session);
      if (!request.headers.authorization?.startsWith('Bearer ') && request.headers.origin !== origin) fail(403, 'origin_denied', 'Open CLI authorization from your signed-in workspace.');
      limitRate(request, 'cli-device-verification-ip', 30);
      limitRate(request, 'cli-device-verification-user', 12, session.user_id);
      const input = await data(request, 4096);
      return json(response, 200, cliDeviceAction === 'inspect' ? cliDevices.inspect(session, input) : cliDevices.approve(session, input));
    }
    if (knowledge) {
      if (request.headers['x-tormie-user-id'] === undefined) {
        fail(409, 'user_context_required', 'Specify the approved workspace to read notes.');
      }
      const input = await data(request, 65536);
      request.assertActive();
      return json(response, 200, { result: cardTools.readKnowledge(session.user_id, input) });
    }
    renew();
    session = agentRoom.authority(session, agentRoomBinding);
    const user = session.user_id;
    const agentSource = id => { if (session.kind==='api') store.requireAgentSource(user,id); };
    const readAssetID = value => {
      const id=validateID(value);
      if(session.kind==='api'&&store.excludedAgentAssets(user).has(id))fail(404,'not_found','Asset not found.');
      return id;
    };
    const checkAssetReferences = records => {
      if(session.kind!=='api'||!Array.isArray(records))return;
      const hidden=store.excludedAgentAssets(user);
      if(!hidden.size)return;
      for(const record of records) {
        const assets=Array.isArray(record?.assets)?record.assets:[];
        if(assets.some(value=>hidden.has(typeof value==='string'?value:value?.id))||hidden.has(record?.meta?.viewing_copy?.asset_id))
          fail(404,'not_found','Asset not found.');
      }
    };
    if(path==='/personal-memory'||path.startsWith('/personal-memory/')||path==='/profile')
      return personalMemoryRoute(personalMemory,request,response,{session,path,method,json,data,url,reauth:()=>store.authenticate(supplied)});
    if(path==='/writing-companion/session'&&method==='POST'){
      sessionOnly(session);
      const draft_id=(await data(request,2048))?.draft_id;
      if(store.authenticate(supplied).user_id!==user)fail(409,'writing_changed','The account changed.');
      const conversation=agents.contexts.writing(user,draft_id);
      return json(response,200,{conversation,context:agents.contexts.settings(user,conversation)});
    }
    if(path==='/writing-companion'&&['GET','PUT','POST'].includes(method)){
      sessionOnly(session);
      if(method==='GET')return json(response,200,writingCompanion.settings(session));
      const input=await data(request,method==='PUT'?2048:2*1024*1024);
      const reauth=()=>store.authenticate(supplied);
      if(reauth().user_id!==user)fail(409,'writing_changed','The account changed.');
      if(method==='PUT')return json(response,200,writingCompanion.set(session,input));
      const controller=new AbortController();
      const closed=()=>{if(!response.writableEnded)controller.abort();};response.once('close',closed);
      try{return json(response,200,await writingCompanion.decide(session,input,{reauth,signal:controller.signal}));}
      finally{response.removeListener('close',closed);}
    }
    if(path==='/setup-suggestions'&&method==='POST'){
      sessionOnly(session);const input=await data(request,8192),controller=new AbortController();
      const closed=()=>{if(!response.writableEnded)controller.abort();};response.once('close',closed);
      try{return json(response,200,await setupSuggestions.suggest(session,input,{reauth:()=>store.authenticate(supplied),signal:controller.signal}));}
      finally{response.removeListener('close',closed);}
    }
    if (workspaceRoutes && await workspaceRoutes.handle(request, response, { path, method, session, url, json, data, key, sessionOnly })) return;
    const workspaceHost = method === 'POST' && /^\/agent-hosts\/([0-9a-f-]{36})\/workspace\/(context|tool)$/i.exec(path);
    if (workspaceHost && workspace) {
      sessionOnly(session);
      const [,host,operation] = workspaceHost;
      const result = operation.toLowerCase() === 'context' ? remoteChat.workspaceForHost(user, session.hash, host, await data(request, 8192))
        : remoteChat.workspaceToolForHost(user, session.hash, host, await data(request, 48 * 1024));
      return json(response, 200, result);
    }
    if (await panelRoute(panels, request, response, { path, method, session, json, data, key, sessionOnly, reauth: () => store.authenticate(supplied) })) return;
    if (await libraryRoute(library, request, response, { pageAgents:()=>[...agents.list(user),...remoteChat.list(user)], path, method, session, origin, url, json, data, key, scope, sessionOnly, reauth:() => store.authenticate(supplied), appOrigin: webOrigin?.origin })) return;
    if(await collaborationRoute(agentTools,request,response,{path,method,session,json,data,remoteChat}))return;
    if(method==='POST'&&['/link-import/preview','/connections/preview','/skills/import'].includes(path)){
      sessionOnly(session);
      limitRate(request,'link-import',30,user);
    }
    if(await capabilityRoute(capabilities,request,response,{path,method,session,json,data,url,reauth:()=>store.authenticate(supplied)}))return;
    if(path==='/sql-sources'&&method==='GET'){sessionOnly(session);return json(response,200,{sources:sqlTools.list(user)});}
    if(path==='/sql-sources'&&method==='POST'){sessionOnly(session);return json(response,201,{source:sqlTools.create(user,await data(request))});}
    const sqlSource=path.match(/^\/sql-sources\/([^/]+)$/);
    if(sqlSource&&method==='DELETE'){sessionOnly(session);return json(response,200,sqlTools.remove(user,sqlSource[1]));}
    if(path==='/writing/references'&&method==='POST'){
      sessionOnly(session);
      const checkAccess=()=>{
        const live=store.authenticate(supplied);
        sessionOnly(live);
        if(live.hash!==session.hash||live.user_id!==user)fail(409,'user_context_mismatch','The signed-in workspace changed.');
        if(writingReferences.available())privacy.require(user,'ai_processing');
      };
      checkAccess();
      limitRate(request,'writing-references',30,user);
      const input=await data(request,96*1024);
      checkAccess();
      return json(response,200,await writingReferences.find(user,session.hash,origin,input,{
        signal:AbortSignal.timeout(config.ai?.timeout_ms??45000),checkAccess
      }));
    }
    if(await conversationTools.handle(request,response,{path,method,session,json,data,key,cardTools,reauth:()=>store.authenticate(supplied)}))return;
    if(await cardTools.handle(request,response,{path,method,session,origin,url,json,data,key}))return;
    if (path === '/note-action-requests' && method === 'POST') {
      scope(session, NOTE_PROPOSAL_SCOPE);
      if (request.headers['x-tormie-user-id'] === undefined) fail(409, 'user_context_required', 'Specify the approved workspace for this note request.');
      const input = await data(request, 32 * 1024);
      const requester = store.authenticate(supplied);
      return json(response, 201, noteActions.propose(agentRoom.authority(requester, agentRoom.binding(requester)), origin, input, key(request)));
    }
    if (path === '/note-action-requests/by-key' && method === 'GET') {
      scope(session, NOTE_PROPOSAL_SCOPE);
      if (request.headers['x-tormie-user-id'] === undefined) fail(409, 'user_context_required', 'Specify the approved workspace for this note request.');
      if (url.searchParams.size !== 1) fail(400, 'invalid_note_action', 'Use the original request key.');
      return json(response, 200, noteActions.byKey(session, url.searchParams.get('key'), origin));
    }
    if (noteActionPath && method === 'GET' && !noteActionPath[2]) {
      scope(session, NOTE_PROPOSAL_SCOPE);
      return json(response, 200, noteActions.view(noteActions.owned(session, noteActionPath[1]), origin, session.kind === 'session'));
    }
    if (noteActionPath?.[2] === 'decision' && method === 'POST') {
      sessionOnly(session);
      if (request.headers['x-tormie-user-id'] === undefined) fail(409, 'user_context_required', 'Review the note in the intended workspace.');
      const input = await data(request, 32 * 1024);
      return json(response, 200, noteActions.decide(store.authenticate(supplied), noteActionPath[1], origin, input));
    }
    if(await connectionManagement.handle(request,response,{path,method,session,origin,url,json,data,key}))return;
    if(await connections.handle(request,response,{path,method,session,origin,url,json,data,key}))return;
    if (path === '/auth/link/native/complete' && method === 'POST') { sessionOnly(session); return json(response, 200, nativeLinks.complete(session, await data(request), origin)); }
    if (path === '/auth/link/native' && method === 'POST') { sessionOnly(session); limitRate(request, 'oauth'); return json(response, 201, nativeLinks.issue(session, await data(request), origin)); }
    if(path==='/agenda'&&method==='GET'){
      sessionOnly(session);
      const agenda=store.proactive.agenda;
      return json(response,200,url.searchParams.has('record_id')?{plan:agenda.item(user,url.searchParams.get('record_id'))}:agenda.list(user));
    }
    if(path==='/agenda'&&method==='PUT'){
      sessionOnly(session);
      return json(response,200,store.proactive.agenda.save(user,await data(request),key(request)));
    }
    if(path==='/onboarding'&&method==='GET') {sessionOnly(session);return json(response,200,{onboarding:onboarding.get(user)});}
    if(path==='/onboarding'&&method==='PUT') {sessionOnly(session);return json(response,200,{onboarding:onboarding.save(user,await data(request),key(request))});}
    if(path==='/account/avatar'&&['GET','PUT'].includes(method)){
      sessionOnly(session);
      let input;
      if(method==='PUT'){
        input=await data(request,241000);
        await validateAvatar(input);
        store.authenticate(supplied);
        privacy.assertOpen(user);
      }
      return json(response,200,accountAvatar(store.db,user,input));
    }
    if(path==='/privacy'&&['GET','PUT'].includes(method)){sessionOnly(session);return json(response,200,method==='GET'?privacy.read(user):privacy.update(user,await data(request)));}
    if(path==='/auth/account'&&method==='DELETE'){sessionOnly(session);const input=await data(request);if(input.confirmation!=='DELETE')fail(400,'deletion_confirmation_required','Type DELETE to permanently delete this account.');privacy.assertIdle(user,{voiceBusy:liveCalls.busy(user)||(voiceOwners.get(user)||0)>0,runs});privacy.deleting.add(user);try{await oauth.revokeApple(user);store.authenticate(supplied);privacy.assertIdle(user,{voiceBusy:liveCalls.busy(user)||(voiceOwners.get(user)||0)>0,runs});const result=privacy.erase(user);store.words.forget(user);recordPlaces.discovery.clear(user);setCookie(response,origin,'',new Date(0).toISOString());return json(response,200,result);}finally{privacy.deleting.delete(user);}}
    if (method === 'POST' && path === '/auth/logout') {
      store.revoke(supplied);
      if (session.kind === 'session') {
        store.db.prepare("DELETE FROM oauth_flows WHERE json_extract(data,'$.linkUserId')=?").run(user);
        setCookie(response, origin, '', new Date(0).toISOString());
      }
      return json(response, 200, { ok: true });
    }
    if (method === 'POST' && path === '/auth/refresh') { sessionOnly(session); const input=await data(request);const token=store.transaction(()=>{store.authenticate(supplied);const value=store.issueSession(user,{previousHash:session.hash});store.db.prepare('DELETE FROM sessions WHERE hash=?').run(session.hash);return value;});setCookie(response,origin,token.token,token.expires_at);return json(response,200,sessionResult(session.user,token,origin,input.client)); }
    if (method === 'GET' && path === '/auth/devices') {sessionOnly(session);return json(response,200,store.sessionDevices.list(user,session.hash));}
    if (method === 'POST' && path === '/auth/devices/sign-out-others') {sessionOnly(session);const revoked=store.transaction(()=>store.sessionDevices.revokeOthers(user,session.hash));return json(response,200,{ok:true,revoked});}
    const devicePath=path.match(/^\/auth\/devices\/([^/]+)$/);
    if (method === 'DELETE' && devicePath) {sessionOnly(session);const result=store.transaction(()=>store.sessionDevices.revoke(user,validateID(devicePath[1]),session.hash));if(result==='missing')fail(404,'device_not_found','This device is unavailable. Refresh your devices.');if(result==='current')fail(409,'current_device','Use Sign out to leave this device.');return json(response,200,{ok:true});}
    if (method === 'POST' && path === '/auth/email/password') {
      sessionOnly(session);
      const input = await data(request);
      // A new password ends other interactive sessions. The current session
      // stays signed in; separately managed API credentials remain active.
      const changed = store.transaction(() => {
        const nextUser = store.setPassword(user, input.password);
        const sessions_revoked = store.sessionDevices.revokeOthers(user, session.hash);
        return { user: nextUser, sessions_revoked };
      });
      return json(response, 200, changed);
    }
    if (path === '/agentroom/profile' && method === 'GET' && agentRoomBinding) {
      const { profile } = agents.readSpace(user, 'tormie');
      return json(response, 200, { name: profile.name, tagline: profile.tagline,
        runtime: { configured: !!config.ai.enabled, provider: config.ai.provider, model: config.ai.model } });
    }
    if (path === '/tokens' && method === 'POST') {
      sessionOnly(session); const input = await data(request);
      if (input.purpose === 'connector' || input.purpose === 'agentroom') {
        if (input.never_expires || input.acknowledge_never_expires) fail(400, 'invalid_expiry', 'This credential must expire.');
        const reviewer = store.authenticate(supplied);
        sessionOnly(reviewer);
        return json(response, 201, agentRoom.create(reviewer.user_id, input));
      }
      const scopes = input.scopes || ['records:read', 'messages:read'];
      if (!Array.isArray(scopes) || !scopes.length || scopes.some(scope => !SCOPES.includes(scope))) fail(400, 'invalid_scope', 'Choose explicit API scopes.');
      if (scopes.includes(KNOWLEDGE_SCOPE)) {
        if (scopes.length !== 1) fail(400, 'invalid_scope', 'Knowledge access must be the only scope on this token.');
        if (request.headers['x-tormie-user-id'] === undefined) fail(409, 'user_context_required', 'Specify the approved workspace to issue a token.');
      }
      if (input.never_expires === true) {
        if (input.acknowledge_never_expires !== true || input.expires_in_days !== undefined || scopes.length !== 1 || scopes[0] !== KNOWLEDGE_SCOPE) fail(400, 'invalid_expiry', 'Permanent credentials require acknowledgment and read-only knowledge access.');
      } else if (input.never_expires !== undefined && input.never_expires !== false || input.acknowledge_never_expires !== undefined) fail(400, 'invalid_expiry', 'Choose a valid token lifetime.');
      const days = input.never_expires === true ? null : (input.expires_in_days === undefined ? 90 : input.expires_in_days);
      if ((days === null && input.never_expires !== true) || (days !== null && (!Number.isInteger(days) || days < 1 || days > 365))) fail(400, 'invalid_expiry', 'Use a token lifetime from 1 to 365 days.');
      return json(response, 201, store.issueSession(user, { kind: 'api', scopes: [...new Set(scopes)], days, name: String(input.name || 'Agent').slice(0, 100) }));
    }
    if (path === '/tokens' && method === 'GET') {
      sessionOnly(session);
      if (url.searchParams.get('history') === '1') return json(response, 200, store.developerGrants(user));
      return json(response, 200, { tokens: store.developerGrants(user).tokens });
    }
    const renewal = path.match(/^\/tokens\/([a-f0-9]{24})\/renew$/);
    if (renewal && method === 'POST') {
      sessionOnly(session);
      const original = store.db.prepare("SELECT * FROM sessions WHERE user_id=? AND kind='api' AND substr(hash,1,24)=?").get(user, renewal[1]);
      if (!original) fail(404, 'not_found', 'Credential not found.');
      // A Memory credential needs an explicit selection and revision for each item.
      if (JSON.parse(original.scopes).includes('profile:read'))
        fail(403, 'profile_selection_required', 'Review the selected items in Memory to issue a new credential.');
      const input = await data(request);
      if (original.expires_at === null && input.acknowledge_never_expires !== true) fail(400, 'invalid_expiry', 'Acknowledge the risk to renew a permanent credential.');
      const days = original.expires_at === null ? null : Math.max(1, Math.min(365, Math.round((Date.parse(original.expires_at) - Date.parse(original.created_at)) / 86400000)));
      const replacement = store.transaction(() => {
        const issued = store.issueSession(user, {kind:'api', scopes:JSON.parse(original.scopes), days, name:original.name});
        const binding = store.db.prepare('SELECT conversation_id FROM agentroom_credentials WHERE session_hash=? AND user_id=?').get(original.hash, user);
        if (binding) store.db.prepare('INSERT INTO agentroom_credentials VALUES(?,?,?)').run(sha(issued.token), user, binding.conversation_id);
        return issued;
      });
      return json(response, 201, replacement);
    }
    if (path.startsWith('/tokens/') && method === 'DELETE') { sessionOnly(session); store.db.prepare("DELETE FROM sessions WHERE user_id=? AND kind='api' AND substr(hash,1,24)=?").run(user, path.split('/')[2]); return json(response, 200, { ok: true }); }
    if (path === '/feedback' && method === 'POST') {
      const input = await data(request);
      const hint = request.headers['x-tormie-surface'];
      const surface = session.kind === 'api' ? (hint === 'mcp' ? 'mcp' : 'api') : supplied?.startsWith('tms_') && request.headers.authorization ? (hint === 'ios' ? 'ios' : 'api') : 'web';
      const result = await feedback.handle(user, input, { key: key(request), surface, api: session.kind === 'api', scopes: session.scopes.filter(value => value !== 'records:read' || request.headers['x-tormie-feedback-source-read'] !== 'no') });
      return json(response, input.action === 'feedback_draft' ? 201 : 200, result);
    }
    if (path === '/conversation' && method === 'GET') {scope(session,'messages:read');return json(response,200,{conversation:agents.sharedConversation(user)});}
    if (path === '/conversation-agents' && method === 'GET') {sessionOnly(session);return json(response,200,{agents:[...agents.list(user),...remoteChat.list(user)],proactive_notice:store.proactive.notice(user)});}
    if (path === '/agents' && method === 'GET') {scope(session,'space:read');return json(response,200,{agents:agents.list(user)});}
    if (path === '/agents' && method === 'POST') {sessionOnly(session);return json(response,201,{agent:agents.create(user,await data(request),key(request))});}
    if(agentPath) {
      agents.resolve(user,agentID);
      if(!agentPath[2]&&method==='GET') {scope(session,'space:read');return json(response,200,{agent:agents.resolve(user,agentID)});}
      if(agentPath[2]==='conversation'&&method==='GET') {scope(session,'messages:read');return json(response,200,{conversation:agents.conversation(user,agentID)});}
    }
    const memoryPath=path.match(/^\/agent-space\/memory\/([0-9a-f-]+)$/i);
    if(memoryPath&&['GET','PATCH'].includes(method)){
      sessionOnly(session);
      agents.serviceAgent(user,agentID);
      const itemID=validateID(memoryPath[1]);
      if(method==='GET'){
        const before=Number(url.searchParams.get('before')??Number.MAX_SAFE_INTEGER);
        return json(response,200,spaces.memoryHistory(user,agentID,itemID,before));
      }
      const input=await data(request,16000);
      return json(response,200,spaces.changeMemory(user,agentID,itemID,input,key(request)));
    }
    if (path === '/agent-space/memory/search' && method === 'POST') {
      scope(session, 'space:read');
      scope(session, 'records:read');
      const input = await data(request, 16000);
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'query') ||
          typeof input.query !== 'string' || !input.query.trim() || input.query.length > 500)
        fail(400, 'invalid_memory_query', 'Provide one bounded Memory search query.');
      const document = agents.readSpace(user, agentID);
      const eligible = memoryItemsView(session, document.memory).filter(item => item.enabled === true && item.source_available === true);
      const aliasDirectory = library?.contacts && library.collections?.settings?.(user)?.mode !== 'off'
        ? library.contacts.identities(user) : [];
      const matched = searchCuratedMemory(eligible, input.query.trim(), { aliasDirectory });
      return json(response, 200, { schema_version: 1, layer: 'curated_memory', derived: true,
        agent_id: agentID, space_version: document.version, matched_ids: matched.map(item => item.id) });
    }
    if (path === '/agent-space' && method === 'GET') {
      scope(session, 'space:read');
      if(agents.resolve(user,agentID).location==='mac'){
        const result=session.kind==='session'&&remoteSettings.managed(user,agentID);
        if(result){const {space,runtime}=result;return json(response,200,{space,runtime});}
        return json(response,200,remoteSettings.read(user,agentID));
      }
      const document=agents.readSpace(user,agentID);
      if(document.memory.some(item=>item.sources.length)) scope(session,'records:read');
      return json(response, 200, {space: {...document,memory:memoryItemsView(session,document.memory)}, runtime: {configured: !!config.ai.enabled, provider: config.ai.provider || 'none', model: config.ai.model || null, behavior_version: personalityVersion, skills_mode: 'instructions', external_tools: !!config.ai.enabled, tool_discovery:config.ai.tool_namespaces?'load_tool_namespace':'search_tools', scheduled_tasks:true, proactive_mode:true, agent_task_triggers:true,
        ...(agentID==='tormie'&&session.kind==='session'?{task_summary:tasks.summary(user),schedule_rules:true}:{}), agent_collaboration:true, web_search:webTools.available}});
    }
    if (path === '/agent-space' && method === 'PUT') {
      sessionOnly(session); const input = await data(request);
      if(agents.resolve(user,agentID).location==='mac'){
        const result=remoteSettings.updateManaged(user,agentID,input,key(request))||remoteSettings.update(user,session.hash,agentID,input,key(request));
        return json(response,['queued','applying'].includes(result.pending_update?.status)?202:200,result);
      }
      const space = agents.writeSpace(user, input, key(request),agentID);
      return json(response, 200, {space});
    }
    if (path === '/agent-space/tasks' && method === 'GET') {
      scope(session,'space:read');
      const list=tasks.list(user,agentID);
      // Old clients assume every task has a weekday clock. Never offer them
      // an RRULE as a weekday draft or expose chat prompts via space tokens.
      return json(response,200,{tasks:list.filter(t=>!t.rrule).map(task=>taskView(session,task)),
        ...(session.kind==='session'&&agentID==='tormie'?{schedules:list.filter(t=>t.rrule),paused:store.proactive.paused(user)}:{})});
    }
    if (path === '/agent-space/tasks' && method === 'POST') { sessionOnly(session); return json(response,201,{task:tasks.save(user,{...await data(request),agent_id:agentID},key(request))}); }
    const taskPath=path.match(/^\/agent-space\/tasks\/([0-9a-f-]+)(?:\/(runs|run))?$/i);
    if(taskPath) {
      const id=validateID(taskPath[1]);
      const ownedTask=tasks.get(user,id);
      if(ownedTask.rrule)sessionOnly(session);
      if((ownedTask.agent_id||'tormie')!==agentID) fail(404,'not_found','Task not found for this agent.');
      if(method==='GET') {
        scope(session,'space:read');
        if(taskPath[2]==='runs'){
          scope(session,'messages:read');scope(session,'records:read');
          const history=tasks.history(user,id).map(item=>({...item,run:provenanceView(session,item.run)}));
          return json(response,200,{history});
        }
        return json(response,200,{task:taskView(session,tasks.get(user,id))});
      }
      sessionOnly(session);
      if(method==='PUT'&&!taskPath[2]) return json(response,200,{task:tasks.save(user,{...await data(request),id,agent_id:agentID},key(request))});
      if(method==='DELETE'&&!taskPath[2]) return json(response,200,tasks.remove(user,id,key(request)));
      if(method==='POST'&&taskPath[2]==='run'){
        const version=ownedTask.rrule?(await data(request)).expected_version:undefined;
        return json(response,202,{run:tasks.runNow(user,id,key(request),version)});
      }
    }
    const spaceVersion = path.match(/^\/agent-space\/versions\/(\d+)$/);
    if (spaceVersion && method === 'GET') { scope(session, 'space:read');const document=agents.spaceVersion(user, Number(spaceVersion[1]),agentID);if(document.memory.some(x=>x.sources.length))scope(session,'records:read');return json(response, 200, {space:{...document,memory:memoryItemsView(session,document.memory)}}); }
    if (path === '/places' && method === 'GET') {
      sessionOnly(session);
      return json(response, 200, recordPlaces.list(user, url.searchParams.get('record_id')));
    }
    if (path === '/places/search' && method === 'GET') {
      sessionOnly(session);
      const controller = new AbortController();
      const closed = () => controller.abort();
      response.once('close', closed);
      try {
        const result = await recordPlaces.search(session, Object.fromEntries(url.searchParams), controller.signal);
        if (controller.signal.aborted) return;
        request.assertActive();
        return json(response, 200, result);
      } finally { response.removeListener('close', closed); }
    }
    const recordPlacePath = /^\/records\/([0-9a-f-]+)\/places$/i.exec(path);
    if (recordPlacePath && method === 'PUT') {
      sessionOnly(session);
      const id = validateID(recordPlacePath[1]), input = await data(request, 28000);
      request.assertActive();
      return json(response, 200, recordPlaces.set(session, id, input));
    }
    if (path === '/tags' && method === 'GET') { scope(session, 'records:read'); return json(response, 200, store.listTags(user)); }
    if(path==='/records/trash'&&method==='GET'){scope(session,'records:read');return json(response,200,store.listTrashedRecords(user,Object.fromEntries(url.searchParams),{agent:session.kind==='api'}));}
    const restorePath=path.match(/^\/records\/([0-9a-f-]+)\/restore$/i);
    if(restorePath&&method==='POST'){
      scope(session,'records:write');scope(session,'records:read');
      const id=validateID(restorePath[1]), input=await data(request);
      agentSource(id);
      return json(response,200,store.restoreRecord(user,id,input,key(request)));
    }
    if (path === '/record-activity' && method === 'GET') { sessionOnly(session); return json(response, 200, recordActivity(store, runs, user, url.searchParams.get('ids'))); }
    if(path==='/record-replies'&&method==='GET') {
      scope(session,'records:read');scope(session,'messages:read');
      const ids=[...new Set((url.searchParams.get('record_ids')||'').split(',').filter(Boolean))];
      if(ids.length>100)fail(400,'too_many_records','Use at most 100 original records.');
      ids.forEach(validateID);
      const visible=ids.filter(id=>session.kind==='session'||!library.isExcluded(user,id));
      const records=visible.length?store.db.prepare(`SELECT id FROM records WHERE user_id=? AND deleted_at IS NULL AND id IN (${visible.map(()=>'?').join(',')})`).all(user,...visible):[];
      return json(response,200,{reply_summaries:recordReplySummaries(store,user,records)});
    }
    if (path === '/records/month-counts' && method === 'GET') {
      sessionOnly(session);
      // Local midnight boundaries preserve the reader's timezone, including DST.
      const raw = url.searchParams.get('days') || '';
      if (!/^-?\d{1,13}(,-?\d{1,13}){28,31}$/.test(raw)) fail(400, 'invalid_month', 'Choose one month.');
      const days = raw.split(',').map(Number);
      if (days.some((day,i) => Math.abs(day)>8640000000000 || (i && (day<days[i-1] || day-days[i-1]>172800))))
        fail(400, 'invalid_month', 'Choose consecutive days.');
      const bounds = days.map(day => new Date(day*1000).toISOString());
      const count = store.db.prepare('SELECT count(*) AS n FROM records WHERE user_id=? AND deleted_at IS NULL AND captured_at>=? AND captured_at<?');
      return json(response, 200, {counts:bounds.slice(1).map((end,i)=>count.get(user,bounds[i],end).n)});
    }
    if (path==='/reading-links' || path==='/reading-links/revoke') {
      sessionOnly(session);
      if (method==='GET' && path==='/reading-links') return json(response,200,snapshots.list(user));
      if (method!=='POST') fail(405,'method_not_allowed','Use POST.');
      if (!request.headers.authorization?.startsWith('Bearer ') && request.headers.origin!==origin)
        fail(403,'origin_denied','Manage links from your signed-in workspace.');
      limitRate(request,'reading-links',60,user);
      const input=await data(request,90000);
      request.assertActive();
      if (path.endsWith('/revoke')) return json(response,200,snapshots.remove(user,input.id));
      return json(response,201,snapshots.create(user,input,key(request)));
    }
    if (path === '/records/share-stats' && method === 'GET') {
      sessionOnly(session);
      return json(response, 200, store.shareStats(user));
    }
    if (path === '/records' && method === 'GET') {
      scope(session, 'records:read');
      const includeReplies=url.searchParams.get('include_replies')==='true';
      if(includeReplies)scope(session,'messages:read');
      const revisionEpoch = session.kind === 'session' && !includeReplies ? notesRevisionEpoch + ':' + library.notesRevision(user) : undefined;
      if (revisionEpoch && url.searchParams.getAll('if_revision').length > 1) fail(400, 'invalid_notes_revision', 'Use one confirmed Notes revision.');
      const page=await store.listRecords(user,Object.fromEntries(url.searchParams), {
        agent:session.kind==='api', revisionEpoch, canContinue:()=>!response.destroyed,
      });
      if(!page||response.destroyed)return;
      if (session.kind==='session' && page.records) page.records=page.records.map(record=>library.decorate(user, record));
      if(includeReplies)page.reply_summaries=recordReplySummaries(store,user,page.records);
      return json(response,200,page);
    }
    if (path === '/records' && method === 'POST') {
      scope(session, 'records:write'); const input = await data(request); checkAssetReferences([input]);
      const record = store.createRecord(user, input, key(request), {
        organizePanel: session.kind === 'session', interactive: session.kind === 'session',
        saveOnly: request.headers['x-tormie-save-only'] === '1'
      }); agentSource(record.id);
      return json(response, 201, { record, feedback: { status: 'not_requested', text: null } });
    }
    if (path === '/records/import' && method === 'POST') {
      scope(session, 'records:write'); const input = await data(request); checkAssetReferences(input.records);
      const result = store.importRecords(user, input.records, key(request) || input.batch_id);
      if(session.kind==='api'){delete result.first_imported_id;result.record_ids=result.record_ids.filter(id=>!library.isExcluded(user,id));}
      return json(response, 200, result);
    }
    if (path === '/records/bundle-import' && method === 'POST') {
      scope(session, 'records:read'); scope(session, 'records:write');
      const input = await data(request, 9 * 1024 * 1024);
      const result = await importBundleRecords(store, user, input, { origin, agent: session.kind === 'api', originalVerifier, assertActive: request.assertActive });
      return json(response, 200, result);
    }
    const reviewPath = path.match(/^\/records\/([0-9a-f-]+)\/transcript-review$/i);
    if (reviewPath && method === 'POST') {
      sessionOnly(session);
      const input = await data(request);
      return json(response, 200, await reviews.request(user, validateID(reviewPath[1]), input, key(request)));
    }
    const transcriptionPath = path.match(/^\/records\/([0-9a-f-]+)\/(transcription|timed-transcription|attachment-transcription)$/i);
    const includeTimestamps = transcriptionPath?.[2].toLowerCase() === 'timed-transcription';
    const attachmentOnly = transcriptionPath?.[2].toLowerCase() === 'attachment-transcription';
    if (transcriptionPath && (method === 'POST' || method === 'GET' && !includeTimestamps && !attachmentOnly)) {
      scope(session, 'records:read');
      const id = validateID(transcriptionPath[1]);
      agentSource(id);
      if (method === 'GET') return json(response, 200, voiceJobs.get(user, id));
      scope(session, 'records:write'); scope(session, 'agent:run');
      const input = await data(request);
      agentSource(id);
      if (!includeTimestamps) privacy.require(user, 'voice_transcription');
      // A client can retain yesterday's capabilities while offline. This
      // endpoint must never be interpreted as a body-writing job by an older
      // service. The stable job key, permission checks and poll URL are shared.
      if (attachmentOnly) {
        let original;
        try { original = store.getRecord(user, id).record; }
        catch (error) {
          if (error.status === 404) fail(404, 'attachment_original_missing', 'Recording unavailable.');
          throw error;
        }
        if (original.meta?.transcript_placement !== 'attachment') {
          fail(409, 'voice_source_changed', 'Review this recording before transcribing.');
        }
      }
      const authorizeTimedAdmission = () => {
        if (!supportsSentenceTiming(config.voice)) fail(503, 'voice_sentence_timing_unavailable', 'Sentence timing is unavailable for the configured transcription service.');
        privacy.require(user, 'voice_transcription');
      };
      return json(response, 202, voiceJobs.submit(user, id, input, key(request), {
        includeTimestamps, authorizeTimedAdmission, requireUnrestored: request.headers['x-tormie-require-unrestored'] === '1'
      }));
    }
    const transcriptPath = path.match(/^\/records\/([0-9a-f-]+)\/transcript$/i);
    if (transcriptPath && method === 'POST') {
      scope(session, 'records:read'); scope(session, 'records:write'); scope(session, 'agent:run');
      const id = validateID(transcriptPath[1]), input = await data(request);
      agentSource(id);
      const expectedUpdate = expectedRecordUpdate(input);
      const payload = { expected_version: input.expected_version, ...(expectedUpdate ? { expected_updated_at: expectedUpdate } : {}) };
      const prior = store.lookupReceipt(user, 'records:transcript:' + id, key(request), payload);
      if (prior) return json(response, 200, { record: prior });
      store.requireObservedSource(user,id,expectedUpdate,request.headers['x-tormie-require-unrestored']==='1','voice_source_changed');
      const {record, release} = store.beginRecordTranscription(user, id, input.expected_version);
      try {
        const asset = record.assets.find(item => item.mime_type?.startsWith('audio/'));
        if (!asset) fail(422, 'voice_required', 'Choose an original audio recording.');
        const transcript = await recognize(user, asset);
        agentSource(id);
        return json(response, 200, { record: store.saveRecordTranscript(user, id, input.expected_version, transcript, asset.id, key(request), expectedUpdate) });
      } finally { release(); }
    }
    const recordReplyPath=path.match(/^\/records\/([0-9a-f-]+)\/replies$/i);
    if(recordReplyPath&&method==='GET') {
      scope(session,'records:read');scope(session,'messages:read');
      const id=validateID(recordReplyPath[1]);agentSource(id);
      const result=recordReplies(store,user,id,Object.fromEntries(url.searchParams));
      result.messages=result.messages.map(message=>provenanceView(session,message));
      return json(response,200,result);
    }
    const recordVersionPath = path.match(/^\/records\/([0-9a-f-]+)\/versions\/([0-9]+)$/i);
    if (recordVersionPath && method === 'GET') {
      scope(session, 'records:read');
      const id = validateID(recordVersionPath[1]);
      agentSource(id);
      const { record, current } = store.getRecordVersion(user, id, Number(recordVersionPath[2]), { currentTextMetadataOnly: true });
      return json(response, 200, { record, current: { version: current.version, coordinate: recordTextLayer(current).coordinate },
        edit_capabilities: { replace_metadata_tags: true } });
    }
    const linksPath = path.match(/^\/records\/([0-9a-f-]+)\/links$/i);
    if (linksPath && ['GET','PUT'].includes(method)) {
      sessionOnly(session);
      scope(session,'records:read');
      const id = validateID(linksPath[1]);
      if (method==='PUT') {
        scope(session,'records:write');
        const input = await data(request);
        request.assertActive();
        return json(response,200,noteLinks.change(user,id,input));
      }
      const version = url.searchParams.get('version');
      if (url.searchParams.size!==1 || !/^[1-9]\d*$/.test(version)) fail(400,'invalid_version','Choose a saved note version.');
      return json(response,200,noteLinks.list(user,id,Number(version),[origin,apiOrigin,webOrigin?.origin].filter(Boolean)));
    }
    const relatedNotesPath = path.match(/^\/records\/([0-9a-f-]+)\/related$/i);
    if (relatedNotesPath && method === 'GET') {
      scope(session, 'records:read'); sessionOnly(session);
      const recordID = validateID(relatedNotesPath[1]);
      const version = url.searchParams.get('version'), coordinate = url.searchParams.get('coordinate');
      if (url.searchParams.getAll('version').length !== 1 || !/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(Number(version))
        || url.searchParams.getAll('coordinate').length > 1 || [...url.searchParams.keys()].some(name => !['version', 'coordinate'].includes(name))) {
        fail(400, 'invalid_version', 'Choose an exact saved note version.');
      }
      const seed = { record_id: recordID, version: Number(version), ...(coordinate === null ? {} : { coordinate }) };
      // The same action works for historical versions and tag-only notes.
      // Prefer older vocabulary matches for current cards, then fill gaps with
      // the original tag and keyword retrieval. A save alone never invokes AI.
      const granted={kind:'library',includeAttachments:false};
      const executor=cardTools.executor;
      const original=executor.resolve(user,seed,granted);
      let earlier=[];
      if(store.getCurrentRecord(user,recordID).version===seed.version){
        try {
          const linked=await executor.execute(user,'tormie_notes_word_links',{seed,limit:8},{scope:granted,budget:10000});
          earlier=linked.items.filter(item=>executor.resolve(user,item.ref,granted).text!==original.text);
        } catch(error) {
          if(error.code!=='word_index_unavailable')throw error;
        }
        request.assertActive();
      }
      const others=earlier.length>=8 ? [] : executor.related(user,{seeds:[seed],sort:'relevance',limit:8},
        granted,8192,{allowEmpty:true}).items;
      const seen=new Set(earlier.map(item=>item.ref.record_id));
      const items=[...earlier,...others.filter(item=>!seen.has(item.ref.record_id))].slice(0,8);
      return json(response, 200, { items: items.map(({ ref, captured_at, preview, matched_terms }) => ({ ref, captured_at, preview, matched_terms })) });
    }
    const recordVersionsPath = path.match(/^\/records\/([0-9a-f-]+)\/versions$/i);
    if (recordVersionsPath && method === 'GET') {
      scope(session, 'records:read');
      const id = validateID(recordVersionsPath[1]);
      agentSource(id);
      const before = url.searchParams.get('before_version');
      if (url.searchParams.size && (url.searchParams.size !== 1 || before === null || !/^[1-9]\d*$/.test(before))) {
        fail(400, 'invalid_version', 'Choose a saved record version.');
      }
      const page = store.getRecordVersionPage(user, id, before === null ? null : Number(before));
      if (page.record && session.kind === 'session') page.record = library.decorate(user, page.record);
      return json(response, 200, page);
    }
    const recordTextRestorationPath = path.match(/^\/records\/([0-9a-f-]+)\/(text|transcript)-restoration$/i);
    if (recordTextRestorationPath && method === 'POST') {
      scope(session, 'records:read'); scope(session, 'records:write');
      const id = validateID(recordTextRestorationPath[1]);
      const input = await data(request);
      const speech = recordTextRestorationPath[2].toLowerCase() === 'transcript';
      if (!Object.hasOwn(input, speech ? 'restore_transcript_from_version' : 'restore_text_from_version')) {
        fail(400, 'invalid_restoration', 'Choose one earlier version and one layer to restore.');
      }
      agentSource(id);
      return json(response, 200, { record: store.updateRecord(user, id, input, key(request)) });
    }
    const noteEditPath = path.match(/^\/records\/([0-9a-f-]+)\/note-edit$/i);
    if (noteEditPath && method === 'POST') {
      sessionOnly(session);
      const { message_id, expected_version, ...rest } = await data(request);
      if (Object.keys(rest).length) fail(400, 'invalid_note_edit', 'Choose the suggested update and reviewed version.');
      return json(response, 200, { record: store.updateRecord(user, validateID(noteEditPath[1]), {
        apply_note_edit_message_id: validateID(message_id), expected_version,
      }, key(request)) });
    }
    const noteEditPreviewPath = path.match(/^\/messages\/([0-9a-f-]+)\/note-edit$/i);
    if (noteEditPreviewPath && method === 'GET') {
      sessionOnly(session);
      const edit = store.getNoteEditProposal(user, validateID(noteEditPreviewPath[1]));
      const current = store.getCurrentRecord(user, edit.target.record_id);
      const original = recordTextLayer(current, 'original_text');
      let applied_version;
      if (current.version > edit.target.version) {
        const { record } = store.getRecordVersion(user, current.id, edit.target.version + 1);
        if (record.meta.note_edit?.message_id === edit.message.id && record.meta.note_edit.to_version === record.version) applied_version = record.version;
      }
      return json(response, 200, { proposal: {
        record_id: current.id, base_version: edit.target.version, current_version: current.version, current_text: original.text, text: edit.text,
        ...(applied_version ? { applied_version, base_text: edit.baseText } : {}),
      } });
    }
    const recordPath = path.match(/^\/records\/([0-9a-f-]+)(\/feedback)?$/i);
    if (recordPath) {
      const id = validateID(recordPath[1]);
      agentSource(id);
      if (recordPath[2] && method === 'POST') {
        scope(session, 'agent:run'); scope(session, 'records:read'); scope(session, 'messages:write');
        const input = (request.headers['content-type'] || '').startsWith('application/json') ? await data(request) : {};
        const expected = Object.hasOwn(input, 'expected_version');
        if (expected && (!Number.isSafeInteger(input.expected_version) || input.expected_version < 1)) fail(400, 'invalid_version', 'Choose a saved record version.');
        if (Object.hasOwn(input, 'include_transcript') && typeof input.include_transcript !== 'boolean') fail(400, 'invalid_feedback_sources', 'Choose whether to include the derived transcript.');
        if (input.include_transcript === true && !expected) fail(400, 'source_version_required', 'Choose the saved transcript version before requesting feedback.');
        const retryID=Object.hasOwn(input,'retry_run_id')?validateID(input.retry_run_id):null;
        const captureEvent=input.trigger==='note.created';
        if(Object.hasOwn(input,'trigger')&&(!captureEvent||retryID))
          fail(400,'invalid_feedback_trigger','Choose a note creation event or a separate retry.');
        const selectedVersion=captureEvent?(input.expected_version??1):input.expected_version;
        const expectedUpdate=expectedRecordUpdate(input);
        if(expectedUpdate&&!expected)fail(400,'source_version_required','Choose the saved version before requesting feedback.');
        if(retryID&&(!expected||Object.hasOwn(input,'include_transcript')))fail(400,'invalid_feedback_retry','Retry the selected attempt and saved version.');
        if(retryID&&Object.hasOwn(input,'agent_id'))fail(400,'invalid_feedback_retry','Retry retains its original Agent.');
        const payload = { record_id: id,...(Object.hasOwn(input,'agent_id')?{agent_id:input.agent_id}:{}),...(retryID?{retry_run_id:retryID}:{}), ...(expected ? { expected_version: input.expected_version } : {}), ...(input.include_transcript === true ? { include_transcript: true } : {}) };
        const receiptKey=key(request);
        if(expectedUpdate && !retryID)payload.expected_updated_at=expectedUpdate;
        if(retryID&&(!receiptKey||receiptKey.length>200))fail(400,'idempotency_required','A bounded Idempotency-Key is required.');
        const create = () => {
          store.requireObservedSource(user,id,expectedUpdate,request.headers['x-tormie-require-unrestored']==='1','feedback_source_changed');
          if (selectedVersion!==undefined && store.getCurrentRecord(user, id).version !== selectedVersion) fail(409, 'version_conflict', 'This record changed. Review it before requesting feedback.');
          if(captureEvent && selectedVersion!==1){
            // A recording's first provider transcript can complete the original capture.
            const {meta}=store.getCurrentRecord(user,id);
            const original=store.readAgentSourceRevision(user,id,1).original;
            if(selectedVersion!==2 || meta.parent_version!==1 || !meta.transcript?.derived ||
                meta.transcript.edited || original.meta?.transcript?.derived || !original.assets?.length ||
                !['whisper','doubao','multiple'].includes(meta.transcript.provider))
              fail(409,'version_conflict','An edit cannot trigger a new-note reply.');
          }
          return runs.insert(user, { kind: 'feedback', agent_id: input.agent_id||'tormie', record_id: id, retry_run_id:retryID, include_transcript: input.include_transcript === true, include_onboarding: session.kind === 'session', include_workspace: session.kind === 'session', include_space: session.kind === 'session' || session.scopes.includes('space:read'), space_sources_authorized: session.kind === 'session' || session.scopes.includes('records:read') });
        };
        const run = captureEvent
          ? store.captureFeedbackReceipt(user,id,agents.resolve(user,input.agent_id||'tormie').id,selectedVersion,receiptKey,payload,create)
          : store.receipt(user,retryID?'feedback-retry:'+retryID:'feedback:'+id,retryID?'retry':receiptKey,payload,create);
        runs.wake(); return json(response, 202, { run });
      }
      if (method === 'GET') {
        scope(session, 'records:read');
        const result=store.getRecord(user,id);
        if(session.kind==='session') result.record=library.decorate(user,result.record);
        return json(response,200,result);
      }
      if (method === 'PATCH') {
        scope(session, 'records:write'); const input = await data(request);
        agentSource(id);
        if (['restore_text_from_version', 'restore_transcript_from_version', 'apply_note_edit_message_id'].some(field => Object.hasOwn(input, field))) fail(400, 'invalid_edit', 'Use the dedicated version update endpoint.');
        if (['audio_caption', 'transcript_text', 'voice_correction_asset_id', 'append_transcripts', 'append_asset_ids', 'remove_image_asset_ids', 'metadata_tags', 'capture_place'].some(field => Object.hasOwn(input, field))) scope(session, 'records:read');
        if (Object.hasOwn(input, 'append_asset_ids')) checkAssetReferences([{ assets: input.append_asset_ids }]);
        const requireUnrestored = request.headers['x-tormie-require-unrestored'] === '1';
        return json(response, 200, { record: store.updateRecord(user, id, input, key(request), { requireUnrestored }) });
      }
      if (method === 'DELETE' && !recordPath[2]) {
        scope(session, 'records:write'); const input = await data(request); agentSource(id);
        if (Object.hasOwn(input, 'cancel_voice_job_id')) sessionOnly(session);
        return json(response, 200, store.deleteRecord(user, id, input, key(request)));
      }
    }
    if (path === '/assets' && method === 'POST') { scope(session, 'records:write'); return json(response, 201, { asset: await putAsset(user, request) }); }
    if (path === '/assets' && method === 'GET') {
      scope(session, 'records:read');
      const referenced = session.kind==='api' ? store.excludedAgentAssets(user) : new Set();
      if (url.searchParams.get('unattached') === 'true') {
        const rows = store.db.prepare(`SELECT DISTINCT CASE WHEN a.type='text' THEN a.value ELSE json_extract(a.value,'$.id') END AS id
          FROM revisions v, json_each(v.snapshot,'$.assets') a WHERE v.user_id=?
          UNION SELECT DISTINCT CASE WHEN a.type='text' THEN a.value ELSE json_extract(a.value,'$.id') END
          FROM records r, json_each(r.assets) a WHERE r.user_id=?
          UNION SELECT json_extract(meta,'$.viewing_copy.asset_id')
          FROM records WHERE user_id=? AND json_extract(meta,'$.viewing_copy.derived')=1
          UNION SELECT json_extract(snapshot,'$.meta.viewing_copy.asset_id')
          FROM revisions WHERE user_id=? AND json_extract(snapshot,'$.meta.viewing_copy.derived')=1`).iterate(user,user,user,user);
        for (const { id } of rows) referenced.add(id);
      }
      const cursor = url.searchParams.get('cursor') || ''; if (cursor) validateID(cursor);
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 100));
      const rows = store.db.prepare('SELECT id FROM assets WHERE user_id=? AND id>? ORDER BY id').all(user, cursor).filter(row => !referenced.has(row.id));
      const selected = rows.slice(0, limit).map(row => { const { path, ...asset } = store.asset(user, row.id); return asset; });
      return json(response, 200, { assets: selected, next_cursor: rows.length > limit ? selected.at(-1).id : null });
    }
    const waveformPath = path.match(/^\/assets\/([0-9a-f-]+)\/waveform$/i);
    if (waveformPath && method === 'GET') {
      scope(session, 'records:read');
      const range = {};
      for (const field of ['start', 'end']) if (url.searchParams.has(field)) range[field] = Number(url.searchParams.get(field));
      const result = waveforms.read(user, readAssetID(waveformPath[1]), range);
      return json(response, ['queued', 'processing'].includes(result.waveform.status) ? 202 : 200, result);
    }
    const imagePreview = path.match(/^\/assets\/([0-9a-f-]+)\/preview$/i);
    if (imagePreview && ['GET', 'HEAD'].includes(method)) {
      scope(session, 'records:read');
      const extra = [...url.searchParams.keys()].filter(name => !['size','owner'].includes(name));
      if (extra.length || url.searchParams.getAll('size').length > 1) fail(400, 'invalid_preview_size', 'Choose a supported image preview size.');
      const preview = await imagePreviews.read(user, readAssetID(imagePreview[1]), Number(url.searchParams.get('size') || 960));
      request.assertActive?.();
      return sendImagePreview(request, response, preview);
    }
    const assetTextPath = path.match(/^\/assets\/([0-9a-f-]+)\/derived-text$/i);
    if (assetTextPath && ['PUT', 'DELETE'].includes(method)) {
      scope(session, 'records:write');
      const assetId = readAssetID(assetTextPath[1]);
      store.asset(user, assetId);
      if (method === 'DELETE') return json(response, 200, { asset_id: assetId, deleted: store.deleteAssetText(user, assetId) });
      const input = await data(request);
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['provider', 'text'].includes(key))) fail(400, 'invalid_derived_text', 'Provide derived text and a provider label.');
      const provider = typeof input.provider === 'string' ? input.provider.trim() : '';
      if (!/^[a-z0-9-]{1,40}$/u.test(provider)) fail(400, 'invalid_derived_text', 'Use a short provider label.');
      if (typeof input.text !== 'string' || !input.text.trim() || [...input.text].length > 120000) fail(400, 'invalid_derived_text', 'Use bounded non-empty derived text.');
      const text = input.text.replace(/\0/gu, ' ').replace(/\s+/gu, ' ').trim();
      if (!text) fail(400, 'invalid_derived_text', 'Use bounded non-empty derived text.');
      return json(response, 200, store.saveAssetText(user, assetId, provider, text));
    }
    if (/^\/assets\/[0-9a-f-]+$/i.test(path) && ['GET', 'HEAD'].includes(method)) {
      scope(session, 'records:read');
      return await sendAsset(request, response, store.asset(user, readAssetID(path.split('/')[2])));
    }
    const contexts=agents.contexts;
    const previewScopes=session.kind==='api'?session.scopes:null;
    if(path==='/record-work' && method==='GET') {
      scope(session,'messages:read');scope(session,'records:read');
      const work=contexts.work(user,{recordIDs:(url.searchParams.get('record_ids')||'').split(',')},previewScopes);
      return json(response,200,{work:workView(session,work)});
    }
    if(path==='/conversations/card-context' && method==='GET'){
      scope(session,'messages:read');scope(session,'records:read');scope(session,'space:read');
      const query=Object.fromEntries(url.searchParams),agent=query.agent_id??'tormie';
      // The built-in identity needs no materialized agent row on a passive read.
      if(agent!=='tormie')agents.resolve(user,agent);
      const integer=value=>typeof value==='string'&&/^\d+$/.test(value)?Number(value):NaN;
      const ref={record_id:query.record_id,version:integer(query.version),coordinate:query.coordinate,reuse_across_agents:query.reuse_across_agents==='true',
        ...(Object.hasOwn(query,'space_version')?{space_version:integer(query.space_version)}:{})};
      const {conversation,space,anchor}=contexts.lookupCard(user,agent,ref);
      const exact=contexts.discussion(user,conversation);
      return json(response,200,{anchor,conversation:contextView(session,conversation),
        discussion_status:exact?'same_version':'new',
        message_count:exact?.message_count??0,
        alternate:null,
        context:conversation?contextView(session,contexts.settings(user,conversation)):null,
        latest_space_version:space.version,latest_configuration_key:configurationHash(space)});
    }
    const contextRoute=path.match(/^\/conversations\/([^/]+)\/context$/);
    if(contextRoute && ['GET','PATCH'].includes(method)){
      if(method==='PATCH')sessionOnly(session);
      scope(session,'messages:read');scope(session,'space:read');
      const id=validateID(contextRoute[1]),conversation=contexts.get(user,id);
      const context=contexts.settings(user,conversation);
      if(context.anchor||context.sources.length||context.excluded_sources.length)scope(session,'records:read');
      if(method==='GET')return json(response,200,{context:contextView(session,context)});
      const input=await data(request),current=store.authenticate(supplied);
      sessionOnly(current);
      if(current.user_id!==user)fail(403,'user_context_mismatch','Your account changed.');
      return json(response,200,{context:store.receipt(user,'conversations:context:'+id,key(request),input,()=>contexts.replace(user,conversation,input))});
    }
    if (path === '/conversations' && method === 'GET') {
      scope(session,'messages:read');
      if(url.searchParams.get('view')==='workspace'){
        scope(session,'records:read');
        const workspace=contexts.workspace(user,Object.fromEntries(url.searchParams),previewScopes);
        return json(response,200,{...workspace,conversations:workspace.conversations.map(item=>contextView(session,item)),
          note_work:workView(session,workspace.note_work)});
      }
      store.transaction(() => store.primaryConversation(user));
      const narrow=session.kind==='api'&&!session.scopes.includes('records:read');
      const conversations=store.db.prepare(`SELECT c.*,x.kind AS context_kind FROM conversations c LEFT JOIN conversation_contexts x
        ON x.user_id=c.user_id AND x.conversation_id=c.id WHERE c.user_id=? AND COALESCE(x.kind,'legacy')!='feedback' ORDER BY c.updated_at DESC,c.id DESC`).all(user);
      return json(response,200,{conversations:conversations.map(({context_kind,...row})=>
        narrow && context_kind==='card'?{...row,title:'Card discussion'}:row)});
    }
    if (path === '/conversations' && method === 'POST') {
      scope(session,'messages:write');const input=await data(request);
      if(input.sources?.length)scope(session,'records:read');
      if(Object.hasOwn(input,'space_version'))scope(session,'space:read');
      const conversation=store.receipt(user,'conversations:create',key(request),input,()=>{
        const agent=agents.resolve(user,input.agent_id||'tormie');
        return contexts.topic(user,agent.id,input);
      });
      return json(response,201,{conversation:contextView(session,conversation)});
    }
    if(/^\/conversations\/[^/]+$/.test(path) && method==='PATCH'){
      scope(session,'messages:write');const input=await data(request),id=validateID(path.split('/')[2]);
      scope(session,'messages:read');
      const conversation=contexts.get(user,id);
      if(conversation.anchor || conversation.sources?.length)scope(session,'records:read');
      return json(response,200,{conversation:contextView(session,store.receipt(user,'conversations:patch:'+id,key(request),input,()=>contexts.patch(user,id,input)))});
    }
    if (/^\/messages\/[^/]+\/reaction$/.test(path) && method === 'PUT') {
      scope(session, 'messages:read'); scope(session, 'messages:write');
      const actor = session.kind === 'session' ? 'user' : 'assistant';
      if (actor === 'assistant') scope(session, 'agent:run');
      const id = validateID(path.split('/')[2]); const input = await data(request);
      const result = store.receipt(user, 'messages:reaction:'+id, key(request), {emoji:input.emoji,actor},
        () => ({action:store.setMessageReaction(user,id,input.emoji,actor).action}));
      // Receipts freeze the intentional action, never replay mutable UI state.
      const message = store.message(store.db.prepare('SELECT * FROM messages WHERE id=? AND user_id=?').get(id,user));
      return json(response,200,{...result,message:provenanceView(session,message)});
    }
    const inspection=path.match(/^\/messages\/([0-9a-f-]+)\/(memory|inspection)$/i);
    if(inspection && method==='GET'){
      scope(session,'messages:read');
      const id=validateID(inspection[1]);
      const message=store.message(store.db.prepare('SELECT * FROM messages WHERE user_id=? AND id=?').get(user,id));
      if(!message)fail(404,'not_found','Message not found.');
      const refs=contexts.messageEvidence(user,id),conversation=contexts.get(user,message.conversation_id);
      if(conversation.anchor || conversation.sources?.length || Object.values(refs).some(items=>items.length))scope(session,'records:read');
      if(inspection[2]==='memory' || message.memory_manifest?.length || message.context_requires_space || refs.memory_sources.length || refs.space_references.length)scope(session,'space:read');
      if(inspection[2]==='memory'){
        const items=spaces.historicalMemory(user,message);
        if(items.some(item=>item.sources?.length))scope(session,'records:read');
        return json(response,200,{items:memoryItemsView(session,items)});
      }
      return json(response,200,{message:provenanceView(session,message)});
    }
    if (path === '/messages' && method === 'GET') {
      const ceiling=url.searchParams.get('scope_ceiling')?.split(',');
      const historySession=session.kind==='api'&&ceiling?{...session,scopes:session.scopes.filter(s=>ceiling.includes(s))}:session;
      scope(historySession, 'messages:read');
      const inventory=url.searchParams.get('timeline');
      if(inventory!==null){
        sessionOnly(historySession);
        if(url.searchParams.has('cursor') || url.searchParams.has('around') || url.searchParams.has('view'))
          fail(400,'invalid_timeline','Only the latest conversation page supports incremental reads.');
      }
      const result=store.listMessages(user,Object.fromEntries(url.searchParams));
      result.conversation=contexts.get(user,result.conversation_id);
      if(session.kind==='api'){
        if(result.conversation.anchor || result.conversation.sources?.length)scope(historySession,'records:read');
        for(const message of result.messages){
          const evidence=contexts.messageEvidence(user,message.id);
          if(Object.values(evidence).some(refs=>refs.length))scope(historySession,'records:read');
          if(message.memory_manifest?.length || message.context_requires_space || evidence.memory_sources.length || evidence.space_references.length)scope(historySession,'space:read');
        }
      }
      if(url.searchParams.get('view')==='model_evidence'){
        const archived=result.messages.map(message=>{
          const {state}=conversationTools.evidence.inspect(user,message,historySession.kind==='api'?historySession.scopes:undefined);
          if(state==='eligible')return {...provenanceView(historySession,message),evidence_state:state};
          const {id,conversation_id,role,created_at,status}=message;
          return {id,conversation_id,role,created_at,status,text:'',sources:[],evidence_state:state};
        });
        return json(response,200,{messages:archived,conversation_id:result.conversation_id,next_cursor:result.next_cursor});
      }
      result.work=inventory===null && (historySession.kind==='session'||historySession.scopes.includes('records:read'))?contexts.work(user,{conversationID:result.conversation_id},historySession.kind==='api'?historySession.scopes:null):[];
      result.work=workView(historySession,result.work);
      result.messages=result.messages.map(message=>historySession.kind==='session' && result.conversation.kind==='card'
        ? reviews.decorate(user,provenanceView(historySession,message)) : provenanceView(historySession,message));
      result.conversation=contextView(historySession,result.conversation);
      if(historySession.kind==='session' || url.searchParams.get('include_runs')==='true' && historySession.scopes.includes('agent:run')) {
        const conversation=result.conversation;
        const allKinds=historySession.kind==='session'?1:0;
        // Select narrow row IDs first. A completed run can carry megabytes
        // of evidence, which must not enter the sort or be decoded repeatedly.
        const recent=store.db.prepare(`WITH selected AS (
          SELECT id,rowid AS rid,created_at FROM runs WHERE user_id=? AND conversation_id=?
            AND (kind='conversation' OR ?) AND status IN ('pending','running','awaiting_approval','waiting_for_agent')
          UNION ALL
          SELECT * FROM (
            SELECT id,rowid AS rid,created_at FROM runs WHERE user_id=? AND conversation_id=?
              AND (kind='conversation' OR ?) AND status NOT IN ('pending','running','awaiting_approval','waiting_for_agent')
            ORDER BY created_at DESC,rowid DESC LIMIT 20
          )
        ) SELECT id FROM selected ORDER BY created_at DESC,rid DESC`).all(user,conversation.id,allKinds,user,conversation.id,allKinds);
        const pending=new Set(result.messages.filter(message=>message.role==='user').map(message=>message.id));
        for(const message of result.messages)pending.delete(message.trigger_message_id);
        const project=({id})=>{
          const row=runs.owned(user,id),input=JSON.parse(row.input);
          pending.delete(input.message_id);
          try{requireRunRead(historySession,row,input);}
          catch(error){if(error instanceof Fault&&error.status===403)return [];throw error;}
          return [provenanceView(historySession,runs.historyRun(user,row,input))];
        };
        result.runs=withHistoryReads(store,user,()=>recent.flatMap(project));
        // A page can contain older unanswered prompts than the recent activity
        // window. Recover their latest interruption only. A retry or a saved
        // answer supersedes it, even if that answer is on a different page.
        if(allKinds && recent.length>=20 && pending.size){
          const missed=store.db.prepare(`SELECT id FROM runs
            WHERE rowid IN (SELECT MAX(rowid) FROM runs WHERE user_id=? AND conversation_id=? AND kind='conversation'
              AND created_at>=? AND json_extract(input,'$.message_id') IN (SELECT value FROM json_each(?))
              GROUP BY json_extract(input,'$.message_id'))
            AND status IN ('failed','cancelled') ORDER BY rowid DESC`)
            .all(user,conversation.id,result.messages[0].created_at,JSON.stringify([...pending]));
          result.runs.push(...missed.flatMap(project));
        }
      }
      if(historySession.kind==='session')result.server_time=date();
      if(inventory!==null)return json(response,200,timelineDelta(result,inventory));
      return json(response,200,result);
    }
    if (['/messages', '/agent/run', '/messages/message-only'].includes(path) && method === 'POST') {
      scope(session, 'messages:write'); const input = await data(request);
      agentRoom.runInput(agentRoomBinding, input, request);
      const useAI = path === '/agent/run' || input.request_ai !== false; if(useAI)privacy.require(user,'ai_processing');
      const messageOnly=path==='/messages/message-only';
      const reflection=input.card_reflection;
      if(Object.hasOwn(input,'card_reflection')){
        sessionOnly(session);
        const first=reflection==='start';
        if(path!=='/messages'||!useAI||agentRoomBinding||input.agent_id!=='tormie'||
           request.headers['x-tormie-chat-tools']!=='1'||
           !['start','further'].includes(reflection)||typeof input.text!=='string'||!input.text.trim()||
           (first?(!input.card_context || input.card_context.force_new_conversation || input.conversation_id):
             (!input.conversation_id || !Number.isSafeInteger(input.context_revision) || input.card_context))||
           input.sources?.length || Object.keys(input).some(k=>!['id','text','agent_id','request_ai','sources','card_reflection','image_tools',
             'card_context','conversation_id','context_revision','context_timezone','dsh_interactive'].includes(k)))
          fail(400,'invalid_reflection','Choose a saved note to explore with Tormie.');
      }
      if(Object.hasOwn(input,'reply_space_id')){
        sessionOnly(session);
        validateID(input.reply_space_id);
        if(!useAI||messageOnly||agentRoomBinding||!input.reply_to_message_id||input.card_handoff)
          fail(400,'invalid_space_reply','Reply to a saved Space in Chat.');
      }
      const acceptWhileReplying = path !== '/agent/run' && input.accept_while_replying === true;
      let chatSequence;
      if(Object.hasOwn(input,'chat_sequence')){
        sessionOnly(session);
        if(path!=='/messages'||!acceptWhileReplying||!useAI||agentRoomBinding)
          fail(400,'invalid_chat_sequence','Send a follow-up in the active conversation.');
        chatSequence=sha(session.hash+':'+validateID(input.chat_sequence));
      }
      if(Object.hasOwn(input,'context_mode'))fail(400,'invalid_message_only_context','Use the message-only endpoint to send only this message.');
      if(messageOnly && ((input.request_ai!==undefined&&input.request_ai!==true) ||
        typeof input.text!=='string' || !input.text.trim() ||
        (Object.hasOwn(input,'sources')&&(!Array.isArray(input.sources)||input.sources.length)) ||
        ['card_context','card_handoff','reply_to_message_id','note_research_scope','note_edit_target','reference_day','context_timezone','calendar_note_search'].some(key=>Object.hasOwn(input,key)) ||
        ['note_research','note_edit_review','note_create_review','analyze_images','analyze_card_images','image_tools','include_card_text_layers'].some(key=>input[key]!==undefined&&input[key]!==false)))
        fail(400,'invalid_message_only_context','Send plain text to Tormie in Main to use only this message.');
      if (Object.hasOwn(input, 'note_edit_target')) {
        sessionOnly(session);
        if (!useAI || input.note_research !== true || (input.agent_id ?? 'tormie') !== 'tormie' || !input.note_edit_target) {
          fail(400, 'invalid_note_edit', 'Choose a written note and request an update from Tormie.');
        }
      }
      if(Object.hasOwn(input,'card_context') && Object.hasOwn(input,'conversation_id')) fail(400,'ambiguous_context','Choose a card or an existing conversation.');
      if(input.card_context && Object.hasOwn(input.card_context,'space_version'))scope(session,'space:read');
      // Only allow a fresh, empty topic on the first Ask Agent message.
      // Validate before creating it, and insert it inside the message receipt
      // so a lost response replays the same topic, question and run.
      const opening=input.start_note_research===true;
      if(Object.hasOwn(input,'start_note_research')){
        sessionOnly(session);
        if(!opening||path!=='/messages'||!input.conversation_id||!input.note_research_session||
            input.note_research_scope?.mode!=='question'||input.text!==input.note_research_scope.q||
            Object.hasOwn(input,'context_revision')||remoteChat.binding(user,input.agent_id))
          fail(400,'invalid_note_research_session','Start a new topic with the Notes question.');
        validateID(input.conversation_id);
      }
      const requested=opening?{id:input.conversation_id,kind:'topic',agent_id:'tormie'}:
        input.conversation_id?contexts.get(user,input.conversation_id):null;
      if(Object.hasOwn(input,'writing_draft')){
        sessionOnly(session);
        if(path!=='/messages'||!useAI||!(requested?.kind==='topic'||requested?.is_primary)||input.note_research_session===true||
           input.note_research_scope||input.note_edit_target||
           typeof input.text!=='string'||!input.text.trim()||typeof input.writing_draft!=='string'||
           !input.writing_draft.trim()||input.writing_draft.length>32000)
          fail(400,'invalid_writing_draft','Send a question with your current draft from the writing assistant.');
      }
      const researchSession=input.note_research_session===true;
      if(Object.hasOwn(input,'note_research_session')){
        sessionOnly(session);
        if(!researchSession || messageOnly || !useAI || input.note_research!==true ||
            requested?.kind!=='topic' || requested.agent_id!=='tormie' || (input.agent_id??'tormie')!=='tormie' ||
            requested.sources?.length || input.sources?.length ||
            ['card_context','card_handoff','reply_to_message_id','note_edit_target','reference_day'].some(key=>Object.hasOwn(input,key)) ||
            ['analyze_images','analyze_card_images','image_tools','include_card_text_layers','allow_reaction'].some(key=>input[key]===true))
          fail(400,'invalid_note_research_session','Open a separate Tormie research conversation to search notes.');
      }
      if(messageOnly && (!requested || !agents.isSharedConversation(user,requested.id) ||
        (input.agent_id??requested.agent_id??'tormie')!=='tormie' || requested.anchor || requested.sources?.length))
        fail(400,'invalid_message_only_context','Send plain text to Tormie in Main to use only this message.');
      if (Object.hasOwn(input,'analyze_card_images') && typeof input.analyze_card_images !== 'boolean')
        fail(400,'invalid_card_vision','Choose whether to include the saved card images.');
      const cardVision=input.analyze_card_images===true;
      const imageTools=input.image_tools===true;
      if (Object.hasOwn(input,'image_tools') && typeof input.image_tools !== 'boolean')
        fail(400,'invalid_image_tools','Invalid image access mode.');
      if (imageTools && (!useAI || !config.ai.vision || session.kind!=='session' ||
          request.headers['x-tormie-chat-tools']!=='1' || remoteChat.binding(user,input.agent_id) ||
          input.analyze_images || cardVision || input.note_research_scope || input.note_edit_target || researchSession ||
          typeof input.text!=='string' || !input.text.trim()))
        fail(400,'invalid_image_tools','Image tools require an interactive question to a vision-capable account Agent.');
      if (Object.hasOwn(input,'include_card_text_layers') && typeof input.include_card_text_layers !== 'boolean')
        fail(400,'invalid_card_text_layers','Choose whether to include both saved text layers.');
      const cardTextLayers=input.include_card_text_layers===true;
      if(cardTextLayers && (!useAI || remoteChat.binding(user,input.agent_id)))
        fail(400,'invalid_card_text_layers','Send with an account Agent to inspect both saved text layers.');
      if(cardVision && (!useAI || !config.ai.vision || remoteChat.binding(user,input.agent_id)))
        fail(400,'vision_unavailable','Choose a vision-capable account Agent to inspect saved card images.');
      if (Object.hasOwn(input,'note_research') && typeof input.note_research !== 'boolean')
        fail(400,'invalid_note_research','Choose whether this request should search notes.');
      if (input.note_research === true || input.card_context || requested?.anchor || requested?.sources?.length || input.sources?.length || input.analyze_images === true || cardVision || cardTextLayers) scope(session, 'records:read');
      let noteResearchScope;
      let calendarNoteSearch;
      if(Object.hasOwn(input,'note_research_scope')){
        const search=input.note_research_scope;
        const keys=['q','tag','captured_from','captured_before','sort','match','kind','mode'];
        const responder=input.agent_id??requested?.agent_id??'tormie';
        const macResearch=session.kind==='session' && requested && remoteChat.binding(user,input.agent_id);
        if(!useAI||input.note_research!==true||input.note_edit_target||input.card_context||requested?.anchor||(macResearch&&requested.sources?.length)||
            input.reply_to_message_id||input.sources?.length||input.analyze_images===true||cardVision||cardTextLayers||responder!=='tormie'&&!macResearch||
            !search||typeof search!=='object'||Array.isArray(search)||Object.keys(search).some(key=>!keys.includes(key)||typeof search[key]!=='string')||
            !search.q?.trim()||search.q.length>500||
            search.mode!==undefined&&(search.mode!=='question'||!researchSession||search.match==='literal'||request.headers['x-tormie-chat-tools']!=='1')||
            search.match!==undefined&&!['literal','keywords'].includes(search.match)||
            search.kind!==undefined&&!['text','image','audio','video'].includes(search.kind))
          fail(400,'invalid_note_research_scope','Choose the keyword, tag, date range and order for this Notes analysis.');
        const {q,responseScope}=store.recordFeedFilter(user,search);
        const {tag_scope,sort_scope,capture_scope}=responseScope;
        noteResearchScope={q,sort:sort_scope,...(search.mode==='question'?{mode:'question'}:{}),...(tag_scope?{tag:tag_scope}:{}),
          ...(search.match==='literal'?{match:'literal'}:{}),...(search.kind?{kind:search.kind}:{}),
          ...(capture_scope?.from?{captured_from:capture_scope.from}:{}),...(capture_scope?.before?{captured_before:capture_scope.before}:{})};
      }else if(!messageOnly&&useAI&&!input.note_edit_target&&!input.card_context&&!requested?.anchor&&!input.reply_to_message_id&&
          !input.sources?.length&&input.analyze_images!==true&&!cardVision&&!cardTextLayers&&
          (input.agent_id??requested?.agent_id??'tormie')==='tormie'){
        const search=previousMonthNotes(input.text,input.context_timezone);
        if(search){
          scope(session,'records:read');
          const {scope:searchScope,...calendar}=search;
          noteResearchScope=searchScope;
          calendarNoteSearch=calendar;
        }
      }
      let referenceDay;
      if(Object.hasOwn(input,'reference_day')){
        if(!useAI || !Array.isArray(input.sources) || !input.sources.some(source=>source && source.purpose!=='attachment'))
          fail(400,'invalid_reference_day','Send a selected note reference to use a local reference day.');
        referenceDay=chatReferenceDay(input.reference_day);
      }
      if(Object.hasOwn(input,'reply_to_message_id')){scope(session,'messages:read');validateID(input.reply_to_message_id);}
      if(Object.hasOwn(input,'card_handoff')){
        sessionOnly(session);
        if(input.card_handoff!==true||!input.reply_to_message_id||input.card_context||remoteChat.binding(user,input.agent_id))
          fail(400,'invalid_card_handoff','Choose a saved card reply and the account Main conversation.');
      }
      if (useAI) { scope(session, 'agent:run'); scope(session, 'messages:read'); }
      const terminalReadTools=useAI && !messageOnly && session.kind==='api' && request.headers['x-tormie-chat-tools']==='read';
      if(terminalReadTools)for(const required of terminalToolScopes)scope(session,required);
      const ensureResearchMode=()=>{
        if(researchSession){
          const prior=store.db.prepare(`SELECT json_extract(input,'$.note_research_scope') AS scope
            FROM runs WHERE user_id=? AND conversation_id=? AND json_extract(input,'$.note_research_session')=1
            ORDER BY rowid LIMIT 1`).get(user,requested.id);
          const previous=prior?.scope?JSON.parse(prior.scope):null;
          const deep=noteResearchScope?.mode==='question';
          if(prior && (deep||previous?.mode==='question') && searchBinding(previous??{})!==searchBinding(noteResearchScope))
            fail(409,'research_scope_changed','Start a new search for different Notes filters.');
          if(deep&&!prior&&store.db.prepare('SELECT 1 FROM messages WHERE user_id=? AND conversation_id=? LIMIT 1').get(user,requested.id))
            fail(409,'research_scope_changed','Start a new search in an empty topic.');
        }
        if(requested?.is_note_research&&!researchSession)
          fail(409,'note_research_session_required','Continue this research from Notes using its research mode.');
      };
      if(useAI && !input.card_context && !opening)runs.reconcileWaiting(user,requested?.id||store.primaryConversation(user).id);
      if(remoteChat.binding(user,input.agent_id)){
        sessionOnly(session);if(!useAI)fail(400,'remote_reply_required','Send this message when the Mac Agent is online.');
        remoteChat.reconcile();const result=store.receipt(user,'messages:withrun',key(request),input,()=>{
          voiceJobs.requireMessageJobs(user,request.headers['x-tormie-voice-jobs'],input.sources);
          ensureResearchMode();
          return remoteChat.send(user,session.hash,input,origin,{defaultToPrimary:true,acceptWhileReplying,noteResearchScope});
        });
        return json(response,201,{...result,message:provenanceView(session,result.message)});
      }
      const receiptInput=messageOnly?{input,context_mode:'message_only'}:terminalReadTools?{input,terminal_read_tools:true}:input;
      const result = store.receipt(user, 'messages:withrun', key(request), receiptInput, () => {
        voiceJobs.requireMessageJobs(user,request.headers['x-tormie-voice-jobs'],input.sources);
        if(opening){
          if(store.db.prepare('SELECT 1 FROM conversations WHERE id=?').get(requested.id))
            fail(409,'research_topic_exists','Reopen this Notes search to continue.');
          contexts.topic(user,'tormie',{title:'Notes · '+[...noteResearchScope.q].slice(0,90).join('')},requested.id);
        }
        ensureResearchMode();
        if(!(typeof input.text==='string' && input.text.trim()) && !input.sources?.length) fail(400,'invalid_message','Add a message or choose a source to send.');
        const agent=agents.resolve(user,input.agent_id||requested?.agent_id||'tormie');
        let conversation,discussion_resolution;
        if(Object.hasOwn(input,'card_context')){
          const title=String(input.text||'').trim().split(/\n/)[0].slice(0,80)||'Card discussion';
          ({conversation,discussion_resolution}=contexts.resolveCard(user,agent.id,input.card_context,'card',title,input.sources));
        } else {
          conversation=contexts.get(user,agents.messageConversation(user,agent.id,input.conversation_id).id);
        }
        if(reflection){
          if(conversation.kind!=='card'||!conversation.anchor||conversation.archived_at)
            fail(409,'invalid_reflection','Open an active note discussion.');
          if(reflection==='start' && store.db.prepare('SELECT 1 FROM messages WHERE user_id=? AND conversation_id=? LIMIT 1').get(user,conversation.id))
            fail(409,'reflection_exists','This note already has a discussion. Reopen it to continue.');
          seedReflectionGuide(spaces,user);
          const {record_id,version}=conversation.anchor;
          // Do not start a save-time check after an explicit invitation. Leave
          // scheduled checks and the owner's existing plan intact.
          store.db.prepare('UPDATE proactive_notes SET pending=0 WHERE user_id=? AND record_id=? AND version=? AND pending=1')
            .run(user,record_id,version);
        }
        if(Object.hasOwn(input,'context_revision'))contexts.checkRevision(input.context_revision,contexts.state(user,conversation.id).revision);
        if(conversation.anchor||conversation.sources?.length)scope(session,'records:read');
        if(cardVision){
          const anchor=conversation.anchor;
          const source=anchor&&store.readAgentSourceRevision(user,anchor.record_id,anchor.version).reference;
          const photoCount=source?.assets?.filter(asset=>asset?.mime_type?.startsWith('image/')).length||0;
          if(photoCount>MAX_VISION_IMAGES)fail(400,'image_limit','Select up to four photos for one request.');
          if(!photoCount)
            fail(400,'no_vision_images','Choose a saved card with images to inspect.');
        }
        const sources=noteResearchScope?[]:contexts.sendSources(user,conversation,input.sources,{includeAnchorLayers:cardTextLayers});
        const replyContext=input.reply_to_message_id?{...contexts.state(user,conversation.id),agent_id:agent.id,
          reply_to_message_id:input.reply_to_message_id,capability_manifest:capabilities.resolve(user,agent.id)}:null;
        const reply=input.card_handoff
          ? conversationTools.evidence.cardHandoff(user,conversation.id,input.reply_to_message_id,undefined,replyContext)
          : input.reply_to_message_id?conversationTools.evidence.reply(user,conversation.id,input.reply_to_message_id,session.kind==='api'?session.scopes:undefined,replyContext):null;
        if(input.reply_space_id){
          const target=library.pages.attachments(user,reply.target_id).find(item=>item.id===input.reply_space_id);
          if(!target||target.deleted)fail(409,'space_unavailable','Choose an active Space from this reply.');
          reply.evidence.reply_space_id=target.id;
        }
        const message=store.insertMessage(user,{...input,sources,conversation_id:conversation.id},'user',reply);
        const signedIn=session.kind==='session';
        if(signedIn&&agent.id==='tormie'&&!agentRoomBinding&&!reflection&&!messageOnly&&!input.writing_draft&&
           !researchSession&&!input.note_research&&!calendarNoteSearch&&!input.note_edit_target&&!input.reply_to_message_id&&
           !conversation.anchor&&!message.sources?.length&&!input.text?.trimStart().startsWith('/'))
          personalMemory.enqueue(user,'messages',message);
        const canReadSources=signedIn||session.scopes.includes('records:read');
        const reminderCardStates=signedIn&&!agentRoomBinding?localReminderCardStates(user,conversation.id,input.reminder_card_states):[];
        const run=useAI?runs.insert(user,{
          dshClient:{goal:/^\/goal\s+\S/u.test(input.text||'')&&!input.note_research&&!input.writing_draft,timeZone:input.context_timezone,interactive:signedIn&&!agentRoomBinding&&input.dsh_interactive===true,
            contacts:signedIn&&!agentRoomBinding&&request.headers['x-tormie-contact-cards']==='1',
            answerView:signedIn&&!agentRoomBinding&&request.headers['x-tormie-answer-view']==='1',
            schedule:signedIn&&!agentRoomBinding&&request.headers['x-tormie-schedule-cards']==='1',
            reminders:signedIn&&!agentRoomBinding&&request.headers['x-tormie-reminder-cards']==='1'},
          kind:'conversation',agent_id:agent.id,conversation_id:conversation.id,message_id:message.id,accept_while_replying:acceptWhileReplying,chatSequence,card_reflection:reflection,
          ...(messageOnly?{context_mode:'message_only'}:{}),
          writing_draft:input.writing_draft,
          sources:message.sources,reply_to_message_id:input.reply_to_message_id,reply_space_id:input.reply_space_id,reference_day:referenceDay,reminder_card_states:reminderCardStates,
          note_edit_review:signedIn && !agentRoomBinding && input.note_edit_review===true && !!input.text?.trim() && !reflection &&
            !input.note_research && !calendarNoteSearch && !messageOnly && agent.id==='tormie' && conversation.anchor?.coordinate==='original_text',
          note_create_review:signedIn && input.note_create_review===true && !calendarNoteSearch, agentroom_connector: agentRoomBinding?.conversation_id || null,
          note_research:input.note_research===true||!!calendarNoteSearch,note_research_scope:noteResearchScope,calendar_note_search:calendarNoteSearch,note_edit_target:input.note_edit_target,analyze_images:input.analyze_images===true,analyze_card_images:cardVision,image_tools:imageTools,allow_reaction:!researchSession&&!input.note_edit_target&&!terminalReadTools&&input.allow_reaction===true,
          tools_authorized:!messageOnly&&(terminalReadTools||signedIn&&request.headers['x-tormie-chat-tools']==='1'),terminal_read_tools:terminalReadTools,
          builtin_tools_only:input.builtin_tools_only===true,note_research_session:researchSession,
          tool_session_hash:signedIn||terminalReadTools?session.hash:null,tool_origin:origin,include_onboarding:signedIn&&!noteResearchScope&&!researchSession,
          include_space:!agentRoomBinding&&(signedIn||session.scopes.includes('space:read')),
          include_workspace:signedIn&&!agentRoomBinding&&!calendarNoteSearch,
          history_space_authorized:!agentRoomBinding&&(signedIn||session.scopes.includes('space:read')),history_sources_authorized:canReadSources,space_sources_authorized:!agentRoomBinding&&canReadSources
        }):{id:null,status:'not_requested'};
        return {conversation:contexts.get(user,conversation.id),message,run,...(discussion_resolution?{discussion_resolution}:{})};
      });
      // Only abort a displaced lease once the user message and receipt committed.
      if(result.run?.steering_revision)runs.stopDisplacedLease(user,result.run.id);
      if(result.message?.sources?.length||result.conversation?.anchor||result.conversation?.sources?.length)scope(session,'records:read');
      if(result.run?.id){const row=runs.owned(user,result.run.id);requireRunRead(session,row,JSON.parse(row.input));}
      runs.wake();
      let admitted=result.run;
      if(noteResearchScope?.mode==='question'&&admitted?.status==='pending'){
        // The worker's local probe runs in microtasks. Include any receipts
        // already available this tick, without waiting for the provider or SSE.
        await new Promise(resolve=>setImmediate(resolve));
        const row=runs.owned(user,admitted.id);
        if(row.status==='running'){
          requireRunRead(session,row,JSON.parse(row.input));
          request.assertActive();
          agentRoom.readRun(agentRoomBinding,row);
          const progress=runs.get(user,admitted.id);
          // Keep the acknowledgement light. Full arguments, sources and
          // results follow on the authorized event stream or run read.
          if(progress.tool_requests.length&&progress.tool_requests.every(item=>item.status==='complete')){
            admitted={...admitted,status:progress.status,updated_at:progress.updated_at,
              research_progress:progress.research_progress,
              tool_requests:progress.tool_requests.map(({id,connection_id,service,tool,status})=>
                ({id,connection_id,service,tool,status}))};
          }
        }
      }
      return json(response, 201, {...result,conversation:contextView(session,result.conversation),
        message:session.kind==='session'?stamped(provenanceView(session,result.message)):provenanceView(session,result.message),
        run:provenanceView(session,admitted)});
    }
    if(path==='/agent-permissions'&&method==='GET'){
      sessionOnly(session);
      return json(response,200,{permissions:runs.permissions.list(user)});
    }
    const revokePermission=path.match(/^\/agent-permissions\/([0-9a-f-]+)$/i);
    if(revokePermission&&method==='PATCH'){
      sessionOnly(session);
      return json(response,200,runs.permissions.setMode(user,validateID(revokePermission[1]),await data(request),key(request)));
    }
    if(revokePermission&&method==='DELETE'){
      sessionOnly(session);
      return json(response,200,runs.permissions.revoke(user,validateID(revokePermission[1])));
    }
    const toolDecision=path.match(/^\/runs\/([0-9a-f-]+)\/tools\/([0-9a-f-]+)\/decision$/i);
    if(toolDecision&&method==='POST') {
      sessionOnly(session);
      const input=await data(request);if(typeof input.approved!=='boolean')fail(400,'tool_decision_required','Allow or decline this exact tool request.');
      const run=runs.decideTool(user,validateID(toolDecision[1]),validateID(toolDecision[2]),input.approved,key(request),session.hash,input.confirmation,input.permission);
      runs.wake();return json(response,200,{run});
    }
    if (path.startsWith('/runs/')) {
      scope(session, 'agent:run');
      const id = validateID(path.split('/')[2]);
      const row = runs.owned(user,id), runInput = JSON.parse(row.input);
      agentRoom.readRun(agentRoomBinding, row);
      requireRunRead(session,row,runInput);
      if (method === 'POST' && path === '/runs/'+id+'/retry') {
        sessionOnly(session);privacy.require(user,'ai_processing');
        if(runInput.remote_chat)remoteChat.reconcile();
        const run=runs.retry(user,id);runs.wake();
        return json(response,202,{run:provenanceView(session,run)});
      }
      if(method==='POST' && path==='/runs/'+id+'/answer'){
        sessionOnly(session);
        const answer=await data(request);
        privacy.requireRun(user,runInput);
        runs.interactions.answer(runs.owned(user,id),session.hash,answer,runs);
        return json(response,200,{accepted:true});
      }
      const events=path==='/runs/'+id+'/events';
      if (method==='GET' && (events || path==='/runs/'+id)) {
        if(events)sessionOnly(session);
        const read=progress=>{
          if(events)request.assertActive();
          const current=events?runs.owned(user,id):row;
          const input=events?JSON.parse(current.input):runInput;
          if(events){
            agentRoom.readRun(agentRoomBinding,current);
            requireRunRead(session,current,input);
          }
          const fresh=events && progress?.id===id && current.status==='running' &&
            current.updated_at===progress.updated_at && current.partial_text===progress.partial_text;
          const run=provenanceView(session,fresh?{...progress}:runs.get(user,id));
          if(session.kind==='session' && input.dsh_interactive && input.tool_session_hash===session.hash)
            Object.assign(run,runs.interactions.view(current,session.hash));
          if(session.kind==='session' && (events || url.searchParams.get('receipt')==='1') &&
             run.status==='complete' && run.message_id){
            const message=store.message(store.db.prepare(`SELECT * FROM messages
              WHERE user_id=? AND conversation_id=? AND id=? AND role='assistant' AND status='complete'`)
              .get(user,run.conversation_id,run.message_id));
            if(message)return {run:stamped(run),message:stamped(provenanceView(session,message))};
          }
          return {run};
        };
        return events?store.runEvents.stream(id,response,read):json(response,200,read());
      }
      if ((method==='DELETE' && path==='/runs/'+id) || (method==='POST' && path==='/runs/'+id+'/cancel')) {
        const run=runs.cancel(user,id);if(runInput.remote_chat)remoteChat.reconcile();
        return json(response,200,{run:provenanceView(session,run)});
      }
    }
    if (path === '/voice/transcribe' && method === 'POST') {
      privacy.require(user,'voice_transcription');
      scope(session, 'records:write'); scope(session, 'agent:run');
      let asset;
      if ((request.headers['content-type'] || '').startsWith('application/json')) {
        scope(session, 'records:read');
        const input = await data(request);
        asset = store.asset(user, readAssetID(input.asset_id)); delete asset.path;
      } else { asset = await putAsset(user, request); }
      const payload = { asset_id: asset.id };
      // Legacy binary callers without a key retain their existing behavior.
      const prior = key(request) ? store.lookupReceipt(user, 'voice:transcribe', key(request), payload) : null;
      if (prior) return json(response, 200, prior);
      try {
        const transcript = await recognize(user, asset);
        const result = { asset, transcript };
        return json(response, 200, key(request) ? store.receipt(user, 'voice:transcribe', key(request), payload, () => result) : result);
      } catch (error) {
        const known = error instanceof Fault;
        return json(response, known ? error.status : 502, { error: { code: known ? error.code : 'transcription_failed', message: known ? error.message : 'The original audio is saved. Transcription did not complete; retry later.', retryable: known ? error.retryable : true }, asset });
      }
    }

    if (path === '/sync' && method === 'GET') {
      scope(session, 'records:read');scope(session, 'messages:read');
      const result=store.sync(user,url.searchParams.get('cursor')||'0',url.searchParams.get('limit'), {
        compactLargeMessages: session.kind !== 'api' && request.headers['x-tormie-client'] === 'macos',
      });
      if(session.kind==='api')result.changes=result.changes.map(change=>{
        if(change.entity==='record' && library.isExcluded(user,change.id))return {...change,operation:'delete',data:{id:change.id}};
        if(change.entity==='conversation')return {...change,data:contextView(session,change.data)};
        if(change.entity==='message')return {...change,data:provenanceView(session,change.data)};
        if(change.entity!=='run')return change;
        const row=store.db.prepare('SELECT input FROM runs WHERE id=? AND user_id=?').get(change.id,user);
        const input=row?JSON.parse(row.input):null;
        const data=change.data||{};
        if(input?.tools_authorized||data.tool_requests?.length)
          return {...change,data:{id:change.id,agent_id:data.agent_id,conversation_id:data.conversation_id,status:data.status,tool_activity_redacted:true}};
        // Previously stored run changes can predate the provenance flag.
        const projected=input?.context_requires_space?{...data,context_requires_space:true}:data;
        return {...change,data:provenanceView(session,projected)};
      });
      else result.changes=result.changes.map(change=>{
        const data=change.data;
        if(change.entity==='message'&&(data?.reply_to_message_id||data?.role==='assistant'))return {...change,data:provenanceView(session,data)};
        // The trigger can differ from all citations. Let the signed-in client
        // refresh that note alone without scanning its entire library.
        if(change.entity==='run'&&data?.delivery==='sent'&&data.task_trigger?.startsWith('proactive.')){
          const card=store.db.prepare("SELECT record_id FROM conversation_contexts WHERE user_id=? AND conversation_id=? AND kind='card'").get(user,data.conversation_id);
          if(card)return {...change,data:{...data,proactive_record_id:card.record_id}};
        }
        return change;
      });
      // Redaction never changes the page cursor or hides sequence advancement.
      return json(response,200,result);
    }
    if (path === '/metrics' && method === 'GET') { sessionOnly(session); return json(response, 200, { samples: metrics, scope: 'process-local API durations; no note or message content' }); }
    fail(404, 'not_found', 'API endpoint not found.');
  }
  const handle = async (request, response) => {
    try { await route(request, response); }
    catch (error) {
      // Only classify this boundary with a fixed code. Request URLs, provider
      // bodies, cookies and exception messages must never enter diagnostics.
      try {
        const code = error instanceof Fault ? error.code : null;
        if (CALLBACK_FAULT_CODES.has(code) && ['GET', 'POST'].includes(request.method) && new URL(request.url, 'http://localhost').pathname === '/api/v1/auth/callback') callbackDiagnostic({ event: 'oauth_callback_failed', code });
      } catch { /* A diagnostic sink cannot change the public response. */ }
      if (response.headersSent) { response.destroy(); return; }
      if (error instanceof Fault) json(response, error.status, { error: { code: error.code, message: error.message, retryable: error.retryable }, request_id: response.getHeader('X-Request-ID') });
      else if (error?.code === 'ENOSPC' || (error?.code === 'ERR_SQLITE_ERROR' && (error.errcode & 0xff) === 13))
        json(response, 503, { error: { code: 'storage_unavailable', message: 'Tormie storage is full. Retry after space becomes available.', retryable: true }, request_id: response.getHeader('X-Request-ID') });
      else json(response, 500, { error: { code: 'internal_error', message: 'The service could not complete this request.', retryable: true }, request_id: response.getHeader('X-Request-ID') });
    } finally {request.releasePrivacy?.();}
  };
  let closed = false;
  return { handle, upgrade, store, library, panels, config, agents, runs, tasks, workspace, onboarding, capabilities, connections, connectionManagement, cardTools, conversationTools, agentTools, remoteChat, remoteSettings, remoteAgentTools, webTools, voiceJobs, waveforms,imagePreviews,trashCleanup,
    async close() {
      if (closed) return; closed = true; store.runEvents.close(); phone?.close(); setupSuggestions.close(); writingCompanion.revoke(); trashCleanup.close(); voiceShutdown.abort(); liveCalls.close(); voiceBridge.close(); tasks.close(); agentTools.close(); remoteChat.close();
      try { await panels.stop(); await personalMemory.stop(); await library.stop(); await imagePreviews.close(); await voiceJobs.close(); await waveforms.close(); await connections.close?.(); await runs.close(); }
      finally { store.close(); releaseInstance(); }
    } };
}
