import { examples, seedRecords } from './examples.mjs';
import { createSampleResponder, originalSource } from './sample-replies.mjs';
import { extractTags, normalizeTag } from '../../../../server/tags.mjs';

/** Transport for the public sample only. There is intentionally no network fallback. */
export function createSampleAPI(key, { origin = 'https://tormie.com', userID = crypto.randomUUID(), story = false } = {}) {
  if (!Object.hasOwn(examples, key)) key = 'walk';
  const user = { id: userID, email: 'sample@example.invalid', providers: [] };
  const records = seedRecords(key, userID, { story }), messages = [], history = new Map(), receipts = new Map();
  const respond = createSampleResponder(key, records);
  const revision = (id, version) => records.find(r => r.id === id && r.version === version)
    || history.get(id)?.find(r => r.version === version);
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const conflict = () => json({ error: { message: 'Reopen the exact note version and try again.' } }, 409);
  const denied = () => json({ error: { code: 'sample_only', message: 'This action is outside the interactive example. Your words have not been sent.', retryable: false } }, 403);
  return {
    async fetch(input, options = {}) {
      const url = new URL(typeof input === 'string' ? input : input.url, origin);
      if (url.origin !== origin || !url.pathname.startsWith('/api/v1/')) return denied();
      const path = url.pathname.slice('/api/v1'.length), method = options.method || 'GET';
      let body = {};
      try { if (options.body) body = JSON.parse(options.body); } catch { return denied(); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return denied();
      const receiptKey = new Headers(options.headers).get('Idempotency-Key');
      const receiptID = `${method}:${path}:${receiptKey}`;
      if (method !== 'GET' && receiptKey && receipts.has(receiptID)) {
        const receipt = receipts.get(receiptID);
        return receipt.body === JSON.stringify(body) ? json(receipt.result) : json({ error: { message: 'This save key already belongs to another example action.' } }, 409);
      }
      const saved = result => { if (receiptKey) receipts.set(receiptID, { body: JSON.stringify(body), result: structuredClone(result) }); return json(result); };
      if (path === '/config' && method === 'GET') return json({ product: 'Tormie', api_version: '1', auth: { mode: 'server', providers: {}, identity_policy: 'email-scoped-v1' }, capabilities: { ai: true, voice: false, sync: false, identity_context: true }, limits: { record_page: 50, message_page: 50 } });
      if (path === '/auth/session' && method === 'GET') return json({ user });
      if (path === '/records' && method === 'GET') {
        const q = (url.searchParams.get('q') || '').toLowerCase(), tag = normalizeTag(url.searchParams.get('tag'));
        const filtered = records.filter(r => r.text.toLowerCase().includes(q) && (!tag || r.tags.some(value => value === tag || value.startsWith(tag + '/'))));
        return json({ records: filtered.slice(0, 50), total: filtered.length, next_cursor: null, ...(tag ? { tag_scope: tag } : {}) });
      }
      if (path === '/records' && method === 'POST') {
        if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 100000 || records.length >= 50) return denied();
        if (body.id && records.some(r => r.id === body.id)) return conflict();
        const now = new Date().toISOString();
        const record = { id: body.id || crypto.randomUUID(), user_id: userID, text: body.text, kind: 'text', assets: [], meta: { source: 'website-synthetic-example' }, tags: extractTags(body.text), version: 1, captured_at: now, created_at: now };
        records.unshift(record);
        return saved({ record });
      }
      const recordMatch = path.match(/^\/records\/([^/]+)$/);
      if (recordMatch) {
        const record = records.find(r => r.id === recordMatch[1]);
        if (!record) return json({ error: { message: 'This example original was not found.' } }, 404);
        if (method === 'PATCH') {
          if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 100000) return denied();
          if (body.expected_version !== record.version) return json({ error: { message: 'The original has a newer version. Reopen it before editing.' } }, 409);
          history.set(record.id, [...(history.get(record.id) || []), structuredClone(record)]);
          record.text = body.text; record.tags = extractTags(body.text); record.version++;
          return saved({ record, versions: history.get(record.id) });
        }
        if (method === 'GET') {
          const selected = url.searchParams.has('version') ? revision(record.id, Number(url.searchParams.get('version'))) : record;
          return selected ? json({ record: selected, versions: history.get(record.id) || [] }) : json({ error: { message: 'This example version was not found.' } }, 404);
        }
      }
      // The shared citation popover requests a bounded preview of a single
      // already-cited original. No other tool or account access is available.
      if (path === '/card-tools/call' && method === 'POST') {
        const { name, arguments: args, scope } = body;
        if (name !== 'tormie_notes_read' || scope?.kind !== 'selected' || !Array.isArray(scope.refs) || scope.refs.length !== 1 ||
            !args?.record_id || args.coordinate !== 'original_text' || args.offset !== 0 ||
            !Number.isSafeInteger(args.length) || args.length < 1 || args.length > 3000) return denied();
        const same = ref => ref?.record_id === args.record_id && ref.version === args.version;
        if (!same(scope.refs[0]) || !messages.some(m => m.role === 'assistant' && m.sources.some(same))) return denied();
        const record = revision(args.record_id, args.version);
        if (!record) return conflict();
        const ref = { record_id: record.id, version: record.version, coordinate: 'original_text' };
        return json({ result: { ref, text: [...record.text].slice(0, args.length).join(''), captured_at: record.captured_at } });
      }
      if (path === '/messages' && method === 'GET') return json({ messages, next_cursor: null });
      if (path === '/messages' && method === 'POST') {
        const requested = body.sources ?? [];
        if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 30000 ||
            !Array.isArray(requested) || requested.length > 20 || messages.length + (body.request_ai === false ? 1 : 2) > 60) return denied();
        const sources = [];
        for (const source of requested) {
          const record = revision(source?.record_id, source?.version);
          if (!record || (source.coordinate ?? 'original_text') !== 'original_text' ||
              (source.quote !== undefined && source.quote !== record.text)) return conflict();
          if (!sources.some(s => s.record_id === record.id && s.version === record.version)) sources.push(originalSource(record));
        }
        const message = { id: body.id || crypto.randomUUID(), role: 'user', text: body.text, sources, created_at: new Date().toISOString() };
        if (body.request_ai === false) {
          messages.push(message);
          return saved({ message, run: { id: crypto.randomUUID(), status: 'not_requested' } });
        }
        const reply = { id: crypto.randomUUID(), role: 'assistant', ...respond(message, messages.at(-1), records), created_at: new Date().toISOString() };
        messages.push(message, reply);
        return saved({ message, run: { id: crypto.randomUUID(), status: 'complete', message_id: reply.id } });
      }
      if (/^\/records\/[^/]+\/feedback$/.test(path) && method === 'POST') {
        const record = records.find(item => item.id === path.split('/')[2]);
        if (!record || messages.length >= 60) return denied();
        if (body.expected_version !== undefined && body.expected_version !== record.version) return conflict();
        const message = { id: crypto.randomUUID(), role: 'assistant', text: 'Scripted example · Saved in this session. Open Sources to revisit your exact words.', sources: [originalSource(record)], created_at: new Date().toISOString() };
        messages.push(message);
        return saved({ run: { id: crypto.randomUUID(), status: 'complete', message_id: message.id } });
      }
      if (path === '/auth/identities' && method === 'GET') return json({ identities: [] });
      if (path === '/tags' && method === 'GET') return json({ tags: [...new Set(records.flatMap(r => r.tags))].map(tag => ({ tag, count: records.filter(r => r.tags.includes(tag)).length })) });
      return denied();
    },
  };
}
