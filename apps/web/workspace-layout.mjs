import { motion } from './workspace-motion.mjs';

const STORAGE_KEY = 'tormie:workspace-layout:v1';
const VIEWS = new Set(['records', 'split', 'chat']);

// Layout preferences contain no record, reference, message or draft content.
export function mountWorkspaceLayout({ root = document, breakpoint = 1100, accountID = null, initialView = 'records', entryView = null } = {}) {
  const workspace = root.querySelector('#workspace');
  const records = root.querySelector('.records-pane');
  const conversation = root.querySelector('#conversationPane');
  const separator = root.querySelector('#splitter');
  const widthChoice = root.querySelector('#recordsWidth');
  const viewButtons = [...root.querySelectorAll('[data-workspace-view]')];
  const controller = new AbortController();
  const { signal } = controller;
  const wide = matchMedia(`(min-width: ${breakpoint}px)`);
  const storageKey = accountID ? STORAGE_KEY + ':' + encodeURIComponent(accountID) : STORAGE_KEY;
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(storageKey)); } catch { /* Optional preference storage. */ }
  let preferredView = VIEWS.has(entryView) ? entryView : VIEWS.has(saved?.view) ? saved.view : initialView;
  let ratio = typeof saved?.ratio === 'number' && Number.isFinite(saved.ratio) ? Math.max(.4, Math.min(.76, saved.ratio)) : .61;
  let activeSurface = preferredView === 'chat' ? 'chat' : 'records';
  let lastRecordsFocus, drag;
  const scroll = { records: 0, chat: 0 };
  const recordsScroller = root.querySelector('#recordScroller');
  const chatScroller = root.querySelector('#messageScroller');

  function persist() {
    try { sessionStorage.setItem(storageKey, JSON.stringify({ view: preferredView, ratio })); } catch { /* Layout remains usable with storage blocked. */ }
  }
  function dimensions() {
    const style = getComputedStyle(workspace);
    const available = Math.max(1, workspace.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 24);
    return { available, min: Math.max(.4, 440 / available), max: Math.min(.76, 1 - 360 / available) };
  }
  function updateWidth() {
    if (workspace.dataset.view !== 'split') return;
    const { min, max } = dimensions();
    const current = Math.max(min, Math.min(max, ratio));
    workspace.style.setProperty('--record-width', `${current * 100}fr`);
    workspace.style.setProperty('--chat-width', `${(1 - current) * 100}fr`);
    separator.setAttribute('aria-valuemin', String(Math.ceil(min * 100)));
    separator.setAttribute('aria-valuemax', String(Math.floor(max * 100)));
    separator.setAttribute('aria-valuenow', String(Math.round(current * 100)));
    separator.setAttribute('aria-valuetext', `${Math.round(current * 100)}% records, ${Math.round((1 - current) * 100)}% conversation`);
    widthChoice.value = [50, 61, 70].includes(Math.round(current * 100)) ? String(Math.round(current * 100)) : 'custom';
  }
  function revealComposerInput(next) {
    const composer = next?.closest('.composer-draft-area, .capture, .chat-input-wrap');
    if (composer) {
      const bounds = composer.getBoundingClientRect(), input = next.getBoundingClientRect();
      if (input.top < bounds.top || input.bottom > bounds.bottom) composer.scrollTop += input.top - bounds.top - 8;
    }
  }
  function focusSurface(surface, target) {
    const node = target || (surface === 'chat' ? root.querySelector('#chatInput') : lastRecordsFocus);
    const fallback = surface === 'chat' ? root.querySelector('#chatInput') : root.querySelector('#recordScroller');
    const next = node?.isConnected && node.getClientRects().length ? node : fallback;
    next?.focus({ preventScroll: true });
    // Reveal the input without moving independent record/message reading positions.
    revealComposerInput(next);
  }
  function apply({ focus = false, target, animate = false } = {}) {
    if (!workspace.isConnected) return;
    const before = animate ? motion.captureLayout([records, conversation]) : null;
    if (!animate) { motion.cancel(records); motion.cancel(conversation); }
    const priorView = workspace.dataset.view;
    const focused = document.activeElement;
    if (!records.hidden) scroll.records = recordsScroller.scrollTop;
    if (!conversation.hidden) scroll.chat = chatScroller.scrollTop;
    const view = wide.matches ? preferredView : preferredView === 'split' ? activeSurface : preferredView;
    workspace.dataset.view = view;
    records.hidden = view === 'chat';
    conversation.hidden = view === 'records';
    separator.hidden = view !== 'split';
    root.querySelector('.pane-width-control').hidden = view !== 'split';
    document.body.classList.toggle('conversation-open', view !== 'records');
    viewButtons.forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.workspaceView === view));
      if (button.dataset.workspaceView === 'split') {
        button.disabled = !wide.matches;
        button.title = wide.matches ? 'Read records beside the conversation' : 'Side by side is available in a wider window';
      }
    });
    root.querySelector('#conversationButton').setAttribute('aria-expanded', String(view !== 'records'));
    if (!records.hidden) recordsScroller.scrollTop = scroll.records;
    if (!conversation.hidden) chatScroller.scrollTop = scroll.chat;
    updateWidth();
    const hiddenFocus = root.contains(focused) && (!focused.getClientRects().length || focused.disabled);
    if (focus || hiddenFocus) focusSurface(view === 'chat' ? 'chat' : view === 'split' ? activeSurface : 'records', target);
    else revealComposerInput(focused);
    if (before && priorView !== view) motion.animateLayout(before, { direction: view === 'records' ? -1 : 1 });
  }
  function setView(view, { focus = true, target } = {}) {
    if (!VIEWS.has(view)) return;
    preferredView = view;
    if (view !== 'split') activeSurface = view;
    persist();
    apply({ focus, target, animate: true });
  }
  function openConversation(open = workspace.dataset.view === 'records') {
    if (open) { activeSurface = 'chat'; setView('split'); }
    else setView('records');
  }
  function setRatio(next) {
    const { min, max } = dimensions();
    ratio = Math.max(min, Math.min(max, next));
    persist();
    updateWidth();
  }
  viewButtons.forEach(button => button.addEventListener('click', () => setView(button.dataset.workspaceView), { signal }));
  root.querySelector('#closeConversation').addEventListener('click', () => openConversation(false), { signal });
  root.addEventListener('focusin', event => {
    if (records.contains(event.target)) { activeSurface = 'records'; lastRecordsFocus = event.target; }
    if (conversation.contains(event.target)) activeSurface = 'chat';
  }, { signal });
  root.addEventListener('pointerdown', event => {
    if (records.contains(event.target)) activeSurface = 'records';
    if (conversation.contains(event.target)) activeSurface = 'chat';
  }, { signal });
  document.addEventListener('tormie:browse-records', () => setView('records', { target: root.querySelector('#queryInput') }), { signal });
  widthChoice.addEventListener('change', () => setRatio(Number(widthChoice.value) / 100), { signal });
  separator.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const { min, max } = dimensions();
    const current = Math.max(min, Math.min(max, ratio));
    setRatio(event.key === 'Home' ? min : event.key === 'End' ? max : current + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? .05 : .02));
  }, { signal });
  separator.addEventListener('pointerdown', event => {
    if (event.button !== 0 || workspace.dataset.view !== 'split') return;
    event.preventDefault();
    motion.cancel(records); motion.cancel(conversation);
    separator.focus({ preventScroll: true });
    drag = { x: event.clientX, width: records.getBoundingClientRect().width, pointer: event.pointerId };
    separator.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing-workspace');
  }, { signal });
  separator.addEventListener('pointermove', event => {
    if (drag?.pointer === event.pointerId) setRatio((drag.width + event.clientX - drag.x) / dimensions().available);
  }, { signal });
  function endDrag() { drag = null; document.body.classList.remove('resizing-workspace'); }
  separator.addEventListener('pointerup', endDrag, { signal });
  separator.addEventListener('lostpointercapture', endDrag, { signal });
  separator.addEventListener('pointercancel', endDrag, { signal });
  // WebKit can deliver resize before its media query change; use both signals.
  wide.addEventListener('change', () => apply(), { signal });
  window.addEventListener('resize', () => apply(), { signal });
  apply();
  if (accountID) persist();
  return { setView, openConversation, dispose() { controller.abort(); endDrag(); } };
}
