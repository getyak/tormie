import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { accessSync, closeSync, constants, existsSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, sep } from 'node:path';
import { canonicalJSON } from './connection-catalog.mjs';
import { fail, sha, validateID } from './store.mjs';

const stamp = () => new Date().toISOString();
const MAX_SOURCE_BYTES = 256 * 1024 * 1024;

/** Named queries. The Agent passes a project name and a count; the statement,
 * its parameters and the read-only data source are fixed here and in the
 * connection, never in the request. */
export const SQL_TOOL_DEFINITIONS = [{
  name: 'list_project_references',
  description: 'List the saved references of one project from a read-only database.',
  inputSchema: { type: 'object', properties: { project: { type: 'string', maxLength: 120 }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, required: ['project'], additionalProperties: false },
  sql: 'SELECT title, url, note FROM project_references WHERE project = ? ORDER BY updated_at DESC LIMIT ?'
}];

/** The first bytes of a database file: the magic that proves it is SQLite and
 * the format version that says whether it needs WAL sidecar files. */
function header(path) {
  try {
    const fd = openSync(path, 'r');
    const bytes = Buffer.alloc(20);
    const read = readSync(fd, bytes, 0, 20, 0);
    closeSync(fd);
    return read >= 20 ? bytes : null;
  } catch { return null; }
}
const isSQLite = bytes => !!bytes && bytes.subarray(0, 15).toString('latin1') === 'SQLite format 3';
const usesWAL = bytes => isSQLite(bytes) && bytes[18] === 2 && bytes[19] === 2;

/** Opening a file that is not a database succeeds and only fails at the first
 * statement, so the header is checked before any query is prepared. */
function sourceProblem(path) {
  if (!existsSync(path)) return 'That database file is no longer at its saved path.';
  const bytes = header(path);
  return bytes && !isSQLite(bytes) ? 'That file is not a SQLite database.' : null;
}

/** Why this source cannot serve a read-only query, or null when the error
 * says nothing about the source itself. A WAL database needs its sidecar
 * files, which a folder this service cannot write beside it cannot provide,
 * and SQLite reports that only once a statement reads the schema. */
function sourceFailure(path, error) {
  const early = sourceProblem(path);
  if (early) return { message: early, retryable: false };
  const primary = Number(error?.errcode) & 0xff;
  if (primary === 5 || primary === 6) return { message: 'That database is locked by another process. Try again in a moment.', retryable: true };
  if ((primary === 8 || primary === 14) && usesWAL(header(path))) {
    let writable = true;
    try { accessSync(dirname(path), constants.W_OK); } catch { writable = false; }
    if (!writable) return { message: 'This database uses WAL and its folder is not writable. Switch it to rollback journal mode or let this service write beside it.', retryable: false };
  }
  return null;
}

export function createSqlTools({ store, capabilities, directory, roots = [], bounded } = {}) {
  const configuredRoots = (Array.isArray(roots) ? roots : []).filter(root => typeof root === 'string' && root);
  const allowedRoots = configuredRoots.map(root => { try { return realpathSync(root); } catch { return null; } }).filter(Boolean);
  // A configuration that names folders bounds where a source may live. A
  // variable that was written but names no folder at all is a mistake rather
  // than a wish for no bound, so it bounds every path to nothing.
  const limited = bounded === undefined ? configuredRoots.length > 0 : !!bounded;
  /** A configured folder bounds where a source may live. A folder that cannot
   * be resolved matches nothing, so a misspelled configuration refuses every
   * path instead of silently allowing all of them. */
  const withinRoots = path => !limited || allowedRoots.some(root => path.startsWith(root + sep));
  const db = store.db;
  db.exec('CREATE TABLE IF NOT EXISTS sql_sources(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,path TEXT NOT NULL,created_at TEXT NOT NULL)');
  const definitions = SQL_TOOL_DEFINITIONS.map(definition => ({ name: definition.name, description: definition.description, inputSchema: definition.inputSchema, schemaHash: sha(canonicalJSON({ name: definition.name, inputSchema: definition.inputSchema })), requiresConfirmation: false }));
  const owned = (user, id) => { const row = db.prepare('SELECT * FROM sql_sources WHERE user_id=? AND id=?').get(user, validateID(id)); if (!row) fail(404, 'not_found', 'SQL source not found.'); return row; };

  /** The source must be its own read-only database file, never this service's
   * own store and never a path chosen by the request that runs a query. */
  function checkedPath(value) {
    if (typeof value !== 'string' || !isAbsolute(value) || value.length > 1024 || value.includes('\0')) fail(400, 'invalid_sql_source', 'Give the absolute path of a separate read-only database file.');
    let real;
    try { real = realpathSync(value); } catch { fail(400, 'invalid_sql_source', 'That database file does not exist.'); }
    const info = statSync(real);
    if (!info.isFile() || info.size > MAX_SOURCE_BYTES) fail(400, 'invalid_sql_source', 'Use one database file within 256 MB.');
    const own = realpathSync(directory);
    if (real === own || real.startsWith(own + sep)) fail(400, 'invalid_sql_source', 'Use a database outside this service’s own store.');
    if (!withinRoots(real)) fail(400, 'invalid_sql_source', 'Choose a database inside a folder this service allows for reference sources.');
    return real;
  }

  function argumentsFor(name, args) {
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !['project', 'limit'].includes(key))) fail(400, 'invalid_sql_arguments', 'Pass only a project name and a count.');
    const project = args.project;
    if (typeof project !== 'string' || !project.trim() || project.length > 120) fail(400, 'invalid_sql_arguments', 'Pass a project name of up to 120 characters.');
    const limit = args.limit ?? 5;
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) fail(400, 'invalid_sql_arguments', 'Pass a count between 1 and 20.');
    return { project, limit };
  }

  return {
    definitions,
    catalog(user) {
      return db.prepare('SELECT * FROM sql_sources WHERE user_id=? ORDER BY rowid').all(user).map(row => ({ id: row.id, name: row.name, kind: 'sql', location: 'account', generation: 1, status: 'connected', auth_type: 'none', tools: definitions.map(tool => ({ ...tool })) }));
    },
    list(user) { return db.prepare('SELECT id,name,path,created_at FROM sql_sources WHERE user_id=? ORDER BY rowid').all(user); },
    create(user, input) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['name', 'path'].includes(key))) fail(400, 'invalid_sql_source', 'Provide a name and a database path.');
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (!name || name.length > 100 || /[\u0000-\u001f]/.test(name)) fail(400, 'invalid_sql_source', 'Give this source a name of up to 100 characters.');
      const path = checkedPath(input.path);
      const id = randomUUID();
      db.prepare('INSERT INTO sql_sources VALUES(?,?,?,?,?)').run(id, user, name, path, stamp());
      return { id, name, path, created_at: stamp() };
    },
    remove(user, id) { owned(user, id); db.prepare('DELETE FROM sql_sources WHERE user_id=? AND id=?').run(user, id); db.prepare('DELETE FROM connection_grants WHERE user_id=? AND connection_id=?').run(user, id); return { removed: true }; },
    /** Runs one named query and keeps the same receipt shape a remote call keeps. */
    call(user, agent, id, name, args, { session_hash = '', origin = '' } = {}) {
      const row = owned(user, id);
      // The bound is checked again here, so narrowing the configuration also
      // stops a source that was saved before it.
      if (!withinRoots(row.path)) fail(409, 'sql_source_unavailable', 'This database is outside the folders this service allows for reference sources.');
      const definition = SQL_TOOL_DEFINITIONS.find(item => item.name === name);
      if (!definition) fail(400, 'unknown_connection_tool', 'Choose a named query from this source.');
      const schemaHash = definitions.find(item => item.name === name).schemaHash;
      if (!capabilities.allowsTool(user, agent, id, name, schemaHash)) fail(403, 'connection_tool_denied', 'This Agent does not have this SQL tool.');
      const { project, limit } = argumentsFor(name, args);
      const grant = db.prepare('SELECT revision FROM connection_grants WHERE user_id=? AND agent_id=? AND connection_id=?').get(user, agent, id);
      const callID = randomUUID();
      const expires = new Date(Date.now() + 600000).toISOString();
      const write = (status, result) => db.prepare("INSERT INTO connection_calls(id,user_id,agent_id,connection_id,session_hash,origin,name,arguments,sources,review,generation,schema_hash,grant_revision,status,created_at,expires_at,result,prepare_key,input_hash,remote_binding) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(callID, user, agent, id, session_hash, origin, name, JSON.stringify({ project, limit }), '[]', null, 1, schemaHash, grant?.revision ?? 0, status, stamp(), expires, result ? JSON.stringify(result) : null, randomUUID(), sha(canonicalJSON({ name, arguments: { project, limit } })), null);
      const unusable = sourceProblem(row.path);
      if (unusable) fail(409, 'sql_source_unavailable', unusable);
      let handle;
      try { handle = new DatabaseSync(row.path, { readOnly: true }); }
      catch (error) {
        const problem = sourceFailure(row.path, error) ?? { message: 'That database could not be opened read-only.', retryable: false };
        fail(409, 'sql_source_unavailable', problem.message, problem.retryable);
      }
      try {
        const rows = handle.prepare(definition.sql).all(project, limit).slice(0, 20).map(item => ({
          title: String(item.title ?? '').slice(0, 200), url: String(item.url ?? '').slice(0, 2048), note: String(item.note ?? '').slice(0, 600)
        }));
        const result = { rows, row_count: rows.length };
        write('complete', result);
        return { call_id: callID, result };
      } catch (error) {
        const problem = sourceFailure(row.path, error);
        if (problem) fail(409, 'sql_source_unavailable', problem.message, problem.retryable);
        write('failed', null);
        fail(502, 'sql_query_failed', /no such table/i.test(String(error?.message)) ? 'That database has no project_references table for this named query.' : 'The named query could not run against this source.');
      } finally { handle.close(); }
    }
  };
}
