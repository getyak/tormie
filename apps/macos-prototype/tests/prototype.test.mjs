import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, copyFileSync, chmodSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { checkToolPath, validateWorkspace, recordTags } from '../path-guard.mjs';
import { LocalStore } from '../local-store.mjs';
import { markdown } from '../web/markdown.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('Agent Markdown keeps real tables readable and treats raw HTML as text', () => {
  const result = markdown('| Time | Plan |\n| --- | --- |\n| 10 min | Start gently |\n\n<script>alert(1)</script>\n\n*One quiet step.*');
  assert.match(result, /<table>/); assert.match(result, /<td>10 min<\/td>/); assert.doesNotMatch(result, /<script>/); assert.match(result, /&lt;script&gt;/); assert.match(result, /<em>One quiet step\.<\/em>/);
});

test('workspace guard rejects traversal, symlink escape, unselected Skills and changes to originals', t => {
  const root = mkdtempSync(join(tmpdir(), 'tormie-path-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = join(root, 'work'); const other = join(root, 'other'); mkdirSync(workspace); mkdirSync(other);
  const skill = join(other, 'SKILL.md'); writeFileSync(skill, 'synthetic'); symlinkSync(other, join(workspace, 'link'));
  assert.equal(checkToolPath(workspace, 'write', { path: 'plan.md' }), null);
  assert.ok(checkToolPath(workspace, 'write', { path: '../outside.md' }));
  assert.ok(checkToolPath(workspace, 'write', { path: 'link/outside.md' }));
  assert.ok(checkToolPath(workspace, 'write', { path: '~/outside.md' }));
  assert.ok(checkToolPath(workspace, 'write', { path: '@' + join(other, 'outside.md') }));
  assert.ok(checkToolPath(workspace, 'write', { path: 'file://' + join(other, 'outside.md') }));
  assert.ok(checkToolPath(workspace, 'write', { path: 'a\u00a0b.md' }));
  assert.ok(checkToolPath(workspace, 'edit', { path: '.tormie-inputs/source.json' }));
  assert.ok(checkToolPath(workspace, 'bash', { path: 'anything' }));
  assert.ok(checkToolPath(workspace, 'read', { path: skill }));
  assert.equal(checkToolPath(workspace, 'read', { path: skill }, [skill]), null);
  assert.ok(checkToolPath(workspace, 'write', { path: skill }, [skill]));
  mkdirSync(join(workspace, 'ordinary-inputs')); symlinkSync(join(workspace, 'ordinary-inputs'), join(workspace, '.tormie-inputs'));
  assert.ok(checkToolPath(workspace, 'write', { path: '.tormie-inputs/source.json' }));
  assert.ok(validateWorkspace(root, join(root, 'data'), join(root, 'runtime')));
  mkdirSync(join(root, 'data/sessions'), { recursive: true });
  assert.ok(validateWorkspace(join(root, 'data/sessions'), join(root, 'data'), join(root, 'runtime')));
  assert.equal(validateWorkspace(workspace, join(root, 'data'), join(root, 'runtime')), null);
  assert.equal(recordTags('#reading a note #ideas').has('read'), false);
  assert.equal(recordTags('#read a note').has('read'), true);
});

test('local originals persist exactly; unconfirmed runs recover as interrupted and private runtime fields are omitted', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-store-')); t.after(() => rmSync(directory, { recursive: true, force: true }));
  const store = new LocalStore(directory); const exact = '  original\n\nline\u2028separator  ';
  store.data.records[0].text = exact;
  store.data.runs.push({ id: 'run', status: 'running', profile: { secret: 'never expose' }, artifacts: [{ localPath: 'local', previewPath: 'private', id: 'file' }] });
  store.data.threads.push({ id: 'thread', sessionFile: 'private-session', profile: { skillPaths: ['private-skill'] } }); store.save();
  const recovered = new LocalStore(directory); assert.equal(recovered.data.records[0].text, exact); assert.equal(recovered.data.runs[0].status, 'interrupted');
  const snapshot = recovered.snapshot({}); assert.equal(snapshot.runs[0].profile, undefined); assert.equal(snapshot.runs[0].artifacts[0].localPath, undefined); assert.equal(snapshot.threads[0].sessionFile, undefined); assert.equal(snapshot.threads[0].profile, undefined);
});

test('an unversioned legacy draft after a runtime reset can be reviewed without assuming it belongs to the new runtime',t=>{
 const directory=mkdtempSync(join(tmpdir(),'legacy-reply-draft-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const store=new LocalStore(directory),draft={revision:2,text:'Earlier unsent words',envelope:{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'}};
 store.data.threads.push({id:'legacy',runtimeGeneration:1,replyDraft:draft,messages:[]});store.save();
 const opened=new LocalStore(directory),thread=opened.snapshot({}).threads.find(t=>t.id==='legacy');
 assert.equal(thread.replyDraft,undefined);assert.deepEqual(thread.earlierReplyDraft,draft);
 assert.deepEqual(new LocalStore(directory).data.threads[0].unboundReplyDrafts,[draft]);
});

test('HTTP prototype preserves source, receipts, isolated profile revisions, real result copies and acknowledged cancellation', { timeout: 25000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-http-')); const fake = join(directory, 'pi'); copyFileSync(join(here, 'fake-pi.mjs'), fake); chmodSync(fake, 0o700);
  const child = spawn(process.execPath, [join(here, '../server.mjs')], { env: { ...process.env, PORT: '0', TORMIE_START_DEMO: '1', TORMIE_PROTO_DATA: join(directory, 'data'), TORMIE_PI_BIN: fake }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => { child.kill('SIGTERM'); await Promise.race([once(child, 'exit'), pause(4500)]); rmSync(directory, { recursive: true, force: true }); });
  const url = await new Promise((resolve, reject) => { let text = ''; child.stdout.on('data', bytes => { text += bytes; if (text.includes('\n')) { try { resolve(JSON.parse(text.split('\n')[0]).url); } catch (failure) { reject(failure); } } }); child.on('error', reject); });
  const root = await fetch(url); const cookie = root.headers.get('set-cookie').split(';')[0];
  assert.match(root.headers.get('content-security-policy'), /script-src 'self';/);
  for (const path of ['dist/index.min.js','dist/index.css','dist/js/lute/lute.min.js','dist/js/i18n/en_US.js','LICENSE']) {
    const asset=await fetch(url+'/vendor/vditor/'+path,{headers:{Cookie:cookie}}); assert.equal(asset.status,200); assert.ok((await asset.arrayBuffer()).byteLength>0);
  }
  assert.equal((await fetch(url+'/vendor/vditor/package.json',{headers:{Cookie:cookie}})).status,404);
  assert.equal((await fetch(url+'/vendor/vditor/dist/index.css')).status,401);
  const parser=await fetch(url+'/vendor/markdown-it/dist/browser/markdown-it.esm.min.mjs',{headers:{Cookie:cookie}});
  assert.equal(parser.status,200); assert.match(parser.headers.get('content-type'),/javascript/);
  assert.equal((await fetch(url+'/vendor/markdown-it/package.json',{headers:{Cookie:cookie}})).status,404);
  async function request(path, body, method = body ? 'POST' : 'GET', overrides = {}) {
    const response = await fetch(url + '/api/' + path, { method, headers: { Cookie: cookie, Origin: url, 'Content-Type': 'application/json', 'X-Tormie-Prototype': '1', 'X-Tormie-Workspace': 'demo', 'X-Tormie-Epoch': '1', ...overrides }, body: body ? JSON.stringify(body) : undefined }); return { status: response.status, data: await response.json() };
  }
  async function until(predicate) { for (let i = 0; i < 150; i++) { const { data } = await request('state'); if (predicate(data)) return data; await pause(25); } throw new Error('State did not settle'); }
  await until(state => state.host.connected);
  assert.equal((await request('state')).data.preferences.replyLanguage,'auto');
  const language=await request('preferences',{replyLanguage:'zh-Hans'},'PATCH');assert.equal(language.status,200);assert.equal(language.data.preferences.replyLanguage,'zh-Hans');assert.equal(language.data.runs.length,0);
  assert.equal((await request('preferences',{replyLanguage:'Inject arbitrary instructions'},'PATCH')).status,400);
  assert.equal((await request('preferences',{replyLanguage:'en'},'PATCH',{'X-Tormie-Workspace':'another-account'})).status,409);
  const inventory = (await request('state')).data.harnesses;
  assert.equal(inventory.find(item => item.kind === 'pi').installed, true);
  assert.equal(inventory.length, 3);
  for (const item of inventory) { assert.equal(item.executable, undefined); assert.equal(item.realpath, undefined); assert.equal(item.errorCode, undefined); }
  assert.equal((await request('agents', { name: 'Blocked' }, 'POST', { Origin: 'https://unrelated.example' })).status, 403);
  const cardOnly = await request('agents', {name:'Cards only fixture',tools:[],quietPlanning:false});assert.equal(cardOnly.status,200);assert.deepEqual(cardOnly.data.state.agents.find(x=>x.id===cardOnly.data.agentId).tools,[]);
  const create = await request('agents', { name: 'Pi fixture', instructions: 'Make useful plans', routing: 'manual', tools: ['read', 'write'] });
  assert.equal(create.status, 200); const agentId = create.data.agentId;
  let state = create.data.state; const record = state.records[0]; const original = record.text;
  const literal=await request('records',{text:'A quote says @Pi, but this is save only.',recipient_agent_ids:[],mentions:[],dispatch_mode:'none',reception:'none',receipt:'literal-at'});
  assert.equal(literal.status,200);assert.equal(literal.data.state.runs.filter(x=>x.recordId===literal.data.recordId).length,0);
  const invalid=await request('records',{text:'@Unknown ask',recipient_agent_ids:['foreign'],mentions:[],dispatch_mode:'single',receipt:'foreign-mention'});assert.equal(invalid.status,400);
  const explicitPayload={text:'@Pi A synthetic authored capture.',recipient_agent_ids:[agentId],mentions:[{agent_id:agentId,display:'Pi',range_utf16:[0,3]}],dispatch_mode:'single',reception:'manual',receipt:'authored-at'};
  const explicit=await request('records',explicitPayload);assert.equal(explicit.status,200);
  const explicitReplay=await request('records',explicitPayload);assert.equal(explicitReplay.data.recordId,explicit.data.recordId);
  assert.equal((await request('records',{...explicitPayload,text:explicitPayload.text+' changed'})).status,409);
  await until(state=>state.runs.some(x=>x.recordId===explicit.data.recordId&&x.status==='completed'));
  const explicitState=(await request('state')).data;assert.equal(explicitState.records.find(x=>x.id===explicit.data.recordId).text,explicitPayload.text);
  assert.deepEqual(explicitState.runs.find(x=>x.recordId===explicit.data.recordId).authoredEnvelope.recipient_agent_ids,[agentId]);

  const first = await request('records/' + record.id + '/invite', { expectedVersion: 1, agentId, receipt: 'invitation' });
  assert.equal(first.data.state.threads.find(x=>x.id===first.data.threadId).sourceLayer,'original_text');
  assert.equal(first.data.state.runs.find(x=>x.id===first.data.runId).replyLanguage,'zh-Hans');
  await request('preferences',{replyLanguage:'en'},'PATCH');
  const duplicate = await request('records/' + record.id + '/invite', { expectedVersion: 1, agentId, receipt: 'another-receipt' });
  assert.equal(first.data.runId, duplicate.data.runId);
  assert.equal((await request('threads/' + first.data.threadId + '/messages', { text: 'Too soon', receipt: 'double' })).status, 409);
  state = await until(state => state.runs.find(run => run.id === first.data.runId)?.status === 'completed');
  const completed = state.runs.find(run => run.id === first.data.runId); assert.equal(completed.artifacts.length, 1); assert.match(completed.text, /\u2028/); assert.equal(state.records.find(item => item.id === record.id).text, original);
  assert.equal(completed.agentRevision, 1);
  assert.equal(completed.replyLanguage,'zh-Hans');
  const languageAgain=await request('records/'+record.id+'/invite',{expectedVersion:1,agentId,receipt:'explicit-new-language'});
  assert.notEqual(languageAgain.data.runId,first.data.runId);assert.equal(languageAgain.data.threadId,first.data.threadId);
  state=await until(value=>value.runs.find(run=>run.id===languageAgain.data.runId)?.status==='completed');assert.equal(state.runs.find(run=>run.id===languageAgain.data.runId).replyLanguage,'en');
  const paused = await request('agents/' + agentId, { enabled: false }, 'PATCH');
  assert.equal(paused.data.agents.find(item => item.id === agentId).revision, 1);
  const resumed = await request('agents/' + agentId, { enabled: true }, 'PATCH');
  assert.equal(resumed.data.agents.find(item => item.id === agentId).revision, 1);
  const artifact = await request('artifacts/' + completed.artifacts[0].id); assert.match(artifact.data.text, /Synthetic output/); assert.equal(artifact.data.sha256.length, 64);
  const runCount = state.runs.length;
  const edited = await request('records/' + record.id, { text: original + '\nA later edit.', expectedVersion: 1 }, 'PATCH');
  assert.equal(edited.data.runs.length, runCount); assert.equal(edited.data.records.find(item => item.id === record.id).version, 2);
  await request('agents/' + agentId, { instructions: 'An updated setup' }, 'PATCH');
  const followup = await request('threads/' + first.data.threadId + '/messages', { text: 'Make it shorter', receipt: 'followup' });
  await until(state => state.runs.find(run => run.id === followup.data.runId)?.status === 'completed');
  const disk = JSON.parse(readFileSync(join(directory, 'data/workspace.json'), 'utf8'));
  assert.equal(disk.runs.find(run => run.id === followup.data.runId).profile.instructions, 'Make useful plans');
  assert.equal(disk.runs.find(run => run.id === followup.data.runId).replyLanguage,'en');
  const prompts=readFileSync(join(directory,'data/workspaces', 'reading-'+agentId.slice(0,8),'.fixture-full-prompts.log'),'utf8');assert.match(prompts,/Simplified Chinese/);assert.match(prompts,/Reply in English/);
  assert.equal(disk.threads.find(thread => thread.id === first.data.threadId).sessionId, 'fixture-session');
  const updated = await request('records/' + record.id + '/again', { expectedVersion: 2, agentId, receipt: 'updated-environment' }); assert.notEqual(updated.data.threadId, first.data.threadId);
  await until(state => state.runs.find(run => run.id === updated.data.runId)?.status === 'completed');
  await request('agents/' + agentId, { routing: 'all' }, 'PATCH');
  const saveOnly = await request('records', { text: 'A private local thought', reception: 'none', receipt: 'save-only' }); assert.equal(saveOnly.data.state.runs.filter(run => run.recordId === saveOnly.data.recordId).length, 0);
  const routed = await request('records', { text: 'A fresh automatic example', reception: 'rules', receipt: 'new-capture' });
  state = await until(state => state.runs.some(run => run.recordId === routed.data.recordId && run.status === 'completed')); assert.equal(state.runs.filter(run => run.recordId === routed.data.recordId).length, 1);
  await request('agents/' + agentId, { routing: 'tags', tags: '#read' }, 'PATCH');
  const prefix = await request('records', { text: '#reading must not match #readiness', reception: 'rules', receipt: 'tag-prefix' });
  assert.equal(prefix.data.state.runs.filter(run => run.recordId === prefix.data.recordId).length, 0);
  const exact = await request('records', { text: '#read this exact-tag example', reception: 'rules', receipt: 'tag-exact' });
  await until(state => state.runs.some(run => run.recordId === exact.data.recordId && run.status === 'completed'));
  const waitRecord = await request('records', { text: 'WAIT for cancellation', reception: 'none', receipt: 'waiting-card' });
  const waiting = await request('records/' + waitRecord.data.recordId + '/invite', { expectedVersion: 1, agentId, receipt: 'waiting' });
  await until(state => state.runs.find(run => run.id === waiting.data.runId)?.activity.some(item => item.label === 'Creating a file' && item.status === 'completed'));
  const stopping = await request('runs/' + waiting.data.runId + '/cancel', {}); assert.equal(stopping.data.runs.find(run => run.id === waiting.data.runId).status, 'cancel_requested');
  state = await until(state => state.runs.find(run => run.id === waiting.data.runId)?.status === 'cancelled'); assert.equal(state.runs.find(run => run.id === waiting.data.runId).artifacts.length, 1);
  const failedRecord = await request('records', { text: 'FAIL this synthetic example', reception: 'none', receipt: 'fail-card' });
  const failed = await request('records/' + failedRecord.data.recordId + '/invite', { expectedVersion: 1, agentId, receipt: 'failed' });
  state = await until(state => state.runs.find(run => run.id === failed.data.runId)?.status === 'failed'); assert.equal(state.runs.find(run => run.id === failed.data.runId).artifacts.length, 0);
  await request('preferences',{replyLanguage:'zh-Hans'},'PATCH');
  const failedReopen=await request('records/'+failedRecord.data.recordId+'/invite',{expectedVersion:1,agentId,receipt:'language-does-not-retry-failed-work'});assert.equal(failedReopen.data.runId,failed.data.runId);
  const startRecord = await request('records', { text: 'Cancel before dispatch', reception: 'none', receipt: 'start-cancel-card' });
  const workspace = state.agents.find(item => item.id === agentId).workspace;
  const promptLog = join(workspace, '.fixture-prompts.log'); const before = existsSync(promptLog) ? readFileSync(promptLog, 'utf8') : '';
  const starting = await request('records/' + startRecord.data.recordId + '/invite', { expectedVersion: 1, agentId, receipt: 'start-cancel' });
  await request('runs/' + starting.data.runId + '/cancel', {});
  await until(state => state.runs.find(run => run.id === starting.data.runId)?.status === 'cancelled');
  assert.equal(readFileSync(promptLog, 'utf8'), before, 'Stopping during connection must not send a model prompt.');
  const partialRecord = await request('records', { text: 'FAIL_AFTER_WRITE synthetic example', reception: 'none', receipt: 'partial-card' });
  const partial = await request('records/' + partialRecord.data.recordId + '/invite', { expectedVersion: 1, agentId, receipt: 'partial' });
  state = await until(state => state.runs.find(run => run.id === partial.data.runId)?.status === 'failed');
  assert.equal(state.runs.find(run => run.id === partial.data.runId).artifacts.length, 1, 'Confirmed writes remain inspectable after a model failure.');
  const alternate = await request('agents', { name: 'Alternate Pi', modelKey: 'fixture/fixture-alt', tools: ['read', 'write'] });
  const altId = alternate.data.agentId;
  const mentionTarget=await request('agents',{name:'Mention recipient',tools:['read','write']});
  const mentionTargetId=mentionTarget.data.agentId;
  const switched=await request('threads/'+first.data.threadId+'/messages',{text:'Compare this exact older source.',recipient_agent_ids:[mentionTargetId],mentions:[],dispatch_mode:'single',record_version:1,receipt:'switch-agent'});
  assert.equal(switched.status,200);assert.notEqual(switched.data.threadId,first.data.threadId);assert.equal(switched.data.state.threads.find(x=>x.id===switched.data.threadId).recordVersion,1);
  assert.equal(switched.data.state.threads.find(x=>x.id===switched.data.threadId).sourceLayer,'original_text');
  await until(state=>state.runs.find(x=>x.id===switched.data.runId)?.status==='completed');
  const branchWorkspace=switched.data.state.agents.find(x=>x.id===mentionTargetId).workspace;
  const firstBranchPrompt=JSON.parse(readFileSync(join(branchWorkspace,'.fixture-full-prompts.log'),'utf8').trim().split('\n')[0]);
  assert.ok(firstBranchPrompt.includes(original));assert.match(firstBranchPrompt,/Record version: 1/);assert.match(firstBranchPrompt,/Compare this exact older source/);

  const selectionFailure = await request('records/' + record.id + '/invite', { expectedVersion: 2, agentId: altId, receipt: 'alt-first' });
  await until(state => state.runs.find(run => run.id === selectionFailure.data.runId)?.status === 'failed');
  const retry = await request('records/' + record.id + '/again', { expectedVersion: 2, agentId: altId, receipt: 'alt-retry' });
  state = await until(state => state.runs.find(run => run.id === retry.data.runId)?.status === 'completed');
  const altWorkspace = state.agents.find(item => item.id === altId).workspace;
  assert.equal(readFileSync(join(altWorkspace, '.fixture-prompts.log'), 'utf8').trim(), 'fixture-alt', 'Retry must initialize the selected model, never inherit the default after failed setup.');
  const nextDefault = await request('agents', {name:'Next successful default',tools:[]});
  assert.equal(nextDefault.data.state.host.model,'fixture-alt');
  assert.equal(nextDefault.data.state.agents.find(item=>item.id===nextDefault.data.agentId).model,'fixture-alt');
  assert.equal(nextDefault.data.state.agents.find(item=>item.id===agentId).model,'fixture-model','Existing Agent configurations stay frozen.');
});
