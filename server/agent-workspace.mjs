import {chatGuide} from './proactive-guide.mjs';
import { newConversationProof } from './conversation-evidence.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { emptySpace } from './agent-space.mjs';
import { fail, validateID } from './store.mjs';
import { WorkspaceCapabilityBindings } from './workspace-capability-bindings.mjs';

export const WORKSPACE_CORE = Object.freeze(['AGENTS.md', 'SOUL.md', 'IDENTITY.md', 'USER.md', 'MEMORY.md']);
export const WORKSPACE_ROOTS = Object.freeze([...WORKSPACE_CORE, 'HEARTBEAT.md', 'BOOTSTRAP.md']);
export const WORKSPACE_DIRECTORIES = Object.freeze(['memory/', 'skills/', 'tools/', 'blogs/']);

const PINNED = WORKSPACE_CORE.slice(0, 3);
const INSTRUCTIONS = WORKSPACE_CORE.slice(0, 2);
const MEMORY = 'MEMORY.md';
const HEARTBEAT = 'HEARTBEAT.md';
const BOOTSTRAP = 'BOOTSTRAP.md';
const PORTABLE_MANIFEST = 'workspace.manifest.json';
const MAX_FILE_BYTES = 64000;
const MAX_WORKSPACE_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 2 * MAX_WORKSPACE_BYTES;
const MAX_FILES = 256;
const MEMORY_LINES = 200;
const DEFAULT_BOOTSTRAP = '# First-run setup\n\nChoose my name, character, and your preferred form of address. Review access before using connected tools.\n';
const DEFAULT_SETTINGS = Object.freeze({ timezone: 'UTC', auto_journal: false, allow_offline: false });
const ENTRY_HEADER = /^<!-- tormie-entry:([a-f0-9-]{36}) -->$/gmi;
const SKILL_RESOURCE = /\.(?:md|txt|json|ya?ml|csv|toml|xml|ts|js|py|sh|sql)$/i;
const PATH_SEGMENT = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u;
const MAY_CONTAIN_SECRET = /(?:^|[_-])(?:api[_-]?key|token|secret|password|credential|authorization|cookie|private[_-]?key)(?:$|[_-])/i;
const CREDENTIAL_TEXT = /(?:\b(?:bearer|basic)\s+[a-z0-9._~+/-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|ghp_|xox[baprs]-)[a-z0-9_-]{16,}|\beyJ[a-z0-9_-]+\.eyJ[a-z0-9_-]+\.[a-z0-9_-]{12,}|(?:^|[\s"'&?])(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|client[_-]?secret)\s*[:=]\s*["']?[a-z0-9._~+/-]{6,})/im;
const HEARTBEAT_BLOCK = /^```(?:tormie-heartbeat|json[ \t]+heartbeat)[ \t]*\n([\s\S]*?)^```[ \t]*$/gmu;
const stringHash = value => createHash('sha256').update(value).digest('hex');
const digest = value => stringHash(JSON.stringify(value));
const byteLength = value => Buffer.byteLength(value, 'utf8');
const instant = () => new Date().toISOString();

const workspaceBytes = docs => [...docs.values()].reduce((sum, doc) => sum + byteLength(doc.content) + (doc.entries ? byteLength(JSON.stringify(doc.entries)) : 0), 0);

function stableEntryID(namespace, content) {
  const hash = digest([namespace, content]);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function workspacePath(path) {
  if (WORKSPACE_ROOTS.includes(path)) return path;
  if (typeof path !== 'string' || path !== path.normalize('NFC') || byteLength(path) > 260) {
    fail(400, 'invalid_workspace_path', 'Choose a valid workspace file path.');
  }
  const [directory, ...segments] = path.split('/');
  if (!segments.length || segments.length > 8 || segments.some(segment => !PATH_SEGMENT.test(segment) || segment.trim() !== segment || segment.endsWith('.'))) {
    fail(400, 'invalid_workspace_path', 'Choose a path inside the workspace.');
  }
  const last = segments.at(-1);
  if (directory === 'memory' && segments.length === 1 && last.endsWith('.md') && validDate(last.slice(0, -3))) return path;
  if (directory === 'skills' && segments.length >= 2 && /^[a-z0-9][a-z0-9_-]{0,63}$/u.test(segments[0]) && SKILL_RESOURCE.test(last)) return path;
  if (directory === 'tools' && /\.(?:md|json)$/u.test(last)) return path;
  if (directory === 'blogs' && last.endsWith('.md')) return path;
  fail(400, 'invalid_workspace_path', 'This file type or path is unavailable in the workspace.');
}

export function workspaceAllows(paths, path) {
  return paths === undefined || paths === null || paths.some(selection => selection === path ||
    WORKSPACE_DIRECTORIES.some(directory => selection === directory + '*' && path.startsWith(directory)));
}

function boundedText(value, limit, code = 'workspace_file_limit') {
  if (typeof value !== 'string' || byteLength(value) > limit || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF]/u.test(value)) {
    fail(400, code, 'Use valid UTF-8 text within the workspace limit.');
  }
  return value.replace(/\r\n?/gu, '\n');
}

function timezone(value) {
  if (typeof value !== 'string' || value.length > 80) fail(400, 'invalid_workspace_timezone', 'Choose a valid time zone.');
  try { return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone; }
  catch { fail(400, 'invalid_workspace_timezone', 'Choose a valid time zone.'); }
}

function jsonObject(value, code, message) {
  let parsed;
  try { parsed = JSON.parse(value); } catch { fail(400, code, message); }
  if (parsed === null || Array.isArray(parsed) || typeof parsed !== 'object') fail(400, code, message);
  return parsed;
}

export function identityFields(content) {
  if (!content.startsWith('---\n')) return { values: {}, body: content };
  const end = content.indexOf('\n---', 3);
  if (end < 0 || !/^\n---(?:\n|$)/u.test(content.slice(end))) fail(400, 'invalid_workspace_identity', 'Close the identity front matter with --- on its own line.');
  const values = {};
  const limits = { name: 120, role: 4000, style: 600, emoji: 80 };
  for (const line of content.slice(4, end).split('\n').filter(Boolean)) {
    const match = /^(name|role|style|emoji):\s*(.*)$/u.exec(line);
    if (!match || Object.hasOwn(values, match[1])) fail(400, 'invalid_workspace_identity', 'Use unique name, role, style, and emoji properties.');
    let value = match[2];
    if (value.startsWith('"')) {
      try { value = JSON.parse(value); } catch { fail(400, 'invalid_workspace_identity', 'Quote identity values as valid strings.'); }
    }
    value = boundedText(value, limits[match[1]], 'invalid_workspace_identity');
    if (match[1] === 'name' && !value.trim()) fail(400, 'invalid_workspace_identity', 'Choose a display name.');
    values[match[1]] = value;
  }
  return { values, body: content.slice(end + 4).replace(/^\n/u, '') };
}

export function identityText(profile, previous = '') {
  const { values, body } = identityFields(previous);
  values.name = profile.name;
  values.role = profile.role || '';
  const header = Object.entries(values).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n');
  return '---\n' + header + '\n---\n' + body;
}

function toolDescriptor(path, content) {
  const invalid = () => fail(400, 'invalid_workspace_tool', 'Use a credential-free tool reference. Configure access separately.');
  if (CREDENTIAL_TEXT.test(content)) invalid();
  if (!path.endsWith('.json')) return;
  const parsed = jsonObject(content, 'invalid_workspace_tool', 'Use a JSON object that references a configured tool.');
  function inspect(value, depth = 0) {
    if (depth > 8) invalid();
    if (typeof value === 'string' && CREDENTIAL_TEXT.test(value)) invalid();
    if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) {
      if (MAY_CONTAIN_SECRET.test(key.replace(/([a-z])([A-Z])/g, '$1_$2')) || ['command', 'exec', 'env', 'headers', 'credentials'].includes(key.toLowerCase())) invalid();
      inspect(child, depth + 1);
    }
  }
  inspect(parsed);
  const identifiers = [parsed.tool_id, parsed.connection_id].filter(value => value !== undefined);
  if (!identifiers.length || identifiers.some(value => typeof value !== 'string' || !/^[\w.:-]{1,200}$/u.test(value))) invalid();
  if (parsed.schema_hash !== undefined && (typeof parsed.schema_hash !== 'string' || !/^[a-f0-9]{64}$/u.test(parsed.schema_hash))) invalid();
}

export function parseWorkspaceHeartbeat(content) {
  const blocks = [...content.matchAll(HEARTBEAT_BLOCK)];
  const openers = [...content.matchAll(/^```(?:tormie-heartbeat|json[ \t]+heartbeat)[ \t]*$/gmu)];
  if (blocks.length !== openers.length) fail(400, 'invalid_workspace_heartbeat', 'Close each heartbeat task block.');
  if (!blocks.length) return [];
  const code = 'invalid_workspace_heartbeat';
  const message = 'Use one heartbeat block with a tasks list and unique scheduled definitions.';
  if (blocks.length !== 1) fail(400, code, message);
  const { tasks } = jsonObject(blocks[0][1], code, message);
  if (!Array.isArray(tasks) || tasks.length > 20) fail(400, code, message);
  const keys = new Set();
  return tasks.map(task => {
    if (!task || typeof task !== 'object' || !/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(task.key) || keys.has(task.key)) fail(400, code, message);
    keys.add(task.key);
    const title = boundedText(task.title, 100, code).trim();
    const prompt = boundedText(task.prompt, 8000, code);
    const { hour, minute, weekdays } = task.schedule || task;
    if (!title || !prompt.trim() || !Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59 ||
        !Array.isArray(weekdays) || weekdays.length < 1 || weekdays.length > 7 || weekdays.some(day => !Number.isInteger(day) || day < 1 || day > 7)) fail(400, code, message);
    const taskTimezone = timezone((task.schedule || task).timezone);
    const sources = task.sources ?? [];
    if (!Array.isArray(sources) || sources.length > 20 || sources.some(ref => !ref || typeof ref.record_id !== 'string' || !Number.isSafeInteger(ref.version) || ref.version < 1 || (ref.coordinate !== undefined && !['original_text', 'derived_transcript'].includes(ref.coordinate)))) fail(400, code, 'Choose exact note revisions for heartbeat tasks.');
    return { key: task.key, title, prompt, timezone: taskTimezone, hour, minute, weekdays: [...new Set(weekdays)].sort(), sources: sources.map(({ record_id, version, coordinate }) => ({ record_id, version, ...(coordinate ? { coordinate } : {}) })) };
  });
}

function fileContent(path, value) {
  const limit = path === 'AGENTS.md' || path === 'SOUL.md' ? 12000 : MAX_FILE_BYTES;
  const content = boundedText(value, limit);
  if (path === 'IDENTITY.md') identityFields(content);
  if (path === HEARTBEAT) parseWorkspaceHeartbeat(content);
  if (path.startsWith('tools/')) toolDescriptor(path, content);
  return content;
}

function asActor(actor) {
  if (typeof actor === 'string') actor = { id: actor };
  if (!actor || typeof actor.id !== 'string' || !actor.id || actor.id.length > 200) fail(400, 'invalid_workspace_actor', 'A workspace actor is required.');
  return { ...actor, allowSources: actor.allowSources ?? actor.id === 'owner' };
}

function linkSection(entry) {
  return `<!-- tormie-entry:${entry.id} -->\n## ${entry.title.replace(/\n/gu, ' ')}\n\n${entry.text.trimEnd()}`;
}

function mergeSources(groups, limit = 20) {
  const seen = new Map();
  for (const ref of groups.flat()) seen.set(`${ref.record_id}:${ref.version}:${ref.coordinate}`, ref);
  if (seen.size > limit) fail(400, 'invalid_workspace_sources', 'Keep the sources for each workspace entry within its limit.');
  return [...seen.values()];
}

function renderMemory(entries) {
  let content = '';
  let lines = 0;
  let bytes = 0;
  const included = [];
  for (const entry of entries) {
    const section = linkSection(entry);
    const count = section.split('\n').length + Number(Boolean(lines));
    const sectionBytes = byteLength(section) + (content ? 2 : 0);
    if (lines + count > MEMORY_LINES || bytes + sectionBytes > MAX_FILE_BYTES) continue;
    content += (content ? '\n\n' : '') + section;
    lines += count;
    bytes += sectionBytes;
    included.push(entry);
  }
  return { content, included };
}

function legacyEntry(item) {
  return { id: item.id, title: item.title, text: item.text, enabled: item.enabled, sources: item.sources || [], author: 'owner' };
}

function memoryEntries(content, before, visible, metadata = [], namespace = MEMORY, newSources = []) {
  const entries = [];
  const matches = [...content.matchAll(ENTRY_HEADER)];
  const existing = new Map(before.map(item => [item.id, item]));
  const imported = new Map(metadata.map(item => [item.id, item]));
  // A replacement can remove entries visible to the owner at this revision.
  // Disabled, unavailable and over-limit entries were never in the draft.
  const rendered = new Set(visible.map(entry => entry.id));
  function add(content, id = stableEntryID(namespace, content)) {
    const trimmed = content.trim();
    if (!trimmed) return;
    if (entries.some(entry => entry.id === id)) fail(400, 'invalid_workspace_memory', 'Memory entry IDs must be unique.');
    const [header, ...remaining] = trimmed.split('\n');
    const hasTitle = /^#+\s+/u.test(header);
    const title = boundedText(hasTitle ? header.replace(/^#+\s+/u, '') : 'Memory', 300, 'invalid_workspace_memory');
    const text = boundedText(hasTitle ? remaining.join('\n').trim() : trimmed, 6000, 'invalid_workspace_memory');
    const old = existing.get(id);
    const saved = imported.get(id);
    const enabled = saved?.enabled ?? old?.enabled ?? true;
    const entry = old && old.title === title && old.text.trim() === text ? old
      : { id, title, text, enabled, sources: mergeSources([old?.sources || [], saved?.sources || [], newSources], 4), author: 'owner' };
    entries.push(entry);
  }
  add(content.slice(0, matches[0]?.index ?? content.length));
  for (const [index, match] of matches.entries()) add(content.slice(match.index + match[0].length, matches[index + 1]?.index ?? content.length), validateID(match[1]));
  const retained = before.filter(entry => !entries.some(next => next.id === entry.id) && !rendered.has(entry.id));
  const all = [...entries, ...retained];
  if (all.length > 32) fail(400, 'invalid_workspace_memory', 'Keep at most 32 curated Memory entries.');
  return all;
}

// Compile entry edits into the same versioned proposal the owner can already
// inspect, reject or rebase. Read ranges use Unicode code points, like read().
export function patchWorkspaceMemory(content, edits, ranges, namespace) {
  const invalid = () => fail(400, 'invalid_workspace_memory', 'Check the entry IDs, read ranges and edit fields.');
  if (!Array.isArray(edits) || !edits.length) invalid();
  const entries = memoryEntries(content, [], []);
  if (renderMemory(entries).content !== content) invalid();
  const seen = new Set();
  const covered = new Set();
  for (const [start, end] of ranges) for (let i = start; i < end; i++) covered.add(i);
  let cursor = 0;
  const readable = new Set();
  for (const entry of entries) {
    const section = Array.from(linkSection(entry));
    if (section.every((_, i) => covered.has(cursor + i))) readable.add(entry.id);
    cursor += section.length + 2;
  }
  const field = (value, max) => {
    const text = boundedText(value, max, 'invalid_workspace_memory').trim();
    if (!text || /<!--\s*tormie-entry:/iu.test(text)) invalid();
    return text;
  };
  for (const edit of edits) {
    const fields = { add:['op','title','text'], update:['op','id','title','text'], remove:['op','id'] }[edit?.op];
    if (typeof edit?.op !== 'string' || !Array.isArray(fields) || Object.keys(edit).some(key => !fields.includes(key))) invalid();
    const index = entries.findIndex(entry => entry.id === edit.id);
    if (edit.op !== 'add' && (index < 0 || !readable.has(edit.id) || seen.has(edit.id))) invalid();
    if (edit.op === 'remove') {
      entries.splice(index, 1);
      continue;
    }
    const title = edit.op === 'update' && edit.title === undefined ? entries[index].title : field(edit.title, 300);
    if (title.includes('\n')) invalid();
    const text = field(edit.text, 6000);
    const id = edit.op === 'add' ? stableEntryID(namespace, [title, text]) : edit.id;
    if (entries.some(entry => entry.title === title && entry.text === text || edit.op === 'add' && entry.id === id)) invalid();
    seen.add(id);
    if (index < 0) entries.push({ id, title, text });
    else entries[index] = { id, title, text };
  }
  const result = renderMemory(entries);
  if (result.included.length !== entries.length || result.content === content) invalid();
  return result.content;
}

function fileShape(row, content, metadataOnly) {
  return { path: row.path, revision: row.revision, hash: stringHash(content), bytes: byteLength(content), ...(!metadataOnly ? { content } : {}) };
}

function prefixWithin(text, bytes) {
  let prefix = '';
  let remaining = bytes;
  for (const character of text) {
    remaining -= byteLength(character);
    if (remaining < 0) break;
    prefix += character;
  }
  return prefix;
}

const ownerActor = Object.freeze({ id: 'owner', allowSources: true });

export class AgentWorkspace {
  constructor({ store, agents }) {
    this.store = store;
    this.agents = agents;
    this.db = store.db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_workspace_meta (key TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS agent_workspace_legacy (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, PRIMARY KEY(user_id, agent_id));
      CREATE TABLE IF NOT EXISTS agent_workspace_heads (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(user_id, agent_id));
      CREATE TABLE IF NOT EXISTS agent_workspace_revisions (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, revision INTEGER NOT NULL, manifest TEXT NOT NULL, created_at TEXT NOT NULL, actor TEXT NOT NULL, PRIMARY KEY(user_id, agent_id, revision));
      CREATE TABLE IF NOT EXISTS agent_workspace_documents (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, path TEXT NOT NULL, revision INTEGER NOT NULL, content TEXT NOT NULL, entries TEXT, PRIMARY KEY(user_id, agent_id, path, revision));
      CREATE TABLE IF NOT EXISTS agent_workspace_proposals (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, id TEXT NOT NULL, actor TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, version INTEGER NOT NULL, base_revision INTEGER NOT NULL, revision INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(user_id, agent_id, id));
      CREATE TABLE IF NOT EXISTS agent_workspace_journal (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, run_id TEXT NOT NULL, PRIMARY KEY(user_id, agent_id, run_id));
    `);
    this.store.transaction(() => {
      const inserted = this.db.prepare("INSERT OR IGNORE INTO agent_workspace_meta VALUES ('legacy-owners-v1')").run();
      if (!inserted.changes) return;
      this.db.exec("INSERT OR IGNORE INTO agent_workspace_legacy SELECT id, 'tormie' FROM users");
      this.db.exec('INSERT OR IGNORE INTO agent_workspace_legacy SELECT user_id, id FROM agents');
    });
  }

  agent(user, agent) { return this.agents.resolve(user, agent); }

  head(user, agent) {
    return this.db.prepare('SELECT revision FROM agent_workspace_heads WHERE user_id=? AND agent_id=?').get(user, agent)?.revision;
  }

  configured(user, agent) {
    return !!this.db.prepare("SELECT 1 FROM agent_workspace_revisions WHERE user_id=? AND agent_id=? AND actor LIKE 'owner%' LIMIT 1").get(user, agent);
  }

  state(user, agent, revision) {
    const row = this.db.prepare('SELECT manifest, created_at FROM agent_workspace_revisions WHERE user_id=? AND agent_id=? AND revision=?').get(user, agent, revision);
    if (!row) fail(404, 'workspace_revision_missing', 'That workspace revision is unavailable.');
    return { revision, ...JSON.parse(row.manifest), updated_at: row.created_at };
  }

  document(user, agent, path, revision) {
    if (revision === undefined) return null;
    const row = this.db.prepare('SELECT path, revision, content, entries FROM agent_workspace_documents WHERE user_id=? AND agent_id=? AND path=? AND revision=?').get(user, agent, path, revision);
    return row && { ...row, entries: row.entries ? JSON.parse(row.entries) : null };
  }

  docs(user, agent, state) {
    return new Map(Object.entries(state.paths).map(([path, revision]) => [path, this.document(user, agent, path, revision)]));
  }

  saveRevision(user, agent, before, next, changed, actor) {
    const revision = before.revision + 1;
    const paths = { ...before.paths };
    const write = this.db.prepare('INSERT INTO agent_workspace_documents VALUES (?,?,?,?,?,?)');
    for (const [path, file] of changed) {
      if (file === null) { delete paths[path]; continue; }
      write.run(user, agent, path, revision, file.content, file.entries ? JSON.stringify(file.entries) : null);
      paths[path] = revision;
    }
    const { legacy_version, bootstrap, settings } = next;
    this.db.prepare('INSERT INTO agent_workspace_revisions VALUES (?,?,?,?,?,?)').run(user, agent, revision, JSON.stringify({ paths, legacy_version, bootstrap, settings }), instant(), actor);
    this.db.prepare('INSERT INTO agent_workspace_heads VALUES (?,?,?) ON CONFLICT(user_id,agent_id) DO UPDATE SET revision=excluded.revision').run(user, agent, revision);
    if (changed.has(HEARTBEAT) && before.revision > 0) {
      const row = this.document(user, agent, HEARTBEAT, revision);
      this.onHeartbeatChange?.(user, agent, fileShape(row, row.content));
    }
    return revision;
  }

  seed(user, agent, resolved, seed = {}) {
    const isMac = resolved.location === 'mac';
    const legacy = isMac ? { ...emptySpace(), profile: { ...emptySpace().profile, name: resolved.name }, ...seed } : this.agents.spaces.get(user, agent);
    const existing = this.db.prepare('SELECT 1 FROM agent_workspace_legacy WHERE user_id=? AND agent_id=?').get(user, agent);
    const bootstrap = existing || isMac ? { status: 'complete', migrated: true } : { status: 'pending' };
    const state = { revision: 0, paths: {}, legacy_version: legacy.version, bootstrap, settings: this.store.hasAgentDefaults?.(user)
      ? { ...DEFAULT_SETTINGS, auto_journal:true, allow_offline:true } : DEFAULT_SETTINGS };
    const changes = new Map(WORKSPACE_ROOTS.map(path => [path, { content: path === BOOTSTRAP ? DEFAULT_BOOTSTRAP : '' }]));
    changes.set('AGENTS.md', { content: legacy.prompt || '' });
    changes.set('SOUL.md', { content: legacy.soul || '' });
    changes.set('IDENTITY.md', { content: identityText(legacy.profile) });
    const entries = (legacy.memory || []).map(legacyEntry);
    changes.set(MEMORY, { content: renderMemory(entries.filter(entry => entry.enabled)).content, entries });
    return this.state(user, agent, this.saveRevision(user, agent, state, state, changes, 'migration'));
  }

  reconcile(user, agent, state) {
    const legacy = this.agents.spaces.get(user, agent);
    if (state.legacy_version === legacy.version) return state;
    const prior = this.agents.spaces.version(user, state.legacy_version, agent);
    const changes = new Map();
    if (prior.prompt !== legacy.prompt) changes.set('AGENTS.md', { content: legacy.prompt });
    if (prior.soul !== legacy.soul) changes.set('SOUL.md', { content: legacy.soul });
    if (prior.profile.name !== legacy.profile.name || prior.profile.role !== legacy.profile.role) {
      const identity = this.document(user, agent, 'IDENTITY.md', state.paths['IDENTITY.md']);
      changes.set('IDENTITY.md', { content: identityText(legacy.profile, identity.content) });
    }
    if (digest(prior.memory) !== digest(legacy.memory)) {
      const current = this.document(user, agent, MEMORY, state.paths[MEMORY]);
      const byID = new Map(current.entries.map(entry => [entry.id, entry]));
      const entries = legacy.memory.map(item => {
        const old = byID.get(item.id);
        return old && digest([old.title, old.text, old.enabled, old.sources]) === digest([item.title, item.text, item.enabled, item.sources]) ? old : legacyEntry(item);
      });
      changes.set(MEMORY, { content: renderMemory(entries.filter(entry => entry.enabled)).content, entries });
    }
    const revision = this.saveRevision(user, agent, state, { ...state, legacy_version: legacy.version }, changes, 'legacy');
    return this.state(user, agent, revision);
  }

  resolvedState(user, agent, { enroll = false, seed } = {}) {
    const resolved = this.agent(user, agent);
    const head = this.head(user, agent);
    if (head === undefined && resolved.location === 'mac' && !enroll) return null;
    if (head === undefined) {
      const write = () => {
        const current = this.head(user, agent);
        return current === undefined ? this.seed(user, agent, resolved, seed) : this.state(user, agent, current);
      };
      return this.db.isTransaction ? write() : this.store.transaction(write);
    }
    const state = this.state(user, agent, head);
    if (resolved.location === 'mac' || state.legacy_version === this.agents.spaces.get(user, agent).version) return state;
    const write = () => this.reconcile(user, agent, this.state(user, agent, this.head(user, agent)));
    return this.db.isTransaction ? write() : this.store.transaction(write);
  }

  selected(user, agent, revision) {
    if (revision === undefined || revision === null) {
      const state = this.resolvedState(user, agent);
      if (!state) fail(409, 'workspace_not_enrolled', 'Enroll this Mac Agent in an account workspace first.');
      return state;
    }
    this.agent(user, agent);
    if (!Number.isSafeInteger(revision) || revision < 1) fail(400, 'invalid_workspace_revision', 'Choose a valid workspace revision.');
    return this.state(user, agent, revision);
  }

  allowedEntries(user, entries, { allowSources = true, sourceAllowed, messageAllowed, liveEntries } = {}) {
    const live = liveEntries && new Set(liveEntries.filter(entry => entry.enabled).map(digest));
    const evidence = this.conversationEvidence;
    const proof = evidence && newConversationProof();
    return entries.filter(entry => {
      if (live && !live.has(digest(entry))) return false;
      if (!entry.sources?.length && !entry.message_id) return true;
      if (!allowSources || (sourceAllowed && !sourceAllowed(entry.sources || []))) return false;
      try {
        if (entry.message_id) {
          if (messageAllowed ? !messageAllowed(entry.message_id) : Boolean(sourceAllowed)) return false;
          if (evidence && evidence.inspect(user, evidence.message(user, entry.message_id), undefined, undefined, proof).state !== 'eligible') return false;
          if (!evidence && !this.db.prepare('SELECT 1 FROM messages WHERE user_id=? AND id=? AND status=?').get(user, entry.message_id, 'complete')) return false;
        }
        return this.store.validateSources(user, entry.sources || []).every((ref, index) => !entry.sources[index].source_hash || ref.source_hash === entry.sources[index].source_hash);
      } catch { return false; }
    });
  }

  display(user, row, options = {}) {
    if (row.path === MEMORY) return renderMemory(this.allowedEntries(user, row.entries || [], options).filter(entry => entry.enabled));
    if (row.path.startsWith('memory/') && row.entries) {
      const included = this.allowedEntries(user, row.entries, options);
      return { content: included.map(entry => linkSection(entry)).join('\n\n'), included };
    }
    if (row.path.startsWith('blogs/') && row.entries) {
      const included = this.allowedEntries(user, row.entries, options);
      return { content: included.length === row.entries.length ? row.content : '', included };
    }
    if (row.path === HEARTBEAT) {
      const definitions = parseWorkspaceHeartbeat(row.content);
      const allowed = this.allowedEntries(user, definitions, options);
      if (definitions.length !== allowed.length) {
        const block = '```tormie-heartbeat\n' + JSON.stringify({ tasks: allowed }, null, 2) + '\n```';
        return { content: row.content.replace(HEARTBEAT_BLOCK, () => block), included: [] };
      }
    }
    return { content: row.content, included: [] };
  }

  snapshot(user, agent = 'tormie', revision, options = {}) {
    const state = this.selected(user, agent, revision);
    const live = options.currentEligibility && this.resolvedState(user, agent);
    const allows = path => workspaceAllows(options.paths, path);
    const bindings = new WorkspaceCapabilityBindings({ capabilities: this.capabilities, user, agent, frozen: options.capabilityManifest, allows, validatePath: workspacePath });
    const liveBindings = options.liveBindings === true;
    const files = Object.entries(state.paths).filter(([path]) => allows(path) && (!liveBindings || !path.startsWith('skills/'))).flatMap(([path, version]) => {
      const row = this.document(user, agent, path, version);
      const binding = bindings.tool(path, row.content);
      if (liveBindings && binding && binding.status !== 'selected') return [];
      const liveMemory = path === MEMORY && live && live.revision !== state.revision
        ? this.document(user, agent, MEMORY, live.paths[MEMORY]).entries : undefined;
      const visible = this.display(user, row, { ...options, liveEntries: liveMemory });
      const file = { ...fileShape(row, visible.content, options.metadataOnly), ...(binding ? { binding } : {}) };
      if (!options.includeEvidence) return file;
      return { ...file,
        source_refs: visible.included.flatMap(entry => entry.sources || []),
        message_ids: visible.included.flatMap(entry => entry.message_id ? [entry.message_id] : []),
      };
    });
    if (liveBindings && (!options.paths || options.paths.some(path => path.startsWith('skills/')))) {
      files.push(...bindings.skills({ revision: state.revision, metadataOnly: options.metadataOnly }));
    }
    return { agent_id: agent, revision: state.revision, updated_at: state.updated_at, bootstrap: state.bootstrap, settings: state.settings, directories: WORKSPACE_DIRECTORIES, files };
  }

  current(user, agent = 'tormie', options = {}) {
    const state = this.resolvedState(user, agent);
    return state && this.snapshot(user, agent, state.revision, options);
  }

  context(user, agent = 'tormie', options = {}) {
    const { revision, instructionRevision, legacyInstructionVersion, paths, allowSources = true, budget = 12000, fileBudget = 6000, purpose = 'conversation', grant, sourceAllowed } = options;
    const state = this.selected(user, agent, revision);
    const selectedInstructions = instructionRevision == null ? state : this.selected(user, agent, instructionRevision);
    const live = this.resolvedState(user, agent);
    const liveMemory = this.document(user, agent, MEMORY, live.paths[MEMORY]);
    const held = legacyInstructionVersion == null ? null : this.agents.spaces.version(user, legacyInstructionVersion, agent);
    const core = purpose === 'bootstrap' && state.bootstrap.status === 'pending' ? [...WORKSPACE_CORE, BOOTSTRAP] : WORKSPACE_CORE;
    const enabled = core.filter(path => workspaceAllows(paths, path));
    const instructions = [], data = [], files = [], included = [], sourceRefs = [], memoryIDs = [];
    let identity;
    const allowance = Math.floor(Math.max(0, Math.min(budget, 64000)) / (enabled.length || 1));
    for (const path of enabled) {
      const source = PINNED.includes(path) ? selectedInstructions : state;
      const row = this.document(user, agent, path, source.paths[path]);
      const visible = this.display(user, row, { allowSources, sourceAllowed, ...(path === MEMORY ? { liveEntries: liveMemory.entries } : {}) });
      if (held && PINNED.includes(path)) {
        visible.content = { 'AGENTS.md': held.prompt, 'SOUL.md': held.soul, 'IDENTITY.md': identityText(held.profile) }[path];
      }
      if (path === 'IDENTITY.md') identity = identityFields(visible.content).values;
      const cap = Math.max(0, Math.min(allowance, fileBudget) - byteLength(path) - 12);
      let content = path === 'AGENTS.md' && agent === 'tormie' ? chatGuide(visible.content) : visible.content;
      const selectedContent = content;
      if (path === MEMORY && byteLength(content) > cap) {
        let left = cap;
        visible.included = visible.included.filter(entry => {
          const size = byteLength(linkSection(entry)) + 2;
          if (size > left) return false;
          left -= size;
          return true;
        });
        content = renderMemory(visible.included).content;
      } else if (byteLength(content) > cap) content = prefixWithin(content, cap);
      if (content) {
        const layer = INSTRUCTIONS.includes(path) || path === BOOTSTRAP ? instructions : data;
        layer.push(`${path}\n${content}`);
      }
      const file = fileShape(row, content);
      files.push({ ...file, base_hash: stringHash(visible.content) });
      included.push({ path, revision: file.revision, hash: file.hash, status: content !== selectedContent ? 'truncated' : content ? 'included' : 'empty' });
      sourceRefs.push(...visible.included.flatMap(entry => entry.sources || []));
      if (path === MEMORY) memoryIDs.push(...visible.included.map(entry => entry.id));
    }
    const manifest = { agent_id: agent, revision: state.revision, instruction_revision: selectedInstructions.revision, purpose, ...(grant ? { grant } : {}), ...(held ? { legacy_instruction_version: legacyInstructionVersion } : {}), files: included, source_refs: sourceRefs, memory_ids: memoryIDs };
    return { revision: state.revision, instructions: instructions.join('\n\n'), data: data.join('\n\n'), ...(identity ? { identity } : {}), files, manifest };
  }

  requireCurrent(user, agent, expected) {
    const current = this.selected(user, agent);
    if (!Number.isSafeInteger(expected) || current.revision !== expected) fail(409, 'workspace_version_conflict', 'The workspace changed. Review its current version.');
    return current;
  }

  validateChanges(user, agent, state, changes, actor = ownerActor) {
    if (!Array.isArray(changes) || changes.length > MAX_FILES) fail(400, 'invalid_workspace_changes', 'Submit a bounded list of file changes.');
    const docs = this.docs(user, agent, state);
    const seen = new Set();
    const folded = new Map([...docs.keys()].map(path => [path.toLowerCase(), path]));
    const checks = [];
    const normalized = changes.map(change => {
      if (!change || !['create', 'replace', 'delete'].includes(change.op)) fail(400, 'invalid_workspace_changes', 'Choose create, replace, or delete for each file.');
      const path = workspacePath(change.path);
      if (!workspaceAllows(actor.paths, path)) fail(403, 'workspace_path_denied', 'This workspace path is outside the granted selection.');
      const caseKey = path.toLowerCase();
      if (seen.has(caseKey) || (folded.has(caseKey) && folded.get(caseKey) !== path)) fail(400, 'workspace_path_conflict', 'File paths must be distinct, including letter case.');
      seen.add(caseKey);
      const existing = docs.get(path);
      const currentHash = existing ? stringHash(this.display(user, existing, { allowSources: actor.allowSources }).content) : null;
      if (path === MEMORY && existing && actor.allowSources === false &&
          currentHash !== stringHash(this.display(user, existing).content)) {
        fail(403, 'workspace_source_denied', 'A partial Memory view cannot replace the full document.');
      }
      if (change.op === 'create' ? existing || change.base_hash : !existing || currentHash !== change.base_hash) {
        fail(409, 'workspace_file_conflict', 'The selected file differs from the reviewed version.');
      }
      const content = change.op === 'delete' ? undefined : fileContent(path, change.content);
      if (path === HEARTBEAT && content !== undefined && actor.allowSources === false && parseWorkspaceHeartbeat(content).some(task => task.sources.length)) {
        fail(403, 'workspace_source_denied', 'This proposal cannot carry source references.');
      }
      checks.push({ path, revision: existing?.revision ?? null, hash: currentHash, allow_sources: actor.allowSources });
      return { op: change.op, path, ...(content !== undefined ? { content } : {}), ...(currentHash ? { base_hash: currentHash } : {}) };
    });
    return { changes: normalized, checks };
  }

  projection(user, agent, changes) {
    const resolved = this.agent(user, agent);
    if (resolved.location === 'mac') return 0;
    const prior = this.agents.spaces.get(user, agent);
    const next = { ...prior, profile: { ...prior.profile } };
    if (changes.has('AGENTS.md')) next.prompt = changes.get('AGENTS.md').content;
    if (changes.has('SOUL.md')) next.soul = changes.get('SOUL.md').content;
    if (changes.has('IDENTITY.md')) {
      const { values } = identityFields(changes.get('IDENTITY.md').content);
      if (values.name !== undefined) next.profile.name = values.name.trim();
      if (values.role !== undefined) next.profile.role = values.role;
    }
    if (changes.has(MEMORY)) next.memory = changes.get(MEMORY).entries.map(({ id, title, text, enabled, sources }) => ({ id, title, text, enabled, sources }));
    if (digest(next) === digest(prior)) return prior.version;
    if (byteLength(JSON.stringify(next)) > 120000) fail(413, 'space_limit', 'This Agent Space is too large.');
    next.version = prior.version + 1;
    next.updated_at = instant();
    const encoded = JSON.stringify(next);
    this.db.prepare(`INSERT INTO agent_module_spaces VALUES (?,?,?,?,?) ON CONFLICT(user_id,agent_id) DO UPDATE SET version=excluded.version,body=excluded.body,updated_at=excluded.updated_at`).run(user, agent, next.version, encoded, next.updated_at);
    this.db.prepare('INSERT INTO agent_module_space_versions VALUES (?,?,?,?,?)').run(user, agent, next.version, encoded, next.updated_at);
    return next.version;
  }

  workspaceLimit(user, agent, state, changed) {
    const docs = this.docs(user, agent, state);
    for (const [path, doc] of changed) {
      if (doc) docs.set(path, doc);
      else docs.delete(path);
    }
    if (docs.size > MAX_FILES || workspaceBytes(docs) > MAX_WORKSPACE_BYTES) fail(413, 'workspace_limit', 'This workspace is too large.');
  }

  stage(user, agent, state, changes, imported = {}, proposalSources = []) {
    const documents = new Map();
    for (const change of changes) {
      const { path, op } = change;
      const before = this.document(user, agent, path, state.paths[path]);
      if (op === 'delete' && !WORKSPACE_ROOTS.includes(path)) { documents.set(path, null); continue; }
      let content = change.content;
      if (op === 'delete') {
        content = path === BOOTSTRAP ? DEFAULT_BOOTSTRAP : '';
        if (path === 'IDENTITY.md') content = identityText({ name: identityFields(before.content).values.name || this.agent(user, agent).name, role: '' });
      }
      let entries = null;
      if (path === MEMORY) {
        const visible = before ? this.display(user, before).included : [];
        entries = op === 'delete' ? [] : memoryEntries(content, before?.entries || [], visible, imported.memory,
          `${user}:${agent}:${path}`, proposalSources);
        const known = new Set(entries.map(item => item.id));
        for (const item of imported.memory || []) {
          if (known.has(item.id) || !item.overflow || entries.length >= 32) continue;
          entries.push(item);
          known.add(item.id);
        }
        content = renderMemory(entries.filter(entry => entry.enabled)).content;
      }
      if (path.startsWith('memory/')) {
        const old = new Map([...(imported.journal?.[path] || []), ...(before?.entries || [])].map(entry => [entry.id, entry]));
        entries = this.journalEntries(content, old, `${user}:${agent}:${path}`, proposalSources);
        content = entries.map(linkSection).join('\n\n');
      }
      if (path.startsWith('blogs/')) {
        const earlier = before?.entries?.flatMap(entry => entry.sources) || [];
        const sources = mergeSources([earlier, imported.blogs?.[path] || [], proposalSources]);
        if (sources.length) entries = [{ sources }];
      }
      if (!before || content !== before.content || digest(entries) !== digest(before.entries)) documents.set(path, { content, entries });
    }
    this.workspaceLimit(user, agent, state, documents);
    return documents;
  }

  apply(user, agent, state, changes, actor, options = {}) {
    const docs = this.stage(user, agent, state, changes, options.imported, options.proposalSources);
    const next = { ...state, ...options.state };
    if (!docs.size && digest(next) === digest(state)) return state.revision;
    next.legacy_version = this.projection(user, agent, docs);
    return this.saveRevision(user, agent, state, next, docs, actor);
  }

  commit(user, agent, input, key) {
    const { revision } = this.store.receipt(user, `workspace:commit:${agent}`, key, input, () => {
      const state = this.requireCurrent(user, agent, input.expected_revision);
      const { changes } = this.validateChanges(user, agent, state, input.changes);
      return { revision: this.apply(user, agent, state, changes, 'owner') };
    });
    return this.snapshot(user, agent, revision);
  }

  settings(user, agent, input, key) {
    const { revision } = this.store.receipt(user, `workspace:settings:${agent}`, key, input, () => {
      const state = this.requireCurrent(user, agent, input.expected_revision);
      const settings = { ...state.settings };
      if (Object.hasOwn(input, 'timezone')) settings.timezone = timezone(input.timezone);
      for (const name of ['auto_journal', 'allow_offline']) {
        if (!Object.hasOwn(input, name)) continue;
        if (typeof input[name] !== 'boolean') fail(400, 'invalid_workspace_settings', 'Select an explicit workspace preference.');
        settings[name] = input[name];
      }
      return { revision: this.apply(user, agent, state, [], 'owner', { state: { settings } }) };
    });
    return this.snapshot(user, agent, revision);
  }

  sourceRefs(user, refs) {
    if (!Array.isArray(refs) || refs.length > 20 || refs.some(ref => !ref || !Number.isSafeInteger(ref.version) || ref.version < 1)) fail(400, 'invalid_workspace_sources', 'Select exact source versions.');
    const selected = refs.map(({ record_id, version, coordinate }) => ({ record_id, version, coordinate, quote: '' }));
    return this.store.validateSources(user, selected).map(({ record_id, version, coordinate, source_hash }) => ({ record_id, version, coordinate, source_hash }));
  }

  proposalView(row, full = false, internal = false) {
    const { body, user_id, agent_id, ...receipt } = row;
    if (!full) return receipt;
    const { checks, ...details } = JSON.parse(body);
    return { ...receipt, ...details, ...(internal ? { checks } : {}) };
  }

  propose(user, agent, actor, input, key) {
    actor = asActor(actor);
    return this.store.receipt(user, `workspace:proposal:${agent}:${actor.id}`, key, input, () => {
      const state = this.selected(user, agent, input.base_revision);
      if (input.base_revision !== state.revision) fail(400, 'invalid_workspace_revision', 'Specify the reviewed base revision.');
      const validated = this.validateChanges(user, agent, state, input.changes, actor);
      if (!validated.changes.length) fail(400, 'invalid_workspace_changes', 'Propose at least one file change.');
      const rationale = boundedText(input.rationale ?? '', 3000, 'invalid_workspace_rationale');
      if (!actor.allowSources && input.sources?.length) fail(403, 'workspace_source_denied', 'This proposal cannot carry source references.');
      const sources = this.sourceRefs(user, input.sources ?? []);
      this.stage(user, agent, state, validated.changes, {}, sources);
      const id = randomUUID(), at = instant();
      this.db.prepare('INSERT INTO agent_workspace_proposals VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(user, agent, id, actor.id, JSON.stringify({ ...validated, rationale, sources }), 'pending', 1, state.revision, null, at, at);
      return this.proposal(user, agent, id, undefined, false);
    });
  }

  proposal(user, agent, id, actor, full = true) {
    this.agent(user, agent);
    validateID(id);
    const row = this.db.prepare('SELECT * FROM agent_workspace_proposals WHERE user_id=? AND agent_id=? AND id=?').get(user, agent, id);
    if (!row || (actor && row.actor !== asActor(actor).id)) fail(404, 'workspace_proposal_missing', 'That workspace proposal is unavailable.');
    return this.proposalView(row, full && !actor);
  }

  proposals(user, agent, actor) {
    this.agent(user, agent);
    const rows = actor ? this.db.prepare('SELECT * FROM agent_workspace_proposals WHERE user_id=? AND agent_id=? AND actor=? ORDER BY rowid DESC LIMIT 100').all(user, agent, asActor(actor).id)
      : this.db.prepare('SELECT * FROM agent_workspace_proposals WHERE user_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 100').all(user, agent);
    return rows.map(row => this.proposalView(row, !actor));
  }

  review(user, agent, id, input, key, authorize) {
    validateID(id);
    return this.store.receipt(user, `workspace:review:${agent}:${id}`, key, input, () => {
      const state = this.requireCurrent(user, agent, input.expected_revision);
      const row = this.db.prepare('SELECT * FROM agent_workspace_proposals WHERE user_id=? AND agent_id=? AND id=?').get(user, agent, id);
      if (!row) fail(404, 'workspace_proposal_missing', 'That workspace proposal is unavailable.');
      if (row.status !== 'pending' || input.proposal_version !== row.version) fail(409, 'workspace_proposal_conflict', 'Review the current pending proposal.');
      const proposal = this.proposalView(row, true, true);
      const at = instant();
      const { action } = input;
      if (action === 'reject') {
        this.db.prepare("UPDATE agent_workspace_proposals SET status='rejected',version=version+1,updated_at=? WHERE user_id=? AND agent_id=? AND id=?").run(at, user, agent, id);
        return this.proposal(user, agent, id, undefined, false);
      }
      if (action !== 'approve' && action !== 'rebase') fail(400, 'invalid_workspace_review', 'Choose approve, rebase, or reject.');
      const changes = input.changes ?? proposal.changes;
      authorize?.({ ...proposal, changes });
      if (proposal.sources?.length) {
        const live = this.sourceRefs(user, proposal.sources);
        if (live.some((ref, index) => ref.source_hash !== proposal.sources[index].source_hash)) fail(409, 'workspace_source_unavailable', 'A proposal source is no longer available.');
      }
      if (input.changes === undefined && proposal.checks.some(check => {
        const file = this.document(user, agent, check.path, state.paths[check.path]);
        return (file?.revision ?? null) !== check.revision ||
          (file && check.path === MEMORY && stringHash(this.display(user, file).content) !== check.hash) ||
          (file ? stringHash(this.display(user, file, { allowSources: check.allow_sources }).content) : null) !== check.hash;
      })) {
        fail(409, 'workspace_file_conflict', 'A target file changed. Review the base and current files before rebasing the proposal.');
      }
      const pending = input.changes === undefined ? changes.map(change => {
        const before = this.document(user, agent, change.path, state.paths[change.path]);
        return before ? { ...change, base_hash: stringHash(this.display(user, before).content) } : change;
      }) : changes;
      const validated = this.validateChanges(user, agent, state, pending);
      if (!validated.changes.length) fail(400, 'invalid_workspace_changes', 'Review at least one file change.');
      const body = JSON.stringify({ ...validated, rationale: proposal.rationale, sources: proposal.sources });
      if (action === 'rebase') {
        this.stage(user, agent, state, validated.changes, {}, proposal.sources);
        this.db.prepare('UPDATE agent_workspace_proposals SET body=?,base_revision=?,version=version+1,updated_at=? WHERE user_id=? AND agent_id=? AND id=?').run(body, state.revision, at, user, agent, id);
      } else {
        const revision = this.apply(user, agent, state, validated.changes, 'owner-approval', { proposalSources: proposal.sources });
        this.db.prepare("UPDATE agent_workspace_proposals SET body=?,status='approved',revision=?,version=version+1,updated_at=? WHERE user_id=? AND agent_id=? AND id=?").run(body, revision, at, user, agent, id);
      }
      return this.proposal(user, agent, id, undefined, false);
    });
  }

  bootstrap(user, agent, input, key) {
    const { revision } = this.store.receipt(user, `workspace:bootstrap:${agent}`, key, input, () => {
      const state = this.requireCurrent(user, agent, input.expected_revision);
      if (state.bootstrap.status !== 'pending') fail(409, 'workspace_bootstrap_complete', 'This workspace setup has already finished.');
      if (!['complete', 'skip'].includes(input.action)) fail(400, 'invalid_workspace_bootstrap', 'Choose complete or skip for first-run setup.');
      const { changes } = this.validateChanges(user, agent, state, input.changes ?? [], { ...ownerActor, paths: ['AGENTS.md', 'SOUL.md', 'IDENTITY.md', 'USER.md'] });
      const bootstrap = { status: 'complete', completed_at: instant(), skipped: input.action === 'skip' };
      return { revision: this.apply(user, agent, state, changes, 'owner-bootstrap', { state: { bootstrap } }) };
    });
    return this.snapshot(user, agent, revision);
  }

  enroll(user, agent, input, key) {
    const { revision } = this.store.receipt(user, `workspace:enroll:${agent}`, key, input, () => {
      const resolved = this.agent(user, agent);
      const seed = resolved.location === 'mac' ? { prompt: boundedText(input.prompt || '', 12000), soul: boundedText(input.soul || '', 12000) } : undefined;
      const state = this.resolvedState(user, agent, { enroll: true, seed });
      return { revision: state.revision };
    });
    return this.snapshot(user, agent, revision);
  }

  restore(user, agent, input, key) {
    const { revision } = this.store.receipt(user, `workspace:restore:${agent}`, key, input, () => {
      const current = this.requireCurrent(user, agent, input.expected_revision);
      const previous = this.selected(user, agent, input.revision);
      const restored = this.docs(user, agent, previous);
      const latest = this.docs(user, agent, current);
      const changed = new Map();
      for (const [path, doc] of restored) {
        if (latest.get(path)?.revision !== doc.revision) changed.set(path, doc);
      }
      for (const path of latest.keys()) if (!restored.has(path)) changed.set(path, null);
      if (!changed.size) return { revision: current.revision };
      for (const [path, doc] of changed) {
        if (doc?.entries?.length && this.allowedEntries(user, doc.entries).length !== doc.entries.length) {
          fail(409, 'workspace_source_unavailable', `A source in ${path} is unavailable for restore.`);
        }
      }
      const legacy_version = this.projection(user, agent, changed);
      return { revision: this.saveRevision(user, agent, current, { ...current, legacy_version }, changed, 'owner-restore') };
    });
    return this.snapshot(user, agent, revision);
  }

  journalEntries(content, old = new Map(), namespace = 'journal', newSources = []) {
    const matches = [...content.matchAll(ENTRY_HEADER)];
    const entries = [];
    const seen = new Set();
    const add = (block, id = stableEntryID(namespace, block)) => {
      const text = block.trim();
      if (!text) return;
      if (seen.has(id)) fail(400, 'invalid_workspace_journal', 'Journal entry IDs must be unique.');
      seen.add(id);
      const [heading, ...lines] = text.split('\n');
      const hasTitle = /^## /u.test(heading);
      const title = hasTitle ? heading.slice(3) : 'Journal entry';
      const contents = hasTitle ? lines.join('\n').trim() : text;
      const prior = old.get(id);
      if (prior && prior.title === title && prior.text === contents) entries.push(prior);
      else entries.push({ ...prior, id, title, text: contents, author: 'owner', sources: mergeSources([prior?.sources || [], newSources]) });
    };
    add(content.slice(0, matches[0]?.index ?? content.length));
    for (const [index, match] of matches.entries()) add(content.slice(match.index + match[0].length, matches[index + 1]?.index ?? content.length), validateID(match[1]));
    return entries;
  }

  appendJournal(user, agent, { date, run_id, message_id, text, sources = [] }) {
    const write = () => {
      const state = this.selected(user, agent);
      if (!state.settings.auto_journal || this.db.prepare('SELECT 1 FROM agent_workspace_journal WHERE user_id=? AND agent_id=? AND run_id=?').get(user, agent, run_id)) return null;
      const path = workspacePath(`memory/${date}.md`);
      const prior = this.document(user, agent, path, state.paths[path]);
      const entries = prior?.entries || [];
      const entry = { id: validateID(run_id), title: 'Agent journal', text: boundedText(text, 6000, 'invalid_workspace_journal'), author: 'agent', enabled: true, sources: this.sourceRefs(user, sources), message_id: validateID(message_id) };
      if (!this.allowedEntries(user, [entry]).length) return null;
      const updated = [...entries, entry];
      const content = fileContent(path, updated.map(linkSection).join('\n\n'));
      const changed = new Map([[path, { content, entries: updated }]]);
      this.workspaceLimit(user, agent, state, changed);
      const revision = this.saveRevision(user, agent, state, state, changed, 'agent-journal');
      this.db.prepare('INSERT INTO agent_workspace_journal VALUES (?,?,?)').run(user, agent, run_id);
      return { path, revision };
    };
    return this.db.isTransaction ? write() : this.store.transaction(write);
  }

  previewImport(user, agent, input) {
    const state = this.requireCurrent(user, agent, input.expected_revision);
    if (!Array.isArray(input.files) || input.files.length > MAX_FILES + 1 || !Array.isArray(input.remove ?? [])) fail(400, 'invalid_workspace_import', 'Supply a bounded list of workspace files.');
    const existing = this.docs(user, agent, state);
    const changes = [];
    let portable = input.manifest;
    const seen = new Set();
    for (const file of input.files) {
      if (!file || typeof file !== 'object' || (file.type && file.type !== 'file') || file.symlink) fail(400, 'invalid_workspace_import', 'Import only regular text files.');
      if (file.path === PORTABLE_MANIFEST) {
        if (portable !== undefined) fail(400, 'workspace_path_conflict', 'Use one portable manifest.');
        portable = jsonObject(boundedText(file.content, MAX_MANIFEST_BYTES), 'invalid_workspace_import', 'The portable manifest is invalid.');
        continue;
      }
      const path = workspacePath(file.path);
      const folded = path.toLowerCase();
      if (seen.has(folded)) fail(400, 'workspace_path_conflict', 'Imported paths must be distinct, including letter case.');
      seen.add(folded);
      const doc = existing.get(path);
      const content = fileContent(path, file.content);
      if (doc) {
        const before = this.display(user, doc).content;
        if (before !== content || path === MEMORY || path.startsWith('memory/')) changes.push({ op: 'replace', path, content, base_hash: stringHash(before) });
      } else changes.push({ op: 'create', path, content });
    }
    for (const path of input.remove ?? []) {
      const doc = existing.get(workspacePath(path));
      if (!doc) fail(404, 'workspace_file_missing', 'The imported removal refers to an unavailable file.');
      changes.push({ op: 'delete', path, base_hash: stringHash(this.display(user, doc).content) });
    }
    const validated = this.validateChanges(user, agent, state, changes);
    const imported = this.importMetadata(user, portable, validated.changes);
    this.stage(user, agent, state, validated.changes, imported);
    return { expected_revision: state.revision, changes: validated.changes, imported };
  }

  importMetadata(user, manifest, changes) {
    const imported = { memory: [], journal: {}, blogs: {} };
    if (manifest === undefined) return imported;
    if (!manifest || typeof manifest !== 'object' || manifest.schema_version !== 1 || byteLength(JSON.stringify(manifest)) > MAX_MANIFEST_BYTES) fail(400, 'invalid_workspace_import', 'The portable manifest version or size is unsupported.');
    const sameAccount = manifest.origin_account === user;
    const changed = new Map(changes.filter(change => change.op !== 'delete').map(change => [change.path, change]));
    const validate = (items, limit) => {
      if (!Array.isArray(items) || items.length > limit) fail(400, 'invalid_workspace_import', 'The portable entry list exceeds the import limit.');
      const seen = new Set();
      return items.map(item => {
        if (!item || typeof item !== 'object' || seen.has(item.id)) fail(400, 'invalid_workspace_import', 'Portable entry IDs must be present and unique.');
        const id = validateID(item.id);
        seen.add(id);
        let sources = [];
        if (sameAccount && item.sources?.length) {
          // The export is editable. Validate each reference against this account
          // before treating it as evidence, and never restore imported authorship.
          sources = this.sourceRefs(user, item.sources);
        }
        return {
          id, title: boundedText(item.title || '', 300, 'invalid_workspace_import'), text: boundedText(item.text || '', 6000, 'invalid_workspace_import'),
          enabled: item.enabled === true, overflow: item.overflow === true, author: 'owner', sources,
          ...(sameAccount && item.message_id && this.db.prepare('SELECT 1 FROM messages WHERE user_id=? AND id=?').get(user, item.message_id) ? { message_id: item.message_id } : {}),
        };
      });
    };
    if (changed.has(MEMORY)) imported.memory = validate(manifest.memory ?? [], 32);
    if (manifest.journal && typeof manifest.journal === 'object') {
      for (const [path, entries] of Object.entries(manifest.journal)) {
        if (changed.has(path) && path.startsWith('memory/')) imported.journal[path] = validate(entries, 256);
      }
    }
    if (sameAccount && manifest.blogs && typeof manifest.blogs === 'object') {
      for (const [path, sources] of Object.entries(manifest.blogs)) {
        if (changed.has(path) && path.startsWith('blogs/')) imported.blogs[path] = this.sourceRefs(user, sources);
      }
    }
    return imported;
  }

  import(user, agent, input, key) {
    const { revision } = this.store.receipt(user, `workspace:import:${agent}`, key, input, () => {
      const prepared = this.previewImport(user, agent, input);
      const state = this.requireCurrent(user, agent, prepared.expected_revision);
      return { revision: this.apply(user, agent, state, prepared.changes, 'owner-import', { imported: prepared.imported }) };
    });
    return this.snapshot(user, agent, revision);
  }

  exportSkills(user, agent, state, options) {
    if (!this.capabilities || options.paths && !options.paths.some(path => path.startsWith('skills/'))) return { files: [], skills: [] };
    const allows = path => workspaceAllows(options.paths, path);
    const bindings = new WorkspaceCapabilityBindings({ capabilities: this.capabilities, user, agent, allows, validatePath: workspacePath });
    const stored = this.docs(user, agent, state);
    const folded = [...stored.keys()].map(path => path.toLowerCase());
    const files = [], skills = [];
    let bytes = workspaceBytes(stored);
    for (const item of bindings.archiveSkills()) {
      let { reason } = item;
      const pending = [];
      let addedBytes = 0;
      if (!reason && stored.size + files.length + item.paths.filter(path => !stored.has(path)).length > MAX_FILES) reason = 'workspace_limit';
      for (const [index, path] of item.paths.entries()) {
        if (reason) break;
        const lower = path.toLowerCase();
        if (folded.some(existing => (existing === lower && !stored.has(path)) || existing.startsWith(lower + '/') || lower.startsWith(existing + '/'))) {
          reason = 'stored_path_conflict';
          break;
        }
        let content;
        try { content = fileContent(path, item.read(index)); }
        catch (error) {
          if (error.code !== 'workspace_file_limit') throw error;
          reason = 'unsupported_content';
          break;
        }
        const prior = stored.get(path);
        if (prior) {
          if (prior.content !== content) reason = 'stored_path_conflict';
          continue;
        }
        addedBytes += byteLength(content);
        if (bytes + addedBytes > MAX_WORKSPACE_BYTES) { reason = 'workspace_limit'; break; }
        pending.push({ ...fileShape({ path, revision: state.revision }, content), binding: { kind: 'skill', ...item.binding } });
      }
      if (reason) skills.push({ ...item.binding, status: 'omitted', reason });
      else {
        files.push(...pending);
        bytes += addedBytes;
        skills.push({ ...item.binding, status: 'included', files: item.paths });
      }
    }
    return { files, skills };
  }

  export(user, agent, options = {}) {
    const state = this.selected(user, agent, options.revision);
    const snapshot = this.snapshot(user, agent, state.revision, { ...options, liveBindings: false, metadataOnly: false });
    const selected = this.exportSkills(user, agent, state, options);
    const files = [...snapshot.files, ...selected.files];
    const manifest = { schema_version: 1, origin_account: user, agent_id: agent, revision: state.revision, directories: WORKSPACE_DIRECTORIES, files: files.map(({ content, ...file }) => file), ...(selected.skills.length ? { skills: selected.skills } : {}) };
    const journal = {};
    const blogs = {};
    for (const file of snapshot.files) {
      if (file.path !== MEMORY && !file.path.startsWith('memory/') && !file.path.startsWith('blogs/')) continue;
      const doc = this.document(user, agent, file.path, state.paths[file.path]);
      const entries = this.allowedEntries(user, doc.entries || [], options);
      if (file.path === MEMORY) {
        const visible = new Set(renderMemory(entries.filter(entry => entry.enabled)).included.map(entry => entry.id));
        manifest.memory = entries.filter(entry => !options.paths || visible.has(entry.id))
          .map(entry => ({ ...entry, ...(visible.has(entry.id) ? {} : { overflow: true }) }));
      } else if (file.path.startsWith('memory/')) journal[file.path] = entries;
      else if (entries.length) blogs[file.path] = entries.flatMap(entry => entry.sources);
    }
    if (Object.keys(journal).length) manifest.journal = journal;
    if (Object.keys(blogs).length) manifest.blogs = blogs;
    const content = JSON.stringify(manifest) + '\n';
    return { ...snapshot, files: [...files, fileShape({ path: PORTABLE_MANIFEST, revision: state.revision }, content)] };
  }
}
