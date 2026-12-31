import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store.mjs';
import { RunService } from '../../server/runs.mjs';
import { readSse } from '../../server/model-transport.mjs';

const delay = ms => new Promise(done => setTimeout(done, ms));
async function until(predicate) {
  for (let n = 0; n < 1200; n++) { const result = predicate(); if (result) return result; await delay(5); }
  throw new Error('Synthetic run did not reach its expected state.');
}
function fixture(t, fetchImpl, settings = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-runs-'));
  const store = new Store(directory);
  const user = store.createUser('run-synthetic@example.invalid', 'synthetic-password-123');
  const config = { ai: { enabled: true, base_url: 'https://provider.example.invalid/v1', key: 'synthetic-secret-not-for-logs', model: 'synthetic-model', timeout_ms: 10000, input_budget: 12000, output_tokens: 128, concurrency: 2, ...settings } };
  const service = new RunService({ store, config, fetchImpl });
  t.after(async () => { await service.close(); store.close(); rmSync(directory, { recursive: true, force: true }); });
  function enqueue(text = 'Synthetic user message.', sources = []) {
    return store.receipt(user.id, 'synthetic-runs', randomUUID(), { text }, () => {
      const message = store.insertMessage(user.id, { text, sources });
      return service.insert(user.id, { kind: 'conversation', conversation_id: message.conversation_id, message_id: message.id, sources });
    });
  }
  return { store, user, service, enqueue, config };
}
function streamResponse(events, { wait = 0 } = {}) {
  let n = 0;
  return new Response(new ReadableStream({ async pull(controller) { if (wait) await delay(wait); if (n >= events.length) return controller.close(); controller.enqueue(new TextEncoder().encode(events[n++])); } }), { headers: { 'Content-Type': 'text/event-stream' } });
}
const delta = text => `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`;
const stop = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';

test('client timezone reaches the prompt outside the dsh execution engine', async t => {
  const bodies = [];
  const f = fixture(t, async (_url, options) => { bodies.push(JSON.parse(options.body)); return streamResponse([delta('Synthetic timezone reply.'), stop]); });
  const run = f.store.receipt(f.user.id, 'synthetic-runs', randomUUID(), { text: 'Timezone question' }, () => {
    const message = f.store.insertMessage(f.user.id, { text: 'What day is it locally?' });
    return f.service.insert(f.user.id, { kind: 'conversation', conversation_id: message.conversation_id, message_id: message.id, dshClient: { timeZone: 'Asia/Shanghai' } });
  });
  f.service.start();
  const completed = await until(() => { const r = f.service.get(f.user.id, run.id); return r.status === 'complete' && r; });
  assert.equal(completed.partial_text, 'Synthetic timezone reply.');
  const system = bodies[0].messages.find(message => message.role === 'system');
  assert.match(system.content, /Asia\/Shanghai/);
});

test('durable acknowledgement precedes streaming and completion publishes one sourced assistant message', async t => {
  let dispatched;
  const f = fixture(t, async (_url, options) => { dispatched = JSON.parse(options.body); return streamResponse([delta('Synthetic '), delta('reply.'), stop], { wait: 10 }); });
  const record = f.store.createRecord(f.user.id, { text: 'Synthetic original source.' }, 'original');
  const run = f.enqueue(undefined, [{ record_id: record.id, version: 1 }]);
  assert.equal(run.status, 'pending'); assert.equal(dispatched, undefined);
  f.service.start();
  const completed = await until(() => { const r = f.service.get(f.user.id, run.id); return r.status === 'complete' && r; });
  assert.equal(completed.partial_text, 'Synthetic reply.');
  assert.ok(completed.metrics.first_token_ms >= 0);
  const {stages_ms:stages,source_checks:checks}=completed.metrics;
  assert.ok(stages.first_dispatch<=stages.first_headers && stages.first_headers<=stages.first_partial);
  assert.ok(stages.first_partial<=stages.message_written);
  assert.ok(checks.save.count>0 && checks.save.ms>=0);
  assert.equal(f.service.timings.size,0);
  assert.equal(completed.attempt, 1);
  assert.ok(!('input' in completed)); assert.ok(!('lease' in completed));
  assert.equal(dispatched.stream, true); assert.equal(dispatched.max_tokens, 128); assert.ok(!('tools' in dispatched));
  const messages = f.store.listMessages(f.user.id, {}).messages;
  assert.equal(messages.filter(m => m.role === 'assistant').length, 1);
  assert.equal(messages.find(m => m.id === completed.message_id).sources[0].version, 1);
});
test('malformed streams fail safely and a sustained network outage backs off before pausing', async t => {
  let calls = 0;
  const f = fixture(t, async () => { calls++; throw new Error('synthetic-secret-not-for-logs PRIVATE_PROMPT'); });
  const run = f.enqueue(); f.service.start();
  const failed = await until(() => { const r = f.service.get(f.user.id, run.id); return r.status === 'failed' && r; });
  assert.equal(calls, 4); assert.equal(failed.metrics.consecutive_failures, 4);
  assert.ok(!JSON.stringify(failed).includes('PRIVATE_PROMPT'));
  const bad = fixture(t, async () => streamResponse(['data: malformed synthetic PRIVATE_PROMPT\n\n']));
  const broken = bad.enqueue(); bad.service.start();
  const invalid = await until(() => { const r = bad.service.get(bad.user.id, broken.id); return r.status === 'failed' && r; });
  assert.equal(invalid.error.code, 'provider_protocol');
  assert.equal(bad.store.listMessages(bad.user.id, {}).messages.filter(m => m.role === 'assistant').length, 0);
});
test('timeouts terminate providers that ignore abort signals', async t => {
  const f = fixture(t, async () => new Promise(() => {}), { timeout_ms: 25 });
  const run = f.enqueue(); f.service.start();
  const failed = await until(() => { const r = f.service.get(f.user.id, run.id); return r.status === 'failed' && r; });
  assert.equal(failed.error.code, 'provider_timeout'); assert.equal(failed.attempt, 4);
});
test('owner-scoped cancellation aborts leases and prevents late publication', async t => {
  let release;
  const f = fixture(t, async () => { await new Promise(done => { release = done; }); return streamResponse([delta('Late synthetic text.'), stop]); });
  const other = f.store.createUser('other-run@example.invalid', 'synthetic-password-456');
  const run = f.enqueue(); f.service.start();
  await until(() => release);
  assert.throws(() => f.service.get(other.id, run.id), error => error.status === 404);
  assert.throws(() => f.service.cancel(other.id, run.id), error => error.status === 404);
  assert.equal(f.service.cancel(f.user.id, run.id).status, 'cancelled');
  release(); await delay(30);
  assert.equal(f.service.get(f.user.id, run.id).status, 'cancelled');
  assert.equal(f.store.listMessages(f.user.id, {}).messages.filter(m => m.role === 'assistant').length, 0);
});
test('frozen source edits retain the cited version, but deletion forbids a late assistant publication', async t => {
  let release;
  const f = fixture(t, async () => { await new Promise(done => { release = done; }); return streamResponse([delta('Synthetic source reply.'), stop]); });
  const record = f.store.createRecord(f.user.id, { text: 'Frozen synthetic source.' }, 'source');
  const run = f.enqueue('Read the selected source.', [{ record_id: record.id, version: 1 }]);
  f.service.start(); await until(() => release);
  f.store.updateRecord(f.user.id, record.id, { text: 'Edited synthetic source.', expected_version: 1 }, 'edit');
  release(); await until(() => f.service.get(f.user.id, run.id).status === 'complete');
  assert.equal(f.store.listMessages(f.user.id, {}).messages.find(m => m.role === 'assistant').sources[0].quote, 'Frozen synthetic source.');
  const second = f.enqueue('Another synthetic source request.', [{ record_id: record.id, version: 1 }]);
  release = undefined; f.service.wake(); await until(() => release);
  f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), record.id);
  release(); await until(() => f.service.get(f.user.id, second.id).status === 'failed');
  assert.equal(f.service.get(f.user.id, second.id).error.code, 'source_unavailable');
  assert.equal(f.store.listMessages(f.user.id, {}).messages.filter(m => m.role === 'assistant').length, 1);
});
test('restart resumes interrupted work beyond the former attempt limit', async t => {
  const f = fixture(t, async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Recovered synthetic reply.' }, finish_reason: 'stop' }] }), { headers: { 'Content-Type': 'application/json' } }));
  const first = f.enqueue(); const exhausted = f.enqueue('Exhausted synthetic retry.');
  f.store.db.prepare("UPDATE runs SET status='running',attempt=?,lease=? WHERE id=?").run(1, 'stale-first-lease', first.id);
  f.store.db.prepare("UPDATE runs SET status='running',attempt=?,lease=? WHERE id=?").run(2, 'stale-second-lease', exhausted.id);
  f.service.start(); await until(() => f.service.get(f.user.id, first.id).status === 'complete');
  assert.equal(f.service.get(f.user.id, first.id).attempt, 2);
  await until(()=>f.service.get(f.user.id,exhausted.id).status==='complete');
  assert.equal(f.service.get(f.user.id,exhausted.id).attempt,3);
});
test('feedback freezes its original source, skips AI when unavailable and never creates a user message', async t => {
  const f = fixture(t, async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Brief synthetic feedback.' } }] }), { headers: { 'Content-Type': 'application/json' } }));
  const record = f.store.createRecord(f.user.id, { text: 'Synthetic feedback source.' }, 'feedback');
  const run = f.store.transaction(() => f.service.insert(f.user.id, { kind: 'feedback', record_id: record.id }));
  f.store.updateRecord(f.user.id, record.id, { text: 'Later synthetic words.', expected_version: 1 }, 'later');
  f.service.start(); await until(() => f.service.get(f.user.id, run.id).status === 'complete');
  assert.equal(f.store.listMessages(f.user.id, {}).messages.length, 0);
  const messages = f.store.listMessages(f.user.id, {conversation_id:run.conversation_id}).messages;
  assert.equal(messages.length, 1); assert.equal(messages[0].role, 'assistant'); assert.equal(messages[0].sources[0].version, 1);
  const unavailable = fixture(t, async () => { throw new Error('must not dispatch'); }, { enabled: false });
  assert.equal(unavailable.enqueue().status, 'failed');
  assert.equal(unavailable.store.listMessages(unavailable.user.id, {}).messages.length, 1);
});
test('context uses bounded history at the triggering message and rejects oversized newest text before dispatch', async t => {
  let dispatched; let calls = 0;
  const f = fixture(t, async (_url, options) => { calls++; dispatched = JSON.parse(options.body); return new Response(JSON.stringify({ choices: [{ message: { content: 'Bounded synthetic reply.' } }] }), { headers: { 'Content-Type': 'application/json' } }); }, { input_budget: 5000 });
  for (let n = 0; n < 210; n++) f.store.createMessage(f.user.id, { text: `Old synthetic ${n}. ` + 'x'.repeat(100) }, `old-${n}`);
  const run = f.enqueue('Current synthetic trigger.');
  f.store.createMessage(f.user.id, { text: 'FUTURE_SYNTHETIC_MESSAGE' }, 'future');
  f.service.start(); await until(() => f.service.get(f.user.id, run.id).status === 'complete');
  assert.ok(!JSON.stringify(dispatched).includes('FUTURE_SYNTHETIC_MESSAGE'));
  assert.ok(f.service.get(f.user.id, run.id).metrics.context_input_bytes <= 5000);
  assert.ok(f.service.get(f.user.id, run.id).metrics.history_messages <= 200);
  const tooLarge = f.enqueue('large synthetic ' + 'x'.repeat(10000)); f.service.wake();
  await until(() => f.service.get(f.user.id, tooLarge.id).status === 'failed');
  assert.equal(calls, 1);
});
test('split UTF-8 SSE events retain text and usage while provider tool requests fail closed', async t => {
  const wire = new TextEncoder().encode(delta('Synthetic 你好 👋') + 'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":4}}\r\n\r\n' + stop);
  let offset = 0;
  const f = fixture(t, async () => new Response(new ReadableStream({ pull(controller) { if (offset >= wire.length) return controller.close(); controller.enqueue(wire.slice(offset, offset += 1)); } }), { headers: { 'Content-Type': 'text/event-stream' } }));
  const run = f.enqueue(); f.service.start();
  await until(() => f.service.get(f.user.id, run.id).status === 'complete');
  const completed = f.service.get(f.user.id, run.id);
  assert.equal(completed.partial_text, 'Synthetic 你好 👋'); assert.equal(completed.metrics.prompt_tokens, 12);
  const tool = fixture(t, async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Synthetic tool request.', tool_calls: [{ function: { name: 'send_email', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }), { headers: { 'Content-Type': 'application/json' } }));
  const forbidden = tool.enqueue(); tool.service.start();
  await until(() => tool.service.get(tool.user.id, forbidden.id).status === 'failed');
  assert.equal(tool.service.get(tool.user.id, forbidden.id).error.code, 'provider_tools_unavailable');
  assert.equal(tool.store.listMessages(tool.user.id, {}).messages.filter(message => message.role === 'assistant').length, 0);
});
test('a replaced lease cannot publish and truncated streams never claim completion', async t => {
  let release;
  const f = fixture(t, async () => { await new Promise(done => { release = done; }); return streamResponse([delta('Late synthetic stale lease.'), stop]); });
  const run = f.enqueue(); f.service.start(); await until(() => release);
  f.store.db.prepare('UPDATE runs SET lease=? WHERE id=?').run('replacement-lease', run.id);
  release(); await delay(25);
  assert.equal(f.store.listMessages(f.user.id, {}).messages.filter(message => message.role === 'assistant').length, 0);
  assert.equal(f.service.get(f.user.id, run.id).status, 'running');
  const truncated = fixture(t, async () => streamResponse([delta('Incomplete synthetic text.')]));
  const incomplete = truncated.enqueue(); truncated.service.start();
  await until(() => truncated.service.get(truncated.user.id, incomplete.id).status === 'failed');
  assert.equal(truncated.service.get(truncated.user.id, incomplete.id).error.code, 'provider_protocol');
  assert.equal(truncated.store.listMessages(truncated.user.id, {}).messages.filter(message => message.role === 'assistant').length, 0);
});
test('queued overlapping turns include the previous completed reply in causal order, without future turns', async t => {
  const bodies = []; let release;
  const f = fixture(t, async (_url, options) => {
    const body = JSON.parse(options.body); bodies.push(body);
    if (bodies.length === 1) await new Promise(done => { release = done; });
    return new Response(JSON.stringify({ choices: [{ message: { content: bodies.length === 1 ? 'SYNTHETIC_A_REPLY' : 'Synthetic B reply.' } }] }), { headers: { 'Content-Type': 'application/json' } });
  });
  const a = f.enqueue('SYNTHETIC_USER_A'); f.service.start(); await until(() => release);
  const b = f.enqueue('SYNTHETIC_USER_B');
  f.store.createMessage(f.user.id, { text: 'FUTURE_SYNTHETIC_C' }, 'future-c');
  release(); await until(() => f.service.get(f.user.id, b.id).status === 'complete');
  const bMessages = bodies[1].messages;
  assert.ok(bMessages.some(message => message.role === 'assistant' && message.content === 'SYNTHETIC_A_REPLY'));
  assert.equal(bMessages.at(-1).content, 'SYNTHETIC_USER_B');
  assert.ok(!JSON.stringify(bMessages).includes('FUTURE_SYNTHETIC_C'));
  assert.equal(f.service.get(f.user.id, a.id).status, 'complete');
});
test('rolling summary spans over 300 messages, persists original pointers and invalidates deleted-source excerpts', async t => {
  const bodies = [];
  const f = fixture(t, async (_url, options) => { bodies.push(JSON.parse(options.body)); return new Response(JSON.stringify({ choices: [{ message: { content: 'Synthetic summary reply.' } }] }), { headers: { 'Content-Type': 'application/json' } }); });
  const source = f.store.createRecord(f.user.id, { text: 'SYNTHETIC_REMOVABLE_SOURCE_QUOTE' }, 'summary-source');
  const oldest = f.store.createMessage(f.user.id, { text: 'SYNTHETIC_OLDEST_HISTORY_SENTINEL' }, 'oldest-history');
  const cited = f.store.createMessage(f.user.id, { text: 'SYNTHETIC_REMOVABLE_SOURCE_QUOTE', sources: [{ record_id: source.id, version: 1 }] }, 'oldest-source');
  for (let i = 0; i < 320; i++) f.store.createMessage(f.user.id, { text: `Synthetic intervening message ${i}.` }, `summary-old-${i}`);
  const first = f.enqueue('Synthetic current summary question.'); f.service.start();
  await until(() => f.service.get(f.user.id, first.id).status === 'complete');
  assert.ok(JSON.stringify(bodies[0]).includes('SYNTHETIC_OLDEST_HISTORY_SENTINEL'));
  assert.ok(JSON.stringify(bodies[0]).includes('SYNTHETIC_REMOVABLE_SOURCE_QUOTE'));
  const prior = JSON.parse(f.store.db.prepare('SELECT body FROM summaries WHERE conversation_id=?').get(first.conversation_id).body);
  assert.ok(prior.coverage.message_count > 300);
  assert.ok(prior.entries.some(entry => entry.id === oldest.id));
  assert.ok(prior.entries.find(entry => entry.id === cited.id).sources.some(ref => ref.record_id === source.id));
  f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), source.id);
  for (let i = 0; i < 30; i++) f.store.createMessage(f.user.id, { text: `Synthetic later message ${i}.` }, `summary-new-${i}`);
  const second = f.enqueue('Synthetic later summary question.'); f.service.wake();
  await until(() => f.service.get(f.user.id, second.id).status === 'complete');
  assert.ok(JSON.stringify(bodies[1]).includes('SYNTHETIC_OLDEST_HISTORY_SENTINEL'));
  assert.ok(!JSON.stringify(bodies[1]).includes('SYNTHETIC_REMOVABLE_SOURCE_QUOTE'));
  const renewed = JSON.parse(f.store.db.prepare('SELECT body FROM summaries WHERE conversation_id=?').get(first.conversation_id).body);
  assert.ok(renewed.coverage.omitted_messages > 0);
  assert.ok(!renewed.entries.some(entry => entry.id === cited.id));
  assert.ok(f.service.get(f.user.id, second.id).metrics.summary_reused);
});

test('vision dispatch is current-message opt-in and never persisted as image bytes', async t => {
 const {writeFileSync}=await import('node:fs');const {createHash}=await import('node:crypto');
 const bodies=[];const f=fixture(t,async(_url,options)=>{bodies.push(JSON.parse(options.body));return new Response(JSON.stringify({choices:[{message:{content:'Synthetic green image.'}}]}),{headers:{'Content-Type':'application/json'}})},{vision:true});
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6i8AAAAASUVORK5CYII=','base64');const path=join(f.config.directory||f.store.directory||tmpdir(),`synthetic-vision-${randomUUID()}.png`);writeFileSync(path,bytes);t.after(()=>{try{rmSync(path)}catch{}});
 const asset=randomUUID(),hash=createHash('sha256').update(bytes).digest('hex');
 f.store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(asset,f.user.id,hash,'Synthetic.png','image/png',bytes.length,path,new Date().toISOString());
 const original=f.store.createRecord(f.user.id,{kind:'image',text:'',assets:[{id:asset}],meta:{viewing_copy:{asset_id:asset,source_asset_id:asset,derived:true}}},'vision-original');
 const message=f.store.createMessage(f.user.id,{text:'What color?',sources:[{record_id:original.id,purpose:'attachment'}]},'vision-user');
 const run=f.service.insert(f.user.id,{kind:'conversation',message_id:message.id,sources:message.sources,analyze_images:true});f.service.start();
 await until(()=>f.service.get(f.user.id,run.id).status==='complete');
 assert.ok(bodies[0].messages.at(-1).content.some(x=>x.type==='image_url'));assert.equal(f.service.get(f.user.id,run.id).metrics.vision_images,1);
 assert.ok(!f.store.db.prepare('SELECT input FROM runs WHERE id=?').get(run.id).input.includes('base64,'));
 const second=f.enqueue('Follow up without a new photo.');f.service.wake();await until(()=>f.service.get(f.user.id,second.id).status==='complete');
 assert.ok(!JSON.stringify(bodies[1]).includes('data:image'));
});

test('native reaction tool is opt-in, bound to current message and committed with one complete reply', async t => {
  const requests=[];
  const f=fixture(t,async (_url,options)=>{
    const request=JSON.parse(options.body);requests.push(request);
    if (requests.length===1) return new Response(JSON.stringify({choices:[{message:{content:null,reasoning_content:'Synthetic provider state',tool_calls:[{id:'call_reaction',type:'function',function:{name:'react_to_current_message',arguments:'{"emoji":"🫶"}'}}]},finish_reason:'tool_calls'}]}),{headers:{'Content-Type':'application/json'}});
    assert.equal(f.store.listMessages(f.user.id).messages[0].reactions.length,0,'No effect before final reply commit');
    assert.equal(request.tool_choice,'none');
    assert.equal(request.messages.at(-2).reasoning_content,'Synthetic provider state');
    return streamResponse([delta('A synthetic reply.'),stop]);
  });
  const message=f.store.createMessage(f.user.id,{text:'A synthetic current message'},'tool-target');
  const run=f.service.insert(f.user.id,{kind:'conversation',message_id:message.id,allow_reaction:true});f.service.start();
  await until(()=>f.service.get(f.user.id,run.id).status==='complete');
  assert.equal(requests.length,2);assert.equal(requests[0].tools.length,1);
  const target=f.store.listMessages(f.user.id).messages.find(x=>x.id===message.id);
  assert.equal(target.reactions[0].actor,'assistant');assert.equal(target.reactions[0].emoji,'🫶');
  assert.equal(target.text,message.text);
  assert.equal(f.service.get(f.user.id,run.id).metrics.reaction_tool_calls,1);
});

test('an emoji-only message remains exact original input and can complete without a reaction', async t => {
  const text='👍🏽❤️👨‍👩‍👧‍👦🇨🇳1️⃣';
  let count=0;
  const f=fixture(t,async(_url,options)=>{
    count++;
    const request=JSON.parse(options.body);
    assert.deepEqual(Buffer.from(request.messages.findLast(message=>message.role==='user').content),Buffer.from(text));
    return streamResponse([delta('A synthetic ordinary reply.'),stop]);
  });
  const message=f.store.createMessage(f.user.id,{text},'emoji-only-current');
  const run=f.service.insert(f.user.id,{kind:'conversation',message_id:message.id,allow_reaction:true});
  f.service.start();
  await until(()=>f.service.get(f.user.id,run.id).status==='complete');
  assert.equal(count,1,'Expression is optional, including for an emoji-only current turn');
  const saved=f.store.listMessages(f.user.id).messages.find(value=>value.id===message.id);
  assert.deepEqual(Buffer.from(saved.text),Buffer.from(text));
  assert.deepEqual(saved.reactions,[]);
  assert.equal(f.service.get(f.user.id,run.id).status,'complete');
});

test('streamed reaction arguments are bounded and a failed continuation cannot leave an action', async t => {
  let count=0;
  const f=fixture(t,async()=>{
    count++;
    if(count%2===0)return new Response('unavailable',{status:400});
    const part=(tool,finish_reason=null)=>'data: '+JSON.stringify({choices:[{delta:tool?{tool_calls:[tool]}:{},finish_reason}]})+'\n\n';
    return streamResponse([
      part({index:0,id:'reaction_stream',type:'function',function:{name:'react_to_current_message',arguments:'{"emoji":'}}),
      part({index:0,function:{arguments:'"👍"}'}}),part(null,'tool_calls'),'data: [DONE]\n\n'
    ]);
  });
  const message=f.store.createMessage(f.user.id,{text:'Synthetic stream target'},'stream-target');
  const run=f.service.insert(f.user.id,{kind:'conversation',message_id:message.id,allow_reaction:true});f.service.start();
  await until(()=>f.service.get(f.user.id,run.id).status==='failed');
  assert.equal(f.store.listMessages(f.user.id).messages.find(x=>x.id===message.id).reactions.length,0);
  assert.equal(count,2);
});

test('feedback on older messages reaches the next run with bounded target context and current removal state', t=>{
  const f=fixture(t,async()=>{throw new Error('No provider dispatch expected');});
  const target=f.store.createMessage(f.user.id,{text:'OLD_REACTION_TARGET'},'old-reaction-target');
  for(let i=0;i<30;i++)f.store.createMessage(f.user.id,{text:'Synthetic later turn '+i},'later-reaction-'+i);
  f.store.setMessageReaction(f.user.id,target.id,'👍','user');
  let run=f.enqueue('A follow-up after reacting');let row=f.service.owned(f.user.id,run.id);
  let compiled=f.service.context(row,JSON.parse(row.input));
  assert.match(JSON.stringify(compiled.messages),/OLD_REACTION_TARGET/);
  assert.match(JSON.stringify(compiled.messages),/target_excerpt/);
  f.store.setMessageReaction(f.user.id,target.id,null,'user');
  run=f.enqueue('A follow-up after removal');row=f.service.owned(f.user.id,run.id);
  compiled=f.service.context(row,JSON.parse(row.input));
  assert.match(JSON.stringify(compiled.messages),/message.reaction.remove/);
  assert.doesNotMatch(JSON.stringify(compiled.messages),/👍/);
});

test('an initial note-grounded run receives exact citation rules before any source retrieval',t=>{
  const f=fixture(t,async()=>{throw new Error('No provider dispatch expected');});
  const run=f.enqueue('Compare the permitted notes.'),row=f.service.owned(f.user.id,run.id),input=JSON.parse(row.input);
  input.note_grounding=true;
  assert.deepEqual(input.sources,[]);
  const compiled=f.service.context(row,input),rules=compiled.messages[0].content;
  assert.match(rules,/\[short label\]\(#tormie-source\/UUID\/VERSION\/COORDINATE\)/);
  assert.match(rules,/Search and group candidates are not inspected evidence/);
  assert.match(rules,/For note research/);
  assert.doesNotMatch(rules,/answer a simple greeting with/);
});

test('reaction context obeys causal ordering and binds inherited source deletion checks',t=>{
  const f=fixture(t,async()=>{throw new Error('No dispatch');});
  const source=f.store.createRecord(f.user.id,{text:'SYNTHETIC REACTION SOURCE'},'reaction-source');
  const target=f.store.createMessage(f.user.id,{text:'SOURCED REACTION TARGET',sources:[{record_id:source.id,version:1}]},'sourced-target');
  f.store.setMessageReaction(f.user.id,target.id,'👍','user');
  const first=f.enqueue('Earlier causal request');
  const future=f.store.createMessage(f.user.id,{text:'FUTURE REACTION SECRET'},'future-reaction');
  f.store.setMessageReaction(f.user.id,future.id,'❤️','user');
  const row=f.service.owned(f.user.id,first.id),input=JSON.parse(row.input);
  const compiled=f.service.context(row,input);
  assert.doesNotMatch(JSON.stringify(compiled.messages),/FUTURE REACTION SECRET/);
  assert.ok(input.context_sources.some(ref=>ref.record_id===source.id));
  f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(),source.id);
  assert.throws(()=>f.service.sources(row,input),e=>e.code==='source_unavailable');
});

test('an earlier actor cannot carry another actor’s future reaction into an old run',t=>{
  const f=fixture(t,async()=>{throw new Error('No dispatch');});
  const message=f.store.createMessage(f.user.id,{text:'SYNTHETIC DUAL ACTOR TARGET'},'dual-target');
  f.store.setMessageReaction(f.user.id,message.id,'👍','user');
  const run=f.enqueue('Earlier request');
  f.store.setMessageReaction(f.user.id,message.id,'🔥','assistant');
  f.store.db.prepare('UPDATE message_reactions SET updated_at=? WHERE actor=? AND message_id=?').run('2099-01-01T00:00:00.000Z','assistant',message.id);
  const row=f.service.owned(f.user.id,run.id);
  const compiled=f.service.context(row,JSON.parse(row.input));
  assert.match(JSON.stringify(compiled.messages),/👍/);
  assert.doesNotMatch(JSON.stringify(compiled.messages),/🔥/);
});

test('streaming accepts an absent reasoning delta represented by null while preserving strict non-null types',async()=>{
 const response=value=>streamResponse(['data: '+JSON.stringify({choices:[{delta:{reasoning_content:value,content:'Synthetic visible reply.'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n']);
 let text='';await readSse(response(null),new AbortController().signal,value=>{text+=value;},{});assert.equal(text,'Synthetic visible reply.');
 await assert.rejects(readSse(response(42),new AbortController().signal,()=>{},{}),error=>error.code==='provider_protocol');
});

test('streaming renews inactivity and preserves an interrupted draft during backoff',async t=>{
 let calls=0;
 const f=fixture(t,async()=>{
   if(++calls===1)return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(delta('Unfinished synthetic text')));}}),{headers:{'Content-Type':'text/event-stream'}});
   return streamResponse([...Array(10).fill(delta('hello ')),stop],{wait:30});
 },{timeout_ms:150});
 const run=f.enqueue();f.service.start();
 const read=()=>f.service.get(f.user.id,run.id);
 await until(()=>read().metrics.retry_at);
 assert.equal(read().partial_text,'Unfinished synthetic text');
 await until(()=>read().status==='complete');
 assert.equal(read().partial_text.trim(),'hello '.repeat(10).trim());
 assert.equal(calls,2);
});

test('a long Unicode model reply fits both streaming and committed messages',async t=>{
 const text='中文🌱'.repeat(30000);
 const f=fixture(t,async()=>streamResponse([delta(text),stop]));
 const run=f.enqueue();f.service.start();
 await until(()=>f.service.get(f.user.id,run.id).status==='complete');
 assert.equal(f.store.listMessages(f.user.id,{}).messages.find(m=>m.role==='assistant').text,text);
 assert.throws(()=>f.store.insertMessage(f.user.id,{text}),{code:'invalid_message'});
});
