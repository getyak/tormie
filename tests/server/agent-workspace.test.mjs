import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { AgentModule } from '../../server/agents.mjs';
import { AgentWorkspace, WORKSPACE_ROOTS, WORKSPACE_DIRECTORIES } from '../../server/agent-workspace.mjs';
import { CapabilityLibrary } from '../../server/capability-library.mjs';
import { CardToolRoutes } from '../../server/card-tool-routes.mjs';
import { createConnectionRoutes } from '../../server/connections.mjs';
import { ConversationTools } from '../../server/conversation-tools.mjs';
import { RunWorkspaceTools } from '../../server/run-workspace-tools.mjs';
import { Store } from '../../server/store.mjs';

function fixture(t, legacy) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-workspace-'));
  const store = new Store(directory);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const agents = new AgentModule(store);
  const user = store.createUser('workspace@example.invalid', 'synthetic-password').id;
  if (legacy) legacy(agents, user, store);
  return { store, agents, user, workspace: new AgentWorkspace({ store, agents }) };
}

const file = (snapshot, path) => snapshot.files.find(f => f.path === path);
const replacement = (snapshot, path, content) => ({ op: 'replace', path, content, base_hash: file(snapshot, path).hash });
const save = (workspace, user, snapshot, changes) => workspace.commit(user, 'tormie', { expected_revision: snapshot.revision, changes }, randomUUID());

test('legacy migration and edits share fields without overwriting separate Markdown paths', t => {
  const { user, agents, workspace } = fixture(t, (agents, user) => {
    const space = agents.readSpace(user);
    agents.writeSpace(user, { ...space, expected_version: space.version, soul: 'Prior voice', prompt: 'Prior rules' }, 'legacy');
  });
  const initial = workspace.snapshot(user, 'tormie');
  assert.deepEqual(initial.files.map(f => f.path).sort(), [...WORKSPACE_ROOTS].sort());
  assert.deepEqual(initial.directories, WORKSPACE_DIRECTORIES);
  assert.equal(initial.bootstrap.status, 'complete');
  assert.equal(file(initial, 'SOUL.md').content, 'Prior voice');
  const changed = save(workspace, user, initial, [replacement(initial, 'SOUL.md', 'Current voice'), { op: 'create', path: 'blogs/draft.md', content: 'Draft' }]);
  const legacy = agents.readSpace(user);
  assert.equal(legacy.soul, 'Current voice');
  agents.writeSpace(user, { ...legacy, expected_version: legacy.version, prompt: 'Changed again' }, 'legacy-next');
  const latest = workspace.snapshot(user, 'tormie');
  assert.equal(file(latest, 'blogs/draft.md').content, 'Draft');
  assert.equal(file(latest, 'AGENTS.md').content, 'Changed again');
  assert.equal(file(workspace.snapshot(user, 'tormie', changed.revision), 'AGENTS.md').content, 'Prior rules');
});

test('preview and import cover the portable tree, reject malformed paths atomically, and preserve omissions', t => {
  const { user, workspace } = fixture(t);
  const initial = workspace.snapshot(user, 'tormie');
  const files = [
    { path: 'USER.md', content: 'Preferred name' },
    { path: 'memory/2026-11-29.md', content: 'Something observed' },
    { path: 'skills/outline/SKILL.md', content: '# Outline' },
    { path: 'tools/example.json', content: '{"tool_id":"example"}' },
    { path: 'blogs/new.md', content: 'Draft only' },
  ];
  const input = { expected_revision: initial.revision, files };
  assert.equal(workspace.previewImport(user, 'tormie', input).changes.length, files.length);
  assert.throws(() => workspace.previewImport(user, 'tormie', { ...input, files: [...files, { path: '../AGENTS.md', content: 'Untrusted' }] }), { code: 'invalid_workspace_path' });
  assert.throws(() => workspace.previewImport(user, 'tormie', { ...input, files: [...files, { path: 'blogs/NEW.md', content: 'Collision' }] }), { code: 'workspace_path_conflict' });
  assert.throws(() => workspace.previewImport(user, 'tormie', { ...input, files: [{ path: 'tools/secret.json', content: '{"token":"synthetic-secret"}' }] }), { code: 'invalid_workspace_tool' });
  assert.equal(workspace.snapshot(user, 'tormie').revision, initial.revision);
  const applied = workspace.import(user, 'tormie', input, 'import');
  assert.equal(file(applied, 'blogs/new.md').content, 'Draft only');
  assert.ok(file(applied, 'SOUL.md'));
  const exported = workspace.export(user, 'tormie');
  assert.ok(file(exported, 'workspace.manifest.json'));
  assert.equal(exported.files.length, WORKSPACE_ROOTS.length + 5);
});

test('external proposals do not commit, conflicts are detected, and retries preserve approval', t => {
  const { user, workspace } = fixture(t);
  const initial = workspace.snapshot(user, 'tormie');
  const actor = { id: 'codex-connector', paths: ['SOUL.md'] };
  const input = { base_revision: initial.revision, changes: [replacement(initial, 'SOUL.md', 'Suggested tone')], rationale: 'Keep replies concise' };
  const proposal = workspace.propose(user, 'tormie', actor, input, 'propose');
  assert.equal(proposal.status, 'pending');
  assert.equal(workspace.snapshot(user, 'tormie').revision, initial.revision);
  assert.equal(workspace.propose(user, 'tormie', actor, input, 'propose').id, proposal.id);
  assert.equal(workspace.proposals(user, 'tormie', { id: 'someone-else' }).length, 0);
  assert.throws(() => workspace.propose(user, 'tormie', actor, { ...input, changes: [replacement(initial, 'USER.md', 'Unauthorized')] }, 'forbidden'), { code: 'workspace_path_denied' });
  const changed = save(workspace, user, initial, [replacement(initial, 'AGENTS.md', 'Unrelated edit')]);
  const approve = { action: 'approve', expected_revision: changed.revision, proposal_version: proposal.version };
  const approved = workspace.review(user, 'tormie', proposal.id, approve, 'approve');
  assert.equal(approved.status, 'approved');
  assert.equal(workspace.review(user, 'tormie', proposal.id, approve, 'approve').revision, approved.revision);
  assert.equal(file(workspace.snapshot(user, 'tormie'), 'SOUL.md').content, 'Suggested tone');
  assert.throws(() => save(workspace, user, changed, [replacement(changed, 'SOUL.md', 'Stale write')]), { code: 'workspace_version_conflict' });
});

test('context mixes reviewed pinned instructions with current authorized private data', t => {
  const { user, workspace } = fixture(t);
  const initial = workspace.snapshot(user, 'tormie');
  const first = save(workspace, user, initial, [replacement(initial, 'SOUL.md', 'Pinned identity'), replacement(initial, 'USER.md', 'Prior name')]);
  const latest = save(workspace, user, first, [replacement(first, 'SOUL.md', 'New identity'), replacement(first, 'USER.md', 'New name')]);
  const context = workspace.context(user, 'tormie', { revision: latest.revision, instructionRevision: first.revision, paths: ['SOUL.md', 'USER.md'] });
  assert.match(context.instructions, /Pinned identity/);
  assert.doesNotMatch(context.instructions, /New identity/);
  assert.match(context.data, /New name/);
  assert.equal(context.manifest.instruction_revision, first.revision);
  assert.deepEqual(context.manifest.files.map(f => f.path), ['SOUL.md', 'USER.md']);
  assert.doesNotMatch(JSON.stringify(workspace.context(user, 'tormie', { paths: ['SOUL.md'] })), /New name/);
});

test('Memory rendering respects the 200-line cap and recalled sources stay live-gated', t => {
  const { store, agents, user, workspace } = fixture(t);
  const original = store.createRecord(user, { text: 'Source-linked synthetic personal detail' }, 'source');
  const legacy = agents.readSpace(user);
  const memory = [
    { id: randomUUID(), title: 'Source based', enabled: true, text: original.text, sources: [{ record_id: original.id, version: original.version }] },
    ...Array.from({ length: 8 }, (_, index) => ({ id: randomUUID(), title: 'Long ' + index, enabled: true, text: 'Line\n'.repeat(50), sources: [] })),
  ];
  agents.writeSpace(user, { ...legacy, expected_version: legacy.version, memory }, 'memory');
  const initial = workspace.snapshot(user, 'tormie');
  assert.ok(file(initial, 'MEMORY.md').content.split('\n').length <= 200);
  assert.match(file(initial, 'MEMORY.md').content, /Source-linked synthetic personal detail/);
  assert.doesNotMatch(file(workspace.snapshot(user, 'tormie', initial.revision, { allowSources: false }), 'MEMORY.md').content, /Source-linked synthetic personal detail/);
  const exported = workspace.export(user, 'tormie');
  assert.ok(file(exported, 'workspace.manifest.json').content.includes(memory.at(-1).id));
  const copy = agents.create(user, { name: 'Import target' }, 'agent-copy');
  const copyStart = workspace.snapshot(user, copy.id);
  const imported = workspace.import(user, copy.id, { expected_revision: copyStart.revision, files: exported.files }, 'round-trip');
  assert.deepEqual(agents.readSpace(user, copy.id).memory.map(item => item.id), memory.map(item => item.id));
  assert.equal(file(imported, 'MEMORY.md').content, file(initial, 'MEMORY.md').content);
  store.deleteRecord(user, original.id, {}, 'revoke-source');
  assert.doesNotMatch(workspace.context(user, 'tormie', { revision: initial.revision }).data, /Source-linked synthetic personal detail/);
  assert.doesNotMatch(file(workspace.export(user, 'tormie'), 'workspace.manifest.json').content, /Source-linked synthetic personal detail/);
});

test('editing the visible Memory file retains an entry hidden by an unavailable original', t => {
  const { store, agents, user, workspace } = fixture(t);
  const original = store.createRecord(user, { text: 'Synthetic original' }, 'memory-original');
  const entry = { id: randomUUID(), title: 'Linked', enabled: true, text: 'Synthetic linked memory',
    sources: [{ record_id: original.id, version: original.version }] };
  const legacy = agents.readSpace(user);
  agents.writeSpace(user, { ...legacy, expected_version: legacy.version, memory: [entry] }, 'memory-with-source');
  const initial = workspace.snapshot(user, 'tormie');
  assert.match(file(initial, 'MEMORY.md').content, /Synthetic linked memory/);
  const trashed = store.deleteRecord(user, original.id, {}, 'hide-memory-original');
  const visible = workspace.snapshot(user, 'tormie');
  assert.equal(file(visible, 'MEMORY.md').content, '');
  const saved = save(workspace, user, visible, [replacement(visible, 'MEMORY.md', '## New\n\nSynthetic standalone memory')]);
  assert.doesNotMatch(file(saved, 'MEMORY.md').content, /Synthetic linked memory/);
  const kept = agents.readSpace(user).memory.find(item => item.id === entry.id);
  assert.equal(kept?.text, entry.text);
  assert.equal(kept.sources[0].record_id, original.id);
  assert.match(workspace.context(user, 'tormie').data, /Synthetic standalone memory/);
  assert.doesNotMatch(workspace.context(user, 'tormie').data, /Synthetic linked memory/);
  store.restoreRecord(user, original.id, { expected_deleted_at: trashed.deleted_at }, 'restore-memory-original');
  const restored = workspace.context(user, 'tormie');
  assert.match(restored.data, /Synthetic linked memory/);
  assert.equal(restored.manifest.source_refs[0].record_id, original.id);
});

test('keeping an edited Memory draft after a concurrent opt-out preserves the opt-out', t => {
  const { agents, user, workspace } = fixture(t);
  const entry = { id: randomUUID(), title: 'Synthetic preference', text: 'Initial preference', enabled: true, sources: [] };
  const space = agents.readSpace(user);
  agents.writeSpace(user, { ...space, expected_version: space.version, memory: [entry] }, 'enable-memory');
  const opened = workspace.snapshot(user, 'tormie');
  const draft = file(opened, 'MEMORY.md').content.replace(entry.text, 'Edited preference');
  assert.match(draft, /Edited preference/);

  const newer = agents.readSpace(user);
  agents.writeSpace(user, { ...newer, expected_version: newer.version, memory: [{ ...entry, enabled: false }] }, 'disable-memory');
  assert.throws(() => save(workspace, user, opened, [replacement(opened, 'MEMORY.md', draft)]),
    { code: 'workspace_version_conflict' });
  const latest = workspace.snapshot(user, 'tormie');
  assert.equal(file(latest, 'MEMORY.md').content, '');

  save(workspace, user, latest, [replacement(latest, 'MEMORY.md', draft)]);
  const saved = agents.readSpace(user).memory.find(item => item.id === entry.id);
  assert.equal(saved.text, 'Edited preference');
  assert.equal(saved.enabled, false);
  assert.doesNotMatch(workspace.context(user, 'tormie').data, /Edited preference/);
});

test('bootstrap completes once without consuming or regenerating its document', t => {
  const { store, user, workspace } = fixture(t);
  const newUser = store.createUser('new-workspace@example.invalid', 'synthetic-password').id;
  const initial = workspace.snapshot(newUser, 'tormie');
  assert.equal(initial.bootstrap.status, 'pending');
  assert.equal(workspace.snapshot(user, 'tormie').bootstrap.status, 'complete');
  const input = { action: 'complete', expected_revision: initial.revision, changes: [replacement(initial, 'USER.md', 'Ada')] };
  const completed = workspace.bootstrap(newUser, 'tormie', input, 'complete');
  assert.equal(completed.bootstrap.status, 'complete');
  assert.equal(file(completed, 'BOOTSTRAP.md').hash, file(initial, 'BOOTSTRAP.md').hash);
  assert.equal(workspace.bootstrap(newUser, 'tormie', input, 'complete').revision, completed.revision);
  assert.throws(() => workspace.bootstrap(newUser, 'tormie', { ...input, expected_revision: completed.revision }, 'repeat'), { code: 'workspace_bootstrap_complete' });
});

test('a source-bearing heartbeat definition is unavailable to readers without source access', t => {
  const { store, user, workspace } = fixture(t);
  const source = store.createRecord(user, { text: 'A private heartbeat source' }, 'source');
  const initial = workspace.snapshot(user, 'tormie');
  const task = { key: 'weekly', title: 'Read specific note', prompt: 'Private prompt', timezone: 'UTC', hour: 9, minute: 0, weekdays: [5], sources: [{ record_id: source.id, version: source.version }] };
  const content = '# Tasks\n```tormie-heartbeat\n' + JSON.stringify({ tasks: [task] }) + '\n```\n';
  const saved = save(workspace, user, initial, [replacement(initial, 'HEARTBEAT.md', content)]);
  const filtered = workspace.snapshot(user, 'tormie', saved.revision, { allowSources: false, paths: ['HEARTBEAT.md'] });
  assert.doesNotMatch(file(filtered, 'HEARTBEAT.md').content, /Private prompt/);
  assert.doesNotMatch(file(filtered, 'HEARTBEAT.md').content, new RegExp(source.id, 'u'));
  assert.throws(() => workspace.propose(user, 'tormie', { id: 'external', paths: ['HEARTBEAT.md'], allowSources: false }, {
    base_revision: saved.revision, changes: [replacement(filtered, 'HEARTBEAT.md', content)],
  }, 'scoped-proposal'), { code: 'workspace_source_denied' });
});

test('automatic journal entries are bound to an opted-in workspace and a completed message', t => {
  const { store, user, workspace } = fixture(t);
  const date = '2026-11-29';
  const message = store.createMessage(user, { text: 'A synthetic journal source' }, 'message');
  const args = { date, run_id: randomUUID(), message_id: message.id, text: 'Attributed summary' };
  const initial = workspace.snapshot(user, 'tormie');
  assert.equal(workspace.appendJournal(user, 'tormie', args), null);
  const optedIn = workspace.settings(user, 'tormie', { expected_revision: initial.revision, auto_journal: true }, 'settings');
  const result = store.transaction(() => workspace.appendJournal(user, 'tormie', args));
  assert.ok(result.revision > optedIn.revision);
  assert.equal(workspace.appendJournal(user, 'tormie', args), null);
  assert.match(file(workspace.snapshot(user, 'tormie'), `memory/${date}.md`).content, /Attributed summary/);
  assert.equal(file(workspace.snapshot(user, 'tormie', undefined, { allowSources: false }), `memory/${date}.md`).content, '');
  const archive = workspace.export(user, 'tormie');
  const latest = workspace.snapshot(user, 'tormie');
  assert.equal(workspace.import(user, 'tormie', { expected_revision: latest.revision, files: archive.files }, 'same-import').revision, latest.revision);
});

test('approved note-derived journal, blog, and Memory content preserves source eligibility', t => {
  const { store, user, workspace } = fixture(t);
  const original = store.createRecord(user, { text: 'Synthetic proposal evidence' }, 'source');
  const initial = workspace.snapshot(user, 'tormie');
  const paths = ['MEMORY.md', 'memory/2026-11-29.md', 'blogs/insight.md'];
  const actor = { id: 'scoped-synthetic-agent', paths, allowSources: true };
  const proposal = workspace.propose(user, 'tormie', actor, {
    base_revision: initial.revision,
    changes: [
      replacement(initial, paths[0], 'Remember this detail'),
      { op: 'create', path: paths[1], content: 'Daily insight' },
      { op: 'create', path: paths[2], content: 'Draft insight' },
    ],
    sources: [{ record_id: original.id, version: original.version }],
  }, 'propose-with-evidence');
  const result = workspace.review(user, 'tormie', proposal.id, { action: 'approve', expected_revision: initial.revision, proposal_version: proposal.version }, 'approve-evidence');
  const approved = workspace.snapshot(user, 'tormie', result.revision, { paths, includeEvidence: true });
  assert.equal(approved.files.length, 3);
  for (const item of approved.files) {
    assert.ok(item.content);
    assert.equal(item.source_refs[0]?.record_id, original.id);
  }
  const limited = workspace.snapshot(user, 'tormie', result.revision, {paths:['MEMORY.md'], allowSources:false});
  assert.equal(file(limited, 'MEMORY.md').content, '');
  assert.throws(() => workspace.propose(user, 'tormie', {...actor,allowSources:false}, {
    base_revision:result.revision,
    changes:[replacement(limited,'MEMORY.md','A view missing its sources')],
  },'partial-memory'), {code:'workspace_source_denied'});
  assert.equal(file(workspace.snapshot(user, 'tormie'), 'MEMORY.md').content,file(approved,'MEMORY.md').content);
  store.deleteRecord(user, original.id, {}, 'revoke-evidence');
  assert.ok(workspace.snapshot(user, 'tormie', result.revision, { paths }).files.every(item => !item.content));
});

test('selected immutable Skills and tool descriptors use live authority without activating Markdown drafts', t => {
  const { store, agents, user, workspace } = fixture(t);
  const cardTools = new CardToolRoutes({ store, agents, defaultTormieAccess: true });
  const conversationTools = new ConversationTools(store, agents);
  const connections = createConnectionRoutes({ store, agents, config: { directory: store.directory } });
  const library = new CapabilityLibrary({ store, agents, cardTools, conversationTools, connections });
  workspace.capabilities = library;
  const skill = library.skills.create(user, { name: 'Reviewed example', instructions: 'Use this structure.', resources: [{ path: 'references/sample.md', text: 'Exact reviewed text.' }] }, 'skill');
  const portablePath = `skills/${skill.id}/references/sample.md`;
  const toolPath = 'tools/card.json';
  const inertPath = 'tools/unapproved.json';
  const draftPath = 'skills/draft/SKILL.md';
  const initial = workspace.snapshot(user, 'tormie');
  const saved = save(workspace, user, initial, [
    { op: 'create', path: toolPath, content: JSON.stringify({ connection_id: 'tormie-cards', tool_id: 'tormie_notes_search' }) },
    { op: 'create', path: inertPath, content: JSON.stringify({ connection_id: 'unapproved', tool_id: 'search' }) },
    { op: 'create', path: draftPath, content: 'An unselected Skill draft.' },
  ]);
  assert.equal(file(saved, inertPath).binding.status, 'draft');
  assert.ok(file(saved, draftPath));
  const prior = library.getAgent(user, 'tormie');
  const updated = library.saveAgent(user, 'tormie', { expected_revision: prior.revision, mode: 'custom', setup: { ...prior.setup, skills: [{ id: skill.id, version: skill.version }] } }, 'select');
  const options = { paths: ['skills/*', 'tools/*'], liveBindings: true, metadataOnly: true, capabilityManifest: updated.manifest };
  const active = workspace.snapshot(user, 'tormie', saved.revision, options);
  assert.equal(file(active, toolPath).binding.tool_id, 'tormie_notes_search');
  assert.equal(file(active, inertPath), undefined);
  assert.equal(file(active, draftPath), undefined);
  assert.equal(file(active, portablePath).binding.version, skill.version);
  const resource = file(workspace.snapshot(user, 'tormie', saved.revision, { ...options, paths: [portablePath], metadataOnly: false }), portablePath);
  assert.equal(resource.content, 'Exact reviewed text.');
  assert.ok(resource.virtual);
  const archive = workspace.export(user, 'tormie');
  const exported = JSON.parse(file(archive, 'workspace.manifest.json').content);
  assert.deepEqual(exported.skills.find(entry => entry.id === skill.id), {
    id: skill.id, version: skill.version, hash: skill.hash, status: 'included', files: [`skills/${skill.id}/SKILL.md`, portablePath],
  });
  assert.equal(file(archive, portablePath).content, resource.content);
  const copy = agents.create(user, { name: 'Import target' }, 'portable-skills-copy');
  const copyWorkspace = workspace.snapshot(user, copy.id);
  const imported = workspace.import(user, copy.id, { expected_revision: copyWorkspace.revision, files: archive.files }, 'portable-skills-import');
  assert.equal(file(imported, portablePath).content, resource.content);
  assert.deepEqual(library.resolve(user, copy.id).skills, []);
  assert.equal(file(workspace.snapshot(user, copy.id, imported.revision, { paths: [portablePath], liveBindings: true }), portablePath), undefined);
  const newer = library.skills.update(user, skill.id, { expected_version: 1, name: skill.name, instructions: 'Use the updated structure.', resources: [{ path: 'references/sample.md', text: resource.content }, { path: 'references/long.md', text: 'x'.repeat(40000) }] }, 'new-skill-version');
  assert.equal(file(workspace.snapshot(user, 'tormie', saved.revision, options), portablePath).binding.version, 1);
  const selected = library.saveAgent(user, 'tormie', { expected_revision: updated.revision, mode: 'custom', setup: { ...updated.setup, skills: [{ id: newer.id, version: newer.version }] } }, 'select-new-skill');
  const newerResource = file(workspace.snapshot(user, 'tormie', saved.revision, { ...options, capabilityManifest: selected.manifest }), portablePath);
  assert.equal(newerResource.content_hash, resource.content_hash);
  assert.notEqual(newerResource.hash, resource.hash);
  const collision = save(workspace, user, saved, [{ op: 'create', path: `skills/${skill.id}/SKILL.md`, content: 'Owner draft' }]);
  const conflictingArchive = workspace.export(user, 'tormie');
  assert.equal(file(conflictingArchive, `skills/${skill.id}/SKILL.md`).content, 'Owner draft');
  assert.equal(file(conflictingArchive, portablePath), undefined);
  assert.equal(JSON.parse(file(conflictingArchive, 'workspace.manifest.json').content).skills[0].reason, 'stored_path_conflict');
  save(workspace, user, collision, [
    { op: 'delete', path: `skills/${skill.id}/SKILL.md`, base_hash: file(collision, `skills/${skill.id}/SKILL.md`).hash },
    ...Array.from({ length: 16 }, (_, index) => ({ op: 'create', path: `blogs/fill-${index}.md`, content: 'x'.repeat(64000) })),
  ]);
  const crowded = workspace.export(user, 'tormie');
  assert.equal(file(crowded, portablePath), undefined);
  assert.equal(JSON.parse(file(crowded, 'workspace.manifest.json').content).skills[0].reason, 'workspace_limit');
  const crowdedCopy = agents.create(user, { name: 'Second import target' }, 'portable-skills-crowded-copy');
  const crowdedStart = workspace.snapshot(user, crowdedCopy.id);
  assert.equal(workspace.import(user, crowdedCopy.id, { expected_revision: crowdedStart.revision, files: crowded.files }, 'portable-skills-crowded-import').files.length, crowded.files.length - 1);
  library.saveAgent(user, 'tormie', { expected_revision: selected.revision, mode: 'none' }, 'revoke-capabilities');
  assert.throws(() => workspace.snapshot(user, 'tormie', saved.revision, options), { code: 'capability_permission_changed' });
  assert.deepEqual(workspace.snapshot(user, 'tormie', saved.revision, { ...options, capabilityManifest: undefined }).files, []);
  assert.ok(file(workspace.snapshot(user, 'tormie'), inertPath));
});

test('a reviewed Memory patch changes only entries read at the pinned revision', t => {
  const { user, workspace, store } = fixture(t);
  const path = 'MEMORY.md';
  const current = () => workspace.snapshot(user, 'tormie');
  const initial = current();
  const [one, two, three] = [randomUUID(), randomUUID(), randomUUID()];
  const section = (id, text) => `<!-- tormie-entry:${id} -->\n## Rule\n\n${text}`;
  const untouched = section(three, 'Unrelated writing rule');
  const before = [section(one, '🌱 用晨光开头'), section(two, 'Retire me'), untouched].join('\n\n');
  const snap = save(workspace, user, initial, [replacement(initial, path, before)]);
  const input = { agent_id:'tormie', workspace_selection:{revision:snap.revision},
    workspace_tools_authorized:true, space_sources_authorized:true, workspace_tool_reads:[] };
  const tools = new RunWorkspaceTools({store,workspace}, {id:randomUUID(), user_id:user}, input);
  const read = (offset, limit) => {
    const args = { action:'read', path, offset, limit };
    const result = tools.invoke(args);
    input.workspace_tool_reads.push({arguments:args, proof:tools.proof(result)});
    return result.next_offset;
  };
  const edits = [{op:'update',id:one,text:'用暮色开头'}, {op:'remove',id:two}, {op:'add',title:'Future',text:'Keep footnotes'}];
  const memory = {base_hash:file(snap,path).hash, edits};
  const patch = {action:'propose', memory};
  const malformed = {code:'invalid_workspace_memory'};
  assert.throws(() => tools.invoke(patch), malformed);
  const offset = read(0, 65);
  assert.throws(() => tools.invoke(patch), malformed);
  const end = Array.from(before.split(untouched)[0]).length;
  read(offset, end-offset);
  for (const invalid of [
    [...edits, edits[0]], [{op:'remove',id:three}], [{op:'remove',id:randomUUID()}],
    [{op:'add',title:'Bad',text:section(three,'Injected')}], [{op:'add',title:'Bad\n# Title',text:'test'}],
    [{op:'update',id:one,text:'x',other:true}], [{op:'add',title:'Overflow',text:'x\n'.repeat(300)}],
  ]) assert.throws(() => tools.invoke({...patch,memory:{...memory,edits:invalid}}), malformed);
  assert.throws(() => tools.invoke({...patch,memory:{...memory,base_hash:'a'.repeat(64)}}), {code:'workspace_file_conflict'});
  assert.throws(() => tools.invoke({...patch,changes:[]}), {code:'invalid_workspace_arguments'});
  input.workspace_proposal_only = true;
  assert.throws(() => tools.invoke(patch), {code:'invalid_workspace_arguments'});
  input.workspace_proposal_only = false;
  const {proposal} = tools.invoke(patch);
  assert.equal(proposal.status, 'pending');
  assert.equal(tools.invoke(patch).proposal.id,proposal.id);
  assert.equal(file(current(),path).content,before);
  const approval = {action:'approve',expected_revision:snap.revision,proposal_version:proposal.version};
  assert.equal(workspace.review(user,'tormie',proposal.id,approval,'approve-patch').status,'approved');
  const after = file(current(),path).content;
  assert.ok(after.startsWith(section(one,'用暮色开头')+'\n\n'+untouched+'\n\n'));
  assert.ok(after.endsWith('## Future\n\nKeep footnotes'));
  assert.ok(!after.includes(two));
  assert.throws(() => tools.invoke(patch), {code:'workspace_content_withdrawn'});
});
