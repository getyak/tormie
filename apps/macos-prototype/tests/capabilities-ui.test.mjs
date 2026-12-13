import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryPage, abilitiesPage, capabilityModal } from '../web/capabilities-ui.mjs';

function fixture() {
  return {
    host: { connected: true },
    library: {
      skills: [{ id: 'planning', name: 'Quiet planning', description: 'A short, considered plan.', version: 2, instructions: 'Read first. Then plan.', requires: ['service'], updatedAt: '2026-11-09T00:00:00Z', usedBy: [{ id: 'a', name: 'Reader', version: 1 }] }],
      connections: [
        { id: 'workspace-files', name: 'Workspace files', kind: 'workspace', location: 'local', status: 'connected', tools: [{ name: 'read', description: 'Read a file.', inputSchema: {}, schemaHash: 'read-v1' }, { name: 'write', description: 'Write a file.', inputSchema: {}, schemaHash: 'write-v1' }], usedBy: [{ id: 'a', name: 'Reader' }] },
        { id: 'service', name: 'Research service', kind: 'mcp', url: 'https://example.com/mcp', location: 'remote', authType: 'none', status: 'connected', tools: [{ name: 'search', description: 'Search synthetic documents.', inputSchema: { type: 'object' }, schemaHash: 'search-v1' }], checkedAt: '2026-11-09T00:00:00Z', usedBy: [{ id: 'a', name: 'Reader' }] },
      ],
    },
    agents: [
      { id: 'a', name: 'Reader', revision: 4, capabilities: { skills: [{ id: 'planning', version: 1, enabled: true }], connections: [{ id: 'workspace-files', tools: ['read'], autoApprovedTools: [] }, { id: 'service', tools: ['search'], autoApprovedTools: [] }] }, abilities: { skills: [{ id: 'planning', name: 'Quiet planning', description: 'An earlier plan.', version: 1, latestVersion: 2, enabled: true, status: 'ready', requires: ['service'] }], connections: [], status: 'ready', appliedRevision: 4 } },
      { id: 'b', name: 'Writer', revision: 1, capabilities: { skills: [], connections: [] }, abilities: { skills: [], connections: [], status: 'ready', appliedRevision: 1 } },
    ],
  };
}

function tags(html, name) { return [...html.matchAll(new RegExp('<' + name + '\\b[^>]*>', 'g'))].map(match => match[0]); }
function attr(tag, name) { return tag.match(new RegExp('(?:^|\\s)' + name + '="([^"]*)"'))?.[1]; }
function control(html, name, value) { return tags(html, 'input').find(tag => attr(tag, 'name') === name && attr(tag, 'value') === value); }

test('the library keeps shared versions and Agent usage visible without granting anything', () => {
  const html = libraryPage(fixture());
  assert.match(html, /Quiet planning/);
  assert.match(html, /Version 2/);
  assert.match(html, /Reader · v1/);
  assert.match(html, /data-cap-action="new-skill"/);
  assert.match(html, /data-cap-action="edit-skill"[^>]*data-id="planning"[^>]*data-version="2"/);
  assert.equal(control(html, 'skillEnabled', 'planning'), undefined);
});

test('library tabs and search scope the visible objects and preserve an escaped search value', () => {
  const state = fixture();
  const connections = libraryPage(state, { tab: 'connections', search: 'Research' });
  assert.match(connections, /Research service/);
  assert.doesNotMatch(connections, /Quiet planning/);
  assert.doesNotMatch(connections, /Workspace files/);
  assert.match(connections, /data-cap-action="check-connection"/);
  const empty = libraryPage(state, { tab: 'skills', search: '"><img src=x onerror=alert(1)>' });
  assert.match(empty, /No Skills match/);
  assert.match(empty, /value="&quot;&gt;&lt;img/);
  assert.doesNotMatch(empty, /<img/);
});

test('abilities keep each Agent’s pinned version and tool grants isolated', () => {
  const state = fixture(); const a = abilitiesPage(state, 'a'); const b = abilitiesPage(state, 'b');
  assert.match(control(a, 'skillEnabled', 'planning'), /checked/);
  assert.doesNotMatch(control(b, 'skillEnabled', 'planning'), /checked/);
  assert.match(control(a, 'skillVersion', '1'), /data-skill-id="planning"/);
  assert.match(control(b, 'skillVersion', '2'), /data-skill-id="planning"/);
  assert.match(a, /data-cap-action="update-skill-binding"[^>]*data-agent-id="a"[^>]*data-id="planning"[^>]*data-version="2"/);
  assert.doesNotMatch(b, /data-cap-action="update-skill-binding"/);
  assert.match(control(a, 'grantTool', 'read'), /checked/);
  assert.doesNotMatch(control(a, 'grantTool', 'write'), /checked/);
  assert.doesNotMatch(control(b, 'grantTool', 'read'), /checked/);
  assert.match(a, /name="expectedRevision" value="4"/);
  assert.match(a, /Applied on this Mac/);
});

test('each external tool defaults to asking, and explicit standing permission stays local to its Agent', () => {
  const state = fixture(); state.agents[0].capabilities.connections[1].autoApprovedTools = ['search'];
  const a = abilitiesPage(state, 'a'); const b = abilitiesPage(state, 'b');
  const select = html => html.match(/<select[^>]*name="toolApproval"[^>]*data-connection-id="service"[^>]*>[\s\S]*?<\/select>/)?.[0];
  assert.match(select(a), /value="auto" selected/);
  assert.match(select(b), /value="ask" selected/);
  assert.doesNotMatch(select(b), /value="auto" selected/);
});

test('missing Skill dependencies offer repair without describing an Agent as ready', () => {
  const state = fixture(); state.library.connections = state.library.connections.filter(item => item.id !== 'service');
  state.agents[0].abilities.status = 'needs_setup';
  state.agents[0].abilities.skills[0].status = 'needs_connection';
  state.agents[0].abilities.skills[0].reason = 'Research service is missing.';
  const html = abilitiesPage(state, 'a');
  assert.match(html, /Needs setup/);
  assert.match(html, /Research service is missing/);
  assert.match(html, /data-cap-action="repair-dependency"[^>]*data-agent-id="a"[^>]*data-id="service"/);
  assert.doesNotMatch(html, /Applied on this Mac/);
});

test('unavailable services preserve visible grants but disable granting and checking while busy', () => {
  const state = fixture(); state.capabilityBusy = true; state.library.connections[1].status = 'authorization_required';
  const html = abilitiesPage(state, 'a');
  assert.match(control(html, 'grantTool', 'search'), /checked/);
  assert.match(control(html, 'grantTool', 'search'), /disabled/);
  assert.match(html, /Authorization needed/);
  assert.match(html, /<fieldset[^>]*disabled/);
  const library = libraryPage(state, { tab: 'connections', busy: true });
  assert.ok(tags(library, 'button').filter(tag => attr(tag, 'data-cap-action') === 'check-connection').every(tag => /disabled/.test(tag)));
});

test('Skill edits create a version with explicit dependencies and safe original instructions', () => {
  const state = fixture(); state.library.skills[0].instructions = '</textarea><script>bad()</script>';
  const modal = capabilityModal(state, { type: 'cap-skill', id: 'planning' });
  assert.match(modal.body, /id="cap-skill-form"/);
  assert.match(modal.body, /name="expectedVersion" value="2"/);
  assert.match(modal.body, /name="requires" value="service" checked/);
  assert.match(modal.body, /&lt;\/textarea&gt;&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.equal((modal.body.match(/<textarea/g) || []).length, 2);
  assert.match(modal.footer, /form="cap-skill-form"/);
  assert.match(modal.footer, /Save new version/);
  assert.match(capabilityModal(state, { type: 'cap-skill' }).footer, /disabled/);
});

test('service setup exposes supported authentication only and never repopulates a secret', () => {
  const state = fixture(); const modal = capabilityModal(state, { type: 'cap-connection', values: { name: 'Example', url: 'https://example.com/mcp', authType: 'bearer', token: 'NEVER_RENDER_SECRET' } });
  assert.match(modal.body, /id="cap-connection-form"/);
  assert.match(modal.body, /name="token" type="password"/);
  assert.doesNotMatch(modal.body, /NEVER_RENDER_SECRET/);
  assert.match(modal.body, /macOS Keychain/);
  assert.match(modal.body, /OAuth/);
  assert.doesNotMatch(modal.body, /value="oauth"/);
  const imported = capabilityModal(state, { type: 'cap-import' });
  assert.match(imported.body, /SKILL.md/);
  assert.match(imported.body, /Scripts and extensions are not imported/);
});

test('tool approval renders the full exact call and decisions retain immutable request identity', () => {
  const modal = capabilityModal(fixture(), { type: 'cap-approval', runId: 'run-a', request: { id: 'req-a', connectionName: 'Research service', name: 'search', arguments: { query: '</pre><script>bad()</script>', count: 2 } } });
  assert.match(modal.body, /Research service/);
  assert.match(modal.body, /&quot;query&quot;: &quot;&lt;\/pre&gt;&lt;script&gt;bad\(\)&lt;\/script&gt;&quot;/);
  assert.match(modal.body, /&quot;count&quot;: 2/);
  assert.doesNotMatch(modal.body, /<script>/);
  assert.match(modal.footer, /data-cap-action="allow-tool"[^>]*data-run-id="run-a"[^>]*data-request-id="req-a"/);
  assert.match(modal.footer, /Allow once/);
  const busy = capabilityModal(fixture(), { type: 'cap-approval', busy: true, runId: 'run-a', request: { id: 'req-a', name: 'search', arguments: {} } });
  assert.ok(tags(busy.footer, 'button').every(tag => /disabled/.test(tag)));
});

test('every surface treats hostile names, IDs and metadata as text', () => {
  const state = fixture(); const unsafe = '"><img src=x onerror=alert(1)>';
  state.library.skills[0].id = unsafe; state.library.skills[0].name = unsafe;
  state.library.skills[0].description = unsafe; state.library.skills[0].usedBy[0].name = unsafe;
  state.library.connections[1].name = unsafe; state.library.connections[1].tools[0].name = unsafe;
  state.library.connections[1].error = unsafe; state.agents[0].name = unsafe;
  const rendered = [libraryPage(state), libraryPage(state, { tab: 'connections' }), abilitiesPage(state, 'a'), capabilityModal(state, { type: 'cap-connection', error: unsafe }).body];
  for (const html of rendered) { assert.doesNotMatch(html, /<img/); assert.match(html, /&lt;img/); }
});

test('an unavailable existing grant can be revoked while unavailable new tools cannot be selected', () => {
  const state = fixture(); state.library.connections[1].status = 'unavailable';
  state.library.connections[1].tools.push({ name: 'publish', description: 'Publish synthetic results.', schemaHash: 'publish-v1' });
  const html = abilitiesPage(state, 'a');
  assert.doesNotMatch(control(html, 'grantTool', 'search'), /disabled/);
  assert.match(control(html, 'grantTool', 'publish'), /disabled/);
});

test('an edit retains its opened version when the live library changes underneath its draft', () => {
  const state = fixture();
  const modal = capabilityModal(state, { type: 'cap-skill', id: 'planning', expectedVersion: 1, values: { name: 'Earlier draft', description: '', instructions: 'Keep this draft.', requires: [] } });
  assert.match(modal.body, /name="expectedVersion" value="1"/);
  assert.match(modal.body, /value="Earlier draft"/);
});

test('incomplete and decided approval requests cannot offer an active Allow action', () => {
  const state = fixture();
  const malformed = capabilityModal(state, { type: 'cap-approval', runId: 'run-a', request: { id: 'req-a', name: 'search' } });
  assert.match(tags(malformed.footer, 'button').find(tag => attr(tag, 'data-cap-action') === 'allow-tool'), /disabled/);
  assert.match(malformed.body, /could not be displayed/);
  const settled = capabilityModal(state, { type: 'cap-approval', runId: 'run-a', request: { id: 'req-a', name: 'search', arguments: {}, status: 'approved' } });
  assert.ok(tags(settled.footer, 'button').every(tag => /disabled/.test(tag)));
});

test('all renders are pure and a removed Agent has no writable form', () => {
  const state = fixture(); const before = JSON.stringify(state);
  libraryPage(state); abilitiesPage(state, 'a'); capabilityModal(state, { type: 'cap-skill', id: 'planning' });
  assert.equal(JSON.stringify(state), before);
  assert.doesNotMatch(abilitiesPage(state, 'removed'), /<form/);
});

test('card access presents a quiet scope choice, readable tool names and explicit derivative permission',()=>{
 const state=fixture();state.library.connections.push({id:'tormie-cards',kind:'cards',name:'Tormie cards',status:'connected',tools:[{name:'tormie_notes_search',description:'Find exact originals'},{name:'tormie_collection_save'}]});
 const html=abilitiesPage(state,'a');
 assert.match(html,/name="cardScope"/);assert.match(html,/Only this card/);assert.match(html,/Entire library/);assert.match(html,/configured model/);
 assert.match(html,/Find cards/);assert.match(html,/name="cardCollectionSave"/);
 const savedTool=html.slice(html.indexOf('data-tool-name="tormie_collection_save"')-160,html.indexOf('data-tool-name="tormie_collection_save"')+200);
 assert.doesNotMatch(savedTool,/<option value="auto"/);
 const connectionHTML=libraryPage(state,{tab:'connections',search:'Tormie cards'});assert.doesNotMatch(connectionHTML,/data-cap-action="disconnect-connection"/);
});

for(const kind of ['codex','claude'])test(kind+' exposes brokered MCP and card tools without native files',()=>{
 const state=fixture();state.agents[0].kind=kind;state.library.connections.push({id:'tormie-cards',kind:'cards',name:'Tormie cards',status:'connected',tools:[{name:'tormie_notes_read'},{name:'tormie_collection_save'},{name:'shell'}]});
 const html=abilitiesPage(state,'a');
 assert.match(html,/name="grantTool" value="tormie_notes_read"/);
 assert.match(html,/name="grantTool" value="search"/);
 assert.doesNotMatch(html,/name="grantTool" value="(?:read|write|shell)"/);
 assert.match(html,/Only this card/);assert.match(html,/Entire library/);
 assert.match(html,/data-tool-name="tormie_notes_read"[^>]*>.*?value="auto" selected/);
});
