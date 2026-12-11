import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, sha } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { RunService } from '../../server/runs.mjs';

const module = await import('../../server/agent-collaboration.mjs');
function fixture(t) {
  assert.equal(typeof module?.AgentCollaboration, 'function', 'The collaboration service must be implemented.');
  const directory = mkdtempSync(join(tmpdir(), 'tormie-collaboration-'));
  const store = new Store(directory);
  const cleanup = [];
  t.after(async () => { for (const work of cleanup) await work(); store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.createUser('collaboration@synthetic.invalid', 'synthetic-password').id;
  const peer = store.createUser('peer@synthetic.invalid', 'synthetic-password').id;
  const session = sha(store.issueSession(user).token), otherSession = sha(store.issueSession(user).token), peerSession = sha(store.issueSession(peer).token);
  const agents = new AgentModule(store), cloud = agents.create(user, { name: 'Synthetic cloud reader' }, 'cloud');
  const record = store.createRecord(user, { text: 'Allowed snippet. HIDDEN ORIGINAL TAIL.', meta: { synthetic: true } }, 'source');
  const sources = store.validateSources(user, [{ record_id: record.id, version: 1, quote: 'Allowed snippet.' }]);
  const conversation = agents.conversation(user);
  const id = randomUUID(), at = new Date().toISOString();
  const input = { agent_id: 'tormie', tools_authorized: true, tool_session_hash: session, sources, tool_state: { tools: [], turns: [], requests: [], model_turns: 1 } };
  store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,lease,created_at,updated_at) VALUES(?,?,?,'conversation',?,'running','parent-lease',?,?)").run(id, user, conversation.id, JSON.stringify(input), at, at);
  let clock = Date.now(), wakes = 0;
  const runs = {
    wake() { wakes++; },
    insert(owner, options) {
      const runID = randomUUID(), conv = agents.conversation(owner, options.agent_id), date = new Date(clock).toISOString();
      store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,created_at,updated_at) VALUES(?,?,?,'delegation',?,'pending',?,?)").run(runID, owner, conv.id, JSON.stringify({ ...options, space_version: agents.snapshot(owner, options.agent_id).space_version }), date, date);
      return this.get(owner, runID);
    },
    get(owner, runID) { const row = store.db.prepare('SELECT * FROM runs WHERE id=? AND user_id=?').get(runID, owner); assert.ok(row); return { ...row, input: undefined }; },
    cancel(owner, runID) { store.db.prepare("UPDATE runs SET status='cancelled' WHERE id=? AND user_id=? AND status IN ('pending','running')").run(runID, owner); return this.get(owner, runID); }
  };
  const service = new module.AgentCollaboration({ store, agents, runs, config: { ai: { enabled: true, key: 'synthetic', base_url: 'https://provider.synthetic.invalid', model: 'synthetic' } }, now: () => clock });
  const local = { id: randomUUID(), name: 'Synthetic Pi', revision: 1, enabled: true, busy: false }, hostID = randomUUID();
  const register = () => service.registerHost(user, session, { host_id: hostID, name: 'Synthetic Mac', agents: [local] });
  const target = 'host:' + hostID + ':' + local.id;
  const invoke = (name, args = {}, key = randomUUID(), approved = true) => service.invokeTool({ user, agent: 'tormie', name, arguments: args, key, runId: id, session_hash: session, approved });
  const delegate = (args = {}, key = randomUUID()) => invoke('tormie_agent_delegate', { target_id: target, prompt: 'Summarize only the supplied synthetic snippet.', sources: [{ record_id: record.id, version: 1 }], ...args }, key);
  function waitFor(result) {
    const row = store.db.prepare('SELECT input FROM runs WHERE id=?').get(id), body = JSON.parse(row.input);
    body.tool_state.requests.push({ id: randomUUID(), call_id: 'delegate-call', connection_id: module.AGENT_CONNECTION_ID, tool: 'tormie_agent_delegate', status: 'waiting_for_agent', delegation_id: result.delegation.id });
    store.db.prepare("UPDATE runs SET status='waiting_for_agent',lease=NULL,input=? WHERE id=?").run(JSON.stringify(body), id);
  }
  return { store, service, agents, user, peer, session, otherSession, peerSession, cloud, record, id, local, hostID, register, target, invoke, delegate, waitFor, runs, cleanup, advance: ms => { clock += ms; }, wakes: () => wakes };
}

test('colloquial Chinese delegation requests still select their exact Agent tool', t => {
  const f = fixture(t);
  const names = query => f.service.searchTools(f.user, 'tormie', query, 5).map(tool => tool.name);
  assert.deepEqual(names('那个任务跑完了吗'), ['tormie_agent_task_status']);
  assert.deepEqual(names('把任务停掉'), ['tormie_agent_task_cancel']);
  assert.deepEqual(names('查看任务状态'), ['tormie_agent_task_status']);
  assert.deepEqual(names('取消那个任务'), ['tormie_agent_task_cancel']);
  assert.deepEqual(names('智能体列表'), ['tormie_agents_list']);
  assert.deepEqual(names('别让那个任务跑了'), ['tormie_agent_task_cancel']);
  // A request that names the English word still scores every Agent tool, so the
  // intended one has to lead rather than stand alone.
  assert.equal(names('让另一个 agent 去处理这件事')[0], 'tormie_agent_delegate');
  assert.equal(names('派个 agent 去')[0], 'tormie_agent_delegate');
  assert.deepEqual(names('别让这个任务跑完'), ['tormie_agent_task_cancel']);
  assert.deepEqual(names('不要让这个任务跑完'), ['tormie_agent_task_cancel']);
  // "代理" also means a network proxy, so a proxy setting is not an Agent.
  assert.deepEqual(names('请设置 HTTP 代理'), []);
  assert.deepEqual(names('列出所有代理服务器'), []);
  assert.deepEqual(names('代理服务器在哪个端口'), []);
  assert.deepEqual(names('把任务交给代理'), ['tormie_agent_delegate']);
  assert.deepEqual(names('今天天气怎么样'), []);
});

test('host availability expires and only the enrolling account and session may update it', async t => {
  const f = fixture(t); f.register();
  const list = () => f.invoke('tormie_agents_list');
  assert.equal((await list()).agents.find(a => a.id === f.target).status, 'online');
  assert.throws(() => f.service.heartbeatHost(f.peer, f.peerSession, f.hostID, {}), e => e.status === 404);
  assert.throws(() => f.service.heartbeatHost(f.user, f.otherSession, f.hostID, {}), e => e.code === 'host_session_mismatch');
  f.advance(45001);
  assert.equal((await list()).agents.find(a => a.id === f.target).status, 'offline');
  f.service.heartbeatHost(f.user, f.session, f.hostID, {});
  assert.equal((await list()).agents.find(a => a.id === f.target).status, 'online');
});

test('delegation requires approval and carries only an admitted quote with one durable receipt', async t => {
  const f = fixture(t); f.register();
  await assert.rejects(f.invoke('tormie_agent_delegate', { target_id: f.target, prompt: 'Synthetic task', sources: [] }, 'denied', false), e => e.code === 'agent_approval_required');
  const accepted = await f.delegate({}, 'exact-receipt');
  assert.equal(accepted.pending, true);
  assert.equal((await f.delegate({}, 'exact-receipt')).delegation.id, accepted.delegation.id);
  await assert.rejects(f.delegate({ prompt: 'Changed task' }, 'exact-receipt'), e => e.code === 'idempotency_mismatch');
  const claimed = f.service.claimTask(f.user, f.session, f.hostID).task;
  assert.equal(claimed.sources[0].quote, 'Allowed snippet.');
  assert.doesNotMatch(JSON.stringify(claimed), /HIDDEN ORIGINAL TAIL|tool_session_hash|parent-lease/);
  assert.equal(f.service.claimTask(f.user, f.session, f.hostID).task, null);
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM messages').get().n, 0);
});

test('sources outside the originating request and invented source quotes are blocked', async t => {
  const f = fixture(t); f.register();
  const other = f.store.createRecord(f.user, { text: 'OTHER ORIGINAL' }, 'other');
  await assert.rejects(f.delegate({ sources: [{ record_id: other.id, version: 1 }] }), e => e.code === 'delegation_source_denied');
  await assert.rejects(f.delegate({ sources: [{ record_id: f.record.id, version: 1, quote: 'HIDDEN ORIGINAL TAIL.' }] }), e => e.code === 'delegation_source_denied');
  await assert.rejects(f.delegate({ sources: [{ record_id: f.record.id, version: 1, source_hash: 'wrong' }] }), e => e.code === 'delegation_source_denied');
});

test('one confirmed local outcome resumes its parent once and rejects changed outcomes or leases', async t => {
  const f = fixture(t); f.register(); const accepted = await f.delegate(); f.waitFor(accepted);
  const claimed = f.service.claimTask(f.user, f.session, f.hostID).task;
  assert.throws(() => f.service.completeTask(f.user, f.otherSession, f.hostID, claimed.id, { lease_id: claimed.lease_id, status: 'complete', text: 'Wrong session' }), e => e.code === 'host_session_mismatch');
  assert.throws(() => f.service.completeTask(f.user, f.session, f.hostID, claimed.id, { lease_id: randomUUID(), status: 'complete', text: 'Wrong lease' }), e => e.code === 'task_lease_mismatch');
  const payload = { lease_id: claimed.lease_id, status: 'complete', text: 'A real synthetic result.' };
  f.service.completeTask(f.user, f.session, f.hostID, claimed.id, payload);
  f.service.completeTask(f.user, f.session, f.hostID, claimed.id, payload);
  assert.throws(() => f.service.completeTask(f.user, f.session, f.hostID, claimed.id, { ...payload, text: 'Changed outcome' }), e => e.code === 'task_outcome_conflict');
  f.service.reconcile(); f.service.reconcile();
  const parent = f.store.db.prepare('SELECT * FROM runs WHERE id=?').get(f.id), input = JSON.parse(parent.input);
  assert.equal(parent.status, 'pending'); assert.equal(input.tool_state.resume, true);
  assert.equal(input.tool_state.turns.filter(turn => turn.role === 'tool').length, 1);
  assert.match(input.tool_state.turns[0].content, /A real synthetic result/);
  assert.equal(input.tool_state.requests[0].status, 'complete');
});

test('claimed work expires uncertain without replay, and queued stale revisions never dispatch', async t => {
  const f = fixture(t); f.register(); const first = await f.delegate(); f.waitFor(first);
  f.service.claimTask(f.user, f.session, f.hostID); f.advance(300001); f.service.reconcile();
  assert.equal(f.service.getTask(f.user, first.delegation.id).status, 'uncertain');
  f.service.heartbeatHost(f.user, f.session, f.hostID, { agents: [{ ...f.local, revision: 2 }] });
  f.store.db.prepare("UPDATE runs SET status='running',lease='resumed-parent' WHERE id=?").run(f.id);
  const second = await f.delegate();
  f.service.heartbeatHost(f.user, f.session, f.hostID, { agents: [{ ...f.local, revision: 3 }] });
  f.service.reconcile();
  assert.equal(f.service.getTask(f.user, second.delegation.id).status, 'failed');
  assert.equal(f.service.claimTask(f.user, f.session, f.hostID).task, null);
});

test('result metadata cannot expose filesystem paths or session tokens', async t => {
  const f = fixture(t); f.register(); const accepted = await f.delegate(); f.waitFor(accepted);
  const task = f.service.claimTask(f.user, f.session, f.hostID).task;
  assert.throws(() => f.service.completeTask(f.user, f.session, f.hostID, task.id, { lease_id: task.lease_id, status: 'complete', text: 'Result', artifacts: [{ id: randomUUID(), name: 'result.md', size: 4, sha256: 'a'.repeat(64), localPath: '/Users/private/result.md' }] }), e => e.code === 'invalid_agent_outcome');
  const result = f.service.completeTask(f.user, f.session, f.hostID, task.id, { lease_id: task.lease_id, status: 'complete', text: 'Saved /Users/private/result.md with tms_abcdefghijklmnopqrstuvwxyz1234567890' });
  assert.doesNotMatch(JSON.stringify(result), /\/Users\/private|tms_abcdefghijklmnopqrstuvwxyz/);
});

test('source deletion and requester session revocation prevent outcome reuse', async t => {
  const f = fixture(t); f.register(); const accepted = await f.delegate(); f.waitFor(accepted);
  const task = f.service.claimTask(f.user, f.session, f.hostID).task;
  f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), f.record.id);
  assert.throws(() => f.service.completeTask(f.user, f.session, f.hostID, task.id, { lease_id: task.lease_id, status: 'complete', text: 'Should not be admitted' }), e => e.code === 'delegation_source_unavailable');
  f.service.reconcile(); assert.equal(f.service.getTask(f.user, task.id).status, 'uncertain');
  assert.doesNotMatch(f.store.db.prepare('SELECT input FROM runs WHERE id=?').get(f.id).input, /Should not be admitted/);
});

test('parent cancellation requests a real running child stop and queued work is never claimed', async t => {
  const f = fixture(t); f.register(); const accepted = await f.delegate(); f.waitFor(accepted);
  const task = f.service.claimTask(f.user, f.session, f.hostID).task;
  f.store.db.prepare("UPDATE runs SET status='cancelled' WHERE id=?").run(f.id); f.service.reconcile();
  assert.equal(f.service.getTask(f.user, task.id).status, 'cancel_requested');
  assert.ok(f.service.heartbeatHost(f.user, f.session, f.hostID, {}).cancel_task_ids.includes(task.id));
  f.service.completeTask(f.user, f.session, f.hostID, task.id, { lease_id: task.lease_id, status: 'cancelled' });
  f.service.reconcile(); assert.equal(f.service.getTask(f.user, task.id).status, 'cancelled');
  assert.equal(f.store.db.prepare('SELECT status FROM runs WHERE id=?').get(f.id).status, 'cancelled');
});

test('cloud child results durably resume a released parent without a fabricated human message', async t => {
  const f = fixture(t); const accepted = await f.delegate({ target_id: 'cloud:' + f.cloud.id }); f.waitFor(accepted);
  const task = f.service.getTask(f.user, accepted.delegation.id);
  assert.ok(task.child_run_id); assert.equal(f.store.db.prepare('SELECT count(*) n FROM messages').get().n, 0);
  f.store.db.prepare("UPDATE runs SET status='complete',partial_text='Actual cloud synthetic answer' WHERE id=?").run(task.child_run_id);
  f.service.reconcile();
  const parent = f.store.db.prepare('SELECT status,input FROM runs WHERE id=?').get(f.id);
  assert.equal(parent.status, 'pending'); assert.match(parent.input, /Actual cloud synthetic answer/);
});

test('recursive delegation, revoked login and cross-account task reads are refused', async t => {
  const f = fixture(t); f.register(); const accepted = await f.delegate();
  assert.throws(() => f.service.getTask(f.peer, accepted.delegation.id), e => e.status === 404);
  f.store.db.prepare("UPDATE runs SET kind='delegation' WHERE id=?").run(f.id);
  await assert.rejects(f.delegate(), e => e.code === 'delegation_depth_exceeded');
  f.store.db.prepare("UPDATE runs SET kind='conversation' WHERE id=?").run(f.id);
  f.store.db.prepare('DELETE FROM sessions WHERE hash=?').run(f.session);
  await assert.rejects(f.delegate(), e => e.code === 'agent_session_expired');
});

test('queued cancellation never dispatches and host revocation cannot silently requeue claimed work', async t => {
  const f = fixture(t); f.register(); const accepted = await f.delegate(); f.waitFor(accepted);
  f.store.db.prepare("UPDATE runs SET status='cancelled' WHERE id=?").run(f.id); f.service.reconcile();
  assert.equal(f.service.getTask(f.user, accepted.delegation.id).status, 'cancelled');
  assert.equal(f.service.claimTask(f.user, f.session, f.hostID).task, null);
  f.store.db.prepare("UPDATE runs SET status='running' WHERE id=?").run(f.id);
  const claimed = await f.delegate(); f.service.claimTask(f.user, f.session, f.hostID);
  f.service.revokeHost(f.user, f.session, f.hostID);
  assert.equal(f.service.getTask(f.user, claimed.delegation.id).status, 'uncertain');
  assert.throws(() => f.service.claimTask(f.user, f.session, f.hostID), e => e.code === 'host_revoked');
});

test('four live tasks are bounded and revoked requester authority stops cloud work', async t => {
  const f = fixture(t); f.register();
  for (let i = 0; i < 4; i++) await f.delegate();
  await assert.rejects(f.delegate(), e => e.code === 'delegation_limit');
  f.store.db.prepare('DELETE FROM sessions WHERE hash=?').run(f.session); f.service.reconcile();
  assert.equal(f.store.db.prepare("SELECT count(*) n FROM agent_delegations WHERE status IN ('queued','running','cancel_requested')").get().n, 0);
});

test('a Mac may report an interrupted execution as uncertain and directory shows actual claimed work busy', async t => {
  const f = fixture(t); f.register(); const accepted = await f.delegate(); f.waitFor(accepted);
  const task = f.service.claimTask(f.user, f.session, f.hostID).task;
  assert.equal(f.service.listAgents(f.user).find(agent => agent.id === f.target).status, 'busy');
  f.service.completeTask(f.user, f.session, f.hostID, task.id, { lease_id: task.lease_id, status: 'uncertain', error: 'Local execution was interrupted; inspect the result.' });
  assert.equal(f.service.getTask(f.user, task.id).status, 'uncertain');
  const parent = JSON.parse(f.store.db.prepare('SELECT input FROM runs WHERE id=?').get(f.id).input);
  assert.equal(parent.tool_state.requests[0].status, 'failed');
  assert.match(parent.tool_state.turns[0].content, /uncertain/);
});

test('a periodic reconciler restores a parent after cloud completion without busy polling', async t => {
  const f = fixture(t), accepted = await f.delegate({ target_id: 'cloud:' + f.cloud.id }); f.waitFor(accepted);
  t.after(() => f.service.close()); f.service.start(); f.service.start();
  const task = f.service.getTask(f.user, accepted.delegation.id);
  f.store.db.prepare("UPDATE runs SET status='complete',partial_text='Timer-confirmed synthetic answer' WHERE id=?").run(task.child_run_id);
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(f.store.db.prepare('SELECT status FROM runs WHERE id=?').get(f.id).status, 'pending');
  assert.equal(f.service.getTask(f.user, task.id).status, 'complete');
});

test('an installed but unready Pi remains distinct from an explicitly paused Agent', async t => {
  const f = fixture(t); f.register();
  f.service.heartbeatHost(f.user, f.session, f.hostID, { agents: [{ ...f.local, ready: false }] });
  assert.equal(f.service.listAgents(f.user).find(agent => agent.id === f.target).status, 'unavailable');
  await assert.rejects(f.delegate(), e => e.code === 'agent_unavailable');
  f.service.heartbeatHost(f.user, f.session, f.hostID, { agents: [{ ...f.local, enabled: false, ready: true }] });
  assert.equal(f.service.listAgents(f.user).find(agent => agent.id === f.target).status, 'paused');
});

test('one real RunService worker finishes its cloud child and resumes the original tool call', async t => {
  const f = fixture(t); f.store.db.prepare('DELETE FROM runs WHERE id=?').run(f.id);
  const config = { ai: { enabled: true, key: 'synthetic', base_url: 'http://127.0.0.1:1', model: 'synthetic', concurrency: 1, input_budget: 36000, timeout_ms: 10000 } };
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body), toolTurns = body.messages.filter(message => message.role === 'tool');
    let message;
    if (!body.tools?.some(tool => tool.function.name === 'search_tools')) {
      assert.match(JSON.stringify(body.messages), /Summarize the selected synthetic snippet\./);
      message = { role: 'assistant', content: 'Confirmed synthetic child answer.' };
    }
    else if (!toolTurns.length) message = { role: 'assistant', content: null, tool_calls: [{ id: 'find-agents', type: 'function', function: { name: 'search_tools', arguments: JSON.stringify({ query: 'delegate agent', limit: 4 }) } }] };
    else if (JSON.parse(toolTurns.at(-1).content).discovery_only) message = { role: 'assistant', content: null, tool_calls: [{ id: 'delegate-child', type: 'function', function: { name: 'tormie_agent_delegate', arguments: JSON.stringify({ target_id: 'cloud:' + f.cloud.id, prompt: 'Summarize the selected synthetic snippet.', sources: [{ record_id: f.record.id, version: 1 }] }) } }] };
    else message = { role: 'assistant', content: 'I received: Confirmed synthetic child answer.' };
    return new Response(JSON.stringify({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] }), { headers: { 'Content-Type': 'application/json' } });
  };
  const runs = new RunService({ store: f.store, agents: f.agents, config, connections: { searchTools: () => [] }, agentTools: f.service, fetchImpl });
  f.service.setRuns(runs); f.cleanup.push(async () => { f.service.close(); await runs.close(); });
  const conversation = f.agents.conversation(f.user), sources = f.store.validateSources(f.user, [{ record_id: f.record.id, version: 1, quote: 'Allowed snippet.' }]);
  const message = f.store.createMessage(f.user, { conversation_id: conversation.id, text: 'Ask the other Agent to summarize this synthetic excerpt.', sources }, 'real-parent-message');
  const parent = runs.insert(f.user, { kind: 'conversation', conversation_id: conversation.id, message_id: message.id, sources, tools_authorized: true, tool_session_hash: f.session, agent_id: 'tormie' });
  runs.start(); f.service.start();
  const until = async predicate => { const began = Date.now(); while (!predicate()) { if (Date.now() - began > 8000) assert.fail('The single worker did not make progress.'); await new Promise(resolve => setTimeout(resolve, 20)); } };
  await until(() => runs.get(f.user, parent.id).status === 'awaiting_approval');
  const request = JSON.parse(runs.owned(f.user, parent.id).input).tool_state.requests[0];
  runs.decideTool(f.user, parent.id, request.id, true, 'approve-cloud-child', f.session);
  await until(() => runs.get(f.user, parent.id).status === 'complete');
  assert.match(runs.get(f.user, parent.id).partial_text, /Confirmed synthetic child answer/);
  assert.equal(f.store.db.prepare("SELECT count(*) n FROM runs WHERE kind='delegation' AND status='complete'").get().n, 1);
  assert.equal(f.store.db.prepare("SELECT count(*) n FROM messages WHERE role='user'").get().n, 1);
});

test('a previously completed task cannot supply deleted source evidence to a later model request', async t => {
  const f = fixture(t); f.register(); const accepted = await f.delegate(); f.waitFor(accepted);
  const task = f.service.claimTask(f.user, f.session, f.hostID).task;
  f.service.completeTask(f.user, f.session, f.hostID, task.id, { lease_id: task.lease_id, status: 'complete', text: 'DERIVED SOURCE EVIDENCE' });
  f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), f.record.id);
  const status = await f.invoke('tormie_agent_task_status', { task_id: task.id });
  assert.doesNotMatch(JSON.stringify(status), /DERIVED SOURCE EVIDENCE/);
  assert.equal(status.delegation.status, 'uncertain');
});

test('model continuation bounds large Unicode outcomes while task inspection retains the full confirmed result', async t => {
  const f = fixture(t); f.register(); const accepted = await f.delegate(); f.waitFor(accepted);
  const task = f.service.claimTask(f.user, f.session, f.hostID).task, full = '🙂'.repeat(3900);
  f.service.completeTask(f.user, f.session, f.hostID, task.id, { lease_id: task.lease_id, status: 'complete', text: full });
  assert.equal(f.service.getTask(f.user, task.id).result.text, full);
  const parent = JSON.parse(f.store.db.prepare('SELECT input FROM runs WHERE id=?').get(f.id).input);
  assert.ok(Buffer.byteLength(JSON.stringify(parent.tool_state.requests[0].result)) <= 5600);
  assert.ok(Buffer.byteLength(parent.tool_state.turns[0].content) <= 5600);
  const read = await f.invoke('tormie_agent_task_status', { task_id: task.id });
  assert.ok(Buffer.byteLength(JSON.stringify(read)) <= 5600);
  assert.equal(read.delegation.result.truncated, true);
  assert.doesNotMatch(read.delegation.result.text, /\uFFFD|[\uD800-\uDBFF]$/u);
});

test('model result budgets include JSON escaping rather than only raw text bytes', async t => {
  const f = fixture(t); f.register(); const accepted = await f.delegate();
  const task = f.service.claimTask(f.user, f.session, f.hostID).task;
  f.service.completeTask(f.user, f.session, f.hostID, task.id, { lease_id: task.lease_id, status: 'complete', text: '"\n'.repeat(5000) + 'Synthetic result' });
  const read = await f.invoke('tormie_agent_task_status', { task_id: task.id });
  assert.ok(Buffer.byteLength(JSON.stringify(read)) <= 5600);
  assert.equal(read.delegation.result.truncated, true);
});

for (const invalidation of ['requester_session', 'source', 'target_revision', 'deadline']) {
  test(`invalid ${invalidation} keeps a durable Mac stop request after parent continuation`, async t => {
    const f = fixture(t);
    f.service.registerHost(f.user, f.otherSession, { host_id: f.hostID, name: 'Synthetic independently signed-in Mac', agents: [f.local] });
    const accepted = await f.delegate(); f.waitFor(accepted);
    const task = f.service.claimTask(f.user, f.otherSession, f.hostID).task;
    if (invalidation === 'requester_session') f.store.db.prepare('DELETE FROM sessions WHERE hash=?').run(f.session);
    else if (invalidation === 'source') f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), f.record.id);
    else if (invalidation === 'target_revision') f.service.heartbeatHost(f.user, f.otherSession, f.hostID, { agents: [{ ...f.local, revision: 2 }] });
    else f.advance(300001);
    f.service.reconcile();
    assert.equal(f.service.getTask(f.user, task.id).status, 'uncertain');
    const parentBeforeAck = f.store.db.prepare('SELECT status,input FROM runs WHERE id=?').get(f.id);
    assert.equal(parentBeforeAck.status, invalidation === 'requester_session' ? 'cancelled' : 'pending');
    assert.ok(f.service.heartbeatHost(f.user, f.otherSession, f.hostID, {}).cancel_task_ids.includes(task.id));
    assert.ok(f.service.heartbeatHost(f.user, f.otherSession, f.hostID, {}).cancel_task_ids.includes(task.id));
    assert.throws(() => f.service.completeTask(f.user, f.otherSession, f.hostID, task.id, { lease_id: randomUUID(), status: 'cancelled' }), e => e.code === 'task_lease_mismatch');
    const ack = { lease_id: task.lease_id, status: 'cancelled' };
    const after = f.service.completeTask(f.user, f.otherSession, f.hostID, task.id, ack);
    assert.equal(after.status, 'uncertain');
    f.service.completeTask(f.user, f.otherSession, f.hostID, task.id, ack);
    f.service.reconcile();
    assert.deepEqual(f.store.db.prepare('SELECT status,input FROM runs WHERE id=?').get(f.id), parentBeforeAck);
    assert.ok(!f.service.heartbeatHost(f.user, f.otherSession, f.hostID, {}).cancel_task_ids.includes(task.id));
    // A late success is only an acknowledgement that execution ended. Neither
    // its text nor arbitrary artifacts can restore authority to use the result.
    const ignored = f.service.completeTask(f.user, f.otherSession, f.hostID, task.id, { lease_id: task.lease_id, status: 'complete', text: 'UNAUTHORIZED LATE OUTCOME', artifacts: [{ localPath: '/Users/private/late.md' }] });
    assert.equal(ignored.status, 'uncertain');
    const stored = f.store.db.prepare('SELECT * FROM agent_delegations WHERE id=?').get(task.id);
    assert.doesNotMatch(JSON.stringify(stored), /UNAUTHORIZED LATE OUTCOME|private\/late/);
  });
}

test('legacy uncertain claimed tasks gain persistent stop requests and acknowledged stops stay cleared across restart', async t => {
  const f = fixture(t);
  f.service.registerHost(f.user, f.otherSession, { host_id: f.hostID, name: 'Synthetic Mac', agents: [f.local] });
  const accepted = await f.delegate(); f.waitFor(accepted);
  const task = f.service.claimTask(f.user, f.otherSession, f.hostID).task;
  f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), f.record.id); f.service.reconcile();
  assert.ok(f.service.heartbeatHost(f.user, f.otherSession, f.hostID, {}).cancel_task_ids.includes(task.id));
  f.store.db.exec('ALTER TABLE agent_delegations DROP COLUMN stop_requested; ALTER TABLE agent_delegations DROP COLUMN stop_acknowledged;');
  const restored = new module.AgentCollaboration({ store: f.store, agents: f.agents, runs: f.runs });
  assert.ok(restored.heartbeatHost(f.user, f.otherSession, f.hostID, {}).cancel_task_ids.includes(task.id));
  restored.completeTask(f.user, f.otherSession, f.hostID, task.id, { lease_id: task.lease_id, status: 'cancelled' });
  const reopened = new module.AgentCollaboration({ store: f.store, agents: f.agents, runs: f.runs });
  assert.ok(!reopened.heartbeatHost(f.user, f.otherSession, f.hostID, {}).cancel_task_ids.includes(task.id));
  assert.equal(reopened.getTask(f.user, task.id).status, 'uncertain');
});

for (const status of ['failed', 'uncertain', 'complete']) {
  test(`a local ${status} racing parent cancellation drains its stop without admitting a stale result`, async t => {
    const f = fixture(t); f.register(); const accepted = await f.delegate(); f.waitFor(accepted);
    const task = f.service.claimTask(f.user, f.session, f.hostID).task;
    f.store.db.prepare("UPDATE runs SET status='cancelled' WHERE id=?").run(f.id); f.service.reconcile();
    const payload = { lease_id: task.lease_id, status, text: 'STALE OUTCOME AFTER PARENT CANCEL', error: 'Local work stopped.' };
    const outcome = f.service.completeTask(f.user, f.session, f.hostID, task.id, payload);
    assert.equal(outcome.status, 'uncertain');
    assert.ok(!f.service.heartbeatHost(f.user, f.session, f.hostID, {}).cancel_task_ids.includes(task.id));
    f.service.completeTask(f.user, f.session, f.hostID, task.id, payload);
    assert.doesNotMatch(JSON.stringify(f.store.db.prepare('SELECT * FROM agent_delegations WHERE id=?').get(task.id)), /STALE OUTCOME/);
    assert.equal(f.store.db.prepare('SELECT status FROM runs WHERE id=?').get(f.id).status, 'cancelled');
  });
}


test('delegation selects each exact same-version text layer without substituting the caption',t=>{
 const f=fixture(t),recordID=randomUUID();
 const sources=[{record_id:recordID,version:2,coordinate:'original_text',source_hash:'caption-hash',quote:'Synthetic original caption.'},{record_id:recordID,version:2,coordinate:'derived_transcript',source_hash:'transcript-hash',quote:'Synthetic recognized words.'}];
 const service=Object.create(module.AgentCollaboration.prototype);service.store={validateSources:(_user,refs)=>refs};
 const selected=service.selectedSources(f.user,sources.map(({record_id,version,coordinate,source_hash,quote})=>({record_id,version,coordinate,source_hash,quote})),{sources});
 assert.deepEqual(selected,sources);
 assert.equal(service.selectedSources(f.user,[{record_id:recordID,version:2}],{sources})[0].coordinate,'original_text');
 assert.throws(()=>service.selectedSources(f.user,[{record_id:recordID,version:2,coordinate:'derived_transcript',quote:'Synthetic original caption.'}],{sources}),e=>e.code==='delegation_source_denied');
});

test('host revocation retry is idempotent only for its owning account and enrolling session',t=>{
 const f=fixture(t);f.register();assert.deepEqual(f.service.revokeHost(f.user,f.session,f.hostID),{ok:true});assert.deepEqual(f.service.revokeHost(f.user,f.session,f.hostID),{ok:true});assert.throws(()=>f.service.revokeHost(f.user,f.otherSession,f.hostID),e=>e.code==='host_session_mismatch');assert.throws(()=>f.service.revokeHost(f.peer,f.peerSession,f.hostID),e=>e.status===404);assert.throws(()=>f.service.heartbeatHost(f.user,f.session,f.hostID),e=>e.code==='host_revoked');
});
