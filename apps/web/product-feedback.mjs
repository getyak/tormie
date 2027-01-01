import { escapeHTML as esc } from './api.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);

// Unsent feedback stays in this tab, separated by account. No record, chat,
// telemetry, model call or background submission is attached to it.
const drafts = new Map();
const privateText = value => /[\r\n\t\x00-\x1f<>@`]|https?:|www\.|(?:tm[ks]_|lin_api_|sk-|Bearer\s)|(?:\+?\d[\d ().-]{7,}\d)/i.test(value);
const slugPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

// People type a topic, not an internal slug. ASCII phrases keep readable,
// stable slugs; other scripts share a deterministic group id for the same phrase.
export function feedbackSubject(value, kind = 'broken-behavior') {
  const phrase = String(value ?? '').trim();
  if (phrase && /^[\x00-\x7f]+$/.test(phrase)) {
    const ascii = phrase.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const candidate = /^[0-9]/.test(ascii) ? 'topic-' + ascii : ascii;
    const prefix = kind === 'positive-feedback' ? 'praise-' : candidate.startsWith('praise-') ? 'topic-' : '';
    const bounded = (prefix + candidate).slice(0, 64).replace(/-+$/g, '');
    if (slugPattern.test(bounded)) return bounded;
  }
  let hash = 0x811c9dc5;
  for (const character of phrase) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (kind === 'positive-feedback' ? 'praise-' : 'topic-') + hash.toString(16).padStart(8, '0');
}

export function openProductFeedback({ owner, dialog, request, root = document }) {
  let draft = drafts.get(owner);
  if (!draft || draft.sent) { draft = { kind: 'broken-behavior', subject: '', summary: '', key: crypto.randomUUID(), pending: false, sent: false, error: '' }; drafts.set(owner, draft); }
  dialog(say('feedback.title'), `<form id="productFeedback"><p class="dialog-note">${say('feedback.note')}</p><label for="feedbackKind">${say('feedback.kind')}</label><select id="feedbackKind"><option value="broken-behavior">${say('feedback.kindBroken')}</option><option value="missing-capability">${say('feedback.kindIdea')}</option><option value="missing-integration">${say('feedback.kindIntegration')}</option><option value="positive-feedback">${say('feedback.kindPositive')}</option></select><label for="feedbackSubject">${say('feedback.topic')}</label><input id="feedbackSubject" maxlength="80" autocomplete="off" required><label for="feedbackSummary">${say('feedback.summary')}</label><textarea id="feedbackSummary" maxlength="240" rows="3" required>${esc(draft.summary)}</textarea><p id="feedbackError" class="inline-error" role="alert" hidden></p><p id="feedbackStatus" role="status"></p><div class="dialog-actions"><button id="sendProductFeedback" class="solid-button" type="submit">${say('feedback.title')}</button></div></form>`);
  const form = root.querySelector('#productFeedback');
  const kind = form.querySelector('#feedbackKind'), subject = form.querySelector('#feedbackSubject'), summary = form.querySelector('#feedbackSummary');
  kind.value = draft.kind; subject.value = draft.subject;
  const current = () => form.isConnected;
  const paint = () => {
    if (!current()) return;
    for (const control of [kind, subject, summary, form.querySelector('button')]) control.disabled = draft.pending || draft.sent;
    form.querySelector('#feedbackError').hidden = !draft.error; form.querySelector('#feedbackError').textContent = draft.error;
    form.querySelector('#feedbackStatus').textContent = draft.sent ? say('feedback.sent') : draft.pending ? say('feedback.sending') : '';
  };
  draft.paint = paint;
  const changed = () => { if (draft.pending || draft.sent) return; draft.kind = kind.value; draft.subject = subject.value; draft.summary = summary.value; draft.key = crypto.randomUUID(); draft.error = ''; paint(); };
  for (const control of [kind, subject, summary]) control.addEventListener('input', changed);
  kind.addEventListener('change', changed);
  form.onsubmit = async event => {
    event.preventDefault(); if (draft.pending || draft.sent) return;
    if (!draft.subject.trim() || privateText(draft.subject) || draft.summary.trim() !== draft.summary || draft.summary.length < 5 || privateText(draft.summary)) { draft.error = say('feedback.summaryInvalid'); paint(); return; }
    draft.pending = true; draft.error = ''; paint();
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 90000);
    try {
      const subject = feedbackSubject(draft.subject, draft.kind);
      const result = await request('/feedback', { method: 'POST', body: { action: 'feedback_file', kind: draft.kind, subject, summary: draft.summary, confirmed_summary: draft.summary }, idempotencyKey: draft.key, expectedUserID: owner, signal: controller.signal });
      if (result.filed !== true) throw new Error(say('feedback.unconfirmed'));
      draft.sent = true;
    } catch (error) { draft.error = error.name === 'AbortError' ? say('feedback.unconfirmedRetry') : error.message; }
    finally { clearTimeout(timeout); draft.pending = false; draft.paint(); }
  };
  paint(); subject.focus();
}

// Shared Web/Mac account settings no longer live inside the legacy workspace
// dialog. Use one native modal, preserve the draft by owner, and return focus.
export function openProductFeedbackDialog({ owner, request, trigger: opener = null }) {
  for (const open of document.querySelectorAll('dialog.product-feedback-dialog')) { open.close(); open.remove(); }
  // Legacy device settings leave the closed dialog mounted. Retire its
  // form so labels and controls refer only to the active owner's sheet.
  document.querySelector('#accountDialog:not([open]) #productFeedback')?.remove();
  const sheet = document.createElement('dialog');
  sheet.className = 'product-feedback-dialog';
  sheet.setAttribute('aria-labelledby', 'productFeedbackTitle');
  const trigger = opener instanceof HTMLElement ? opener : document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.append(sheet);
  const dialog = (title, html) => {
    const heading = document.createElement('header');
    heading.className = 'product-feedback-heading';
    const titleNode = document.createElement('h2');
    titleNode.id = 'productFeedbackTitle';
    titleNode.textContent = title;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'product-feedback-close';
    close.textContent = activeTranslator()('settings.close');
    close.setAttribute('aria-label', activeTranslator()('settings.close'));
    close.onclick = () => sheet.close();
    heading.append(titleNode, close);
    const body = document.createElement('div');
    body.className = 'product-feedback-body';
    body.innerHTML = html;
    sheet.replaceChildren(heading, body);
    if (!sheet.open) sheet.showModal();
  };
  sheet.addEventListener('close', () => {
    if (!sheet.isConnected) return;
    sheet.remove();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  }, { once: true });
  openProductFeedback({ owner, dialog, request, root: sheet });
  return sheet;
}
