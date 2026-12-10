import { createHash } from 'node:crypto';
import { connectionNetwork } from './connections-network.mjs';
import { fail } from './store.mjs';
import { referenceURL } from './reference-links.mjs';

/** One "Add from link" entry. A link is classified, previewed and only then
 * saved: a page becomes a reference, a public GitHub SKILL.md becomes an
 * importable Skill version pinned to its commit, and an MCP address is opened
 * as the tool list the service actually exposes. Nothing is stored by a
 * preview, and no preview ever sends a credential. */

const MAX_SKILL_BYTES = 32768;
// GitHub resets a git advertisement request that names no client.
const AGENT = 'tormie-link-import/1.0';
const owner = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(value);
const segment = value => typeof value === 'string' && value.length > 0 && value.length <= 200 && !value.includes('..') && !/[\\\u0000-\u001f\u007f]/u.test(value);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
// The same shapes the settings surface refuses before saving a package.
const privateContent = text => /\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._~-]{16,})|(?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*["']?[^\s"']{12,}|\/(?:Users|home)\/[^\s/]+\/|[A-Z]:\\Users\\/i.test(text);

/** A public GitHub blob or raw URL that names one SKILL.md file. */
export function parseSkillURL(value) {
  let url;
  try { url = new URL(referenceURL(value)); } catch { return null; }
  let parts;
  if (url.hostname === 'raw.githubusercontent.com') parts = url.pathname.split('/').filter(Boolean);
  else if (url.hostname === 'github.com' || url.hostname === 'www.github.com') {
    parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 5 || !['blob', 'raw'].includes(parts[2])) return null;
    parts = [parts[0], parts[1], parts[3], ...parts.slice(4)];
  } else return null;
  if (parts.length < 4) return null;
  try { parts = parts.map(part => decodeURIComponent(part)); } catch { return null; }
  if (parts.some(part => part.includes('/'))) return null;
  const [repositoryOwner, repository, ref, ...rest] = parts;
  const path = rest.join('/');
  if (!owner(repositoryOwner) || !owner(repository) || !segment(ref) || rest.some(part => !segment(part) || part === '.')) return null;
  if (path.split('/').pop().toLowerCase() !== 'skill.md') return null;
  return { owner: repositoryOwner, repository, ref, path };
}

/** Reads the few scalar fields a preview shows. YAML block scalars (`>` and
 * `|`) are folded and literal respectively, so a description written across
 * several lines is reported as text rather than as its indicator. */
function frontmatter(text) {
  const fields = {};
  if (!/^---\r?\n/.test(text)) return { fields, issues: [] };
  const end = text.indexOf('\n---', 3);
  if (end < 0) return { fields, issues: ['The front matter is not closed.'] };
  const lines = text.slice(4, end).split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const match = lines[index].match(/^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/);
    if (!match) continue;
    const key = match[1].toLowerCase(), value = match[2].trim();
    const block = value.match(/^([|>])([-+]?)$/);
    if (!block) { fields[key] = value.replace(/^["']|["']$/g, ''); continue; }
    const body = [];
    while (index + 1 < lines.length && (!lines[index + 1].trim() || /^[ \t]/.test(lines[index + 1]))) body.push(lines[++index].replace(/^[ \t]+/, ''));
    while (body.length && !body.at(-1).trim()) body.pop();
    // A folded scalar joins its lines with spaces and keeps blank lines as breaks.
    fields[key] = block[1] === '>' ? body.join('\n').split(/\n{2,}/).map(part => part.split('\n').join(' ').trim()).filter(Boolean).join('\n') : body.join('\n');
  }
  const issues = [];
  if (!fields.name) issues.push('The front matter has no name.');
  if (!fields.description) issues.push('The front matter has no description.');
  return { fields, issues };
}

/** Single-file import keeps only SKILL.md, so every sibling it points at is a
 * dependency the account does not have yet. */
export function missingDependencies(text) {
  const missing = new Map();
  const add = (path, reason) => { if (path && !missing.has(path)) missing.set(path, { path, reason }); };
  for (const match of text.matchAll(/(?:resources|references|scripts|assets)\/[A-Za-z0-9_.\/-]+/g)) add(match[0].replace(/[.,;]+$/, ''), match[0].startsWith('scripts/') ? 'runner_unavailable' : 'not_included');
  for (const match of text.matchAll(/\]\((?!https?:|mailto:|#)([^)\s]+)\)/g)) {
    const target = match[1].split('#')[0];
    if (target && !/^SKILL\.md$/i.test(target)) add(target, target.startsWith('scripts/') ? 'runner_unavailable' : 'not_included');
  }
  return [...missing.values()].slice(0, 40);
}

export function createLinkImport({ config = {}, fetchImpl, skills, previewMCP }) {
  const network = connectionNetwork({ ...config.connections, managed_endpoint: undefined }, config.connections?.test_network ? fetchImpl : undefined);

  /** A transport failure is not an internal error: the source could not be
   * reached, which the caller can act on. A boundary refusal stays itself. */
  async function fetchSource(url, headers) {
    try { return await network.fetch(url, { headers }); }
    catch (error) { if (error?.status) throw error; fail(502, 'link_import_unavailable', 'The public source could not be reached. Try again later.'); }
  }

  /** The contents API answers with a base64 envelope unless the raw media type
   * is asked for. A host or a proxy that ignores that header would otherwise
   * have its envelope saved as the file's own text, with a hash that matches
   * the envelope, so the envelope is unwrapped here and an envelope this
   * service cannot read is refused rather than imported. */
  function envelope(text) {
    const trimmed = text.trim();
    if (!trimmed.startsWith('{')) return null;
    let parsed;
    try { parsed = JSON.parse(trimmed); } catch { return null; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    // Only the contents API's own shape counts. A file that happens to be JSON
    // with an `encoding` field is a file, and is read as its own text.
    return ['base64', 'none'].includes(parsed.encoding) && typeof parsed.content === 'string' ? parsed : null;
  }

  async function readText(url, accept = 'text/plain, application/json') {
    const response = await fetchSource(url, { accept, 'user-agent': AGENT });
    if (!response.ok) fail(response.status === 404 ? 404 : 502, 'link_import_unavailable', response.status === 404 ? 'That public file is not available.' : 'The public source could not be read.');
    let bytes = new Uint8Array(await response.arrayBuffer());
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { fail(400, 'invalid_skill_source', 'The source file is not UTF-8 text.'); }
    const wrapped = accept === 'application/vnd.github.raw' ? envelope(text) : null;
    if (wrapped) {
      const encoded = wrapped.content.replace(/\s+/g, '');
      const decoded = wrapped.encoding === 'base64' && /^[A-Za-z0-9+/=]*$/.test(encoded) ? Buffer.from(encoded, 'base64') : null;
      // Buffer drops whatever it cannot decode, so a payload that arrived cut
      // short would otherwise be saved as a shorter file whose hash matches
      // itself and whose later re-read looks unchanged. The envelope's own
      // size and blob id say what the file was meant to be.
      const whole = !!decoded
        && decoded.toString('base64').replace(/=+$/, '') === encoded.replace(/=+$/, '')
        && (!Number.isInteger(wrapped.size) || wrapped.size === decoded.length)
        && (typeof wrapped.sha !== 'string' || !/^[a-f0-9]{40}$/.test(wrapped.sha) || wrapped.sha === createHash('sha1').update(Buffer.concat([Buffer.from('blob ' + decoded.length + '\0'), decoded])).digest('hex'));
      if (!whole) fail(502, 'link_import_unavailable', 'The public source answered with a file envelope this service cannot read.');
      bytes = new Uint8Array(decoded);
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { fail(502, 'link_import_unavailable', 'The public source answered with a file this service cannot read as text.'); }
    }
    if (text.includes('\0')) fail(400, 'invalid_skill_source', 'The source file is not plain text.');
    return { bytes, text, hash: digest(bytes) };
  }

  /** A branch or tag resolves to the commit its public refs advertise, so the
   * pinned source does not depend on an API quota. The commits API remains the
   * fallback for a ref the advertisement does not list. */
  async function advertisedCommit({ owner: repositoryOwner, repository, ref }) {
    let body;
    try {
      const response = await network.fetch('https://github.com/' + repositoryOwner + '/' + repository + '.git/info/refs?service=git-upload-pack', { headers: { accept: 'text/plain', 'user-agent': AGENT } });
      if (!response.ok) return null;
      body = await response.text();
    } catch { return null; }
    for (const match of body.matchAll(/([a-f0-9]{40}) ([^\u0000\n ]+)/g)) if (match[2] === 'refs/heads/' + ref || match[2] === 'refs/tags/' + ref) return match[1];
    return null;
  }

  async function resolveCommit({ owner: repositoryOwner, repository, ref, path }, forceAPI = false) {
    if (/^[a-f0-9]{40}$/.test(ref)) return ref;
    const advertised = forceAPI ? null : await advertisedCommit({ owner: repositoryOwner, repository, ref });
    if (advertised) return advertised;
    const query = new URLSearchParams({ path, sha: ref, per_page: '1' });
    const response = await fetchSource(`https://api.github.com/repos/${repositoryOwner}/${repository}/commits?${query}`, { accept: 'application/vnd.github+json', 'user-agent': AGENT });
    if (!response.ok) fail(502, 'link_import_unavailable', response.status === 403 ? 'GitHub is rate limiting this machine. Try again later.' : 'The public commit for this file could not be read.');
    let commits;
    try { commits = await response.json(); } catch { fail(502, 'link_import_unavailable', 'The public commit for this file could not be read.'); }
    const commit = Array.isArray(commits) && commits[0]?.sha;
    if (typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit)) fail(404, 'link_import_unavailable', 'That public file has no readable commit.');
    return commit;
  }

  const encodedPath = source => source.path.split('/').map(encodeURIComponent).join('/');
  const rawURL = (source, commit) => `https://raw.githubusercontent.com/${source.owner}/${source.repository}/${commit}/${encodedPath(source)}`;
  const contentsURL = (source, commit) => `https://api.github.com/repos/${source.owner}/${source.repository}/contents/${encodedPath(source)}?ref=${commit}`;

  /** The pinned file, read at its raw URL. A host that cannot reach
   * raw.githubusercontent.com reads the same bytes from the contents API at the
   * same commit; an absent file stays absent, so the caller can still retry a
   * tag that points at a tag object. */
  async function readPinned(source, commit) {
    const url = rawURL(source, commit);
    try { return { ...(await readText(url)), url }; }
    catch (error) {
      if (error?.status === 404) throw error;
      const fallback = contentsURL(source, commit);
      return { ...(await readText(fallback, 'application/vnd.github.raw')), url: fallback };
    }
  }

  async function skillPreview(url, source) {
    let commit = await resolveCommit(source);
    let file;
    try { file = await readPinned(source, commit); }
    catch (error) {
      // An advertised tag can point at a tag object rather than its commit.
      if (error.code !== 'link_import_unavailable' || error.status !== 404 || /^[a-f0-9]{40}$/.test(source.ref)) throw error;
      commit = await resolveCommit(source, true);
      file = await readPinned(source, commit);
    }
    const { bytes, text, hash, url: readURL } = file;
    if (bytes.byteLength > MAX_SKILL_BYTES) fail(413, 'skill_source_too_large', `Keep SKILL.md within ${MAX_SKILL_BYTES} bytes.`);
    const { fields, issues } = frontmatter(text);
    const name = (fields.name || source.repository).slice(0, 120);
    return {
      kind: 'skill', url,
      source: { url: readURL, commit, path: source.path, repository: `${source.owner}/${source.repository}`, content_hash: hash },
      name, description: (fields.description || '').slice(0, 1000),
      text, bytes: bytes.byteLength,
      issues: [...issues, ...(privateContent(text) ? ['The file contains credential-like or local account text. It cannot be imported.'] : [])],
      missing: missingDependencies(text)
    };
  }

  return {
    async preview(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['url', 'kind'].includes(key))) fail(400, 'invalid_link_import', 'Provide one public link.');
      const kind = input.kind ?? 'auto';
      if (!['auto', 'reference', 'skill', 'mcp'].includes(kind)) fail(400, 'invalid_link_import', 'Choose reference, skill or MCP.');
      const url = referenceURL(input.url);
      const parsed = new URL(url);
      const source = parseSkillURL(url);
      if (kind === 'skill' && !source) fail(400, 'invalid_skill_source', 'Use a public GitHub link to a SKILL.md file.');
      if (kind === 'skill' || (kind === 'auto' && source)) return skillPreview(url, source);
      const mcp = kind === 'mcp' || (kind === 'auto' && (/^mcp\./i.test(parsed.hostname) || /\/(mcp|sse)\/?$/i.test(parsed.pathname)));
      if (mcp) {
        if (!previewMCP) fail(503, 'connection_unavailable', 'MCP discovery is not available on this service.');
        return { kind: 'mcp', url, ...(await previewMCP(url)) };
      }
      const tail = parsed.pathname.split('/').filter(Boolean).pop();
      let label = parsed.hostname;
      try { if (tail) label = decodeURIComponent(tail).slice(0, 120); } catch { /* The host is still a useful label. */ }
      return { kind: 'reference', url, label, host: parsed.hostname };
    },
    /** Save exactly the text a preview showed, re-read from its pinned commit. */
    async importSkill(user, input, key) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(name => !['url', 'commit', 'content_hash', 'name', 'description'].includes(name))) fail(400, 'invalid_skill_source', 'Confirm the exact previewed source.');
      const source = parseSkillURL(input.url);
      if (!source || typeof input.commit !== 'string' || !/^[a-f0-9]{40}$/.test(input.commit) || typeof input.content_hash !== 'string' || !/^[a-f0-9]{64}$/.test(input.content_hash)) fail(400, 'invalid_skill_source', 'Confirm the exact previewed commit and content hash.');
      const { bytes, text, hash, url: readURL } = await readPinned(source, input.commit);
      if (hash !== input.content_hash) fail(409, 'skill_source_changed', 'The source file changed. Preview it again before importing.');
      if (bytes.byteLength > MAX_SKILL_BYTES) fail(413, 'skill_source_too_large', `Keep SKILL.md within ${MAX_SKILL_BYTES} bytes.`);
      if (privateContent(text)) fail(400, 'invalid_skill_source', 'The file contains credential-like or local account text. It cannot be imported.');
      const { fields } = frontmatter(text);
      const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : (fields.name || source.repository);
      const description = typeof input.description === 'string' ? input.description : (fields.description || '');
      const skill = skills.create(user, { name, description, instructions: text, requires: [], resources: [], provenance: { url: readURL, commit: input.commit, content_hash: hash } }, key);
      return { ...skill, missing: missingDependencies(text) };
    }
  };
}
