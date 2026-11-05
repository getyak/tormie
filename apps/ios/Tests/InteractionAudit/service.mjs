import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const repo = process.argv[2];
const root = process.argv[3];
const { Store } = await import(pathToFileURL(join(repo, 'server/store.mjs')));
const { configuration } = await import(pathToFileURL(join(repo, 'server/config.mjs')));
const { createApplication } = await import(pathToFileURL(join(repo, 'server/http.mjs')));
const config = configuration({ TORMIE_DATA_DIR: root + '/synthetic-db-' + process.pid, TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic-qa-only', DEEPSEEK_MODEL: 'synthetic' });
const store = new Store(config.directory);
const user = store.createUser('synthetic-get366@example.invalid', randomBytes(24).toString('hex'), true);
const fixtures = [];
store.transaction(() => {
  for (let i = 4999; i >= 0; i--) {
    const text = i === 0 ? 'SYNTHETIC GET-366 LONG FIRST. ' + 'A calm place to keep an original thought. '.repeat(65)
      : i === 1 ? 'SYNTHETIC GET-366 UNICODE. ' + '测试文字 🌿 👨‍👩‍👧‍👦 日本語 العربية é. '.repeat(55) + '\n\n\n'
      : i === 2 ? 'SYNTHETIC GET-366 SHORT.'
      : i === 3 ? 'SYNTHETIC GET-366 HUGE. ' + 'Long text layout stays deliberate. '.repeat(3500)
      : `SYNTHETIC GET-366 record ${i}. ` + 'Keep the original, keep the context. '.repeat(i % 9 === 0 ? 30 : 2);
    const record = store.insertRecord(user.id, { id: randomUUID(), text, kind: 'text', captured_at: new Date(Date.now() - i * 60000).toISOString(), meta: { source: 'ios', source_id: 'synthetic-get366-' + i } });
    if (i < 4) fixtures.push({ index: i, id: record.id });
  }
  for (let i = 0; i < 100; i++) store.insertMessage(user.id, { text: `SYNTHETIC GET-366 MESSAGE ${i}. ` + 'This is a generated conversation for viewport checks. '.repeat(i % 3 === 0 ? 4 : 1) }, i % 2 === 0 ? 'user' : 'assistant');
});
const session = store.issueSession(user.id);
const app = createApplication({ config, store });
let delay = 0;
let captureGate = false;
let captureTexts = [];
let heldCaptures = [];
let providerRequests = 0;
function releaseCaptures() { for (const release of heldCaptures.splice(0)) release(); }
const server = createServer(async (req, res) => {
  if (req.url === '/synthetic-provider/v1/chat/completions') {
    providerRequests += 1;
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 2_000_000) { res.writeHead(413).end(); return; } }
    // Correlate only this request's last user input; never reuse an older reply.
    const messages = JSON.parse(body).messages ?? [];
    const latest = messages.findLast(message => message.role === 'user');
    const marker = JSON.stringify(latest?.content ?? '').match(/TAIL-[0-9a-f-]{36}/i)?.[0];
    res.writeHead(200, {'Content-Type': 'text/event-stream'});
    let index = 0;
    const chunks = ['# Synthetic reply\n\n', ...Array.from({length: 30}, (_, i) => `Generated reply section ${i + 1}. Keep the viewport stable while this grows. `)];
    if (marker) chunks.push('\n\nSYNTHETIC COMPLETE ' + marker);
    const timer = setInterval(() => {
      if (index < chunks.length) res.write('data: ' + JSON.stringify({choices: [{delta: {content: chunks[index++]}, finish_reason: null}]}) + '\n\n');
      else { clearInterval(timer); res.write('data: ' + JSON.stringify({choices: [{delta: {}, finish_reason: 'stop'}]}) + '\n\ndata: [DONE]\n\n'); res.end(); }
    }, 250);
    res.once('close', () => clearInterval(timer));
    return;
  }
  if (req.url.startsWith('/qa/')) {
    if (req.url === '/qa/reference-status') {
      const count = table => store.db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id=?`).get(user.id).count;
      const source = store.db.prepare('SELECT id,version,text FROM records WHERE user_id=? AND id=?').get(user.id, fixtures.find(item => item.index === 0).id);
      res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({messages: count('messages'), runs: count('runs'), providerRequests, source})); return;
    }
    if (req.url === '/qa/capture-gate') {
      let body = ''; for await (const chunk of req) body += chunk;
      const value = JSON.parse(body); captureGate = value.hold === true;
      if (Array.isArray(value.texts)) captureTexts = value.texts.filter(text => typeof text === 'string' && text.startsWith('SYNTHETIC ')).slice(0, 2);
      if (!captureGate) releaseCaptures();
    }
    if (req.url === '/qa/capture-status') {
      const rows = captureTexts.length === 2 ? store.db.prepare('SELECT id,text FROM records WHERE user_id=? AND text IN (?,?)').all(user.id, ...captureTexts) : [];
      res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({held: heldCaptures.length, records: rows})); return;
    }
    if (req.url === '/qa/delay') { let body = ''; for await (const chunk of req) body += chunk; delay = Number(JSON.parse(body).milliseconds) || 0; }
    if (req.url === '/qa/message') { let body = ''; for await (const chunk of req) body += chunk; store.insertMessage(user.id, { text: 'SYNTHETIC GET-366 delayed reply. ' + JSON.parse(body).text }, 'assistant'); }
    res.writeHead(200, {'Content-Type': 'application/json'}).end('{"ok":true}'); return;
  }
  if (captureGate && req.method === 'POST' && req.url === '/api/v1/records') await new Promise(resolve => heldCaptures.push(resolve));
  if (delay && req.url.includes('/sync')) await new Promise(resolve => setTimeout(resolve, delay));
  await app.handle(req, res);
});
server.listen(0, '127.0.0.1', () => {
  const origin = 'http://127.0.0.1:' + server.address().port;
  config.ai.base_url = origin + '/synthetic-provider/v1';
  writeFileSync(root + '/synthetic-auth.json', JSON.stringify({ user, access_token: session.token, expires_at: session.expires_at }), { mode: 0o600 });
  writeFileSync(root + '/synthetic-config.json', JSON.stringify({ origin, fixtures, records: 5000, messages: 100 }));
  console.log(JSON.stringify({ origin, records: 5000, messages: 100, synthetic: true }));
});
const stop = () => { captureGate = false; releaseCaptures(); server.close(async () => { await app.close(); process.exit(0); }); };
process.once('SIGINT', stop); process.once('SIGTERM', stop);
