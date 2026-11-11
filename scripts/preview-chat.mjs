// Synthetic local design review. No private service, provider or external tool.
import { randomUUID } from 'node:crypto';
import { createPreviewServer } from './serve.mjs';
const user = { id: randomUUID(), email: 'synthetic-chat@example.invalid', providers: ['email'] };
const record = { id: randomUUID(), user_id: user.id, version: 1, kind: 'text', text: 'Synthetic note: I want to leave Thursday evening free for reading. No extra plans.', captured_at: '2026-11-11T08:00:00Z', created_at: '2026-11-11T08:00:00Z', assets: [] };
const messages = [
  { id: randomUUID(), role: 'user', text: 'Help me make a little room for reading this week.', created_at: '2026-11-11T08:10:00Z' },
  { id: randomUUID(), role: 'assistant', text: 'You mentioned wanting **an evening without extra plans**. Thursday could be a good place to start.\n\nKeep it small: a book you already have, your phone out of reach, and no reading target.\n\nI can add a quiet hour to your calendar if that still feels right.', created_at: '2026-11-11T08:10:05Z', sources: [{ record_id: record.id, version: 1, quote: record.text, coordinate: 'original_text' }] }
];
const run = { id: randomUUID(), status: 'awaiting_approval', created_at: '2026-11-11T08:10:06Z', tool_requests: [{ id: randomUUID(), service: 'Calendar · synthetic preview', tool: 'create_event', status: 'pending', arguments: { title: 'An hour with a book', date: 'Thursday, November 12', time: '7:00–8:00 PM', calendar: 'Personal' } }] };
async function readBody(request) { let body = ''; for await (const chunk of request) body += chunk; return body ? JSON.parse(body) : {}; }
const application = { async handle(request, response) {
  const path = new URL(request.url, 'http://localhost').pathname.replace('/api/v1', '');
  const reply = (body, status = 200) => { response.setHeader('Content-Type', 'application/json'); response.writeHead(status).end(JSON.stringify(body)); };
  if (path === '/config') return reply({ synthetic_preview: true, auth: { mode: 'server', providers: { email: true } }, capabilities: { ai: true, sync: true, onboarding: true, chat_tools: true } });
  if (path === '/auth/session') return reply({ user });
  if (path === '/onboarding') return reply({ onboarding: { status: 'complete', step: 'complete' } });
  if (path === '/records' && request.method === 'GET') return reply({ records: [record], total: 1 });
  if (path.startsWith('/records/')) return reply({ record, versions: [] });
  if (path === '/messages' && request.method === 'GET') return reply({ messages, runs: [run] });
  if (path === '/messages' && request.method === 'POST') {
    const body = await readBody(request);
    if (!body.text?.trim()) return reply({ error: { message: 'This design preview supports text. File sending is verified separately in automated checks.' } }, 400);
    const message = { id: body.id, role: 'user', text: body.text, created_at: new Date().toISOString() }; messages.push(message);
    messages.push({ id: randomUUID(), role: 'assistant', text: 'This is a **synthetic reply** for reviewing the conversation. Your draft reached the local preview; no AI provider or external service was contacted.', created_at: new Date().toISOString() });
    return reply({ message, run: { id: randomUUID(), status: 'complete' } });
  }
  if (path.startsWith('/runs/') && request.method === 'POST') {
    const { approved } = await readBody(request); const item = run.tool_requests[0];
    if (item.status !== 'pending') return reply({ run });
    item.status = approved ? 'complete' : 'denied'; run.status = 'complete';
    if (approved) item.result = { content: [{ type: 'text', text: 'Synthetic calendar event created for Thursday, 7:00–8:00 PM. No real calendar was changed.' }] };
    messages.push({ id: randomUUID(), role: 'assistant', text: approved ? 'Your reading hour is set in this **synthetic preview**. The evening is yours.' : 'I left your calendar as it was. We can keep the idea here for now.', created_at: new Date().toISOString() });
    run.message_id = messages.at(-1).id;
    return reply({ run });
  }
  if (path.startsWith('/runs/')) return reply({ run });
  reply({ error: { message: 'This action is outside the synthetic preview.' } }, 404);
} };
const server = createPreviewServer({ application });
const port = Number(process.env.TORMIE_CHAT_PREVIEW_PORT || 4188);
server.listen(port, '127.0.0.1', () => console.log(`Synthetic chat preview: http://127.0.0.1:${port}/?view=chat`));
