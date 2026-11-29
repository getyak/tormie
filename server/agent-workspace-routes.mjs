import { randomUUID } from 'node:crypto';
import { fail, sha, validateID } from './store.mjs';
import { WORKSPACE_CORE, WORKSPACE_DIRECTORIES, workspacePath, workspaceAllows } from './agent-workspace.mjs';

export const WORKSPACE_READ = 'agent-workspace:read';
export const WORKSPACE_PROPOSE = 'agent-workspace:propose';
const routePattern = /^\/agents\/([^/]+)\/workspace(?:\/(.+))?$/;
const directories = new Set(WORKSPACE_DIRECTORIES.map(value => value.replace(/\/$/, '')));
const internalPaths = [...WORKSPACE_CORE, 'HEARTBEAT.md', ...WORKSPACE_DIRECTORIES.map(value => value + '*')];
const IMPORT_LIMIT = 8 * 1024 * 1024;

export function workspaceCredential(session) {
  return session?.kind === 'api' && session.scopes.some(value => value === WORKSPACE_READ || value === WORKSPACE_PROPOSE);
}

export function workspaceCredentialRoute(method, path) {
  if (method === 'GET' && ['/config', '/auth/session'].includes(path)) return true;
  const operation = routePattern.exec(path)?.[2];
  return (method === 'GET' && ['context', 'files', 'proposals'].includes(operation)) ||
    (method === 'POST' && operation === 'proposals');
}

function grantedPaths(values) {
  if (!Array.isArray(values) || values.length > 32 || values.some(value => typeof value !== 'string')) {
    fail(400, 'invalid_workspace_grant', 'Choose up to 32 workspace files or directories per operation.');
  }
  return [...new Set(values.map(value => {
    const directory = value.match(/^([^/]+)\/\*?$/)?.[1];
    if (directory && directories.has(directory)) return directory + '/*';
    return workspacePath(value);
  }))].sort();
}

function publicGrant(row) {
  return { id: row.id, name: row.name, read_paths: JSON.parse(row.read_paths), propose_paths: JSON.parse(row.propose_paths),
    allow_sources: row.allow_sources === 1, expires_at: row.expires_at, created_at: row.created_at, revoked_at: row.revoked_at };
}

function int(value, name, fallback, max = Number.MAX_SAFE_INTEGER) {
  if (value === null) return fallback;
  if (!/^\d{1,16}$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > max) {
    fail(400, 'invalid_workspace_page', 'Use a valid workspace ' + name + '.');
  }
  return Number(value);
}

function filePage(snapshot, query) {
  const requestedPath = query.get('path');
  const path = requestedPath === null ? null : workspacePath(requestedPath);
  const offset = int(query.get('offset'), 'offset', 0);
  const limit = Math.max(1, int(query.get('limit'), 'limit', path ? 2000 : 24, path ? 2000 : 40));
  if (!path) {
    if (offset && !query.has('revision')) fail(400, 'workspace_revision_required', 'Continue from the same workspace revision.');
    const files = snapshot.files.slice(offset, offset + limit);
    return { revision: snapshot.revision, files, next_offset: offset + files.length < snapshot.files.length ? offset + files.length : null };
  }
  const selected = snapshot.files.find(file => file.path === path);
  if (!selected) fail(404, 'workspace_file_unavailable', 'This workspace file is unavailable.');
  const hash = query.get('hash');
  if (offset && (!query.has('revision') || !hash)) fail(400, 'workspace_revision_required', 'Continue from the same file and revision.');
  if (hash && hash !== selected.hash) fail(409, 'workspace_conflict', 'The file changed. Read it again before continuing.');
  const characters = Array.from(selected.content);
  const content = characters.slice(offset, offset + limit).join('');
  return { revision: snapshot.revision, file: { ...selected, content }, next_offset: offset + limit < characters.length ? offset + limit : null };
}

export class AgentWorkspaceRoutes {
  constructor({ store, workspace, tasks, capabilities, remoteChat }) {
    Object.assign(this, { store, workspace, tasks, capabilities, remoteChat });
    store.db.exec(`CREATE TABLE IF NOT EXISTS markdown_workspace_grants (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), agent_id TEXT NOT NULL, session_hash TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, read_paths TEXT NOT NULL, propose_paths TEXT NOT NULL, allow_sources INTEGER NOT NULL,
      expires_at TEXT NOT NULL, created_at TEXT NOT NULL, revoked_at TEXT, request_key TEXT NOT NULL, request_hash TEXT NOT NULL,
      UNIQUE(user_id, agent_id, request_key));`);
  }

  issue(user, agent, input, key) {
    if (typeof key !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(key)) fail(400, 'idempotency_required', 'Use an idempotency key to create an external grant.');
    const name = typeof input.name === 'string' && input.name.trim();
    const read = grantedPaths(input.read_paths ?? []);
    const propose = grantedPaths(input.propose_paths ?? []);
    const days = input.expires_in_days ?? 30;
    if (!name || name.length > 100 || !Number.isInteger(days) || days < 1 || days > 90 || !read.length && !propose.length ||
        input.allow_sources !== undefined && typeof input.allow_sources !== 'boolean') {
      fail(400, 'invalid_workspace_grant', 'Choose a recipient, paths, and a lifetime between 1 and 90 days.');
    }
    const source = input.allow_sources === true;
    const digest = sha(JSON.stringify([name, read, propose, days, source]));
    return this.store.transaction(() => {
      const prior = this.store.db.prepare('SELECT request_hash FROM markdown_workspace_grants WHERE user_id=? AND agent_id=? AND request_key=?').get(user, agent, key);
      if (prior) {
        if (prior.request_hash !== digest) fail(409, 'idempotency_conflict', 'This request identifier was used for another grant.');
        fail(409, 'workspace_grant_secret_unavailable', 'The grant exists. Revoke it and create a new grant if the credential was not received.');
      }
      const id = randomUUID();
      const scopes = [...(read.length ? [WORKSPACE_READ] : []), ...(propose.length ? [WORKSPACE_PROPOSE] : [])];
      const { token, expires_at } = this.store.issueSession(user, { kind: 'api', scopes, days, name });
      const created_at = new Date().toISOString();
      const grant = this.store.db.prepare(`INSERT INTO markdown_workspace_grants
        (id,user_id,agent_id,session_hash,name,read_paths,propose_paths,allow_sources,expires_at,created_at,request_key,request_hash)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`).get(id, user, agent, sha(token), name, JSON.stringify(read), JSON.stringify(propose),
        Number(source), expires_at, created_at, key, digest);
      return { grant: publicGrant(grant), token };
    });
  }

  grant(user, agent, where, argument) {
    const row = this.store.db.prepare(`SELECT g.* FROM markdown_workspace_grants g
      JOIN sessions s ON s.hash=g.session_hash AND s.user_id=g.user_id AND s.kind='api'
      WHERE g.user_id=? AND g.agent_id=? AND g.${where}=? AND g.revoked_at IS NULL AND s.expires_at>?`)
      .get(user, agent, argument, new Date().toISOString());
    return row && publicGrant(row);
  }

  revoke(user, agent, id) {
    return this.store.transaction(() => {
      const row = this.store.db.prepare(`UPDATE markdown_workspace_grants SET revoked_at=COALESCE(revoked_at,?)
        WHERE user_id=? AND agent_id=? AND id=? RETURNING session_hash`).get(new Date().toISOString(), user, agent, id);
      if (!row) fail(404, 'workspace_grant_unavailable', 'This external grant is unavailable.');
      this.store.db.prepare('DELETE FROM sessions WHERE hash=? AND user_id=? AND kind=\'api\'').run(row.session_hash, user);
      return { ok: true };
    });
  }

  async handle(request, response, { path, method, session, url, json, data, key, sessionOnly }) {
    const match = routePattern.exec(path);
    if (!match) return false;
    const [, agent, operation = ''] = match;
    const user = session.user_id;
    const external = session.kind === 'api';
    if (external && !workspaceCredential(session)) fail(403, 'scope_denied', 'Create a separate grant for this Agent workspace.');
    if (external && !workspaceCredentialRoute(method, path)) fail(403, 'scope_denied', 'This grant is limited to workspace reads and proposals.');
    const grant = external ? this.grant(user, agent, 'session_hash', session.hash) : null;
    if (external && !grant) fail(404, 'workspace_grant_unavailable', 'This external workspace grant is unavailable.');
    const allowed = { paths: grant?.read_paths, allowSources: !external || grant.allow_sources };
    const send = (content, status = 200) => { json(response, status, content); return true; };
    const input = (max = 256 * 1024) => data(request, max);
    const snapshot = () => this.workspace.snapshot(user, agent);
    const operationKey = key(request);
    const requireRead = () => {
      if (external && !session.scopes.includes(WORKSPACE_READ)) fail(403, 'scope_denied', 'This grant does not allow workspace reads.');
    };

    if (method === 'GET' && operation === 'context') {
      requireRead();
      const context = this.workspace.context(user, agent, { ...allowed, purpose: external ? 'external' : 'owner', grant: grant?.id, budget: 6000 });
      const { revision, instructions, data, manifest } = context;
      return send({ revision, instructions, data, manifest });
    }
    if (method === 'GET' && operation === 'files') {
      requireRead();
      const query = url.searchParams;
      const revision = int(query.get('revision'), 'revision');
      const requestedPath = query.get('path');
      const selectedPath = requestedPath !== null ? workspacePath(requestedPath) : null;
      const phrase = query.get('query')?.trim();
      if (query.has('query') && (!phrase || phrase.length > 240 || selectedPath)) {
        fail(400, 'invalid_workspace_query', 'Search journal files with a short query and no file path.');
      }
      if (selectedPath && !workspaceAllows(allowed.paths, selectedPath)) fail(404, 'workspace_file_unavailable', 'This workspace file is unavailable.');
      const paths = selectedPath ? [selectedPath] : phrase ?
        (allowed.paths ?? ['memory/*']).filter(path => path.startsWith('memory/')) : allowed.paths;
      const result = this.workspace.snapshot(user, agent, external ? undefined : revision, { ...allowed,
        paths, liveBindings: external, currentEligibility: external, metadataOnly: !selectedPath && !phrase });
      if (external && revision !== undefined && revision !== result.revision) {
        fail(409, 'workspace_revision_changed', 'Read the current workspace context before starting a new file read.');
      }
      if (phrase) {
        const needle = phrase.normalize('NFKC').toLowerCase();
        result.files = result.files.filter(file => file.content.normalize('NFKC').toLowerCase().includes(needle))
          .sort((a, b) => b.path.localeCompare(a.path)).map(({content, ...file}) => file);
      }
      return send(filePage(result, query));
    }
    if (operation === 'proposals' && method === 'GET') {
      if (external && !session.scopes.includes(WORKSPACE_PROPOSE)) fail(403, 'scope_denied', 'This grant does not allow proposals.');
      const proposals = this.workspace.proposals(user, agent, grant?.id);
      if (external) return send({ proposals: proposals.map(({ id, status, version, revision, created_at, updated_at }) => ({ id, status, version, revision, created_at, updated_at })) });
      const names = this.store.db.prepare('SELECT id,name FROM markdown_workspace_grants WHERE user_id=? AND agent_id=?').all(user, agent);
      const labels = new Map(names.map(({id, name}) => [id, name]));
      return send({ proposals: proposals.map(proposal => ({ ...proposal, actor_label: labels.get(proposal.actor) ||
        (proposal.actor === 'owner' ? 'Owner' : /^(?:run|mac):/.test(proposal.actor ?? '') ? 'Agent' : 'External recipient') })) });
    }
    if (operation === 'proposals' && method === 'POST') {
      if (external && !session.scopes.includes(WORKSPACE_PROPOSE)) fail(403, 'scope_denied', 'This grant does not allow proposals.');
      const body = await input();
      let actor = 'owner';
      if (external) {
        const live = this.grant(user, agent, 'session_hash', session.hash);
        if (!live) fail(403, 'scope_denied', 'This workspace grant has ended.');
        if (Array.isArray(body.changes) && body.changes.some(change => !workspaceAllows(live.propose_paths, workspacePath(change?.path)))) {
          fail(403, 'scope_denied', 'This grant does not allow proposals for that path.');
        }
        actor = { id: live.id, paths: live.propose_paths, allowSources: live.allow_sources };
      }
      const proposal = this.workspace.propose(user, agent, actor, body, operationKey);
      return send({ proposal: external ? { id: proposal.id, status: proposal.status, version: proposal.version } : proposal }, 201);
    }

    sessionOnly(session);
    if (!operation && method === 'GET') return send({ workspace: snapshot() });
    if (!operation && method === 'PATCH') return send({ workspace: this.workspace.commit(user, agent, await input(), operationKey) });
    if (method === 'GET' && operation === 'export') return send({ archive: this.workspace.export(user, agent) });
    if (method === 'POST' && operation === 'import/preview') return send({ preview: this.workspace.previewImport(user, agent, await input(IMPORT_LIMIT)) });
    if (method === 'POST' && operation === 'import') return send({ workspace: this.workspace.import(user, agent, await input(IMPORT_LIMIT), operationKey) });
    if (method === 'POST' && operation === 'restore') return send({ workspace: this.workspace.restore(user, agent, await input(), operationKey) });
    if (method === 'POST' && operation === 'bootstrap') return send({ workspace: this.workspace.bootstrap(user, agent, await input(), operationKey) });
    if (method === 'POST' && operation === 'enroll') return send({ workspace: this.workspace.enroll(user, agent, await input(), operationKey) });
    if (method === 'PATCH' && operation === 'settings') {
      return send({ workspace: this.workspace.settings(user, agent, await input(), operationKey) });
    }
    if (method === 'GET' && operation === 'grants') {
      snapshot();
      const rows = this.store.db.prepare(`SELECT g.*, s.hash IS NOT NULL AND g.revoked_at IS NULL AS active
        FROM markdown_workspace_grants g LEFT JOIN sessions s ON s.hash=g.session_hash AND s.expires_at>?
        WHERE g.user_id=? AND g.agent_id=? ORDER BY g.created_at DESC`).all(new Date().toISOString(), user, agent);
      return send({ grants: rows.map(row => ({ ...publicGrant(row), active: row.active === 1 })) });
    }
    if (method === 'POST' && operation === 'grants') {
      const body = await input(8192);
      snapshot();
      return send(this.issue(user, agent, body, operationKey), 201);
    }
    const grantID = /^grants\/([^/]+)$/.exec(operation)?.[1];
    if (method === 'DELETE' && grantID) return send(this.revoke(user, agent, validateID(grantID)));
    const proposalID = /^proposals\/([^/]+)\/review$/.exec(operation)?.[1];
    if (method === 'POST' && proposalID) {
      const body = await input();
      const authorize = proposal => {
        const id = typeof proposal.actor === 'string' ? proposal.actor : proposal.actor?.id;
        if (id === 'owner') return;
        if (id?.startsWith('mac:')) return this.remoteChat.authorizeWorkspaceProposal(user, agent, proposal);
        const runID = /^run:([0-9a-f-]{36})$/i.exec(id ?? '')?.[1];
        if (runID) {
          const row = this.store.db.prepare('SELECT input FROM runs WHERE user_id=? AND id=?').get(user, runID);
          const source = row && JSON.parse(row.input);
          const scheduled = source?.workspace_proposal_only === true;
          const paths = scheduled ? ['memory/*', 'blogs/*'] : internalPaths;
          if ((source?.workspace_proposal_agent ?? source?.agent_id) !== agent || source.workspace_tools_authorized !== true ||
              !Array.isArray(proposal.changes) || proposal.changes.some(change => !workspaceAllows(paths, workspacePath(change?.path)) || scheduled && !['create','replace'].includes(change.op))) {
            fail(409, 'workspace_proposal_origin_unavailable', 'The Agent proposal origin is unavailable.');
          }
          if (source.capability_manifest) this.capabilities?.assertCurrent(user, source.agent_id, source.capability_manifest);
          return;
        }
        const live = this.grant(user, agent, 'id', id);
        if (!live || !Array.isArray(proposal.changes) || proposal.changes.some(change => !workspaceAllows(live.propose_paths, workspacePath(change?.path)))) {
          fail(409, 'workspace_grant_unavailable', 'The proposed changes need a current external grant.');
        }
      };
      const proposal = this.workspace.review(user, agent, validateID(proposalID), body, operationKey, authorize);
      return send({ proposal, workspace: snapshot() });
    }
    if (operation === 'heartbeat' && method === 'GET') return send({ tasks: this.tasks.workspaceHeartbeat(user, agent, this.workspace) });
    const taskKey = /^heartbeat\/([a-zA-Z0-9_-]{1,80})$/.exec(operation)?.[1];
    if (taskKey && method === 'POST') {
      return send({ tasks: this.tasks.setWorkspaceHeartbeat(user, agent, taskKey, await input(8192), operationKey, this.workspace) });
    }
    fail(404, 'not_found', 'Workspace operation not found.');
  }
}
