import {chatModels} from './chat-models.mjs';
import { nangoConfiguration } from './nango.mjs';
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export const DSH_VERSION = '0.3.0-rc.1';

// Upgrade old deployments without changing their billing mode. An empty
// value is an intentional opt-out. Unknown resource IDs fail closed at the bridge.
function streamingResource(value) {
  switch (value) {
    case undefined:
    case 'volc.bigasr.sauc.duration': return 'volc.seedasr.sauc.duration';
    case 'volc.bigasr.sauc.concurrent': return 'volc.seedasr.sauc.concurrent';
    default: return value;
  }
}

// Parse configuration as data. Do not source shell files or replace PATH from a shared .env.
export function environment(path = resolve('.env'), override = process.env) {
  const values = {};
  if (existsSync(path)) for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match) { let value = match[2]; if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1); values[match[1]] = value; }
  }
  return { ...values, ...override };
}
export function configuration(values = environment()) {
  const number = (key, fallback, min, max) => { const value = Number(values[key] || fallback); if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${key}`); return value; };
  let sharedServiceURL = null;
  if (values.TORMIE_SHARED_SERVICE_URL) {
    try {
      const url = new URL(values.TORMIE_SHARED_SERVICE_URL);
      if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error();
      sharedServiceURL = url.origin;
    } catch { throw new Error('TORMIE_SHARED_SERVICE_URL must be an HTTPS origin without credentials, path, query or fragment.'); }
  }
  let webURL = null;
  if (values.TORMIE_WEB_URL) {
    try {
      const url = new URL(values.TORMIE_WEB_URL);
      if (!values.TORMIE_PUBLIC_URL || url.protocol !== 'https:' || url.pathname !== '/' || url.username || url.password || url.search || url.hash || url.origin === new URL(values.TORMIE_PUBLIC_URL).origin) throw new Error();
      webURL = url.origin;
    } catch { throw new Error('TORMIE_WEB_URL requires its own HTTPS origin and a configured TORMIE_PUBLIC_URL.'); }
  }
  const websitePreviewURL = values.TORMIE_WEBSITE_PREVIEW_URL || null;
  if (websitePreviewURL && (values.TORMIE_PUBLIC_URL || !URL.canParse(websitePreviewURL) || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(websitePreviewURL))) {
    throw new Error('TORMIE_WEBSITE_PREVIEW_URL is for a loopback website and a local account service.');
  }
  let managedMCP = null;
  if (values.TORMIE_MANAGED_MCP_URL || values.TORMIE_MANAGED_MCP_TOKEN) {
    try {
      const url = new URL(values.TORMIE_MANAGED_MCP_URL);
      const token = values.TORMIE_MANAGED_MCP_TOKEN;
      if (!['http:','https:'].includes(url.protocol) || !(url.hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(url.hostname)) || url.username || url.password || url.search || url.hash || url.href.length > 2048 || typeof token !== 'string' || token.length < 16 || token.length > 8192 || /[\s\x00-\x1f\x7f]/.test(token)) throw new Error();
      managedMCP = { url: url.href, token };
    } catch { throw new Error('TORMIE_MANAGED_MCP_URL and TORMIE_MANAGED_MCP_TOKEN require an exact loopback endpoint and a token of at least 16 characters.'); }
  }
  let photonURL = values.TORMIE_PHOTON_URL === 'off' ? null : 'https://photon.komoot.io/api/';
  if (values.TORMIE_PHOTON_URL && values.TORMIE_PHOTON_URL !== 'off') {
    try {
      const url = new URL(values.TORMIE_PHOTON_URL);
      const local = url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname === 'localhost';
      if (url.protocol !== 'https:' && !(local && url.protocol === 'http:') || url.username || url.password || url.search || url.hash)
        throw new Error();
      photonURL = url.href;
    } catch { throw new Error('TORMIE_PHOTON_URL requires an HTTPS Photon search endpoint or a loopback HTTP endpoint.'); }
  }
  const dshMode = values.TORMIE_DSH_MODE || (values.TORMIE_DSH_BIN ? 'dsh' : 'legacy');
  const provider = values.TORMIE_AI_PROVIDER || (values.DEEPSEEK_API_KEY ? 'deepseek' : values.OPENROUTER_API_KEY ? 'openrouter' : 'none');
  const ai = provider === 'deepseek' ? { base_url: values.DEEPSEEK_BASE_URL || 'https://api.deepseek.com', key: values.DEEPSEEK_API_KEY, model: values.DEEPSEEK_MODEL || (dshMode === 'dsh' ? 'deepseek-flash' : 'deepseek-chat') }
    : provider === 'openrouter' ? { base_url: values.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1', key: values.OPENROUTER_API_KEY, model: values.TORMIE_AI_MODEL || 'deepseek/deepseek-chat' } : {};
  if (!['dsh', 'legacy'].includes(dshMode)) throw new Error('TORMIE_DSH_MODE must be dsh or legacy.');
  let dsh;
  if (dshMode === 'dsh') {
    const node = values.TORMIE_DSH_NODE || process.execPath;
    const bin = values.TORMIE_DSH_BIN;
    const artifact = values.TORMIE_DSH_SCRATCH;
    if (![node, bin, artifact].every(value => value && isAbsolute(value)))
      throw new Error('DSH requires an absolute runtime, SDK entry point and scratch directory.');
    if (provider !== 'deepseek' || !ai.key || new URL(ai.base_url).href !== 'https://api.deepseek.com/')
      throw new Error('DSH requires the configured official DeepSeek provider.');
    if (['deepseek-chat','deepseek-reasoner'].includes(ai.model))
      throw new Error('DSH requires a model supported by the DeepSeek Anthropic API, such as deepseek-flash.');
    try {
      const resolved = [node, bin, artifact].map(value => realpathSync(value));
      accessSync(resolved[0], constants.X_OK);
      const manifest = JSON.parse(readFileSync(join(dirname(dirname(resolved[1])), 'package.json'), 'utf8'));
      if (manifest.name !== '@deepseek-ai/dsh' || manifest.version !== DSH_VERSION || !statSync(resolved[2]).isDirectory())
        throw new Error();
      accessSync(resolved[2], constants.W_OK | constants.X_OK);
      dsh = { node: resolved[0], bin: resolved[1], artifact: resolved[2], prewarm: process.platform==='linux' && !/^(0|false)$/i.test(values.TORMIE_DSH_PREWARM||'') };
    } catch {
      throw new Error('Install the pinned DSH SDK and create a writable isolated scratch directory before enabling DSH.');
    }
  }
  let embeddings = null;
  if (values.TORMIE_EMBEDDING_URL) {
    try {
      const url = new URL(values.TORMIE_EMBEDDING_URL);
      const loopback = url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname === 'localhost';
      const model = String(values.TORMIE_EMBEDDING_MODEL || '').trim();
      if (!['http:', 'https:'].includes(url.protocol) || !loopback || url.username || url.password || url.search || url.hash || !model || model.length > 128) throw new Error();
      const minSimilarity = Number(values.TORMIE_EMBEDDING_MIN_SIMILARITY ?? 0.55);
      const contextSimilarity = Number(values.TORMIE_EMBEDDING_CONTEXT_MIN_SIMILARITY ?? 0.45);
      if (!Number.isFinite(minSimilarity) || minSimilarity < 0 || minSimilarity > 1 || !Number.isFinite(contextSimilarity) || contextSimilarity < 0 || contextSimilarity > 1) throw new Error();
      embeddings = { url: url.href, model,
        timeout_ms: number('TORMIE_EMBEDDING_TIMEOUT_MS', 30000, 200, 120000),
        batch_size: number('TORMIE_EMBEDDING_BATCH_SIZE', 32, 1, 128),
        sync_limit: number('TORMIE_EMBEDDING_SYNC_LIMIT', 128, 1, 1024),
        min_similarity: minSimilarity, context_min_similarity: contextSimilarity };
    } catch { throw new Error('TORMIE_EMBEDDING_URL requires a loopback HTTP(S) endpoint, TORMIE_EMBEDDING_MODEL and valid numeric bounds.'); }
  }
  return {
    embeddings,
    page_script_hashes: (values.TORMIE_PAGE_SCRIPT_HASHES || '').split(',').filter(hash=>/^[a-f0-9]{64}$/.test(hash)),
    chat: chatModels(values,{...ai,dsh}),
    liveCalls: values.TORMIE_LIVE_CALLS==='1' ? {
      // Explicitly empty lists disable calls for everyone.
      users: values.TORMIE_LIVE_USER_IDS === undefined ? null :
        new Set(values.TORMIE_LIVE_USER_IDS.split(',').map(value=>value.trim().toLowerCase()).filter(Boolean)),
      seedKey: values.TORMIE_SEEDUPLEX_API_KEY?.trim() || '',
      key: values.TORMIE_OPENAI_API_KEY || values.OPENAI_API_KEY || '',
      concurrency: number('TORMIE_LIVE_CONCURRENCY', 6, 1, 100),
      dailySeconds: number('TORMIE_LIVE_DAILY_SECONDS', 1800, 30, 86400),
      serviceSeconds: number('TORMIE_LIVE_SERVICE_SECONDS', 36000, 30, 8640000),
    } : undefined,
    default_tormie_note_access: !/^(0|false)$/i.test(values.TORMIE_DEFAULT_TORMIE_NOTE_ACCESS || ''),
    agent_markdown_workspace: !/^(0|false)$/i.test(values.TORMIE_AGENT_MARKDOWN_WORKSPACE || ''),
    managed_mcp: managedMCP,
    nango: nangoConfiguration(values),
    connections: { timeout_ms: number('TORMIE_CONNECTION_TIMEOUT_MS', 10000, 100, 30000), call_timeout_ms: number('TORMIE_CONNECTION_CALL_TIMEOUT_MS', 30000, 100, 120000) },
    // Only the official provider's key can imply availability. A custom
    // model endpoint must never send its credential to a different host.
    web_search: { enabled: values.TORMIE_WEB_SEARCH_ENABLED === undefined
      ? !!values.DEEPSEEK_API_KEY && provider==='deepseek' && ai.base_url.replace(/\/$/,'')==='https://api.deepseek.com'
      : /^(1|true)$/i.test(values.TORMIE_WEB_SEARCH_ENABLED),
      ...(values.TORMIE_WEB_SEARCH_ENABLED===undefined && values.DEEPSEEK_API_KEY ? {review_by_default:true}:{}), key: values.DEEPSEEK_API_KEY || '', timeout_ms: number('TORMIE_WEB_SEARCH_TIMEOUT_MS', 15000, 100, 60000) },
    photon_url: photonURL,
    directory: resolve(values.TORMIE_DATA_DIR || '.private/data'),
    // Deployments explicitly expose dedicated folders for SQL reference sources.
    sql_source_roots: (values.TORMIE_SQL_SOURCE_ROOTS || '').split(',').map(x => x.trim()).filter(Boolean).map(x => resolve(x)),
    personal_server: values.TORMIE_PERSONAL_SERVER === '1',
    public_url: values.TORMIE_PUBLIC_URL || null,
    web_url: webURL,
    website_preview_url: websitePreviewURL,
    trust_cloudflare_proxy: values.TORMIE_TRUST_CLOUDFLARE_PROXY === '1',
    shared_service_url: sharedServiceURL,
    port: number('TORMIE_PORT', 4173, 1, 65535), host: values.TORMIE_HOST || '127.0.0.1',
    ai: { ...ai, ...(dsh ? { dsh } : {}), enabled: !!ai.key, provider, tool_namespaces: /^(1|true)$/i.test(values.TORMIE_TOOL_NAMESPACES_ENABLED ?? (dsh ? '1' : '0')), vision: !!ai.key && provider === 'deepseek' && ['deepseek-flash','deepseek-v4-flash','deepseek-v4-flash-vision-exp'].includes(ai.model) && new URL(ai.base_url).origin === 'https://api.deepseek.com', timeout_ms: number('TORMIE_AI_TIMEOUT_MS', 180000, 100, 3600000), input_budget: number('TORMIE_CONTEXT_INPUT_BYTES', 36000, 2000, 200000),
      // Preserve the ordinary history budget. Only expanded Space tool results need the extra room.
      page_tool_input_budget: provider === 'deepseek' && new URL(ai.base_url).origin === 'https://api.deepseek.com'
        ? number('TORMIE_CONTEXT_INPUT_BYTES', 128000, 2000, 200000) : undefined,
      terminal_input_budget: number('TORMIE_CONTEXT_INPUT_BYTES', 54000, 2000, 200000), output_tokens: number('TORMIE_AI_OUTPUT_TOKENS', 768, 64, 4096), extended_output_tokens: number('TORMIE_AI_OUTPUT_TOKENS', 4096, 64, 4096), concurrency: number('TORMIE_AI_CONCURRENCY', 2, 1, 8), max_pending_per_user: number('TORMIE_AI_QUEUE_PER_USER', 16, 1, 100) },
    heif_convert_path: values.TORMIE_HEIF_CONVERT_PATH ?? (process.platform === 'linux' ? '/usr/bin/heif-convert' : ''),
    voice: { provider: values.TORMIE_TRANSCRIPTION_PROVIDER || values.VOICE_ASR_PROVIDER || 'whisper', ffmpeg_path: values.TORMIE_FFMPEG_PATH || '', key: values.OPENAI_WHISPER_API_KEY || values.OPENAI_API_KEY || '', base_url: values.TORMIE_TRANSCRIPTION_BASE_URL || 'https://api.openai.com/v1', model: values.TORMIE_TRANSCRIPTION_MODEL || 'whisper-1', timeout_ms: 60000,
      doubao: { app_id: values.DOUBAO_ASR_APP_ID || '', access_token: values.DOUBAO_ASR_ACCESS_TOKEN || '', secret_key: values.DOUBAO_ASR_SECRET_KEY || '', resource_id: values.DOUBAO_ASR_RESOURCE_ID || 'volc.bigasr.auc_turbo', streaming_resource_id: streamingResource(values.DOUBAO_ASR_STREAMING_RESOURCE_ID) } },
    gmail: { client_id: values.TORMIE_GMAIL_CLIENT_ID || '', client_secret: values.TORMIE_GMAIL_CLIENT_SECRET || '' },
    google: { client_id: values.TORMIE_GOOGLE_CLIENT_ID || '', client_secret: values.TORMIE_GOOGLE_CLIENT_SECRET || '' },
    apple: { client_id: values.TORMIE_APPLE_CLIENT_ID || '', team_id: values.TORMIE_APPLE_TEAM_ID || '', key_id: values.TORMIE_APPLE_KEY_ID || '', private_key: (values.TORMIE_APPLE_PRIVATE_KEY || '').replace(/\\n/g, '\n') },
    feedback: { timeout_ms: number('TORMIE_FEEDBACK_TIMEOUT_MS', 30000, 1000, 60000), project: 'tormie', version: values.TORMIE_RELEASE_SHA || '0.1.0', key: values.TORMIE_FEEDBACK_LINEAR_API_KEY || '', team_id: values.TORMIE_FEEDBACK_LINEAR_TEAM_ID || '', project_id: values.TORMIE_FEEDBACK_LINEAR_PROJECT_ID || '', workspace_id: values.TORMIE_FEEDBACK_LINEAR_WORKSPACE_ID || '', threshold: number('TORMIE_FEEDBACK_THRESHOLD', 1, 1, 100), human_subjects: (values.TORMIE_FEEDBACK_HUMAN_SUBJECTS || '').split(',').map(x => x.trim()).filter(Boolean) },
    email: { key: values.RESEND_API_KEY || '', from: values.RESEND_FROM_EMAIL || '' },
  };
}
