// Independent Web observer for the Windows acceptance run.
//
// It opens the real Web client in its own browser profile, signs in through the
// product sign-in form and reads the account back through that separate session.
// It never uses the Windows client's credentials or storage.
import { chromium } from 'playwright';
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';

function parseArgs(argv) {
  const map = {};
  for (let index = 0; index + 1 < argv.length; index += 2) map[argv[index].replace(/^--/, '')] = argv[index + 1];
  return map;
}

const args = parseArgs(process.argv.slice(2));
const origin = args.origin;
const email = args.email;
const password = args.password;
const out = args.out;
if (!origin || !email || !password || !out) {
  console.error('usage: node apps/windows/eval/web-observer.mjs --origin <url> --email <email> --password <pw> --out <receipt.json> [--record <id>] [--expect-text <substring>] [--query <text>] [--headful]');
  process.exit(2);
}

const receipt = {
  origin,
  started_at: new Date().toISOString(),
  client: 'web-observer',
  checks: []
};

function record(name, passed, detail) {
  receipt.checks.push({ name, passed, detail });
  console.log((passed ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}

// The evaluation host may have no downloaded Playwright browser. Prefer an
// installed Chromium engine (Chrome, then Edge) so the observer runs against a
// real, separate browser profile without adding a download dependency.
async function launchBrowser() {
  const wanted = args.channel ? [args.channel] : ['chrome', 'msedge'];
  const failures = [];
  for (const channel of wanted) {
    try {
      return { browser: await chromium.launch({ channel, headless: !args.headful }), channel };
    } catch (error) {
      failures.push(channel + ': ' + String(error?.message || error).split('\n')[0]);
    }
  }
  try {
    return { browser: await chromium.launch({ headless: !args.headful }), channel: 'bundled' };
  } catch (error) {
    failures.push('bundled: ' + String(error?.message || error).split('\n')[0]);
    throw new Error('no usable Chromium engine — ' + failures.join(' | '));
  }
}

const { browser, channel } = await launchBrowser();
receipt.browser_channel = channel;
try {
  const context = await browser.newContext({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  const page = await context.newPage();
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });

  // The product sign-in form.
  await page.waitForSelector('#authEmail', { timeout: 30000 });
  await page.fill('#authEmail', email);
  await page.fill('#authPassword', password);
  await Promise.all([
    page.waitForFunction(() => !document.querySelector('#authForm'), null, { timeout: 30000 }).catch(() => {}),
    page.click('#authSubmit')
  ]);
  await page.waitForTimeout(1500);

  const session = await page.evaluate(async () => {
    const response = await fetch('/api/v1/auth/session', { credentials: 'same-origin' });
    return response.json();
  });
  record('web session is authenticated', !!session?.user?.id, session?.user?.id ? 'uuid=' + session.user.id : JSON.stringify(session));
  if (!session?.user?.id) throw new Error('the observer could not establish a browser session');
  receipt.web_user_id = session.user.id;

  // The product requires an explicit account context on every owned-data read
  // made from a browser cookie session, so the observer sends it exactly as the
  // Web client does. It is still the browser's own session and its own cookie.
  const ownerHeader = { 'X-Tormie-User-ID': session.user.id };
  const apiGet = (path) => page.evaluate(async (input) => {
    const response = await fetch(input.url, { credentials: 'same-origin', cache: 'no-store', headers: input.headers });
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    return { status: response.status, body };
  }, { url: '/api/v1' + path, headers: ownerHeader });

  // Read back through the browser's own cookie session, independently of the Windows client.
  const query = args.query || args['expect-text'] || '';
  const feed = await apiGet('/records?limit=100' + (query ? '&q=' + encodeURIComponent(query) : ''));

  record('web notes read succeeds', feed.status === 200, 'status=' + feed.status);
  const records = feed.body?.records || [];
  receipt.total = feed.body?.total ?? records.length;
  receipt.sample_ids = records.slice(0, 5).map(record => record.id);

  if (args.record) {
    const match = records.find(record => record.id === args.record);
    record('expected record is visible to the Web client', !!match, match ? 'version=' + match.version : 'not in page of ' + records.length);
    if (match) {
      receipt.record = { id: match.id, version: match.version, captured_at: match.captured_at, text_sha256: createHash('sha256').update(match.text, 'utf8').digest('hex'), assets: (match.assets || []).map(asset => ({ id: asset.id, filename: asset.filename, sha256: asset.sha256, size_bytes: asset.size_bytes })) };
    }
    const exact = await apiGet('/records/' + args.record);
    record('exact record read is scoped to the owner', exact.status === 200 && exact.body?.record?.id === args.record, 'status=' + exact.status);
    if (exact.status === 200) receipt.exact = { version: exact.body.record.version, versions: exact.body.versions };
  }

  if (args['expect-text']) {
    const needle = args['expect-text'];
    const found = records.some(record => typeof record.text === 'string' && record.text.includes(needle));
    record('expected original text is present', found, found ? 'matched' : 'not found in ' + records.length + ' records');
  }

  if (args.conversation) {
    const messages = await apiGet('/messages?conversation_id=' + encodeURIComponent(args.conversation) + '&limit=60');
    record('conversation is readable from the Web client', messages.status === 200, 'status=' + messages.status);
    receipt.messages = (messages.body?.messages || []).map(message => ({ id: message.id, role: message.role, status: message.status, sources: message.sources || [] }));
  }

  if (args['expect-texts']) {
    // Several originals from different phases, read back from one unfiltered page.
    const needles = String(args['expect-texts']).split('||').map(item => item.trim()).filter(Boolean);
    const all = await apiGet('/records?limit=200');
    const list = all.body?.records || [];
    const missing = needles.filter(needle => !list.some(record => typeof record.text === 'string' && record.text.includes(needle)));
    record(
      'every expected original is present',
      missing.length === 0,
      missing.length === 0 ? needles.length + ' matched' : 'missing: ' + missing.join(' ; ')
    );
  }

  if (args['expect-absent']) {
    // An original the Windows client deleted must not come back through an independent read.
    const needles = String(args['expect-absent']).split('||').map(item => item.trim()).filter(Boolean);
    const all = await apiGet('/records?limit=200');
    const list = all.body?.records || [];
    const present = needles.filter(needle => list.some(record => typeof record.text === 'string' && record.text.includes(needle)));
    record(
      'every deleted original is absent',
      present.length === 0,
      present.length === 0 ? needles.length + ' absent' : 'still present: ' + present.join(' ; ')
    );
  }

  if (args['expect-reply'] || args['expect-source']) {
    // The Windows client may have started its own conversation, so every conversation of the
    // account is read back through the browser session rather than one assumed identifier.
    const list = await apiGet('/conversations');
    const conversations = list.body?.conversations || [];
    const collected = [];
    for (const conversation of conversations) {
      const page = await apiGet('/messages?conversation_id=' + encodeURIComponent(conversation.id) + '&limit=60');
      for (const message of page.body?.messages || []) collected.push(message);
    }
    receipt.conversation_count = conversations.length;
    receipt.messages = collected.map(message => ({
      id: message.id,
      role: message.role,
      status: message.status,
      text: message.text,
      sources: message.sources || []
    }));

    if (args['expect-reply']) {
      const needle = args['expect-reply'];
      const found = collected.some(message => typeof message.text === 'string' && message.text.includes(needle));
      record('the reply is readable from the Web client', found, found ? 'matched' : 'not found in ' + collected.length + ' messages');
    }

    if (args['expect-source']) {
      const [recordId, version] = String(args['expect-source']).split(':');
      const found = collected.some(message => (message.sources || []).some(source => source.record_id === recordId && String(source.version) === version));
      record('the cited source is readable at its exact version', found, found ? recordId + ' v' + version : 'not found in ' + collected.length + ' messages');
    }
  }

  if (args['deny-record']) {
    const denied = await apiGet('/records/' + args['deny-record']);
    record('another account\'s record is not readable', denied.status === 404 || denied.status === 403, 'status=' + denied.status);
  }

  receipt.finished_at = new Date().toISOString();
  receipt.passed = receipt.checks.every(check => check.passed);
} finally {
  await browser.close();
}

await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(receipt, null, 2));
console.log('receipt: ' + out);
process.exit(receipt.passed ? 0 : 1);
