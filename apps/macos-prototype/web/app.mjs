import { markdown } from './markdown.mjs';
import { icon } from './icons.mjs';

const $ = value => document.querySelector(value);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const active = run => run && ['queued', 'starting', 'running', 'cancel_requested'].includes(run.status);
const label = status => ({ queued: 'Waiting', starting: 'Connecting to Pi', running: 'Working', completed: 'Completed', failed: 'Couldn’t finish', cancelled: 'Stopped', cancel_requested: 'Stopping…', interrupted: 'Needs checking' })[status] || status;
const time = value => new Date(value).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
const date = value => new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' · ' + time(value);
const app = { state: null, page: 'records', selectedRecord: null, selectedThread: null, selectedAgent: null, profileTab: 'overview', capture: '', recipient: 'rules', reply: '', search: '', modal: null, newlyCreated: false, setup: null, busy: false };
const native = new URLSearchParams(location.search).get('native') === '1';
document.documentElement.classList.toggle('native', native);


async function api(path, data, method = data ? 'POST' : 'GET') {
  const response = await fetch('/api/' + path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Tormie-Prototype': '1' }, body: data ? JSON.stringify(data) : undefined });
  const result = await response.json(); if (!response.ok) throw new Error(result.error || 'This action could not finish.'); return result;
}
function toast(text) { $('#toast').textContent = text; $('#toast').classList.add('toast-visible'); clearTimeout(toast.timer); toast.timer = setTimeout(() => $('#toast').classList.remove('toast-visible'), 4500); }
function agent(id) { return app.state.agents.find(item => item.id === id); }
function record() { return app.state.records.find(item => item.id === app.selectedRecord); }
function currentThread() {
  const all = app.state.threads.filter(thread => thread.recordId === app.selectedRecord);
  return all.find(thread => thread.id === app.selectedThread) || [...all].reverse().find(thread => thread.recordVersion === record()?.version) || all.at(-1);
}
function runForThread(id) { return app.state.runs.filter(run => run.threadId === id).at(-1); }
function dot(run, sage = false) { return '<span class="dot ' + (run?.status === 'failed' ? 'failed' : active(run) ? 'running' : sage ? 'sage' : '') + '"></span>'; }
function button(action, text, cls = '', extra = '') { return '<button class="button ' + cls + '" data-action="' + action + '" ' + extra + '>' + text + '</button>'; }
function iconButton(action, name, title, extra = '') { return '<button class="icon-button" data-action="' + action + '" aria-label="' + title + '" title="' + title + '" ' + extra + '>' + icon(name, 18) + '</button>'; }

function sidebar() {
  const selected = app.page === 'setup' || app.page === 'profile' ? 'agents' : app.page;
  return '<aside class="sidebar"><nav class="nav" aria-label="Main navigation">' + ['records', 'agents', 'activity'].map(page => '<button class="' + (selected === page ? 'selected' : '') + '" data-action="nav" data-page="' + page + '">' + icon(page, 22) + '<span>' + page[0].toUpperCase() + page.slice(1) + '</span></button>').join('') + '</nav><div class="agent-group"><p>Your agents</p>' + app.state.agents.map(item => '<button class="agent-nav ' + (app.page === 'profile' && item.id === app.selectedAgent ? 'selected' : '') + '" data-action="profile" data-id="' + item.id + '">' + '<span class="dot ' + (!item.enabled ? 'offline' : '') + '"></span><span class="name">' + esc(item.name) + '</span><span class="local-glyph">' + icon('laptop', 15) + '</span></button>').join('') + '<button class="agent-nav add-agent" data-action="add-agent">' + icon('plus', 15) + '<span>Add an Agent</span></button></div><div class="sidebar-bottom"><button class="host-state" data-action="host">' + icon('laptop', 25) + '<span>My Mac<span class="caption"><span class="dot ' + (app.state.host.connected ? 'sage' : 'offline') + '"></span>' + (app.state.host.checking ? 'Checking Pi…' : app.state.host.connected ? 'Pi connected' : 'Pi unavailable') + '</span></span></button><div class="prototype-label">' + icon('settings', 18) + '<span>Local prototype</span></div></div></aside>';
}

function recordCard(item) {
  const threads = app.state.threads.filter(thread => thread.recordId === item.id && thread.recordVersion === item.version);
  const latest = app.state.runs.filter(run => threads.some(thread => thread.id === run.threadId)).at(-1);
  const author = latest && agent(latest.agentId);
  return '<article class="record ' + (item.id === app.selectedRecord ? 'selected' : '') + '" tabindex="0" data-record="' + item.id + '" aria-label="Record from ' + esc(date(item.createdAt)) + '"><div class="record-top"><span>' + date(item.createdAt) + '</span>' + iconButton('record-menu', 'more', 'Record actions', 'data-id="' + item.id + '"') + '</div><div class="record-body">' + esc(item.text) + '</div>' + (latest ? '<div class="record-footer"><div class="record-receipt">' + dot(latest) + '<span>' + esc(author?.name || 'Pi') + '</span><span class="muted">· ' + label(latest.status) + '</span><span class="end">' + icon('right', 13) + '</span></div>' + (latest.text ? '<p class="record-preview">' + esc(latest.text.replace(/[#*`]/g, '').split('\n').filter(Boolean).slice(0, 2).join(' ')) + '</p>' : '') + '</div>' : '<div class="record-footer"><div class="record-receipt muted">' + icon('circleCheck', 13) + '<span>Original saved</span><span class="end">Ask an Agent ' + icon('right', 13) + '</span></div></div>') + '</article>';
}

function recordsPane() {
  const records = app.state.records.filter(item => item.text.toLowerCase().includes(app.search.toLowerCase()));
  return '<section class="records-pane"><div class="pane-header"><h1>Records</h1><label class="search">' + icon('search', 17) + '<input id="search" aria-label="Search your records" placeholder="Search your records" value="' + esc(app.search) + '"></label></div><div class="capture"><textarea id="capture" aria-label="New record" placeholder="Leave a thought…">' + esc(app.capture) + '</textarea><div class="capture-footer"><span class="capture-note">' + icon('circleCheck', 14) + 'Save on this Mac</span><select id="capture-recipient" aria-label="Agent for new record"><option value="rules" ' + (app.recipient === 'rules' ? 'selected' : '') + '>Use receiving rules</option><option value="none" ' + (app.recipient === 'none' ? 'selected' : '') + '>Save only</option>' + app.state.agents.filter(item => item.enabled).map(item => '<option value="' + item.id + '" ' + (app.recipient === item.id ? 'selected' : '') + '>Ask ' + esc(item.name) + '</option>').join('') + '</select>' + button('save-record', 'Save', 'primary', !app.capture.trim() || app.busy ? 'disabled' : '') + '</div></div><div class="records-list">' + (records.length ? records.map(recordCard).join('') : '<p class="no-records">No records match this search.</p>') + '</div></section>';
}

function activityMarkup(run) {
  return '<details class="activity-disclosure" data-keep="activity-' + run.id + '"><summary>' + icon('right', 14) + '<strong>Activity</strong><span class="muted">· ' + run.activity.length + ' steps</span></summary><div class="activity-list">' + run.activity.map(item => '<div class="activity-item"><span class="dot ' + (item.status === 'failed' ? 'failed' : item.status === 'running' ? 'running' : 'sage') + '"></span><span><strong>' + esc(item.label) + '</strong><br><span class="muted">' + esc(item.detail) + '</span></span></div>').join('') + '</div></details>';
}

function messageMarkup(message, thread) {
  const run = app.state.runs.find(item => item.id === message.runId); const author = agent(thread.agentId);
  if (message.role === 'user') return '<div class="message user"><div class="message-head">You<span class="time">' + time(message.at) + '</span></div><div class="markdown">' + markdown(message.text) + '</div></div>';
  const status = active(run) ? '<div class="run-status"><span class="spinner"></span>' + label(run.status) + '<span class="muted">on My Mac</span>' + iconButton('stop', 'stop', 'Stop this run', 'data-id="' + run.id + '"') + '</div>' : '';
  const paragraphs = (message.text || '').split(/\n\n+/);
  const replyText = !active(run) && message.text.length > 1000 && paragraphs.length > 2 ? markdown(paragraphs.slice(0, 2).join('\n\n')) + '<details class="full-reply" data-keep="reply-' + message.id + '"><summary>Read full reply</summary>' + markdown(paragraphs.slice(2).join('\n\n')) + '</details>' : markdown(message.text);
  return '<div class="message"><div class="message-head">' + dot(run) + '<strong>' + esc(author?.name || 'Pi') + '</strong><span class="time">' + label(run?.status) + ' · ' + time(message.at) + '</span></div>' + status + '<div class="markdown">' + (message.text ? replyText : active(run) ? '<p class="muted small">Pi has this record. Its reply will appear here.</p>' : '') + '</div>' + (run?.error ? '<div class="notice error">' + esc(run.error) + '</div>' : '') + (run?.status === 'cancelled' ? '<p class="notice">Stopped. Any partial reply and verified files are kept below.</p>' : '') + (run?.artifacts || []).map(file => '<button class="artifact" data-action="artifact" data-id="' + file.id + '"><span class="file-icon">' + icon('file', 24) + '</span><div><strong>' + esc(file.name) + '</strong><span>Saved in ' + esc(file.workspaceLabel) + '</span></div><span class="arrow">' + icon('open', 17) + '</span></button>').join('') + (run ? activityMarkup(run) : '') + '</div>';
}

function inspector() {
  const item = record(); if (!item) return '';
  const thread = currentThread(); const recipient = thread && agent(thread.agentId); const latest = thread && runForThread(thread.id);
  const allThreads = app.state.threads.filter(value => value.recordId === item.id);
  const content = thread ? (thread.recordVersion !== item.version ? '<div class="notice">Earlier record · version ' + thread.recordVersion + '. Replies keep their original source.</div>' : '') + thread.messages.map(message => messageMarkup(message, thread)).join('') + '<button class="source-link" data-action="source">Based on this record · <u>version ' + thread.recordVersion + '</u></button>' + (!active(latest) ? '<div class="reply-actions">' + button('ask-again', 'Ask again', 'subtle') + button('invite', icon('invite', 14) + ' Invite another', 'subtle') + '</div>' : '') : '<div class="empty-conversation"><div class="empty-mark">' + icon('agents', 23) + '</div><h3>Give this thought some room</h3><p>Invite an Agent to work with this record. Its reply and anything it makes stay here.</p>' + button(app.state.agents.length ? 'invite' : 'add-agent', app.state.agents.length ? 'Ask an Agent' : 'Connect your Pi', 'primary') + '<p class="small">Your original stays unchanged.</p></div>';
  const threadSelect = allThreads.length > 1 ? '<select id="thread-select" aria-label="Record conversation">' + allThreads.map(value => '<option value="' + value.id + '" ' + (value.id === thread?.id ? 'selected' : '') + '>' + esc(agent(value.agentId)?.name) + (value.agentRevision !== agent(value.agentId)?.revision ? ' · earlier setup' : '') + (value.recordVersion !== item.version ? ' · earlier version ' + value.recordVersion : '') + '</option>').join('') + '</select>' : '';
  return '<aside class="inspector"><div class="inspector-heading"><div class="pane-header"><h2>On this record</h2><span>' + iconButton('source', 'file', 'Inspect original') + iconButton('close-inspector', 'close', 'Close record discussion') + '</span></div><div class="participants">' + (thread ? dot(latest) + '<span>' + esc(recipient?.name) + '</span><span class="location">On My Mac</span>' : '<span class="muted small">A separate space for Agent replies</span>') + '<span style="margin-left:auto">' + iconButton('invite', 'invite', 'Invite an Agent') + '</span></div>' + threadSelect + '</div><div class="conversation" id="conversation">' + content + '</div>' + (thread ? '<div class="reply-wrap"><div class="reply-composer"><div class="reply-target">' + dot() + '<span>Reply to ' + esc(recipient?.name) + '</span></div><textarea id="reply" aria-label="Follow up with ' + esc(recipient?.name) + '" placeholder="Ask a follow-up…" ' + (active(latest) ? 'disabled' : '') + '>' + esc(app.reply) + '</textarea><div class="reply-actions"><span class="reply-hint">' + (active(latest) ? 'You can reply when Pi finishes.' : '⌘ Return to send') + '</span><button class="send" data-action="send-reply" aria-label="Send follow-up" ' + (!app.reply.trim() || active(latest) || app.busy ? 'disabled' : '') + '>' + icon('send', 18) + '</button></div></div></div>' : '') + '</aside>';
}

function agentsPage() {
  return '<section class="full-pane"><div class="pane-header"><div><h1>Agents</h1><p class="agents-intro">Choose who helps with your records.</p></div>' + button('add-agent', icon('plus', 16) + ' Add an Agent', 'primary') + '</div>' + (app.state.agents.length ? '<div class="agents-list">' + app.state.agents.map(item => '<div class="agent-row" data-action="profile" data-id="' + item.id + '" role="button" tabindex="0"><span class="agent-avatar">' + dot() + '</span><div><h3>' + esc(item.name) + '</h3><p class="small muted">Pi · ' + esc(item.workspaceLabel) + ' · ' + (item.routing === 'manual' ? 'Only when invited' : item.routing === 'all' ? 'All new records' : 'Selected tags') + '</p></div><span class="row-state"><span class="dot ' + (item.enabled ? 'sage' : 'offline') + '"></span>' + (item.enabled ? 'Connected on My Mac' : 'Paused') + '</span>' + icon('right', 17) + '</div>').join('') + '</div>' : '<div class="empty-agents"><span class="agent-avatar" style="margin:auto">' + icon('laptop', 27) + '</span><h2>Your Pi, a little closer</h2><p>Connect the Pi on your Mac. Give it a workspace and invite it to your records.</p>' + button('add-agent', 'Connect Pi', 'primary') + '</div>') + '</section>';
}

function setupPage() {
  const draft = app.setup; const editing = !!draft.agentId;
  const chosenModel = app.state.host.models?.find(model => model.provider + '/' + model.id === draft.modelKey);
  const environmentLabel = (chosenModel?.name || 'Pi default model') + ' · ' + draft.tools.map(tool => tool[0].toUpperCase() + tool.slice(1)).join(' & ') + ' · ' + (draft.quietPlanning ? '1 skill' : 'No skills');
  return '<section class="setup"><div class="setup-main"><button class="back" data-action="cancel-setup">' + icon('left', 16) + 'Agents</button><h1>' + (editing ? 'Edit ' + esc(draft.name) : 'Set up Pi') + '</h1><p class="setup-subtitle">Use the Pi already on your Mac.</p><form id="agent-form"><div class="form-row"><label for="agent-name">Name</label><input class="field" id="agent-name" data-setup="name" value="' + esc(draft.name) + '" required maxlength="80"></div><div class="form-row"><span class="row-label">Workspace</span><div><div class="folder-field">' + icon('folder', 19) + '<span id="workspace-label">' + esc(draft.workspaceLabel || 'Tormie / Reading') + '</span><button type="button" data-action="pick-folder" ' + (editing ? 'disabled' : '') + '>Choose…</button></div><p class="helper">' + (editing ? 'Existing conversations keep their original environment.' : 'Files stay in this folder.') + '</p></div></div><div class="form-row"><span class="row-label">Receive records</span><div><div class="segmented"><button type="button" data-action="routing" data-value="manual" class="' + (draft.routing === 'manual' ? 'active' : '') + '">When invited</button><button type="button" data-action="routing" data-value="all" class="' + (draft.routing !== 'manual' ? 'active' : '') + '">Automatically</button></div><p class="helper">' + (draft.routing === 'manual' ? 'You can invite Pi from any record.' : 'Applies to new records after you save this setup.') + '</p>' + (draft.routing !== 'manual' ? '<select id="routing-scope" class="field" style="margin-top:9px"><option value="all" ' + (draft.routing === 'all' ? 'selected' : '') + '>All new records</option><option value="tags" ' + (draft.routing === 'tags' ? 'selected' : '') + '>Only records with these tags</option></select>' + (draft.routing === 'tags' ? '<input class="field" data-setup="tags" aria-label="Receiving tags" style="margin-top:8px" placeholder="#reading #ideas" value="' + esc(draft.tags) + '">' : '') : '') + '</div></div><div class="form-row"><label for="instructions">Instructions</label><div><textarea class="field" id="instructions" data-setup="instructions">' + esc(draft.instructions) + '</textarea><p class="helper">Describe how you want Pi to work, in your own words.</p></div></div><details class="environment" data-keep="setup-environment"><summary><span class="chevron">' + icon('right', 14) + '</span><strong>Environment</strong><span class="summary-end">' + esc(environmentLabel) + '</span></summary><div class="environment-body"><div class="env-row"><label for="model-select">Model</label><select id="model-select" class="field" style="width:65%"><option value="">Use Pi default · ' + esc(app.state.host.modelName || 'Local default') + '</option>' + (app.state.host.models || []).map(model => '<option value="' + esc(model.provider + '/' + model.id) + '" ' + (draft.modelKey === model.provider + '/' + model.id ? 'selected' : '') + '>' + esc(model.name) + ' · ' + esc(model.provider.replace(/^cc-switch-/, '')) + '</option>').join('') + '</select></div><p class="helper">Uses the sign-in already configured in Pi. Pi’s own default stays unchanged.</p><div class="env-row"><span>Tools</span><div class="check-group">' + ['read', 'write', 'edit'].map(tool => '<label><input type="checkbox" name="tool" value="' + tool + '" ' + (draft.tools.includes(tool) ? 'checked' : '') + (editing ? ' disabled' : '') + '>' + tool[0].toUpperCase() + tool.slice(1) + '</label>').join('') + '</div></div><div class="env-row"><label><input type="checkbox" id="quiet-planning" ' + (draft.quietPlanning ? 'checked' : '') + (editing ? ' disabled' : '') + '>Quiet planning skill</label><span class="muted">For this Agent</span></div>' + (!editing ? '<div class="env-row"><span>' + esc(draft.skillName || 'Another Skill') + '</span><button type="button" class="text-button" data-action="pick-skill">' + (draft.skillPath ? 'Change…' : 'Add SKILL.md…') + '</button></div>' : '') + '<p class="helper">This prototype uses selected Pi tools and Skills. Global extensions and service connections stay in Pi.</p></div></details><div class="form-footer"><p class="helper">Changes apply to ' + (editing ? 'new conversations for ' : '') + 'this Agent only.</p>' + button('cancel-setup', 'Cancel', '', 'type="button"') + '<button class="button primary" type="submit" ' + (app.busy || !draft.name.trim() ? 'disabled' : '') + '>' + (editing ? 'Save setup' : 'Create ' + esc(draft.name || 'Pi')) + '</button></div></form></div><aside class="agent-preview"><p class="eyebrow">YOUR AGENT</p><div class="preview-identity">' + dot() + '<div><h2 id="preview-name">' + esc(draft.name || 'Pi') + '</h2><p>On My Mac</p></div></div><div class="preview-lines"><p>' + icon('invite', 20) + (draft.routing === 'manual' ? 'Only when invited' : draft.routing === 'all' ? 'All new records' : 'Selected tags') + '</p><p>' + icon('folder', 20) + esc(draft.workspaceLabel || 'Reading workspace') + '</p><p>' + icon('circleCheck', 20) + 'Ready for a test record</p></div><p class="preview-foot">Your Pi sign-in stays on this Mac.</p></aside></section>';
}

function profilePage() {
  const item = agent(app.selectedAgent); if (!item) return agentsPage();
  const runs = app.state.runs.filter(run => run.agentId === item.id);
  let body;
  if (app.profileTab === 'environment') body = '<div class="profile-grid"><div><div class="detail-row"><label>Execution</label><p>Pi ' + esc(app.state.host.version) + ' · My Mac</p><p class="small muted">Model and sign-in from your existing Pi configuration.</p></div><div class="detail-row"><label>Model</label><p>' + esc(item.model) + '</p></div><div class="detail-row"><label>Workspace</label><p>' + esc(item.workspaceLabel) + '</p><p class="small muted">' + esc(item.workspace) + '</p></div><div class="detail-row"><label>Enabled tools</label><p>' + item.tools.map(esc).join(' · ') + '</p></div><div class="detail-row"><label>Selected Skills</label><p>' + (item.skills.map(esc).join(' · ') || 'No Skills selected') + '</p></div><div class="detail-row"><label>Other services</label><p class="small muted">Global Pi extensions are not loaded in this prototype. Create another contact to try a different workspace or Skill.</p></div></div></div>';
  else if (app.profileTab === 'activity') body = runsTable(runs);
  else body = '<div class="profile-grid"><div>' + (app.newlyCreated ? '<div class="test-banner"><h3>' + esc(item.name) + ' is connected</h3><p>Try the example reading record. Pi will use its real model and tools; the result stays on this Mac.</p>' + button('try-record', 'Try a record', 'primary') + '</div>' : '') + '<div class="detail-row"><label>Instructions</label><p>' + esc(item.instructions || 'Use your environment to help with each invited record.') + '</p></div><div class="detail-row"><label>Receives</label><p>' + (item.routing === 'manual' ? 'Only when invited' : item.routing === 'all' ? 'All new records' : item.tags.map(tag => '#' + esc(tag)).join(' ')) + '</p><p class="small muted">Existing records are only processed when you invite this Agent.</p></div><div class="detail-row"><label>Workspace</label><p>' + esc(item.workspaceLabel) + '</p></div><div class="detail-row"><label>Conversation environment</label><p class="small muted">Each record keeps the setup it started with. Updates apply to new conversations.</p></div></div><aside class="profile-side"><p class="eyebrow">ON THIS MAC</p><div class="run-status"><span class="dot ' + (item.enabled ? 'sage' : 'offline') + '"></span>' + (item.enabled ? 'Connected' : 'Paused') + '</div><p class="small muted">' + esc(item.model) + '</p><p class="small muted" style="margin-top:14px">' + runs.filter(run => run.status === 'completed').length + ' confirmed replies</p></aside></div>';
  return '<section class="full-pane"><button class="back" data-action="nav" data-page="agents">' + icon('left', 15) + 'Agents</button><div class="profile-header"><span class="agent-avatar">' + dot() + '</span><div><h1>' + esc(item.name) + '</h1><p class="small muted" style="margin-top:6px">Pi · On My Mac</p></div><div class="actions">' + button('pause-agent', item.enabled ? 'Pause Agent' : 'Resume Agent', 'subtle') + button('edit-agent', icon('edit', 14) + ' Edit setup') + '</div></div><nav class="tabs" aria-label="Agent details">' + ['overview', 'environment', 'activity'].map(tab => '<button data-action="profile-tab" data-tab="' + tab + '" class="' + (app.profileTab === tab ? 'active' : '') + '">' + tab[0].toUpperCase() + tab.slice(1) + '</button>').join('') + '</nav>' + body + '</section>';
}

function runsTable(runs) {
  return runs.length ? '<table class="run-table"><thead><tr><th>Record</th><th>Agent</th><th>Status</th><th class="hide-small">Started</th></tr></thead><tbody>' + [...runs].reverse().map(run => '<tr data-run="' + run.id + '"><td><div class="run-title">' + esc(app.state.records.find(item => item.id === run.recordId)?.text || 'Record') + '</div></td><td>' + esc(agent(run.agentId)?.name || 'Pi') + '</td><td>' + label(run.status) + '</td><td class="hide-small muted">' + time(run.createdAt) + '</td></tr>').join('') + '</tbody></table>' : '<p class="no-records">No runs yet. Invite an Agent from a record to begin.</p>';
}

function render() {
  if (!app.state) { $('#app').innerHTML = '<div class="loading">Opening your local workspace…</div>'; return; }
  const focused = document.activeElement; const focusId = focused?.id; const range = focused && 'selectionStart' in focused ? [focused.selectionStart, focused.selectionEnd] : null;
  const threadChanged = app.renderedThread !== currentThread()?.id; app.renderedThread = currentThread()?.id; if (threadChanged) app.reply = '';
  const scrolls = [...document.querySelectorAll('.conversation,.records-pane,.full-pane,.setup')].map(el => [el.className, el.scrollTop, el.scrollHeight - el.clientHeight - el.scrollTop < 60]);
  const disclosures = [...document.querySelectorAll('details[open][data-keep]')].map(el => el.dataset.keep);
  if (!app.selectedRecord) app.selectedRecord = app.state.records[0]?.id;
  const content = app.page === 'records' ? recordsPane() + (app.hideInspector ? '' : inspector()) : app.page === 'setup' ? setupPage() : app.page === 'profile' ? profilePage() : app.page === 'activity' ? '<section class="full-pane"><div class="pane-header"><h1>Activity</h1></div>' + runsTable(app.state.runs) + '</section>' : agentsPage();
  $('#app').innerHTML = '<header class="topbar"><div class="traffic" aria-hidden="true"><span></span><span></span><span></span></div><span>' + icon('sidebar', 21) + '</span><div class="brand">' + icon('logo', 23) + 'Tormie</div><span class="topbar-right">Local prototype · ' + (app.state.records.every(item => item.synthetic) ? 'Synthetic records' : 'Saved on this Mac') + '</span></header><main class="shell">' + sidebar() + '<div class="workspace">' + content + '</div></main>';
  for (const key of disclosures) { const el = document.querySelector('details[data-keep="' + key + '"]'); if (el) el.open = true; }
  for (const [cls, top, atBottom] of scrolls) { const el = [...document.querySelectorAll('.conversation,.records-pane,.full-pane,.setup')].find(item => item.className === cls); if (el) el.scrollTop = cls === 'conversation' && threadChanged ? 0 : cls === 'conversation' && atBottom ? el.scrollHeight : top; }
  if (focusId && document.getElementById(focusId)) { const el = document.getElementById(focusId); el.focus({ preventScroll: true }); if (range && el.setSelectionRange) el.setSelectionRange(...range); }
  renderModal();
  if (focusId && document.getElementById(focusId)) { const el = document.getElementById(focusId); el.focus({ preventScroll: true }); if (range && el.setSelectionRange) el.setSelectionRange(...range); }
}

function renderModal() {
  const value = app.modal; if (!value) { $('#overlay').innerHTML = ''; return; }
  let title; let body; let footer = ''; let cls = '';
  if (value.type === 'discover') {
    title = 'Add an Agent'; body = '<p class="muted">Connect an Agent already on this Mac.</p><div class="segmented"><button class="active" aria-pressed="true">On this Mac</button></div><div class="discover-card"><span class="agent-avatar">' + dot() + '</span><div><h3>Pi ' + esc(app.state.host.version || '') + '</h3><p>' + (app.state.host.checking ? 'Checking connection…' : app.state.host.connected ? 'Detected · Connection checked' : 'Not connected') + '</p></div><span class="radio"></span></div><p class="helper" style="margin-top:17px">' + (app.state.host.error ? esc(app.state.host.error) : 'Your local sign-in stays on this Mac. Other runtimes can be added in a later version.') + '</p>';
    footer = button('discover-again', icon('refresh', 14) + ' Check again', 'subtle', app.state.host.checking ? 'disabled' : '') + button('continue-pi', 'Continue with Pi', 'primary', app.state.host.connected ? '' : 'disabled');
  } else if (value.type === 'invite') {
    title = 'Ask an Agent'; body = '<p class="muted">Share this record with one Agent. Your original stays unchanged.</p><div style="margin-top:20px">' + app.state.agents.filter(item => item.enabled).map(item => '<button class="agent-row" style="width:100%;text-align:left" data-action="invite-agent" data-id="' + item.id + '"><span class="agent-avatar">' + dot() + '</span><div><h3>' + esc(item.name) + '</h3><p class="small muted">Pi · ' + esc(item.workspaceLabel) + '</p></div><span style="margin-left:auto">' + icon('right', 17) + '</span></button>').join('') + '</div>';
    footer = button('add-agent', icon('plus', 14) + ' Create another Agent', 'subtle');
  } else if (value.type === 'source') {
    title = 'Original record'; const item = record(); const thread = currentThread();
    body = '<p class="small muted">' + date(item.createdAt) + ' · version ' + (thread?.recordVersion || item.version) + (item.synthetic ? ' · Synthetic example' : '') + '</p><div class="source-original">' + esc(thread?.originalText || item.text) + '</div><p class="helper" style="margin-top:25px">Agent replies and files are kept separately from this original.</p>';
    footer = button('copy-source', icon('copy', 14) + ' Copy original') + button('edit-record', 'Edit record');
  } else if (value.type === 'edit-record') {
    title = 'Edit record'; body = '<p class="muted">Save a new version. Earlier replies keep their original source.</p><textarea class="field" id="edit-record" style="margin-top:20px;min-height:170px">' + esc(value.editText ?? record().text) + '</textarea>'; footer = button('save-edit', 'Save new version', 'primary');
  } else if (value.type === 'artifact') {
    title = value.name || 'Opening file…'; cls = 'result-modal'; body = value.loading ? '<p class="muted">Reading the verified result…</p>' : '<p class="small muted">Verified local file · immutable preview</p><div class="markdown">' + markdown(value.text) + '</div>';
    footer = value.loading ? '' : button('copy-artifact', icon('copy', 14) + ' Copy text') + button('reveal-artifact', icon('folder', 14) + ' Reveal on My Mac', 'primary');
  } else if (value.type === 'path') {
    title = value.kind === 'folder' ? 'Choose a workspace' : 'Add a Skill'; body = '<p class="muted">' + (native ? 'Choose a path on this Mac.' : 'For browser testing, enter an absolute path on this Mac.') + '</p><input id="local-path" class="field" style="margin-top:20px" value="' + esc(value.pathText || '') + '" placeholder="' + (value.kind === 'folder' ? '/Users/you/Documents/Reading' : '/path/to/SKILL.md') + '">'; footer = button('use-path', 'Use this ' + (value.kind === 'folder' ? 'folder' : 'Skill'), 'primary');
  } else if (value.type === 'host') {
    title = 'Pi on My Mac'; body = '<div class="detail-row"><label>Connection</label><p>' + (app.state.host.connected ? 'RPC connection checked' : 'Not connected') + '</p></div><div class="detail-row"><label>Pi version</label><p>' + esc(app.state.host.version || 'Not found') + '</p></div><div class="detail-row"><label>Selected model</label><p>' + esc(app.state.host.modelName || 'Unavailable') + '</p></div><p class="helper">Connection checked means Pi responds. A confirmed reply requires a successful model run. This local prototype does not connect to your Tormie account or phone.</p>';
    footer = button('discover-again', 'Check connection', 'primary', app.state.host.checking ? 'disabled' : '');
  }
  $('#overlay').innerHTML = '<div class="modal-backdrop"><section class="modal ' + cls + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><div class="modal-head"><h2>' + esc(title) + '</h2>' + iconButton('close-modal', 'close', 'Close dialog') + '</div>' + body + '<div class="modal-footer">' + footer + '</div></section></div>';
}

function startSetup(existing) {
  const lastWorkingModel = [...app.state.runs].reverse().find(run => run.status === 'completed' && run.model)?.model;
  app.setup = existing ? { agentId: existing.id, name: existing.name, workspace: existing.workspace, workspaceLabel: existing.workspaceLabel, routing: existing.routing, tags: existing.tags.join(' '), instructions: existing.instructions, tools: existing.tools, modelKey: existing.provider + '/' + existing.model, quietPlanning: existing.skills.includes('Quiet planning') } : { name: 'Pi', workspace: '', workspaceLabel: '', routing: 'manual', tags: '', instructions: 'Help me turn thoughts into useful next steps. Use your tools when they help.', tools: ['read', 'write'], quietPlanning: true };
  if (!existing && lastWorkingModel) app.setup.modelKey = lastWorkingModel.provider + '/' + lastWorkingModel.id;
  app.page = 'setup'; app.modal = null; render();
}
async function inviteAgent(id, again = false) {
  if (app.busy) return; app.busy = true;
  try { const result = await api('records/' + app.selectedRecord + (again ? '/again' : '/invite'), { agentId: id, receipt: crypto.randomUUID() }); app.state = result.state; app.selectedThread = result.threadId; app.modal = null; app.hideInspector = false; app.page = 'records'; app.newlyCreated = false; app.reply = ''; }
  finally { app.busy = false; render(); }
}
const nativeRequests = new Map();
function nativeRequest(kind, extra = {}) {
  if (!window.webkit?.messageHandlers?.tormie) return Promise.resolve(null);
  const id = crypto.randomUUID(); return new Promise(resolve => { nativeRequests.set(id, resolve); window.webkit.messageHandlers.tormie.postMessage({ id, kind, ...extra }); });
}
window.addEventListener('tormie-native-result', event => { nativeRequests.get(event.detail.id)?.(event.detail); nativeRequests.delete(event.detail.id); });
async function choosePath(kind) {
  const result = await nativeRequest(kind === 'folder' ? 'chooseFolder' : 'chooseSkill');
  if (!native) { app.modal = { type: 'path', kind }; renderModal(); return; }
  if (result?.path) setPath(kind, result.path);
}
function setPath(kind, path) {
  if (kind === 'folder') { app.setup.workspace = path; app.setup.workspaceLabel = path.split('/').filter(Boolean).at(-1); }
  else { app.setup.skillPath = path; app.setup.skillName = path.split('/').slice(-2, -1)[0] || 'Custom skill'; }
  app.modal = null; render();
}

document.addEventListener('input', event => {
  const input = event.target;
  if (input.id === 'edit-record') app.modal.editText = input.value;
  if (input.id === 'local-path') app.modal.pathText = input.value;
  if (input.id === 'capture') { app.capture = input.value; document.querySelector('[data-action="save-record"]').disabled = !app.capture.trim(); }
  if (input.id === 'reply') { app.reply = input.value; document.querySelector('[data-action="send-reply"]').disabled = !app.reply.trim(); }
  if (input.id === 'search') { app.search = input.value; render(); }
  if (input.dataset.setup) { app.setup[input.dataset.setup] = input.value; if (input.dataset.setup === 'name') { $('#preview-name').textContent = input.value || 'Pi'; $('#agent-form [type=submit]').textContent = app.setup.agentId ? 'Save setup' : 'Create ' + (input.value || 'Pi'); $('#agent-form [type=submit]').disabled = !input.value.trim(); } }
});
document.addEventListener('change', event => {
  const input = event.target;
  if (input.id === 'capture-recipient') app.recipient = input.value;
  if (input.id === 'routing-scope') { app.setup.routing = input.value; render(); }
  if (input.id === 'model-select') app.setup.modelKey = input.value;
  if (input.id === 'quiet-planning') app.setup.quietPlanning = input.checked;
  if (input.name === 'tool') app.setup.tools = [...document.querySelectorAll('input[name=tool]:checked')].map(el => el.value);
  if (input.id === 'thread-select') { app.selectedThread = input.value; app.reply = ''; render(); }
});

document.addEventListener('submit', async event => {
  if (event.target.id !== 'agent-form') return; event.preventDefault(); if (app.busy) return; app.busy = true; render();
  try {
    const draft = app.setup;
    if (draft.agentId) { app.state = await api('agents/' + draft.agentId, { name: draft.name, instructions: draft.instructions, routing: draft.routing, tags: draft.tags, modelKey: draft.modelKey }, 'PATCH'); app.selectedAgent = draft.agentId; app.newlyCreated = false; }
    else { const result = await api('agents', draft); app.state = result.state; app.selectedAgent = result.agentId; app.newlyCreated = true; }
    app.page = 'profile'; app.profileTab = 'overview'; toast(draft.agentId ? 'Setup saved for new conversations.' : draft.name + ' is connected. Try a record.');
  } catch (failure) { toast(failure.message); }
  finally { app.busy = false; render(); }
});

document.addEventListener('click', async event => {
  const control = event.target.closest('[data-action]');
  if (!control) {
    const card = event.target.closest('[data-record]'); const row = event.target.closest('[data-run]');
    if (card && !window.getSelection()?.toString()) { app.selectedRecord = card.dataset.record; app.selectedThread = null; app.hideInspector = false; app.reply = ''; render(); }
    if (row) { const run = app.state.runs.find(item => item.id === row.dataset.run); app.selectedRecord = run.recordId; app.selectedThread = run.threadId; app.page = 'records'; app.hideInspector = false; render(); }
    return;
  }
  const action = control.dataset.action;
  try {
    if (action === 'nav') { app.page = control.dataset.page; app.modal = null; app.newlyCreated = false; render(); }
    if (action === 'profile') { app.selectedAgent = control.dataset.id; app.page = 'profile'; app.profileTab = 'overview'; app.newlyCreated = false; render(); }
    if (action === 'profile-tab') { app.profileTab = control.dataset.tab; render(); }
    if (action === 'add-agent') { app.modal = { type: 'discover' }; renderModal(); }
    if (action === 'close-modal') { app.modal = null; renderModal(); }
    if (action === 'continue-pi') startSetup();
    if (action === 'cancel-setup') { app.page = app.setup?.agentId ? 'profile' : 'agents'; render(); }
    if (action === 'routing') { app.setup.routing = control.dataset.value; render(); }
    if (action === 'pick-folder') await choosePath('folder');
    if (action === 'pick-skill') await choosePath('skill');
    if (action === 'use-path') { const path = $('#local-path').value; if (!path.startsWith('/')) throw new Error('Enter an absolute path on this Mac.'); setPath(app.modal.kind, path); }
    if (action === 'host') { app.modal = { type: 'host' }; renderModal(); }
    if (action === 'discover-again') { await api('discover', {}); }
    if (action === 'edit-agent') startSetup(agent(app.selectedAgent));
    if (action === 'pause-agent') { const item = agent(app.selectedAgent); app.state = await api('agents/' + item.id, { enabled: !item.enabled }, 'PATCH'); render(); }
    if (action === 'try-record') { app.selectedRecord = app.state.records.find(item => item.synthetic)?.id || app.state.records[0]?.id; await inviteAgent(app.selectedAgent); }
    if (action === 'invite') { if (!app.state.agents.filter(item => item.enabled).length) { app.modal = { type: 'discover' }; } else app.modal = { type: 'invite' }; renderModal(); }
    if (action === 'invite-agent') await inviteAgent(control.dataset.id);
    if (action === 'ask-again') await inviteAgent(currentThread().agentId, true);
    if (action === 'stop') { app.state = await api('runs/' + control.dataset.id + '/cancel', {}); render(); }
    if (action === 'close-inspector') { app.hideInspector = true; render(); }
    if (action === 'save-record') {
      if (!app.capture.trim() || app.busy) return; app.busy = true;
      try { const result = await api('records', { text: app.capture, receipt: crypto.randomUUID(), reception: app.recipient === 'rules' ? 'rules' : app.recipient === 'none' ? 'none' : 'manual', agentIds: ['rules', 'none'].includes(app.recipient) ? [] : [app.recipient] }); app.state = result.state; app.selectedRecord = result.recordId; app.selectedThread = null; app.capture = ''; app.hideInspector = false; toast('Original saved on this Mac.'); } finally { app.busy = false; render(); }
    }
    if (action === 'send-reply') {
      const thread = currentThread(); if (!thread || !app.reply.trim() || app.busy || active(runForThread(thread.id))) return; app.busy = true;
      try { const result = await api('threads/' + thread.id + '/messages', { text: app.reply, receipt: crypto.randomUUID() }); app.state = result.state; app.reply = ''; } finally { app.busy = false; render(); }
    }
    if (action === 'source' || action === 'record-menu') { if (control.dataset.id) { app.selectedRecord = control.dataset.id; app.selectedThread = null; } app.modal = { type: 'source' }; render(); }
    if (action === 'edit-record') { app.modal = { type: 'edit-record' }; renderModal(); }
    if (action === 'save-edit') { app.state = await api('records/' + record().id, { text: $('#edit-record').value }, 'PATCH'); app.modal = null; toast('New version saved. Earlier replies retain their source.'); render(); }
    if (action === 'copy-source') { await navigator.clipboard.writeText(currentThread()?.originalText || record().text); toast('Original copied.'); }
    if (action === 'artifact') { app.modal = { type: 'artifact', loading: true }; renderModal(); const result = await api('artifacts/' + control.dataset.id); app.modal = { type: 'artifact', ...result }; renderModal(); }
    if (action === 'copy-artifact') { await navigator.clipboard.writeText(app.modal.text); toast('File text copied.'); }
    if (action === 'reveal-artifact') { if (native) await nativeRequest('reveal', { artifactId: app.modal.id }); else toast('Local file: ' + app.modal.localPath); }
  } catch (failure) { app.busy = false; toast(failure.message); render(); }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && app.modal) { app.modal = null; renderModal(); }
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    if (event.target.id === 'capture') document.querySelector('[data-action="save-record"]')?.click();
    if (event.target.id === 'reply') document.querySelector('[data-action="send-reply"]')?.click();
  }
  if (event.key === 'Enter' && event.target.matches('[data-record],[data-run],[role=button]')) event.target.click();
  if (event.key === 'Tab' && app.modal) {
    const controls = [...document.querySelectorAll('.modal button:not(:disabled),.modal input,.modal textarea,.modal select')];
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
});

render();
try {
  app.state = await api('state'); render();
  const events = new EventSource('/api/events');
  events.addEventListener('state', event => { app.state = JSON.parse(event.data); render(); });
  events.onerror = () => { $('#toast').textContent = 'The local connection is recovering. Originals remain saved.'; };
} catch (failure) { $('#app').innerHTML = '<div class="loading">' + esc(failure.message) + '</div>'; }
