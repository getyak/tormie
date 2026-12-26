/**
 * Pure, account-agnostic presentation. The caller owns drafts, event handling,
 * leases and mutations. No renderer grants authority or reads credentials.
 *
 * Events: [data-cap-action]; resource identity is data-id, Agent identity is
 * data-agent-id, and explicit version updates carry data-version. library-tab
 * carries data-tab. Approval decisions carry data-run-id/data-request-id.
 *
 * Forms:
 * - cap-library-search: search input; submit/input updates view.search.
 * - cap-skill-form: name, description, instructions, repeated requires;
 *   editing also includes id and expectedVersion.
 * - cap-connection-form: name, url, location, authType, write-only token.
 * - cap-import-form: path (only a selected SKILL.md is supported).
 * - cap-abilities-form: agentId, expectedRevision; skillEnabled checkboxes;
 *   skillVersion hidden inputs each carry data-skill-id/data-bound. Preserve
 *   previously bound but unchecked versions with enabled:false. A new unchecked
 *   row is not a binding. grantTool checkboxes carry data-connection-id; each
 *   MCP toolApproval select carries data-connection-id/data-tool-name and has
 *   value ask|auto. Only selected tools contribute standing permission.
 *
 * Submit buttons use form= to work outside modal bodies. On draft input, the
 * caller can update [data-cap-submit].disabled using required field validity;
 * whitespace-only required text must stay disabled. Never restore token values
 * from state or modal drafts. Pass state.capabilityBusy (or view/modal.busy) to
 * freeze writes while a mutation is pending; retain drafts in the caller.
 *
 * Modals: {type:'cap-skill',id?,expectedVersion?,values?,busy?,error?},
 * {type:'cap-connection',values?,busy?,error?}, {type:'cap-import',path?,...},
 * {type:'cap-approval',runId,request:{id,connectionName,name,arguments},...}.
 * Titles are static plain text; body/footer are safe HTML.
 */
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const list = value => Array.isArray(value) ? value : [];
const disabled = value => value ? ' disabled' : '';
const checked = value => value ? ' checked' : '';
const selected = value => value ? ' selected' : '';
const busy = (state, view = {}) => Boolean(state?.capabilityBusy || view.busy || view.disabled);
const library = state => ({ skills: list(state?.library?.skills), connections: list(state?.library?.connections) });
const hidden = (name, value, attrs = '') => `<input type="hidden" name="${name}" value="${esc(value)}"${attrs}>`;

function action(name, text, attrs = {}, options = {}) {
  return `<button type="button" class="button cap-button${options.quiet ? ' cap-quiet' : ''}${options.primary ? ' cap-primary' : ''}" data-cap-action="${name}"${Object.entries(attrs).map(([key, value]) => ` data-${key}="${esc(value)}"`).join('')}${disabled(options.disabled)}>${esc(text)}</button>`;
}

function submit(form, text, isDisabled) {
  return `<button type="submit" class="button cap-button cap-primary" form="${form}" data-cap-submit${disabled(isDisabled)}>${esc(text)}</button>`;
}

function status(connection) {
  if(connection?.kind==='history'&&connection.status==='connected')return {text:connection.location==='local'?'On this Mac':'Your account',tone:'ready'};
  if (connection?.kind === 'cards') return { text: 'Your account', tone: 'ready' };
  if (connection?.kind === 'workspace' && connection.status === 'connected') return { text: 'Available on this Mac', tone: 'ready' };
  const states = {
    connected: { text: 'Connected', tone: 'ready' },
    unavailable: { text: 'Unavailable', tone: 'attention' },
    authorization_required: { text: 'Authorization needed', tone: 'attention' },
    disconnected: { text: 'Disconnected', tone: 'muted' },
    needs_check: { text: 'Needs check', tone: 'muted' },
  };
  return states[connection?.status] || states.needs_check;
}

function statusMarkup(connection) {
  const item = status(connection);
  return `<span class="cap-status cap-${item.tone}"><span aria-hidden="true" class="cap-status-dot"></span>${item.text}</span>`;
}

function usage(resource, versions = false) {
  const users = list(resource.usedBy);
  return users.length ? `Used by ${users.map(item => esc(item.name || item.id) + (versions ? ` · v${esc(item.version)}` : '')).join(', ')}` : 'Not used by an Agent';
}

function dateLabel(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function skillRow(skill, isBusy, art) {
  return `<li class="cap-library-row"><div class="cap-resource-copy"><div class="cap-resource-heading">${art?.skill(skill)??''}<h2>${esc(skill.name)}</h2><span class="cap-meta">Version ${esc(skill.version)}</span></div>${skill.description ? `<p class="cap-description">${esc(skill.description)}</p>` : ''}<p class="cap-meta cap-usage">${usage(skill, true)}</p></div><div class="cap-row-actions">${action('edit-skill', 'Edit', { id: skill.id, version: skill.version }, { quiet: true, disabled: isBusy })}</div></li>`;
}

function connectionRow(connection, isBusy, art) {
  const tools = list(connection.tools);
  const builtin = ['workspace','cards','history'].includes(connection.kind);
  const checkedAt = dateLabel(connection.checkedAt);
  return `<li class="cap-library-row cap-connection-row"><div class="cap-resource-copy"><div class="cap-resource-heading">${art?.connection(connection)??''}<h2>${esc(connection.name)}</h2>${statusMarkup(connection)}</div><p class="cap-description">${connection.kind==='history' ? 'Read selected conversations and their exact cited sources when asked.' : connection.kind==='cards' ? 'Original cards, exact versions and derived topics. No automatic historical analysis.' : builtin ? 'Each Agent uses its own selected folder.' : `<span class="cap-endpoint">${esc(connection.url)}</span>`}</p><p class="cap-meta">${connection.kind==='cards'||connection.kind==='history'&&connection.location==='account' ? 'Built in · Your Tormie account' : builtin ? 'Built in · On this Mac' : `${connection.accountOwned?'Your account':connection.location === 'local' ? 'Local service' : 'Remote service'} · ${connection.authType === 'oauth' ? 'OAuth' : connection.authType === 'bearer' ? 'Bearer token' : 'No authentication'}`}${checkedAt ? ` · Checked ${esc(checkedAt)}` : ''}</p>${connection.error ? `<p class="cap-inline-error">${esc(connection.error)}</p>` : ''}<p class="cap-meta cap-usage">${usage(connection)}</p>${tools.length ? `<details class="cap-tool-catalog" data-keep="cap-catalog-${esc(connection.id)}"><summary>${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}</summary><ul>${tools.map(tool => `<li><strong>${esc(tool.name)}</strong>${tool.description ? `<p>${esc(tool.description)}</p>` : ''}</li>`).join('')}</ul></details>` : '<p class="cap-meta cap-no-tools">No tools discovered.</p>'}</div>${builtin ? '' : `<div class="cap-row-actions">${connection.authType==='bearer'?action('reauthorize-connection','Update token',{id:connection.id},{quiet:true,disabled:isBusy}):''}${action('check-connection', connection.status==='disconnected'||connection.authType==='oauth'&&connection.status!=='connected'?'Reconnect':'Check', { id: connection.id }, { quiet: true, disabled: isBusy })}${action('disconnect-connection', 'Disconnect', { id: connection.id }, { quiet: true, disabled: isBusy || connection.status === 'disconnected' })}</div>`}</li>`;
}

export function libraryPage(state, view = { tab: 'skills', search: '' }, art) {
  const resources = library(state); const tab = view.tab === 'connections' ? 'connections' : 'skills';
  const search = String(view.search ?? ''); const query = search.trim().toLowerCase(); const isBusy = busy(state, view);
  const items = resources[tab].filter(item => `${item.name ?? ''} ${item.description ?? ''} ${item.url ?? ''}`.toLowerCase().includes(query));
  const skills = tab === 'skills';
  const empty = query ? `No ${skills ? 'Skills' : 'connections'} match this search.` : skills ? 'No Skills yet.' : 'No connections yet.';
  return `<section class="full-pane cap-library" aria-labelledby="cap-library-title" aria-busy="${isBusy}"><div class="cap-page-header"><div><h1 id="cap-library-title">Library</h1><p class="cap-intro">Reusable instructions and connections for your Agents.</p></div><div class="cap-header-actions">${skills ? action('import-skill', 'Import Skill', {}, { quiet: true, disabled: isBusy }) + action('new-skill', 'New Skill', {}, { primary: true, disabled: isBusy }) : (state.account?.status==='signed_in'?action('connect-gmail','Connect Gmail',{}, {quiet:true,disabled:isBusy||state.library?.gmail?.available!==true})+action('refresh-connections','Refresh',{}, {quiet:true,disabled:isBusy}):'')+action('new-connection', 'Add connection', {}, { primary: true, disabled: isBusy })}</div></div>${!skills&&state.account?.status==='signed_in'&&state.library?.gmail?.available!==true?'<p class="cap-support-note">Gmail connection is unavailable on this service. Operator setup is required.</p>':''}<nav class="cap-tabs" aria-label="Library sections">${['skills', 'connections'].map(item => `<button type="button" data-cap-action="library-tab" data-tab="${item}"${tab === item ? ' aria-current="page"' : ''}>${item === 'skills' ? 'Skills' : 'Connections'}<span class="cap-tab-count">${resources[item].length}</span></button>`).join('')}</nav><div class="cap-list-toolbar"><p class="cap-meta">${skills ? 'Agents keep their chosen version until you update it.' : 'A connection becomes available to an Agent only when you select its tools.'}</p><form id="cap-library-search" role="search"><label class="cap-sr-only" for="cap-library-query">Search ${skills ? 'Skills' : 'connections'}</label><input id="cap-library-query" name="search" type="search" placeholder="Search ${skills ? 'Skills' : 'connections'}" value="${esc(search)}" autocomplete="off"></form></div>${items.length ? `<ul class="cap-library-list">${items.map(item => skills ? skillRow(item, isBusy, art) : connectionRow(item, isBusy, art)).join('')}</ul>` : `<div class="cap-empty"><h2>${empty}</h2>${query ? '' : `<p>${skills ? 'Save a set of instructions, then choose which Agent uses it.' : 'Add a service, then choose individual tools for each Agent.'}</p>`}</div>`}<p class="cap-scope-note">Account connections are shared. Choose tools independently for each Agent; local Skills and files stay on this Mac.</p></section>`;
}

function abilitySkills(agent, resources) {
  const bindings = list(agent.capabilities?.skills); const resolved = list(agent.abilities?.skills);
  const items = [...resources.skills];
  for (const item of bindings) if (!items.some(skill => skill.id === item.id)) items.push(resolved.find(skill => skill.id === item.id) || { id: item.id, name: item.id, version: item.version, status: 'unavailable' });
  return items.map(latest => {
    const binding = bindings.find(item => item.id === latest.id); const detail = binding && resolved.find(item => item.id === latest.id);
    const exists = resources.skills.some(item => item.id === latest.id);
    const version = binding?.version ?? latest.version;
    const enabled = Boolean(binding && binding.enabled !== false);
    const requires = list(detail?.requires ?? latest.requires);
    const missing = requires.filter(id => !resources.connections.some(connection => connection.id === id && connection.status === 'connected') || !list(agent.capabilities?.connections).some(grant => grant.id === id && list(grant.tools).length));
    const skillStatus = !exists ? 'unavailable' : detail?.status && detail.status !== 'ready' ? detail.status : missing.length ? 'needs_connection' : 'ready';
    return { ...latest, ...detail, id: latest.id, version, latestVersion: exists ? latest.version : detail?.latestVersion, enabled, bound: Boolean(binding), requires, missing, status: skillStatus, reason: detail?.reason || (!exists ? 'This Skill is no longer available.' : missing.length ? 'Select the required connection tools below.' : '') };
  });
}

function skillChoice(skill, agent, index, isBusy, art) {
  const hasUpdate = skill.bound && skill.latestVersion != null && String(skill.latestVersion) !== String(skill.version);
  const needsRepair = skill.enabled && skill.status !== 'ready';
  const labelId = `cap-ability-skill-${index}`;
  return `<li class="cap-skill-choice"><div class="cap-choice-main"><input id="${labelId}" type="checkbox" name="skillEnabled" value="${esc(skill.id)}"${checked(skill.enabled)}${disabled(isBusy || skill.status === 'unavailable' && !skill.enabled)}><div class="cap-choice-copy"><label for="${labelId}">${art?.skill(skill)??''}${esc(skill.name)}</label>${hidden('skillVersion', skill.version, ` data-skill-id="${esc(skill.id)}" data-bound="${skill.bound}"`)}${skill.description ? `<p class="cap-description">${esc(skill.description)}</p>` : ''}<div class="cap-choice-meta"><span class="cap-meta">Version ${esc(skill.version)}${skill.enabled ? ' · Enabled' : skill.bound ? ' · Off' : ''}</span>${hasUpdate ? action('update-skill-binding', `Update to v${skill.latestVersion}`, { 'agent-id': agent.id, id: skill.id, version: skill.latestVersion }, { quiet: true, disabled: isBusy }) : ''}</div>${needsRepair ? `<p class="cap-inline-error">${esc(skill.reason || 'This Skill needs setup.')}</p>${(skill.missing.length ? skill.missing : skill.requires).map(id => action('repair-dependency', `Set up ${libraryConnectionName(id, agent._connections)}`, { 'agent-id': agent.id, id }, { quiet: true, disabled: isBusy })).join('')}` : ''}</div></div></li>`;
}

function libraryConnectionName(id, connections) { return list(connections).find(item => item.id === id)?.name || id; }

const cardToolLabel={tormie_notes_words:'Count word mentions',tormie_notes_word_cards:'Find notes by word',tormie_notes_word_links:'Find shared words',tormie_notes_search:'Find cards',tormie_notes_read:'Read an original',tormie_notes_on_date:'Find by date',tormie_notes_terms:'Extract literal terms',tormie_notes_related:'Find related cards',tormie_groups_preview:'Preview topic groups',tormie_context_build:'Build sourced context',tormie_collection_save:'Save a reviewed topic'};
function toolChoices(connection, grant, index, isBusy) {
  const tools = [...list(connection.tools)];
  for (const name of list(grant?.tools)) if (!tools.some(tool => tool.name === name)) tools.push({ name, unavailable: true });
  if (!tools.length) return '<p class="cap-meta cap-no-tools">No tools available. Check the connection in Library.</p>';
  return `<ul class="cap-tool-choices">${tools.map((tool, toolIndex) => {
    const inputId = `cap-tool-${index}-${toolIndex}`; const approvalId = `cap-approval-${index}-${toolIndex}`;
    const granted = list(grant?.tools).includes(tool.name);const mustReview=tool.name==='gmail_send_message'||tool.requiresConfirmation||tool.requires_confirmation; const internalRead=connection.kind==='history'||connection.kind==='cards'&&tool.name!=='tormie_collection_save';
    const automatic = !mustReview&&(granted?list(grant?.autoApprovedTools).includes(tool.name):internalRead);
    const unavailable = connection.status !== 'connected' || tool.unavailable;
    return `<li class="cap-tool-choice"><div class="cap-choice-main"><input id="${inputId}" type="checkbox" name="grantTool" value="${esc(tool.name)}" data-connection-id="${esc(connection.id)}"${checked(granted)}${disabled(isBusy || unavailable && !granted)}><div class="cap-choice-copy"><label for="${inputId}">${esc(connection.kind==='cards'?cardToolLabel[tool.name]||tool.name:tool.name)}</label>${tool.description ? `<p class="cap-description">${esc(tool.description)}</p>` : ''}${tool.unavailable ? '<p class="cap-inline-error">This tool is no longer available.</p>' : ''}</div></div>${connection.kind === 'workspace' ? '' : `<div class="cap-tool-policy"><label class="cap-sr-only" for="${approvalId}">Permission for ${esc(tool.name)} when selected</label><select id="${approvalId}" name="toolApproval" data-connection-id="${esc(connection.id)}" data-tool-name="${esc(tool.name)}"${disabled(isBusy || unavailable)}><option value="ask"${selected(!automatic)}>Ask each time</option>${mustReview||connection.kind==='cards'&&tool.name==='tormie_collection_save'?'':`<option value="auto"${selected(automatic)}>Allow without asking</option>`}</select></div>`}</li>`;
  }).join('')}</ul>`;
}

function connectionChoice(connection, agent, index, isBusy, art) {
  const grant = list(agent.capabilities?.connections).find(item => item.id === connection.id);
  const resolved = list(agent.abilities?.connections).find(item => item.id === connection.id);
  return `<section class="cap-connection-choice" aria-labelledby="cap-connection-${index}"><div class="cap-connection-heading">${art?.connection(connection)??''}<h3 id="cap-connection-${index}">${esc(connection.name)}</h3>${statusMarkup(connection)}</div><p class="cap-meta">${connection.kind === 'workspace' ? 'Files in this Agent’s selected folder. Existing path protections apply.' : connection.kind==='history'?'Selected tools can send quoted history from this location and its exact cited sources to this Agent’s configured model.':'Only selected tools are available to this Agent.'}</p>${resolved?.reason || connection.error ? `<p class="cap-inline-error">${esc(resolved?.reason || connection.error)}</p>` : ''}${connection.kind==='cards'?`<div class="cap-card-scope"><label for="cap-card-scope-${index}">Cards this Agent can read</label><select id="cap-card-scope-${index}" class="cap-field" name="cardScope" data-connection-id="${esc(connection.id)}"${disabled(isBusy)}><option value="selected"${selected(grant?.scope!=='library')}>Only this card</option><option value="library"${selected(grant?.scope==='library')}>Entire library</option></select><p class="cap-meta">Retrieved text can enter this Agent’s configured model. No history is processed until you ask.</p><label class="cap-dependency"><input type="checkbox" name="cardCollectionSave" data-connection-id="${esc(connection.id)}"${checked(grant?.allowCollectionSave)}${disabled(isBusy)}>Allow derived topic collections · always review</label></div>`:''}${toolChoices(connection, grant, index, isBusy)}${!['workspace','cards','history'].includes(connection.kind) && connection.status !== 'connected' ? action('repair-dependency', 'Set up connection', { 'agent-id': agent.id, id: connection.id }, { quiet: true, disabled: isBusy }) : ''}</section>`;
}

export function abilitiesPage(state, agentId, art) {
  const agent = list(state?.agents).find(item => item.id === agentId);
  if (!agent) return '<section class="cap-abilities"><p class="cap-empty-message">This Agent is no longer available.</p></section>';
  const resources = library(state); const isBusy = busy(state); const skills = abilitySkills(agent, resources);
  const vendor=['codex','claude'].includes(agent.kind);
  const supports=connection=>!vendor||connection.kind!=='workspace'&&connection.id!=='workspace-files';
  const connections=resources.connections.filter(supports).map(connection=>vendor&&connection.kind==='cards'
    ?{...connection,tools:list(connection.tools).filter(tool=>Object.hasOwn(cardToolLabel,tool.name))}:connection);
  for (const grant of list(agent.capabilities?.connections)) if (supports(grant)&&!connections.some(item => item.id === grant.id)) connections.push({ id: grant.id, name: list(agent.abilities?.connections).find(item => item.id === grant.id)?.name || grant.id, status: 'unavailable', kind: 'mcp', tools: [] });
  const needsSetup = agent.abilities?.status === 'needs_setup' || skills.some(skill => skill.enabled && skill.status !== 'ready') || connections.some(connection => connection.status !== 'connected' && list(agent.capabilities?.connections).some(grant => grant.id === connection.id && list(grant.tools).length));
  const applied = !needsSetup && agent.abilities?.appliedRevision != null && agent.abilities.appliedRevision === agent.revision;
  const scope = agent.abilities?.conflict ? 'This setup changed · review your edits' : agent.abilities?.dirty ? 'Unsaved changes' : needsSetup ? 'Needs setup' : applied ? `Applied on this Mac · revision ${agent.abilities.appliedRevision}` : 'Choose abilities for this Mac';
  return `<section class="cap-abilities" aria-labelledby="cap-abilities-title" aria-busy="${isBusy}"><div class="cap-abilities-heading"><div><h2 id="cap-abilities-title">Abilities</h2><p class="cap-intro">Choose what ${esc(agent.name)} may use.</p></div><p class="cap-application-state${needsSetup ? ' cap-attention' : ''}" role="status">${esc(scope)}</p></div><form id="cap-abilities-form">${hidden('agentId', agent.id)}${hidden('expectedRevision', agent.revision)}<fieldset class="cap-fields"${disabled(isBusy)}><legend class="cap-sr-only">Abilities for ${esc(agent.name)}</legend><div class="cap-section-heading"><h3>Skills</h3>${action('new-skill', 'New Skill', {}, { quiet: true, disabled: isBusy })}</div><p class="cap-section-help">Choose instructions from Library. Version updates are always your choice.</p>${skills.length ? `<ul class="cap-skill-choices">${skills.map((skill, index) => skillChoice(skill, { ...agent, _connections: resources.connections }, index, isBusy, art)).join('')}</ul>` : '<p class="cap-empty-message">No Skills in Library yet.</p>'}<div class="cap-section-heading cap-connections-title"><h3>Connections</h3>${action('new-connection', 'Add connection', {}, { quiet: true, disabled: isBusy })}</div><p class="cap-section-help">Select individual tools. External tools ask before each call unless you choose otherwise.</p>${connections.length ? connections.map((connection, index) => connectionChoice(connection, agent, index, isBusy, art)).join('') : '<p class="cap-empty-message">No connections in Library yet.</p>'}</fieldset><div class="cap-abilities-footer"><p class="cap-meta">Applies to new conversations for ${esc(agent.name)} on this Mac. Existing conversations keep their original setup.</p>${agent.abilities?.conflict ? action('reload-abilities','Reload saved setup',{'agent-id':agent.id},{disabled:isBusy}) : ''}${submit('cap-abilities-form', isBusy ? 'Applying…' : 'Save abilities', isBusy || agent.abilities?.conflict)}</div></form></section>`;
}

function modalError(modal) { return modal.error ? `<p class="cap-form-error" role="alert">${esc(modal.error)}</p>` : ''; }

function skillModal(state, modal) {
  const resources = library(state); const existing = resources.skills.find(item => item.id === (modal.id ?? modal.skillId));
  if ((modal.id || modal.skillId) && !existing) return { title: 'Skill unavailable', body: '<p class="cap-intro">This Skill is no longer in Library.</p>', footer: '' };
  const value = modal.values || modal.draft || existing || {}; const isBusy = busy(state, modal);
  const expectedVersion = modal.expectedVersion ?? existing?.version;
  const required = list(value.requires); const connections = [...resources.connections];
  for (const id of required) if (!connections.some(item => item.id === id)) connections.push({ id, name: id, status: 'unavailable' });
  const valid = String(value.name ?? '').trim() && String(value.instructions ?? '').trim();
  return {
    title: existing ? 'Edit Skill' : 'New Skill',
    body: `<div class="cap-modal-content"><p class="cap-intro">${existing ? 'Saving creates a new version. Agents keep their selected versions.' : 'A reusable set of instructions. Choose its Agents after saving.'}</p><form id="cap-skill-form" class="cap-form">${existing ? hidden('id', existing.id) + hidden('expectedVersion', expectedVersion) : ''}<fieldset class="cap-fields"${disabled(isBusy)}><legend class="cap-sr-only">Skill details</legend><div class="cap-form-row"><label for="cap-skill-name">Name</label><input id="cap-skill-name" class="cap-field" name="name" value="${esc(value.name)}" maxlength="80" required></div><div class="cap-form-row"><label for="cap-skill-description">Description <span class="cap-optional">Optional</span></label><textarea id="cap-skill-description" class="cap-field cap-short-text" name="description" rows="2" maxlength="500">${esc(value.description)}</textarea></div><div class="cap-form-row"><label for="cap-skill-instructions">Instructions</label><textarea id="cap-skill-instructions" class="cap-field cap-instructions" name="instructions" rows="7" maxlength="12000" required spellcheck="false">${esc(value.instructions)}</textarea></div><fieldset class="cap-dependencies"><legend>Required connections <span class="cap-optional">Optional</span></legend><p class="cap-meta">The Agent also needs selected tools from each required connection.</p>${connections.length ? connections.map((connection, index) => `<label class="cap-dependency" for="cap-requires-${index}"><input id="cap-requires-${index}" type="checkbox" name="requires" value="${esc(connection.id)}"${checked(required.includes(connection.id))}><span>${esc(connection.name)}${connection.status === 'unavailable' ? ' · Unavailable' : ''}</span></label>`).join('') : '<p class="cap-empty-message">No connections in Library.</p>'}</fieldset></fieldset></form>${modalError(modal)}</div>`,
    footer: submit('cap-skill-form', isBusy ? 'Saving…' : existing ? 'Save new version' : 'Create Skill', isBusy || !valid),
  };
}

function connectionModal(state, modal) {
  const existing=library(state).connections.find(item=>item.id===modal.id);
  const value = modal.values || modal.draft || existing || {}; const isBusy = busy(state, modal);
  const accountScope=existing?.accountOwned||state.account?.status==='signed_in';const authType = ['bearer','oauth'].includes(value.authType) ? value.authType : 'none';
  const valid = String(value.name ?? '').trim() && String(value.url ?? '').trim();
  return {
    title: existing ? 'Update connection access' : 'Add connection',
    body: `<div class="cap-modal-content"><p class="cap-intro">Connect a service, then choose its tools for each Agent.</p>${existing?`<p class="cap-meta">This connection is ${usage(existing)}. Existing tool grants remain selected; automatic approvals are reset.</p>`:''}<form id="cap-connection-form" class="cap-form">${existing?hidden('id',existing.id)+hidden('expectedGeneration',existing.generation)+hidden('location',existing.location)+hidden('authType',existing.authType):''}<fieldset class="cap-fields"${disabled(isBusy)}><legend class="cap-sr-only">Service connection</legend><div class="cap-form-row"><label for="cap-connection-name">Name</label><input id="cap-connection-name" class="cap-field" name="name" value="${esc(value.name)}" maxlength="80" placeholder="Research service"${existing?' readonly':''} required></div><div class="cap-form-row"><label for="cap-connection-url">Service URL</label><input id="cap-connection-url" class="cap-field" name="url" type="url"${existing?' readonly':''} value="${esc(value.url)}" placeholder="https://example.com/mcp" autocomplete="off" spellcheck="false" required><p class="cap-meta">An MCP service with Streamable HTTP support.</p></div><div class="cap-form-columns"><div class="cap-form-row"><label for="cap-connection-location">Location</label><select id="cap-connection-location" class="cap-field" name="location"${existing?' disabled':''}><option value="remote"${selected(value.location !== 'local')}>${accountScope?'Your account · remote HTTPS':'Remote · public HTTPS'}</option><option value="local"${selected(value.location === 'local')}>Local · this Mac</option></select></div><div class="cap-form-row"><label for="cap-connection-auth">Authentication</label><select id="cap-connection-auth" class="cap-field" name="authType"${existing?' disabled':''}><option value="none"${selected(authType === 'none')}>None</option><option value="bearer"${selected(authType === 'bearer')}>Bearer token</option>${accountScope?`<option value="oauth"${selected(authType==='oauth')}>OAuth · browser authorization</option>`:''}</select></div></div><div class="cap-form-row"><label for="cap-connection-token">Bearer token <span class="cap-optional">If required</span></label><input id="cap-connection-token" class="cap-field" name="token" type="password" autocomplete="new-password" spellcheck="false"><p class="cap-meta">${existing?.accountOwned||accountScope&&value.location!=='local'?'Encrypted by your account service. Never shared with an Agent.':'Stored in macOS Keychain. Never shared with an Agent.'}</p></div>${accountScope?'<div class="cap-form-row"><label for="cap-oauth-client">OAuth client ID <span class="cap-optional">If required</span></label><input id="cap-oauth-client" class="cap-field" name="client_id" autocomplete="off"><label for="cap-oauth-secret">OAuth client secret <span class="cap-optional">If required</span></label><input id="cap-oauth-secret" class="cap-field" name="client_secret" type="password" autocomplete="new-password"><p class="cap-meta">Only remote account connections support OAuth. Authorize in your browser after saving.</p></div>':''}</fieldset></form><p class="cap-support-note">${accountScope?'Local services must use a loopback address. OAuth belongs to your account service. Services starting a local process are unsupported.':'OAuth and services that start a local process are not supported here. Local services must use a loopback address on this Mac.'}</p>${modalError(modal)}</div>`,
    footer: submit('cap-connection-form', isBusy ? 'Checking…' : existing ? 'Replace token and check' : 'Connect and check', isBusy || !valid),
  };
}

function approvalModal(state, modal) {
  const request = modal.request || {}; let args; let readable = true;
  try { args = JSON.stringify(request.arguments, null, 2); if (args === undefined) readable = false; } catch { readable = false; }
  const settled = Boolean(request.resolved || ['approved', 'denied', 'declined', 'completed', 'cancelled', 'dispatched'].includes(request.status));
  const isBusy = busy(state, modal); const locked = isBusy || settled || !modal.runId || !request.id;
  const attrs = { 'run-id': modal.runId, 'request-id': request.id };
  if(request.review?.type==='email'||request.name==='gmail_send_message'){
    const draft=request.name==='gmail_create_draft';const review=request.review;const valid=(draft||/^[a-f0-9]{64}$/.test(request.reviewDigest))&&review?.type==='email'&&typeof review.from==='string'&&review.from.length&&['to','cc','bcc'].every(key=>Array.isArray(review[key])&&review[key].every(value=>typeof value==='string'))&&review.to.length&&typeof review.subject==='string'&&typeof review.body==='string'&&Array.isArray(review.attachments)&&review.attachments.length===0;
    const field=(label,value)=>`<div><dt>${label}</dt><dd>${esc(Array.isArray(value)?value.join(', '):value||'—')}</dd></div>`;
    return {title:draft?'Save this draft?':'Send this email?',body:`<div class="cap-modal-content cap-email-review"><p class="cap-intro">${draft?'Save this exact message as a draft in your connected Gmail account.':'Send this exact message from your connected Gmail account.'}</p>${valid?`<dl class="cap-call-details">${field('From',review.from)}${field('To',review.to)}${field('Cc',review.cc)}${field('Bcc',review.bcc)}${field('Subject',review.subject)}${review.thread_id?field('Thread',review.thread_id):''}${review.in_reply_to?field('In reply to',review.in_reply_to):''}${review.references?field('References',review.references):''}</dl><h3>Body</h3><pre class="cap-email-body" tabindex="0">${esc(review.body)}</pre><p class="cap-meta">No attachments</p>`:'<p class="cap-form-error">The verified email snapshot is unavailable. Cancel this request.</p>'}${settled?'<p role="status">This request has already been decided.</p>':''}${modalError(modal)}</div>`,footer:action('deny-tool','Cancel',attrs,{disabled:locked})+action(draft?'allow-tool':'send-email',isBusy?(draft?'Saving…':'Sending…'):(draft?'Save draft':'Send'),draft?attrs:{...attrs,'review-digest':request.reviewDigest},{primary:true,disabled:locked||!valid})};
  }
  return {
    title: 'Allow this tool?',
    body: `<div class="cap-modal-content cap-approval"><p class="cap-intro">Review this call before the Agent continues.</p><dl class="cap-call-details"><div><dt>Connection</dt><dd>${esc(request.connectionName || 'Service connection')}</dd></div><div><dt>Tool</dt><dd>${esc(request.name)}</dd></div></dl><h3 class="cap-arguments-label">Exact arguments</h3>${readable ? `<pre class="cap-arguments" tabindex="0" aria-label="Exact tool arguments">${esc(args)}</pre>` : '<p class="cap-form-error">The arguments could not be displayed. Decline this call.</p>'}<p class="cap-support-note">Allow once applies only to this call. It does not change the Agent’s permissions.</p>${settled ? '<p class="cap-meta" role="status">This request has already been decided.</p>' : ''}${modalError(modal)}</div>`,
    footer: action('deny-tool', 'Decline', attrs, { disabled: locked }) +
      (request.permissionChoices?.includes('task')?action('allow-task','Allow identical calls this task',attrs,{disabled:locked||!readable||!request.name}):'') +
      action('allow-tool', isBusy ? 'Applying…' : 'Allow once', attrs, { primary: true, disabled: locked || !readable || !request.name }),
  };
}

export function capabilityModal(state, modal = {}) {
  if (modal.type === 'cap-skill') return skillModal(state, modal);
  if (modal.type === 'cap-connection') return connectionModal(state, modal);
  if (modal.type === 'cap-approval') return approvalModal(state, modal);
  if (modal.type === 'cap-import') {
    const isBusy = busy(state, modal); const path = modal.path || modal.values?.path || '';
    return { title: 'Import Skill', body: `<div class="cap-modal-content"><p class="cap-intro">Copy the instructions from a SKILL.md file into Library.</p><form id="cap-import-form" class="cap-form"><fieldset class="cap-fields"${disabled(isBusy)}><legend class="cap-sr-only">Skill file</legend><div class="cap-form-row"><label for="cap-import-path">SKILL.md path on this Mac</label><input id="cap-import-path" class="cap-field" name="path" value="${esc(path)}" placeholder="/path/to/SKILL.md" required spellcheck="false"></div></fieldset></form><p class="cap-support-note">Scripts and extensions are not imported. Agents use an immutable copy of the instructions you select.</p>${modalError(modal)}</div>`, footer: submit('cap-import-form', isBusy ? 'Importing…' : 'Import instructions', isBusy || !String(path).trim()) };
  }
  return { title: '', body: '', footer: '' };
}
