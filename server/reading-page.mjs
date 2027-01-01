import { randomBytes } from 'node:crypto';

// Public recipient page. The service holds ciphertext only; the browser imports
// the key from the URL fragment and never sends it with the request.
const copy = {
  en: {
    noteTitle: 'Shared note · Tormie',
    linkTitle: 'Reading link · Tormie',
    unavailableTitle: 'This reading link is no longer available',
    unavailableBody: 'It may have expired or been turned off. Check that you opened the full link, or ask the sender to share it again.',
    incompleteTitle: 'This reading link is incomplete',
    incompleteBody: 'The part of the link after # is missing. Open the complete link from the sender, or ask them to share it again.',
    browserTitle: 'This reading link cannot be opened here',
    browserBody: 'Open it in a current browser, or ask the sender to share the note another way.',
    invalidTitle: 'This reading link could not be opened',
    invalidBody: 'Check that you copied the whole link exactly as you received it. If it still does not open, ask the sender to share it again.',
    noscriptTitle: 'JavaScript is needed to open this link',
    noscriptBody: 'This reading link decrypts the note on your device. Turn on JavaScript in your browser, then open the link again.',
  },
  'zh-Hans': {
    noteTitle: '共享笔记 · Tormie',
    linkTitle: '阅读链接 · Tormie',
    unavailableTitle: '此阅读链接已失效',
    unavailableBody: '链接可能已过期或已被关闭。请检查是否打开了完整链接，或请发送者重新分享。',
    incompleteTitle: '此阅读链接不完整',
    incompleteBody: '链接中 # 后面的部分缺失。请打开发送者提供的完整链接，或请对方重新分享。',
    browserTitle: '此设备无法打开阅读链接',
    browserBody: '请换用新版浏览器打开，或请发送者换一种方式分享这篇笔记。',
    invalidTitle: '无法打开此阅读链接',
    invalidBody: '请检查是否完整复制了收到的链接。如果仍然无法打开，请发送者重新分享。',
    noscriptTitle: '需要启用 JavaScript 才能打开此链接',
    noscriptBody: '此阅读链接会在你的设备上解密笔记。请在浏览器中启用 JavaScript，然后重新打开链接。',
  },
  'zh-Hant': {
    noteTitle: '分享筆記 · Tormie',
    linkTitle: '閱讀連結 · Tormie',
    unavailableTitle: '此閱讀連結已失效',
    unavailableBody: '連結可能已過期或已被關閉。請檢查是否開啟了完整連結，或請傳送者重新分享。',
    incompleteTitle: '此閱讀連結不完整',
    incompleteBody: '連結中 # 後面的部分缺失。請開啟傳送者提供的完整連結，或請對方重新分享。',
    browserTitle: '此裝置無法開啟閱讀連結',
    browserBody: '請改用新版瀏覽器開啟，或請傳送者換一種方式分享這則筆記。',
    invalidTitle: '無法開啟此閱讀連結',
    invalidBody: '請檢查是否完整複製了收到的連結。如果仍然無法開啟，請傳送者重新分享。',
    noscriptTitle: '需要啟用 JavaScript 才能開啟此連結',
    noscriptBody: '此閱讀連結會在您的裝置上解密筆記。請在瀏覽器中啟用 JavaScript，然後重新開啟連結。',
  },
  ja: {
    noteTitle: '共有されたメモ · Tormie',
    linkTitle: 'リンク · Tormie',
    unavailableTitle: 'このリンクは利用できなくなりました',
    unavailableBody: '有効期限が切れたか、共有が停止された可能性があります。完全なリンクを開いたか確認するか、送信者にもう一度共有を依頼してください。',
    incompleteTitle: 'このリンクは不完全です',
    incompleteBody: 'リンクの # より後の部分が欠けています。送信者から届いた完全なリンクを開くか、もう一度共有を依頼してください。',
    browserTitle: 'このリンクはここでは開けません',
    browserBody: '最新のブラウザーで開くか、送信者に別の方法で共有を依頼してください。',
    invalidTitle: 'このリンクを開けませんでした',
    invalidBody: '受け取ったリンクをそのまますべてコピーできているか確認してください。開けない場合は、送信者にもう一度共有を依頼してください。',
    noscriptTitle: 'このリンクを開くには JavaScript が必要です',
    noscriptBody: 'このリンクは端末上でメモを復号します。ブラウザーで JavaScript を有効にしてから、リンクをもう一度開いてください。',
  },
};

function supportedLanguage(tag) {
  const value = String(tag || '').toLowerCase();
  if (value === 'zh' || value.startsWith('zh-')) return /hant|tw|hk|mo/.test(value) ? 'zh-Hant' : 'zh-Hans';
  if (value === 'ja' || value.startsWith('ja-')) return 'ja';
  if (value === 'en' || value.startsWith('en-')) return 'en';
  return null;
}

export function readingLanguage(acceptLanguage = '') {
  const ranked = String(acceptLanguage).split(',').map((entry, index) => {
    const [tag, ...params] = entry.trim().toLowerCase().split(';');
    const quality = params.map(part => part.trim()).find(part => part.startsWith('q='));
    const q = quality ? Number(quality.slice(2)) : 1;
    return { tag, index, q: Number.isFinite(q) ? q : 0 };
  }).filter(entry => entry.tag && entry.q > 0).sort((left, right) => right.q - left.q || left.index - right.index);
  for (const { tag } of ranked) {
    const language = supportedLanguage(tag);
    if (language) return language;
  }
  return 'en';
}

const styles = `
:root {
  color-scheme: light dark;
  --reading-paper: #fffdf8;
  --reading-ink: #252a28;
  --reading-muted: #66736b;
  --reading-error: #8c413b;
  --reading-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  --reading-serif: Georgia, "Noto Serif SC", "Songti SC", "Source Han Serif SC", "SimSun", serif;
  --reading-select: #e1ecdd;
}
@media (prefers-color-scheme: dark) {
  :root {
    --reading-paper: #181c1a;
    --reading-ink: #e7ece8;
    --reading-muted: #a9b5ad;
    --reading-error: #f1c2ba;
    --reading-select: #33453a;
  }
}
* { box-sizing: border-box; }
html { min-height: 100%; background: var(--reading-paper); }
body {
  margin: 0;
  min-height: 100vh;
  background: var(--reading-paper);
  color: var(--reading-ink);
  font-family: var(--reading-serif);
  font-size: clamp(1.125rem, 2.8vw, 1.3125rem);
  line-height: 1.85;
  -webkit-text-size-adjust: 100%;
  text-rendering: optimizeLegibility;
}
main {
  max-width: 38em;
  margin: 0 auto;
  padding: clamp(2.5rem, 9vh, 6rem) clamp(1.25rem, 6vw, 2.25rem) 4rem;
}
.brand {
  margin: 0 0 2rem;
  color: var(--reading-muted);
  font: 600 0.75rem/1 var(--reading-sans);
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
article {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-variant-numeric: lining-nums;
  font-kerning: normal;
}
::selection { background: var(--reading-select); }
[hidden] { display: none !important; }
.state {
  max-width: 30rem;
  font-family: var(--reading-sans);
}
.state h1 {
  margin: 0 0 0.65rem;
  font-size: 1.25rem;
  line-height: 1.4;
  font-weight: 650;
  letter-spacing: 0;
}
.state p {
  margin: 0;
  color: var(--reading-muted);
  font-size: 0.9375rem;
  line-height: 1.75;
}
.state[data-tone="error"] h1 { color: var(--reading-error); }
@media (max-width: 480px) {
  main { padding-top: 2.25rem; }
  .brand { margin-bottom: 1.5rem; }
}
@media print {
  html, body { background: #fff; color: #000; }
  body { font-size: 12pt; }
  main { max-width: none; padding: 0; }
  .brand { display: none; }
}
`;

export function sendReadingPage(response, ciphertext = null, acceptLanguage = '') {
  const available = typeof ciphertext === 'string' && ciphertext.length > 0;
  const language = readingLanguage(acceptLanguage);
  const t = copy[language] ?? copy.en;
  const nonce = randomBytes(18).toString('base64');
  const policy = [
    "default-src 'none'",
    `style-src 'nonce-${nonce}'`,
    ...(available ? [`script-src 'nonce-${nonce}'`] : []),
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
  ].join('; ');
  response.writeHead(available ? 200 : 404, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Content-Security-Policy': policy,
  });
  const content = available ? `
    <article data-reading hidden></article>
    <section class="state" data-state hidden role="status" aria-live="polite">
      <h1 data-state-title></h1>
      <p data-state-detail></p>
    </section>
    <noscript>
      <section class="state" role="alert">
        <h1>${t.noscriptTitle}</h1>
        <p>${t.noscriptBody}</p>
      </section>
    </noscript>` : `
    <section class="state" data-state data-tone="error" role="alert">
      <h1>${t.unavailableTitle}</h1>
      <p>${t.unavailableBody}</p>
    </section>`;
  const script = available ? String.raw`
<script nonce="${nonce}">
const messages = ${JSON.stringify(copy)};
const reading = document.querySelector('[data-reading]');
const state = document.querySelector('[data-state]');
const stateTitle = state.querySelector('[data-state-title]');
const stateDetail = state.querySelector('[data-state-detail]');
function uiLanguage() {
  const candidates = Array.isArray(navigator.languages) && navigator.languages.length ? navigator.languages : [navigator.language || 'en'];
  for (const raw of candidates) {
    const tag = String(raw || '').toLowerCase();
    if (tag === 'zh' || tag.startsWith('zh-')) return /hant|tw|hk|mo/.test(tag) ? 'zh-Hant' : 'zh-Hans';
    if (tag === 'ja' || tag.startsWith('ja-')) return 'ja';
    if (tag === 'en' || tag.startsWith('en-')) return 'en';
  }
  return 'en';
}
function strings() {
  return messages[uiLanguage()] || messages.en;
}
function showProblem(kind) {
  const t = strings();
  const copy = {
    incomplete: [t.incompleteTitle, t.incompleteBody],
    browser: [t.browserTitle, t.browserBody],
    invalid: [t.invalidTitle, t.invalidBody],
  }[kind];
  stateTitle.textContent = copy[0];
  stateDetail.textContent = copy[1];
  state.dataset.tone = 'error';
  state.setAttribute('role', 'alert');
  state.hidden = false;
  document.documentElement.lang = uiLanguage();
  document.title = t.linkTitle;
}
function decodeBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
function textLanguage(text) {
  const sample = text.slice(0, 4000).replace(/https?:\/\/\S+/gu, '');
  if (/[\u3040-\u30ff]/u.test(sample)) return 'ja';
  const han = (sample.match(/[\u3400-\u9fff\uf900-\ufaff]/gu) || []).length;
  const latin = (sample.match(/[A-Za-z]/g) || []).length;
  return han >= 3 && han > latin ? 'zh' : 'en';
}
let serial = 0;
async function open() {
  const ticket = ++serial;
  reading.hidden = true;
  state.hidden = true;
  state.removeAttribute('data-tone');
  state.setAttribute('role', 'status');
  document.documentElement.lang = uiLanguage();
  document.title = strings().noteTitle;
  const fragment = location.hash.slice(1);
  if (!fragment) {
    showProblem('incomplete');
    return;
  }
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    showProblem('browser');
    return;
  }
  try {
    const keyBytes = decodeBase64(fragment);
    if (keyBytes.length !== 32) throw new Error('key');
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
    const sealed = decodeBase64(${JSON.stringify(ciphertext)});
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12) }, key, sealed.slice(12));
    if (ticket !== serial) return;
    const text = new TextDecoder().decode(bytes);
    reading.textContent = text;
    reading.hidden = false;
    state.hidden = true;
    document.documentElement.lang = textLanguage(text);
    document.title = strings().noteTitle;
  } catch {
    if (ticket !== serial) return;
    showProblem('invalid');
  }
}
window.addEventListener('hashchange', open);
open();
</script>` : '';
  response.end(`<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex, nofollow">
<title>${available ? t.noteTitle : t.linkTitle}</title>
<style nonce="${nonce}">${styles}</style>
</head>
<body>
<main>
<p class="brand">Tormie</p>${content}
</main>${script}
</body>
</html>`);
}
