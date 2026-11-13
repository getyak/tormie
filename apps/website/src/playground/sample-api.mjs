import { exampleFor, seedRecords } from './examples.mjs';
import { extractTags, normalizeTag } from '../../../../server/tags.mjs';

/** Transport for the public sample only. There is intentionally no network fallback. */
export function createSampleAPI(key, { origin = 'https://tormie.com', userID = crypto.randomUUID() } = {}) {
  const user = { id: userID, email: 'sample@example.invalid', providers: [] };
  const records = seedRecords(key, userID), messages = [], history = new Map(), receipts = new Map();
  const example = exampleFor(key);
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const denied = () => json({ error: { code: 'sample_only', message: 'This action is outside the interactive example. Your words have not been sent.', retryable: false } }, 403);
  return {
    async fetch(input, options = {}) {
      const url = new URL(typeof input === 'string' ? input : input.url, origin);
      if (url.origin !== origin || !url.pathname.startsWith('/api/v1/')) return denied();
      const path = url.pathname.slice('/api/v1'.length), method = options.method || 'GET';
      let body = {};
      try { if (options.body) body = JSON.parse(options.body); } catch { return denied(); }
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
          const requested = Number(url.searchParams.get('version'));
          const selected = requested ? [record, ...(history.get(record.id) || [])].find(r => r.version === requested) : record;
          return selected ? json({ record: selected, versions: history.get(record.id) || [] }) : json({ error: { message: 'This example version was not found.' } }, 404);
        }
      }
      if (path === '/messages' && method === 'GET') return json({ messages, next_cursor: null });
      if (path === '/messages' && method === 'POST') {
        if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 30000 || messages.length >= 60) return denied();
        const message = { id: body.id || crypto.randomUUID(), role: 'user', text: body.text, sources: body.sources || [], created_at: new Date().toISOString() };
        messages.push(message);
        messages.push({ id: crypto.randomUUID(), role: 'assistant', text: `Scripted example\n\n${message.sources.length ? example.answer : 'In the app, this is where your conversation continues. Try referencing a sample note to see how its original stays attached.'}`, sources: message.sources, created_at: new Date().toISOString() });
        return saved({ message, run: { id: crypto.randomUUID(), status: 'complete' } });
      }
      if (/^\/records\/[^/]+\/feedback$/.test(path) && method === 'POST') {
        const record = records.find(item => item.id === path.split('/')[2]);
        if (!record || messages.length >= 60) return denied();
        const message = { id: crypto.randomUUID(), role: 'assistant', text: 'Scripted example: your thought has a place here. Your original stays as you wrote it.', sources: [{ record_id: record.id, version: record.version, quote: record.text }], created_at: new Date().toISOString() };
        messages.push(message);
        return saved({ run: { id: crypto.randomUUID(), status: 'complete', message_id: message.id } });
      }
      if (path === '/auth/identities' && method === 'GET') return json({ identities: [] });
      if (path === '/tags' && method === 'GET') return json({ tags: [...new Set(records.flatMap(r => r.tags))].map(tag => ({ tag, count: records.filter(r => r.tags.includes(tag)).length })) });
      return denied();
    },
  };
}
