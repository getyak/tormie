import { escapeHTML as esc } from './api.mjs';

// The service owns frozen arguments. Decisions contain only a boolean and reuse
// the first choice/key after an ambiguous network outcome.
export function createChatTools({ root, request, isCurrent, onRun, onChange }) {
  const runs = new Map(), keys = new Map(), busy = new Set(), errors = new Map(), decisions = new Map();
  let disposed = false;
  const labels = { pending: 'Permission needed', awaiting_approval: 'Permission needed', dispatching: 'Running on connected service…', approved: 'Allowed · waiting for service', running: 'Running on connected service…', complete: 'External result', cancelled: 'Cancelled · no further tool will run', denied: 'Declined · no tool was run', failed: 'Tool failed', uncertain: 'Outcome unconfirmed · check the external service before trying again' };
  async function decide(id, approved) {
    if (disposed || busy.has(id) || !isCurrent()) return;
    if (decisions.has(id) && decisions.get(id) !== approved) return;
    const run = [...runs.values()].find(run => run.tool_requests?.some(item => `${run.id}:${item.id}` === id));
    const item = run?.tool_requests?.find(item => `${run.id}:${item.id}` === id);
    if (!item || !['pending', 'awaiting_approval'].includes(item.status)) return;
    decisions.set(id, approved);
    if (!keys.has(id)) keys.set(id, crypto.randomUUID());
    busy.add(id); errors.delete(id); render();
    try {
      const result = await request('/runs/' + encodeURIComponent(run.id) + '/tools/' + encodeURIComponent(item.id) + '/decision', { method: 'POST', body: { approved }, idempotencyKey: keys.get(id) });
      if (!disposed && isCurrent()) { runs.set(run.id, result.run); onRun(result.run); }
    } catch (error) {
      if (!disposed && isCurrent()) errors.set(id, error.message + ' Refresh to check the current decision. Retrying reuses this decision.');
    } finally { busy.delete(id); render(); }
  }
  function render(authoritative = false) {
    if (disposed || !isCurrent()) return;
    if (onChange) { onChange([...runs.values()], { busy, errors, decisions }, authoritative); return; }
    // Compatibility path for clients that have not mounted the React conversation.
    const ids = new Set();
    for (const run of runs.values()) for (const item of run.tool_requests || []) {
      const id = `${run.id}:${item.id}`; ids.add(id);
      let card = [...root.children].find(node => node.dataset.chatTool === id);
      if (!card) { card = document.createElement('article'); card.className = 'chat-tool-event'; card.dataset.chatTool = id; root.append(card); }
      const markup = `<p class="chat-tool-eyebrow">Connected service · ${esc(item.service)}</p><h3>${esc(item.tool)}</h3><p class="chat-tool-state" role="status">${esc(labels[item.status] || 'Status unavailable')}</p><details class="chat-tool-arguments" ${['pending', 'awaiting_approval'].includes(item.status) ? 'open' : ''}><summary>Arguments</summary><pre>${esc(JSON.stringify(item.arguments, null, 2))}</pre></details>${['pending', 'awaiting_approval'].includes(item.status) ? `<div class="chat-tool-actions"><button type="button" class="solid-button" data-decision="allow" ${busy.has(id) || decisions.get(id) === false ? 'disabled' : ''}>Allow once</button><button type="button" class="quiet-button" data-decision="decline" ${busy.has(id) || decisions.get(id) === true ? 'disabled' : ''}>Decline</button></div>` : ''}${item.result !== undefined ? `<details open class="chat-tool-result"><summary>Result from ${esc(item.service)}</summary><pre>${esc(JSON.stringify(item.result, null, 2))}</pre></details>` : ''}${item.error ? `<p class="inline-error">${esc(typeof item.error === 'string' ? item.error : item.error.message || 'The service could not confirm this tool result.')}</p>` : ''}${errors.has(id) ? `<p class="inline-error" role="alert">${esc(errors.get(id))}</p>` : ''}`;
      if (card._markup === markup) continue;
      const opened = card.querySelector('.chat-tool-arguments')?.open;
      card.innerHTML = markup; card._markup = markup;
      if (opened !== undefined) card.querySelector('.chat-tool-arguments').open = opened;
      card.querySelectorAll('[data-decision]').forEach(button => button.onclick = () => decide(id, button.dataset.decision === 'allow'));
    }
    for (const card of [...root.children]) if (!ids.has(card.dataset.chatTool)) card.remove();
  }
  return {
    decide,
    update(run) { if (run?.id) { runs.set(run.id, run); render(); } },
    replace(values) { runs.clear(); for (const run of values || []) if (run.id) runs.set(run.id, run); render(true); },
    dispose() { disposed = true; runs.clear(); keys.clear(); errors.clear(); decisions.clear(); root.replaceChildren(); }
  };
}
