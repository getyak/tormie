import { escapeHTML as esc } from './api.mjs';

const labels = { connecting: 'Connecting', connected: 'Connected', authorization_required: 'Authorization required', unavailable: 'Unavailable', disconnected: 'Disconnected' };
const path = '/agents/tormie/connections';

// Connection credentials have their own short-lived form, never a chat draft,
// browser storage item, telemetry field or model input.
export function createConnections({ request, dialog, getDialogRevision, isCurrent }) {
  let revision = 0, items = [], presets = [], awaitingAuthorization = false, disposed = false;
  const invocations = new Map();
  const body = () => document.querySelector('#dialogBody');
  const valid = () => !disposed && isCurrent() && revision === getDialogRevision() && document.querySelector('#accountDialog')?.open;
  function authorization(value) {
    try { const url = new URL(value, location.origin); return url.origin === location.origin && !url.username && !url.password && !url.hash && url.pathname === '/api/v1/connections/oauth/start' ? value : null; } catch { return null; }
  }
  function feedback(value) { if (valid()) body().querySelector('#connectionsStatus').textContent = value; }
  async function refresh() {
    try { const results = await Promise.allSettled([request(path), request('/agents/tormie/connection-presets')]); if (!valid()) return; if (results[0].status !== 'fulfilled') throw results[0].reason; items = results[0].value.connections || []; if (results[1].status === 'fulfilled') presets = results[1].value.presets || []; renderPresets(); renderList(); feedback(''); if (awaitingAuthorization && !items.some(item => item.status === 'authorization_required')) { awaitingAuthorization = false; body().querySelector('#connectionAuthorization').replaceChildren(); } }
    catch (error) { feedback(error.message || 'Connections did not load. Try refreshing.'); }
  }
  function renderList() {
    if (!valid()) return;
    const list = body().querySelector('#connectionsList');
    list.innerHTML = items.length ? items.map(item => `<article class="service-connection" data-connection="${esc(item.id)}"><div class="service-connection-heading"><h3>${esc(item.name)}</h3><span class="connection-status">${esc(item.enabled === false ? 'Disabled in Chat' : labels[item.status] || 'Unavailable')}</span></div><p class="connection-url">${esc(item.url)}</p>${item.error ? `<p class="inline-error">${esc(typeof item.error === 'string' ? item.error : item.error.message || 'The connection is unavailable.')}</p>` : ''}${item.status === 'connected' ? `<p class="dialog-note">${item.tools.length} ${item.tools.length === 1 ? 'tool' : 'tools'} available. Chat asks before each call unless you explicitly allow a named tool below.</p><details><summary>Advanced tools and permissions</summary>${typeof item.enabled === 'boolean' ? `<form class="connection-policy" data-policy="${esc(item.id)}"><label><input type="checkbox" name="enabled" ${item.enabled ? 'checked' : ''}> Enable ${esc(item.name)} in Chat</label><p class="dialog-note">Selected tools may run in interactive Chat without asking again. This sends the arguments chosen during Chat to the service and may read or change external data. Service descriptions and annotations never grant permission.</p>${item.tools.map((tool, index) => `<label><input type="checkbox" data-auto-tool="${index}" ${(item.auto_approved_tools || []).includes(tool.name) ? 'checked' : ''}> Allow ${esc(tool.name)} without asking</label>`).join('')}<button type="submit" class="quiet-button">Save permissions</button></form>` : ''}<div class="connection-tools">${item.tools.map((tool, index) => `<button type="button" class="quiet-button" data-tool="${index}" data-service="${esc(item.id)}" ${item.enabled === false ? 'disabled' : ''}>Review ${esc(tool.name)}</button>`).join('')}</div></details>` : ''}<div class="dialog-actions">${item.status !== 'disconnected' ? `<button type="button" class="quiet-button" data-reconnect="${esc(item.id)}">${item.status === 'authorization_required' ? 'Authorize' : 'Reconnect'}</button><button type="button" class="quiet-button" data-disconnect="${esc(item.id)}">Disconnect</button>` : ''}</div></article>`).join('') : '<p class="dialog-note">No services connected. Add a service when you have a task for it.</p>';
    list.querySelectorAll('[data-policy]').forEach(form => form.onsubmit = async event => {
      event.preventDefault(); const item = items.find(item => item.id === form.dataset.policy), button = form.querySelector('button');
      if (!item || button.disabled) return;
      const enabled = form.querySelector('[name="enabled"]').checked;
      const auto_approved_tools = [...form.querySelectorAll('[data-auto-tool]:checked')].map(input => item.tools[Number(input.dataset.autoTool)].name);
      button.disabled = true;
      try { await request(path + '/' + encodeURIComponent(item.id) + '/policy', { method: 'PUT', body: { enabled, auto_approved_tools } }); if (valid()) { await refresh(); feedback('Connection permissions saved.'); } }
      catch (error) { feedback(error.message); } finally { if (valid()) button.disabled = false; }
    });
    list.querySelectorAll('[data-reconnect]').forEach(button => button.onclick = async () => {
      button.disabled = true; feedback('Checking the service…');
      try { const result = await request(path + '/' + encodeURIComponent(button.dataset.reconnect) + '/connect', { method: 'POST', body: {} }); if (valid()) { await refresh(); showAuthorization(result.authorization_url); } }
      catch (error) { feedback(error.message); } finally { if (valid()) button.disabled = false; }
    });
    list.querySelectorAll('[data-disconnect]').forEach(button => button.onclick = async () => {
      button.disabled = true;
      try { await request(path + '/' + encodeURIComponent(button.dataset.disconnect), { method: 'DELETE' }); if (valid()) { body().querySelector('#toolReview').replaceChildren(); body().querySelector('#connectionAuthorization').replaceChildren(); awaitingAuthorization = false; await refresh(); } }
      catch (error) { feedback(error.message); } finally { if (valid()) button.disabled = false; }
    });
    list.querySelectorAll('[data-tool]').forEach(button => button.onclick = () => review(items.find(item => item.id === button.dataset.service), Number(button.dataset.tool)));
  }
  function renderPresets() {
    if (!valid()) return;
    const target = body().querySelector('#connectionPresets');
    target.innerHTML = presets.length ? '<h3>Common services</h3><div class="connection-presets">' + presets.map((preset, index) => `<article class="connection-preset"><h3>${esc(preset.name)}</h3><p class="dialog-note">${esc(preset.description || '')}</p>${preset.available ? `<form data-preset="${index}">${preset.auth_type === 'bearer' ? `<label>${esc(preset.name)} access token<input type="password" name="token" required autocomplete="off" spellcheck="false"></label>` : ''}<button type="submit" class="quiet-button">Connect ${esc(preset.name)}</button></form>` : `<p class="dialog-note">${esc(preset.reason || 'This service is not available yet.')}</p>`}</article>`).join('') + '</div>' : '';
    target.querySelectorAll('[data-preset]').forEach(form => form.onsubmit = async event => {
      event.preventDefault(); const preset = presets[Number(form.dataset.preset)], button = form.querySelector('button'), token = form.querySelector('[name="token"]');
      if (button.disabled || !preset?.available) return;
      let payload = { preset_id: preset.id, ...(token ? { auth: { type: 'bearer', token: token.value } } : {}) };
      if (token) token.value = ''; button.disabled = true; feedback('Checking the selected service…');
      try { const response = await request(path, { method: 'POST', body: payload }); if (valid()) { await refresh(); showAuthorization(response.authorization_url); } }
      catch (error) { feedback(error.message); }
      finally { payload = null; if (token) token.value = ''; if (valid()) button.disabled = false; }
    });
  }
  function showAuthorization(value) {
    if (!valid()) return;
    const target = body().querySelector('#connectionAuthorization'), safe = authorization(value);
    target.replaceChildren(); awaitingAuthorization = false;
    if (!value) return;
    if (!safe) { feedback('The authorization link was not accepted. Refresh or reconnect the service.'); return; }
    awaitingAuthorization = true;
    target.innerHTML = `<p>Continue in the service’s authorization page, then return here and refresh.</p><a class="solid-button" target="_blank" rel="noopener noreferrer" href="${esc(safe)}">Continue authorization</a><p class="dialog-note">Canceling leaves the service unconnected. You can authorize again later.</p>`;
  }
  function review(item, index) {
    const tool = item?.tools[index]; if (!tool || !valid()) return;
    const target = body().querySelector('#toolReview');
    target.innerHTML = `<section class="connection-tool-review"><h3>${esc(tool.name)}</h3><p>${esc(tool.description || 'This service did not provide a description.')}</p><p class="dialog-note">Provided by ${esc(item.name)}. Service descriptions are informational; review the actual arguments before running.</p><details><summary>Expected arguments</summary><pre>${esc(JSON.stringify(tool.inputSchema || {}, null, 2))}</pre></details><form id="connectionToolForm"><label for="connectionToolArguments">Arguments (JSON)</label><textarea id="connectionToolArguments" rows="5" spellcheck="false">{}</textarea><label class="connection-approval"><input id="approveConnectionTool" type="checkbox" required> Send these arguments to ${esc(item.name)} and run ${esc(tool.name)} once.</label><button type="submit" class="solid-button">Run reviewed tool</button></form><p id="toolStatus" role="status"></p><pre id="toolResult" class="original-content" hidden></pre></section>`;
    const form = target.querySelector('form');
    form.onsubmit = async event => {
      event.preventDefault(); const status = target.querySelector('#toolStatus'), button = form.querySelector('button'), output = target.querySelector('#toolResult');
      let args;
      try { args = JSON.parse(target.querySelector('textarea').value); if (!args || Array.isArray(args) || typeof args !== 'object') throw new Error(); }
      catch { status.textContent = 'Enter arguments as a JSON object.'; return; }
      if (!target.querySelector('input').checked || button.disabled) return;
      const identity = JSON.stringify([item.id, tool.name, args]);
      if (!invocations.has(identity)) invocations.set(identity, crypto.randomUUID());
      const invocationKey = invocations.get(identity);
      button.disabled = true; status.textContent = 'Running the reviewed tool…'; output.hidden = true;
      try { const response = await request(path + '/' + encodeURIComponent(item.id) + '/call', { method: 'POST', idempotencyKey: invocationKey, body: { name: tool.name, arguments: args, approved: true } }); invocations.delete(identity); if (valid() && form.isConnected) { output.textContent = JSON.stringify(response.result, null, 2); output.hidden = false; status.textContent = 'Tool result · returned by ' + item.name; } }
      catch (error) { if (valid() && form.isConnected) status.textContent = 'The tool outcome is not confirmed. Retrying these arguments reuses the same invocation. ' + error.message; }
      finally { if (valid() && form.isConnected) { button.disabled = false; target.querySelector('input').checked = false; } }
    };
    target.scrollIntoView({ block: 'nearest' });
  }
  function open() {
    if (disposed || !isCurrent()) return;
    awaitingAuthorization = false;
    dialog('Tormie’s connections', `<p class="dialog-note">Connect a remote service to make its tools available to Tormie. Connecting discovers tools only. It does not read your records or run a tool.</p><button type="button" id="refreshConnections" class="quiet-button">Refresh connections</button><p id="connectionsStatus" role="status">Loading connections…</p><div id="connectionAuthorization"></div><div id="connectionPresets"></div><div id="connectionsList"></div><div id="toolReview"></div><details class="connection-add"><summary>Add a remote MCP service</summary><form id="connectionForm"><label for="connectionName">Service name</label><input id="connectionName" required maxlength="120" autocomplete="off"><label for="connectionURL">Remote HTTPS endpoint</label><input id="connectionURL" type="url" required placeholder="https://service.example/mcp" autocomplete="off" spellcheck="false"><label for="connectionAuth">Authorization</label><select id="connectionAuth"><option value="none">No credentials</option><option value="bearer">Access token</option><option value="oauth">Authorize in browser</option></select><div id="connectionTokenField" hidden><label for="connectionToken">Service access token</label><input id="connectionToken" type="password" autocomplete="off" spellcheck="false"></div><p class="dialog-note">Only connect a service you trust. This endpoint receives connection requests and arguments for tools you choose to run. Keep secrets out of Chat.</p><button type="submit" class="solid-button">Connect service</button></form></details>`);
    revision = getDialogRevision();
    body().querySelector('#refreshConnections').onclick = refresh;
    body().querySelector('#connectionAuth').onchange = event => { const bearer = event.target.value === 'bearer'; body().querySelector('#connectionTokenField').hidden = !bearer; const token = body().querySelector('#connectionToken'); token.required = bearer; token.value = ''; };
    const form = body().querySelector('#connectionForm');
    form.onsubmit = async event => {
      event.preventDefault(); const button = form.querySelector('button'), token = form.querySelector('#connectionToken');
      if (button.disabled) return;
      const endpoint = form.querySelector('#connectionURL').value;
      try { const url = new URL(endpoint); if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error(); }
      catch { feedback('Enter a remote HTTPS endpoint without embedded credentials.'); return; }
      const type = form.querySelector('#connectionAuth').value;
      let payload = { name: form.querySelector('#connectionName').value, url: endpoint, auth: { type, ...(type === 'bearer' ? { token: token.value } : {}) } };
      token.value = ''; button.disabled = true; feedback('Checking the service and its available tools…');
      try { const response = await request(path, { method: 'POST', body: payload }); if (valid()) { form.reset(); body().querySelector('#connectionTokenField').hidden = true; token.required = false; await refresh(); showAuthorization(response.authorization_url); } }
      catch (error) { if (valid()) { await refresh(); feedback(error.message || 'The connection was not confirmed.'); } }
      finally { payload = null; token.value = ''; if (valid()) button.disabled = false; }
    };
    refresh();
  }
  const onFocus = () => { if (valid() && awaitingAuthorization) refresh(); };
  window.addEventListener('focus', onFocus);
  return { open, dispose() { disposed = true; invocations.clear(); window.removeEventListener('focus', onFocus); } };
}
