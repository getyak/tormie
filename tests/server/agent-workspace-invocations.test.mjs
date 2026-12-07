import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { RunService } from '../../server/runs.mjs';
import { AgentTaskService } from '../../server/agent-tasks.mjs';
import { AgentWorkspace } from '../../server/agent-workspace.mjs';
import { RunWorkspaceTools } from '../../server/run-workspace-tools.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-workspace-run-'));
  const store = new Store(directory);
  const user = store.createUser('synthetic-workspace@example.invalid', 'synthetic-password').id;
  const runs = new RunService({ store, config: { ai: {} } });
  let revision = 1, revoked = false;
  runs.workspace = {
    current: () => ({ revision, settings: { timezone: 'UTC', auto_journal: false } }),
    snapshot: () => ({ revision, settings: { timezone: 'UTC', auto_journal: false } }),
    context: (owner, agent, options) => ({
      revision: options.revision,
      instructions: 'SOUL_REVISION_' + (options.instructionRevision ?? options.revision),
      data: 'USER_REVISION_' + options.revision,
      manifest: { agent_id: agent, revision: options.revision, purpose: options.purpose,
        files: revoked ? [] : [{ path: 'MEMORY.md', status: 'included' }], source_refs: [] }
    })
  };
  runs.agents.contexts.agentWorkspace = runs.workspace;
  let receipt = 0;
  const send = (text, options = {}) => {
    const { conversation_id = runs.agents.sharedConversation(user).id, ...runOptions } = options;
    const message = store.createMessage(user, { text, conversation_id }, 'synthetic-send-' + (++receipt));
    const run = runs.insert(user, { kind: 'conversation', conversation_id, message_id: message.id,
      include_space: true, include_workspace: true, space_sources_authorized: true, ...runOptions });
    return runs.owned(user, run.id);
  };
  const compile = row => runs.context(row, JSON.parse(row.input)).messages.map(message => message.content).join('\n');
  t.after(() => { runs.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { store, user, runs, send, compile, nextRevision: () => revision++, revoke: () => { revoked = true; } };
}

test('ordinary and research turns snapshot the same workspace and subsequent runs pick up saved changes', t => {
  const { send, compile, nextRevision } = fixture(t);
  const first = send('Synthetic question');
  nextRevision();
  assert.match(compile(first), /SOUL_REVISION_1/);
  assert.doesNotMatch(compile(first), /SOUL_REVISION_2/);
  const next = send('Synthetic research', { note_research: true });
  const text = compile(next);
  assert.match(text, /SOUL_REVISION_2/);
  assert.match(text, /USER_REVISION_2/);
  assert.match(text, /explicitly sent from Notes search/);
});

test('card discussion keeps the reviewed instruction revision and uses fresh user context', t => {
  const { store, user, runs, send, compile, nextRevision } = fixture(t);
  const record = store.createRecord(user, { text: 'Synthetic card anchor.' }, 'synthetic-card');
  const conversation = runs.agents.contexts.card(user, 'tormie', { record_id: record.id, version: 1 });
  nextRevision();
  const row = send('A card question', { conversation_id: conversation.id });
  assert.match(compile(row), /SOUL_REVISION_1/);
  assert.match(compile(row), /USER_REVISION_2/);
});

test('brief feedback uses workspace documents while keeping out unrelated chat history', t => {
  const { store, user, runs, send, compile } = fixture(t);
  send('UNRELATED_SYNTHETIC_MAIN_TEXT');
  const record = store.createRecord(user, { text: 'Synthetic feedback anchor.' }, 'synthetic-feedback');
  const run = runs.insert(user, { kind: 'feedback', record_id: record.id, include_space: true, include_workspace: true });
  const text = compile(runs.owned(user, run.id));
  assert.match(text, /SOUL_REVISION_1/);
  assert.match(text, /Synthetic feedback anchor/);
  assert.doesNotMatch(text, /UNRELATED_SYNTHETIC_MAIN_TEXT/);
});

test('revoked workspace evidence is withheld from later conversation replay', t => {
  const { store, user, runs, send, compile, revoke } = fixture(t);
  const first=send('Synthetic question');
  store.db.prepare("UPDATE runs SET status='running',lease='synthetic-lease' WHERE id=?").run(first.id);
  compile(runs.owned(user,first.id));
  const answer=store.insertMessage(user, { conversation_id:first.conversation_id, text:'SYNTHETIC_DERIVED_REPLY' }, 'assistant');
  store.db.prepare("UPDATE runs SET status='complete',message_id=? WHERE id=?").run(answer.id,first.id);
  assert.match(compile(send('Continue')), /SYNTHETIC_DERIVED_REPLY/);
  const legacy=compile(send('Legacy scoped API turn',{include_workspace:false}));
  assert.doesNotMatch(legacy, /SOUL_REVISION|USER_REVISION|SYNTHETIC_DERIVED_REPLY/);
  revoke();
  assert.doesNotMatch(compile(send('Continue again')), /SYNTHETIC_DERIVED_REPLY/);
});

test('automatic journal append can verify the completed run and message in the same transaction', t => {
  const { store, user, runs, send }=fixture(t);
  const snapshot=runs.workspace.snapshot;
  runs.workspace.snapshot=(...args)=>({...snapshot(...args),settings:{timezone:'UTC',auto_journal:true}});
  let written=false;
  runs.workspace.appendJournal=(owner,agent,entry)=>{
    assert.equal(owner,user);
    assert.equal(agent,'tormie');
    assert.equal(store.db.isTransaction,true);
    const completed=store.db.prepare('SELECT status,message_id,input FROM runs WHERE user_id=? AND id=?').get(user,entry.run_id);
    assert.equal(completed.status,'complete');
    assert.equal(completed.message_id,entry.message_id);
    assert.ok(JSON.parse(completed.input).workspace_manifest);
    written=true;
  };
  const pending=send('Synthetic journal entry',{include_onboarding:true});
  store.db.prepare("UPDATE runs SET status='running',lease='journal-lease' WHERE id=?").run(pending.id);
  const row=runs.owned(user,pending.id),input=JSON.parse(row.input);
  runs.context(row,input);
  runs.complete(row,input,'Synthetic answer',{});
  assert.equal(written,true);
});

test('legacy schedules retain their original scope until workspace adoption or explicit opt-in', t => {
  const { store, user, runs }=fixture(t);
  const tasks=new AgentTaskService({store,runs});runs.wake=()=>{};
  const definition={title:'Synthetic task',prompt:'Give a brief result.',timezone:'UTC',hour:9,minute:0,weekdays:[1]};
  let configured=false;
  runs.workspace.configured=()=>configured;
  const legacy=tasks.save(user,definition,'legacy-task');
  const first=tasks.runNow(user,legacy.id,'legacy-result');
  assert.equal(JSON.parse(runs.owned(user,first.id).input).workspace_selection,undefined);
  const explicit=tasks.save(user,{...definition,workspace_enabled:true},'explicit-task');
  const second=tasks.runNow(user,explicit.id,'explicit-result');
  assert.ok(JSON.parse(runs.owned(user,second.id).input).workspace_selection);
  configured=true;
  const third=tasks.runNow(user,legacy.id,'adopted-result');
  assert.ok(JSON.parse(runs.owned(user,third.id).input).workspace_selection);
});

test('heartbeat starts paused and a changed definition stops future occurrences', t => {
  const { store, user, runs } = fixture(t);
  const tasks = new AgentTaskService({ store, runs });
  const definition = { key: 'daily-check', title: 'Synthetic check', prompt: 'Summarize the authorized input.',
    timezone: 'UTC', hour: 9, minute: 0, weekdays: [1, 2, 3, 4, 5] };
  const file = (value, revision) => ({ path: 'HEARTBEAT.md', revision,
    content: '# Heartbeat\n\n```tormie-heartbeat\n' + JSON.stringify({ tasks: [value] }) + '\n```\n' });
  let snapshot = { revision: 1, files: [file(definition, 1)] };
  const workspace = { snapshot: () => snapshot };
  const before = tasks.workspaceHeartbeat(user, 'tormie', workspace);
  assert.equal(before[0].enabled, false);
  assert.equal(before[0].task_id, null);
  const enabled = tasks.setWorkspaceHeartbeat(user, 'tormie', 'daily-check',
    { enabled: true, expected_revision: 1 }, 'synthetic-enable', workspace);
  assert.equal(enabled[0].enabled, true);
  assert.ok(tasks.get(user, enabled[0].task_id).next_run_at);
  snapshot = { revision: 2, files: [file({ ...definition, minute: 30 }, 2)] };
  store.transaction(() => tasks.reconcileWorkspaceHeartbeat(user, 'tormie', snapshot.files[0]));
  assert.equal(tasks.workspaceHeartbeat(user, 'tormie', workspace)[0].enabled, false);
  assert.equal(tasks.get(user, enabled[0].task_id).next_run_at, null);
  assert.throws(() => tasks.setWorkspaceHeartbeat(user, 'tormie', 'daily-check',
    { enabled: true, expected_revision: 1 }, 'synthetic-stale-enable', workspace),
  error => error.code === 'workspace_revision_conflict');
});

test('a chat Agent can propose a heartbeat time change and the owner separately enables it', t => {
  const { store, user, runs, send } = fixture(t);
  const workspace = new AgentWorkspace({ store, agents: runs.agents });
  runs.workspace = workspace;
  runs.agents.contexts.agentWorkspace = workspace;
  const tasks = new AgentTaskService({ store, runs });
  workspace.onHeartbeatChange = (owner, agent, file) => tasks.reconcileWorkspaceHeartbeat(owner, agent, file);
  t.after(() => tasks.close());
  const definition = { key: 'write-journal', title: 'Write a journal entry', prompt: 'Offer one brief writing question.',
    timezone: 'UTC', hour: 20, minute: 0, weekdays: [1, 2, 3, 4, 5] };
  const content = task => '```tormie-heartbeat\n' + JSON.stringify({ tasks: [task] }) + '\n```';
  const initial = workspace.snapshot(user, 'tormie');
  const heartbeat = initial.files.find(file => file.path === 'HEARTBEAT.md');
  const setup = workspace.commit(user, 'tormie', { expected_revision: initial.revision,
    changes: [{ op: 'replace', path: heartbeat.path, base_hash: heartbeat.hash, content: content(definition) }] }, 'journal-setup');
  const original = tasks.setWorkspaceHeartbeat(user, 'tormie', definition.key,
    { enabled: true, expected_revision: setup.revision }, 'journal-enable', workspace)[0];

  const row = send('Move my writing reminder to 20:30.');
  const invocation = new RunWorkspaceTools(runs, row, { ...JSON.parse(row.input), workspace_tools_authorized: true });
  const current = workspace.snapshot(user, 'tormie').files.find(file => file.path === 'HEARTBEAT.md');
  const { proposal } = invocation.invoke({ action: 'propose', changes: [
    { op: 'replace', path: current.path, base_hash: current.hash, content: content({ ...definition, minute: 30 }) }
  ] });
  assert.equal(proposal.status, 'pending');
  assert.equal(tasks.get(user, original.task_id).minute, 0);
  assert.equal(tasks.get(user, original.task_id).enabled, true);

  const decision = { action: 'approve', proposal_version: proposal.version, expected_revision: setup.revision };
  assert.equal(workspace.review(user, 'tormie', proposal.id, decision, 'approve-journal').status, 'approved');
  assert.equal(tasks.get(user, original.task_id).next_run_at, null);
  const revised = tasks.workspaceHeartbeat(user, 'tormie', workspace)[0];
  assert.equal(revised.enabled, false);
  assert.throws(() => tasks.setWorkspaceHeartbeat(user, 'tormie', definition.key,
    { enabled: true, expected_revision: setup.revision }, 'journal-stale-enable', workspace),
  error => error.code === 'workspace_revision_conflict');
  const enabled = tasks.setWorkspaceHeartbeat(user, 'tormie', definition.key,
    { enabled: true, expected_revision: workspace.snapshot(user, 'tormie').revision }, 'journal-enable-reviewed', workspace)[0];
  assert.equal(enabled.enabled, true);
  assert.match(tasks.get(user, enabled.task_id).next_run_at, /T20:30:00\.000Z$/);
});

test('a reviewed heartbeat occurrence calls only the scheduled proposal tool and saves an uncommitted draft', async t => {
  const directory=mkdtempSync(join(tmpdir(),'tormie-heartbeat-proposal-'));
  const store=new Store(directory);
  const user=store.createUser('synthetic-heartbeat@example.invalid','synthetic-password').id;
  const responses=[];
  const body=message=>new Response(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}),
    {headers:{'Content-Type':'application/json'}});
  const runs=new RunService({store,config:{ai:{enabled:true,key:'synthetic-key',base_url:'https://synthetic.invalid/v1',model:'synthetic',timeout_ms:2500}},
    fetchImpl:async(_,options)=>{
      const request=JSON.parse(options.body);responses.push(request);
      if(request.messages.some(message=>message.role==='tool'))return body({content:'The synthetic draft is pending approval.'});
      return body({content:null,tool_calls:[{id:'workspace-proposal-1',type:'function',function:{name:'tormie_agent_workspace',
        arguments:JSON.stringify({action:'propose',changes:[{op:'create',path:'blogs/heartbeat.md',content:'Synthetic recurring draft.'}]})}}]});
    }});
  const workspace=new AgentWorkspace({store,agents:runs.agents});runs.workspace=workspace;
  const tasks=new AgentTaskService({store,runs});
  workspace.onHeartbeatChange=(owner,agent,file)=>tasks.reconcileWorkspaceHeartbeat(owner,agent,file);
  t.after(async()=>{tasks.close();await runs.close();store.close();rmSync(directory,{recursive:true,force:true});});
  const initial=workspace.snapshot(user,'tormie');
  const heartbeat=initial.files.find(file=>file.path==='HEARTBEAT.md');
  const definition={key:'write-blog',title:'Review a blog draft',prompt:'Propose a synthetic blog draft for review.',timezone:'UTC',hour:9,minute:0,weekdays:[1]};
  const changed=workspace.commit(user,'tormie',{expected_revision:initial.revision,changes:[{op:'replace',path:heartbeat.path,base_hash:heartbeat.hash,
    content:'```tormie-heartbeat\n'+JSON.stringify({tasks:[definition]})+'\n```'}]},'set-workspace-heartbeat');
  const armed=tasks.setWorkspaceHeartbeat(user,'tormie',definition.key,{enabled:true,expected_revision:changed.revision},'arm-heartbeat',workspace);
  const queued=tasks.runNow(user,armed[0].task_id,'run-heartbeat');
  runs.start();
  let outcome;
  for(let attempt=0;attempt<80;attempt++){
    outcome=runs.get(user,queued.id);
    if(['failed','complete'].includes(outcome.status))break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(outcome.status,'complete',JSON.stringify(outcome.error));
  assert.deepEqual(responses.map(request=>request.tools.map(tool=>tool.function.name)),[['tormie_agent_workspace'],['tormie_agent_workspace']]);
  assert.equal(workspace.proposals(user,'tormie')[0].status,'pending');
  assert.equal(workspace.snapshot(user,'tormie').files.some(file=>file.path==='blogs/heartbeat.md'),false);
});
