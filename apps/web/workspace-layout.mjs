import {createDiscussionLayout} from './desktop-discussion.mjs';
import { motion } from './workspace-motion.mjs';

const STORAGE_KEY = 'tormie:workspace-layout:v1';
const VIEWS = new Set(['records', 'split', 'chat']);

// Layout preferences contain no record, reference, message or draft content.
export function mountWorkspaceLayout({ root = document, breakpoint = 680, accountID = null, initialView = 'records', entryView = null } = {}) {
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
  let lastRecordsFocus,composing=false;
  workspace.classList.add('workspace');separator.classList.add('discussion-resize');separator.dataset.discussionResize='';
  const discussionScrim=document.createElement('button');discussionScrim.className='discussion-scrim';discussionScrim.dataset.discussionScrim='';discussionScrim.setAttribute('aria-label','Back to notes');discussionScrim.hidden=true;workspace.append(discussionScrim);
  const geometry=createDiscussionLayout({getIdentity:()=>accountID,onClose:()=>openConversation(false),isComposing:()=>composing,onChange:value=>{ratio=Number((1-value.ratio).toFixed(6));widthChoice.value=[50,61,70].includes(Math.round(ratio*100))?String(Math.round(ratio*100)):'custom';persist();}});
  root.addEventListener('compositionstart',()=>composing=true,{signal});root.addEventListener('compositionend',()=>composing=false,{signal});
  const scroll = { records: 0, chat: 0 };
  const recordsScroller = root.querySelector('#recordScroller');
  const chatScroller = root.querySelector('#messageScroller');

  function persist() {
    try { sessionStorage.setItem(storageKey, JSON.stringify({ view: preferredView, ratio })); } catch { /* Layout remains usable with storage blocked. */ }
  }
  function revealComposerInput(next) {
    const composer = next?.closest('.capture-dock')||next?.closest('.composer-draft-area, .capture, .chat-input-wrap');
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
    conversation.classList.toggle('inspector',view==='split');geometry.attach(workspace);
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
    if(!Number.isFinite(next))return;
    ratio = Math.max(.05,Math.min(.95,next));
    persist();
    geometry.setRatio(1-ratio);
  }
  viewButtons.forEach(button => button.addEventListener('click', () => setView(button.dataset.workspaceView), { signal }));
  root.querySelector('#conversationButton').addEventListener('click',()=>setView('chat'),{signal});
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
  // WebKit can deliver resize before its media query change; use both signals.
  wide.addEventListener('change', () => apply(), { signal });
  window.addEventListener('resize', () => apply(), { signal });
  apply();
  if (accountID) persist();
  return { setView, openConversation, dispose() { controller.abort();geometry.dispose();discussionScrim.remove();document.body.classList.remove('resizing-workspace'); } };
}
