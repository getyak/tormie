import { escapeDesktop as esc } from './desktop-notes.mjs';
import { identityKey, workspaceIdentity } from './workspace-drafts.mjs';

const columns = [
  ['open', 'Open'], ['working', 'In progress'], ['verify', 'To verify'], ['done', 'Done'],
];
const statusOptions = [...columns, ['archived', 'Archived']];
const stateLabel = value => statusOptions.find(([key]) => key === value)?.[1] || '';
const dateLabel = value => new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function createDesktopPanels({ root, request, getIdentity, onOriginal, onSaved, onPrivacy }) {
  let selected = null, controller, tick, sequence = 0, summary, board, busy = false, reportRetry, createRetry;
  const bound = identityKey(workspaceIdentity(getIdentity()));
  const current = () => controller && !controller.signal.aborted && bound === identityKey(workspaceIdentity(getIdentity()));
  const events = new AbortController();
  root.innerHTML = `<button type="button" class="text-button" data-library-action="back">‹ Library</button>
  <header class="panels-heading">
    <h1 tabindex="-1">Projects</h1><button type="button" class="text-button" data-panel-refresh>Refresh</button>
  </header>
  <p data-panel-empty hidden>Track related notes from Open to Done. Create a project, then add your first item.</p>
  <div class="panels-tools">
    <div class="panels-picker" role="group" aria-label="Choose a project" data-panel-picker></div>
    <details data-panel-create><summary>New project</summary>
      <form data-panel-create-form><label>Project name <input name="title" required maxlength="100"></label>
        <label>Template <select name="kind"><option value="board">Board</option><option value="bugs">Bug tracker</option></select></label>
        <button type="submit" class="solid-button">Create project</button>
      </form>
    </details>
    <details data-panel-auto><summary>Automatic organization for projects <span data-panel-enabled></span></summary>
      <p data-panel-scope></p><button type="button" class="text-button" data-panel-toggle></button>
    </details>
  </div>
  <p data-panel-message role="status"></p>
  <section data-panel-board-section hidden aria-label="Selected project">
    <div class="panel-board-heading"><h2 data-panel-title></h2>
      <button type="button" class="text-button" data-panel-report-toggle aria-expanded="false" aria-controls="space-report">Add item</button>
    </div>
    <form data-panel-report id="space-report" hidden>
      <label>Title <input name="title" required maxlength="100"></label>
      <label>Original note <textarea name="text" required maxlength="8000" rows="4"></textarea></label>
      <button type="submit" class="solid-button">Save item</button>
    </form>
    <div data-panel-board></div>
  </section>`;
  const at = name => root.querySelector('[data-panel-' + name + ']');
  const picker = at('picker'), contents = at('board'), reportForm = at('report'), createForm = at('create-form');
  const message = text => { at('message').textContent = text; };
  const sayError = error => message(error.message || 'Tormie could not refresh projects. Try again.');
  function showReport(open) {
    reportForm.hidden = !open;
    at('report-toggle').setAttribute('aria-expanded', String(open));
    if (open) reportForm.elements.title.focus();
  }
  function replayKey(previous, payload) {
    return previous?.payload === payload ? previous : { payload, key: crypto.randomUUID() };
  }
  function summaryMarkup() {
    const { panels, settings, pending } = summary;
    picker.hidden = panels.length < 2;
    const markup = panels.map(panel => `<button type="button" data-panel-select="${esc(panel.id)}" aria-pressed="${selected === panel.id}">${esc(panel.title)}</button>`).join('');
    const active = picker.contains(document.activeElement) ? document.activeElement.dataset.panelSelect : null;
    if (picker.innerHTML !== markup) {
      picker.innerHTML = markup;
      if (active) picker.querySelector('[data-panel-select="' + CSS.escape(active) + '"]')?.focus({ preventScroll: true });
    }
    at('enabled').textContent = settings.enabled ? (pending ? `On · ${pending} waiting` : 'On') : 'Off';
    at('scope').textContent = settings.supported
      ? `Tormie sends excerpts from newly saved notes and project and item titles to ${settings.provider} to create or update boards. Existing notes and imports are excluded.`
      : 'Automatic organization needs an AI provider. You can still create projects and add items.';
    at('toggle').textContent = settings.enabled ? 'Turn off' : settings.ai_allowed ? 'Turn on for new notes' : 'Review AI processing';
    at('toggle').hidden = !settings.supported;
  }

  function cardMarkup(item) {
    const options = statusOptions.map(([value, label]) => `<option value="${value}"${item.status === value ? ' selected' : ''}>${label}</option>`).join('');
    const sources = item.sources.map((source, index) => `<li><blockquote>${esc(source.quote)}</blockquote>
      ${source.proposed_status ? `<p class="panel-suggestion">Tormie suggested ${esc(stateLabel(source.proposed_status))}.${index === 0 && source.proposed_status !== item.status && (!item.history.length || source.added_at > item.history[0].changed_at)
        ? ` <button type="button" class="text-button" data-panel-apply="${esc(source.proposed_status)}" data-item="${esc(item.id)}">Apply status</button>` : ''}</p>` : ''}
      <button type="button" class="text-button" data-panel-source="${index}" data-item="${esc(item.id)}">Open original · v${source.version}<span class="sr-only"> from ${esc(dateLabel(source.added_at))}</span></button>
    </li>`).join('');
    const history = item.history.map(change => `<li>${esc(stateLabel(change.status))} <time datetime="${esc(change.changed_at)}">${esc(dateLabel(change.changed_at))}</time></li>`).join('');
    return `<article class="panel-item">
      <h4>${esc(item.title)}</h4>
      <label class="panel-status-label">Status <select data-panel-status="${esc(item.id)}" aria-label="Status for ${esc(item.title)}">${options}</select></label>
      <details data-panel-evidence="${esc(item.id)}"><summary>Sources &amp; history</summary>
        <ul class="panel-sources">${sources}</ul>${history ? '<ol class="panel-history">' + history + '</ol>' : ''}
      </details>
    </article>`;
  }

  function displayBoard(next) {
    const changed = JSON.stringify(board) !== JSON.stringify(next);
    board = next;
    at('board-section').hidden = !board;
    if (!board || !changed) return;
    at('title').textContent = board.panel.title;
    at('report-toggle').textContent = board.panel.kind === 'bugs' ? 'Report a bug' : 'Add item';
    const archiveOpen = contents.querySelector('[data-panel-archive]')?.open;
    const archived = board.items.filter(item => item.status === 'archived');
    const open = [...contents.querySelectorAll('details[open]')].map(node => node.dataset.panelEvidence);
    const focused = contents.contains(document.activeElement) ? document.activeElement.dataset.panelStatus : null;
    const description = board.panel.kind === 'bugs' ? 'Saved bug reports will appear here.' : 'Saved items will appear here.';
    contents.innerHTML = board.items.length ? `<div class="panel-columns">${columns.map(([value, label]) => {
      const items = board.items.filter(item => item.status === value);
      return `<section class="panel-column" aria-label="${label}"><h3>${label} <span>${items.length}</span></h3>${items.map(cardMarkup).join('')}</section>`;
    }).join('')}</div>${archived.length ? `<details class="panel-archive" data-panel-archive ${archiveOpen ? 'open' : ''}>
      <summary>Archived · ${archived.length}</summary>${archived.map(cardMarkup).join('')}</details>` : ''}${board.truncated ? '<p>Showing the 100 most recently updated items.</p>' : ''}` : `<p class="panel-empty">${description}</p>`;
    for (const id of open) {
      const detail = contents.querySelector('[data-panel-evidence="' + CSS.escape(id) + '"]');
      if (detail) detail.open = true;
    }
    if (focused) contents.querySelector('[data-panel-status="' + CSS.escape(focused) + '"]')?.focus({ preventScroll: true });
  }

  async function refresh({ quiet = false } = {}) {
    if (!current() || quiet && (busy || contents.contains(document.activeElement) || root.contains(document.activeElement) && document.activeElement.matches('input,textarea,select'))) return;
    const serial = ++sequence, signal = controller.signal;
    try {
      const result = await request('/panels', { signal });
      if (!current() || serial !== sequence) return;
      summary = result;
      if (!summary.panels.some(panel => panel.id === selected)) selected = summary.panels[0]?.id || null;
      summaryMarkup();
      const next = selected ? await request('/panels/' + selected, { signal }) : null;
      if (!current() || serial !== sequence) return;
      displayBoard(next);
      at('empty').hidden = !!selected;
      if (at('message').textContent === 'Loading projects…') message('');
    } catch (error) {
      if (current() && serial === sequence && !quiet) sayError(error);
    }
  }

  async function mutate(work) {
    if (!current() || busy) return;
    const signal = controller.signal;
    sequence++;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    message('');
    try { await work(signal); }
    catch (error) { if (current() && !signal.aborted) sayError(error); }
    finally {
      if (current() && !signal.aborted) {
        await refresh();
        busy = false;
        root.removeAttribute('aria-busy');
      }
    }
  }

  root.addEventListener('click', event => {
    if (!current() || busy) return;
    const button = event.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    if (Object.hasOwn(data, 'panelRefresh')) void refresh();
    if (data.panelSelect && data.panelSelect !== selected) {
      if (reportForm.elements.title.value || reportForm.elements.text.value) {
        message('Save or clear the draft before choosing another project.');
        return;
      }
      selected = data.panelSelect;
      displayBoard(null);
      summaryMarkup();
      showReport(false);
      message('');
      void refresh();
    }
    if (Object.hasOwn(data, 'panelReportToggle')) showReport(reportForm.hidden);
    if (Object.hasOwn(data, 'panelSource')) {
      const source = board?.items.find(item => item.id === data.item)?.sources[Number(data.panelSource)];
      if (source) onOriginal(source);
    }
    if (data.panelApply) {
      const item = board?.items.find(value => value.id === data.item);
      if (item && item.sources[0]?.proposed_status === data.panelApply) changeStatus(item, data.panelApply);
    }
    if (Object.hasOwn(data, 'panelToggle')) {
      const settings = summary?.settings;
      if (!settings) return;
      if (!settings.enabled && !settings.ai_allowed) return onPrivacy();
      void mutate(signal => request('/panels/settings', {
        method: 'PUT', body: { enabled: !settings.enabled, disclosure_version: settings.disclosure_version }, signal,
      }));
    }
  }, { signal: events.signal });

  root.addEventListener('submit', event => {
    event.preventDefault();
    if (!current() || busy) return;
    const form = event.target;
    const body = Object.fromEntries(new FormData(form));
    if (form === createForm) {
      createRetry = replayKey(createRetry, JSON.stringify(body));
      void mutate(async signal => {
        const panel = await request('/panels', { method: 'POST', body, signal, idempotencyKey: createRetry.key });
        if (!current() || signal.aborted) return;
        if (!reportForm.elements.title.value && !reportForm.elements.text.value) selected = panel.id;
        at('create').open = false;
        form.reset();
        createRetry = null;
      });
    }
    if (form === reportForm && selected && board?.panel.id === selected) {
      reportRetry = replayKey(reportRetry, JSON.stringify([selected, body]));
      void mutate(async signal => {
        await request('/panels/' + selected + '/items', { method: 'POST', body, signal, idempotencyKey: reportRetry.key });
        if (!current() || signal.aborted) return;
        reportRetry = null;
        form.reset();
        showReport(false);
        at('report-toggle').focus();
        onSaved?.();
      });
    }
  }, { signal: events.signal });

  root.addEventListener('change', event => {
    const select = event.target;
    const item = board?.items.find(value => value.id === select.dataset.panelStatus);
    if (!current() || !item) return;
    const status = select.value;
    select.value = item.status;
    if (busy || status === item.status) return;
    changeStatus(item, status);
  }, { signal: events.signal });

  function changeStatus(item, status) {
    void mutate(signal => request(`/panels/${board.panel.id}/items/${item.id}`, {
      method: 'PATCH', body: { status, expected_revision: item.revision }, signal, idempotencyKey: crypto.randomUUID(),
    }));
  }

  function close() {
    controller?.abort();
    controller = null;
    clearInterval(tick);
    busy = false;
    root.removeAttribute('aria-busy');
  }
  return {
    open() {
      close();
      controller = new AbortController();
      message(summary ? '' : 'Loading projects…');
      void refresh();
      tick = setInterval(() => { if (!root.hidden && !document.hidden) void refresh({ quiet: true }); }, 5000);
    },
    close,
    dispose() { close(); events.abort(); root.replaceChildren(); },
  };
}
