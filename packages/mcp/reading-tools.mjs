import {createHash} from 'node:crypto';
import {z} from 'zod';
import {ApiError} from '../cli/client.mjs';
import {adaptivePage} from './budget.mjs';
import {id} from './knowledge-tools.mjs';
import {historyQueryPlan,historyTextMatch} from '../conversation-tools/contract.mjs';
import {conceptQuery,conceptTextMatches} from '../../apps/web/retrieval-concepts.mjs';

const agent = z.union([z.literal('tormie'), id]).default('tormie');
const paging = {agent, limit: z.number().int().min(1).max(20).default(8), cursor: z.string().max(2048).optional()};
const offset = z.number().int().nonnegative().safe().default(0);
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Match the CLI's account-, agent-, selection- and revision-bound Memory cursor.
// Never include Space instructions, profile data or unselected Memory in MCP output.
function cursorOffset(cursor, signature, count) {
  if (!cursor) return 0;
  let saved;
  try { saved = JSON.parse(Buffer.from(cursor, 'base64url').toString()); }
  catch { throw new ApiError(409, 'cursor_stale'); }
  if (saved?.signature !== signature || !Number.isSafeInteger(saved.offset) || saved.offset < 0 || saved.offset > count) {
    throw new ApiError(409, 'cursor_stale');
  }
  return saved.offset;
}

async function memory(client, mode, input, capabilities = {}) {
  const {agent} = input;
  const {space} = await client.request(`/agents/${agent}/space`);
  if (!Array.isArray(space?.memory) || !Number.isSafeInteger(space.version)) throw new ApiError(503, 'memory_unavailable');
  const eligible = space.memory.filter(item => item.enabled === true && item.source_available === true)
    .map(({id, title, text, sources = []}) => ({id, title, text, sources, revision: fingerprint([id, title, text, sources])}));
  const base = {schema_version: 1, layer: 'curated_memory', derived: true, agent_id: agent,
    space_version: space.version, omitted_unavailable: space.memory.length - eligible.length};
  function summary({id, title, revision, sources}) {
    return {id, title, revision, read_args: {agent, id, revision},
      sources: sources.map(({record_id, version, coordinate, source_hash}) => ({record_id, version, coordinate, source_hash}))};
  }
  if (mode === 'read') {
    const item = eligible.find(item => item.id === input.id);
    if (!item) throw new ApiError(404, 'memory_unavailable');
    if (item.revision !== input.revision) throw new ApiError(409, 'memory_revision_changed');
    const points = Array.from(item.text);
    const start = input.offset;
    if (start > points.length) throw new ApiError(400, 'invalid_arguments');
    return adaptivePage(({limit}) => Math.min(start + limit, points.length), end => ({
      ...base, ...summary(item), text: points.slice(start, end).join(''), offset: start,
      total_chars: points.length, next_offset: end < points.length ? end : null, text_truncated: end < points.length,
    }), {limit: input.length}, 6000);
  }
  const query = input.query ?? '';
  const plan = historyQueryPlan(query);
  let matches;
  if (mode === 'search' && capabilities.memory_search_aliases === true) {
    if (!eligible.length) {
      matches = [];
    } else {
      const result = await client.request(`/agents/${encodeURIComponent(agent)}/space/memory/search`, {
        method: 'POST', body: { query },
      });
      if (!Array.isArray(result?.matched_ids)) throw new ApiError(502, 'memory_search_unavailable');
      const order = new Map(result.matched_ids.filter(id => typeof id === 'string').map((id, index) => [id, index]));
      matches = eligible.filter(item => order.has(item.id)).sort((left, right) => order.get(left.id) - order.get(right.id));
    }
  } else {
    matches = eligible.filter(item => Boolean(historyTextMatch(`${item.title}\n${item.text}`, plan)));
    const concept = query ? conceptQuery(query) : null;
    if (!matches.length && concept) {
      matches = eligible.filter(item => conceptTextMatches(`${item.title}\n${item.text}`, [], concept));
    }
  }
  const signature = fingerprint([client.expectedUserId, agent, space.version,
    eligible.map(item => [item.id, item.revision]), mode, plan.literal, plan.terms,
    ...(mode === 'search' && capabilities.memory_search_aliases === true ? [matches.map(item => item.id)] : [])]);
  const start = cursorOffset(input.cursor, signature, matches.length);
  const items = matches.slice(start, start + input.limit).map(item => {
    const view = summary(item);
    if (mode === 'search') {
      const points = Array.from(item.text);
      const hit = historyTextMatch(item.text, plan);
      const from = hit ? Math.max(0, hit.position - 60) : 0;
      const to = Math.min(from + 240, points.length);
      view.preview = points.slice(from, to).join('');
      view.range_codepoints = [from, to];
      view.text_truncated = from > 0 || to < points.length;
    }
    return view;
  });
  return adaptivePage(({limit}) => items.slice(0, limit), page => {
    const next = start + page.length;
    return {...base, items: page, total: matches.length,
      coverage: {eligible: eligible.length, matched: matches.length, returned: page.length},
      next_cursor: next < matches.length ? Buffer.from(JSON.stringify({signature, offset: next})).toString('base64url') : null};
  }, input, 20);
}

const attachment = z.object({
  id, filename: z.string().nullish(), mime_type: z.string().nullish(),
  size_bytes: z.number().int().nonnegative().safe().nullish(), sha256: z.string().regex(/^[0-9a-f]{64}$/i).nullish(),
});

async function attachments(client, {record_id, version, offset, limit}) {
  const {record} = await client.noteVersion(record_id, version);
  if (record?.id !== record_id || record.version !== version || !Array.isArray(record.assets)) {
    throw new ApiError(409, 'source_identity_mismatch');
  }
  // Historical versions may only store the asset ID. Never return a local path,
  // media bytes, a private URL, or the rest of the note along with the inventory.
  const items = record.assets.slice(offset, offset + limit).map(asset => {
    if (typeof asset === 'string') return {id: id.parse(asset)};
    return attachment.parse(asset);
  });
  return adaptivePage(({limit}) => items.slice(0, limit), page => {
    const end = offset + page.length;
    return {record_id, version, attachments: page, total: record.assets.length, next_offset: end < record.assets.length ? end : null};
  }, {limit}, 20);
}

export function registerReadingTools({tool, client, capabilities}) {
  // Require both grants even for currently unsourced items. An Agent Space can
  // retain sources on a disabled item or gain a reference between calls.
  if (capabilities.agent_space === true) {
    const scopes = ['space:read', 'records:read'];
    tool('tormie_memory_list', scopes, 'List available curated interpretations. Use read_args for a revision-pinned read.',
      paging, args => memory(client, 'list', args), true, 'agent_space');
    tool('tormie_memory_search', scopes, 'Search curated Memory by literal phrase or meaningful query terms, including segmented Chinese words, with unambiguous saved People alias or relationship resolution when the service supports it and a bounded local concept fallback when direct matching finds nothing. Previews are interpretations, not evidence.',
      {...paging, query: z.string().trim().min(1).max(500)}, args => memory(client, 'search', args, capabilities), true, 'agent_space');
    tool('tormie_memory_read', scopes, 'Use exact read_args. Follow next_offset for more. Inspect sources with tormie_notes_read before citing originals.',
      {agent, id: z.string().min(1).max(240), revision: z.string().regex(/^[a-f0-9]{64}$/), offset,
        length: z.number().int().min(1).max(6000).default(1600)}, args => memory(client, 'read', args), true, 'agent_space');
  }
  if (capabilities.exact_record_versions === true) {
    tool('tormie_attachments_list', 'records:read', 'List attachment IDs and available metadata on one exact note version. No downloads.',
      {record_id: id, version: z.number().int().positive().safe(), offset, limit: z.number().int().min(1).max(20).default(10)},
      args => attachments(client, args), true, 'exact_record_versions');
  }
}
