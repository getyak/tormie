import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { noteEditText } from '../../server/note-edit-proposal.mjs';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { compileContext } from '../../server/context.mjs';
import { sha } from '../../server/store.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';

test('a completed response can propose one exact standalone block of replacement wording', () => {
  const answer = 'Reasoning and citations.\n\n```tormie-note-edit\n  Updated wording.\n\n保留排版。  \n```\nReview the dates.';
  assert.equal(noteEditText(answer), '  Updated wording.\n\n保留排版。  ');
  const nested = '````tormie-note-edit\nCode example:\n```js\nconst one = 1;\n```\n````';
  assert.equal(noteEditText(nested), 'Code example:\n```js\nconst one = 1;\n```');
});

test('a quoted, empty, unterminated or ambiguous code sample never becomes an edit proposal', () => {
  for (const answer of [
    'Only an answer.',
    '> ```tormie-note-edit\n> Example only.\n> ```',
    '```tormie-note-edit\n   \n```',
    '```tormie-note-edit\nNo matching close.\n~~~',
    '```tormie-note-edit\nOne.\n```\n```tormie-note-edit\nTwo.\n```',
    '````markdown\n```tormie-note-edit\nAn example of a proposal.\n```\n````',
  ]) assert.equal(noteEditText(answer), null, answer);
});

test('a shortened source cannot produce an applicable full replacement', () => {
  const source = { record_id: '40000000-0000-4000-8000-000000000001', version: 1, coordinate: 'original_text', quote: '原文 '.repeat(1500) };
  const compiled = compileContext({ budget: 5000, sources: [source], noteEditTarget: { ...source, quote_bytes: Buffer.byteLength(source.quote) } });
  assert.equal(compiled.note_edit_target_admitted, false);
  assert.match(compiled.messages[0].content, /too long to include in full/);
  assert.doesNotMatch(compiled.messages[0].content, /tormie-note-edit/);
});

test('a complete chosen original can use available prompt bytes beyond the usual per-reference share', () => {
  const source = { record_id: '40000000-0000-4000-8000-000000000001', version: 1, coordinate: 'original_text',
    source_hash:'a'.repeat(64), quote: '早期原话。🧪\n'.repeat(475) + '正文最后一段，不应丢失。' };
  const current = { record_id:'40000000-0000-4000-8000-000000000002', version:1, coordinate:'original_text', quote:'现在只在实际支付前审批。' };
  const target = { record_id:source.record_id, version:source.version, coordinate:source.coordinate,
    source_hash:source.source_hash, quote_bytes:Buffer.byteLength(source.quote) };
  const ask = '按目前的 MVP，帮我更新这条笔记。';
  const messages = [{ role:'assistant',text:'后来有一条不同的决定。',sources:[current] }, { role:'user',text:ask }];
  const budget=27000;
  assert.ok(target.quote_bytes>budget/4);
  const options = { budget, sources:[source], messages, noteGrounded:true, toolsAvailable:true, knowledgeTools:true, toolDiscovery:'dsh' };
  const compiled = compileContext({ ...options, noteEditTarget:target });
  assert.equal(compiled.note_edit_target_admitted,true);
  assert.match(compiled.messages[0].content,/tormie-note-edit/);
  const explicit=compiled.messages.find(message=>message.content.startsWith('Explicit source snapshots'));
  assert.equal(JSON.parse(explicit.content.split('\n').slice(1).join('\n'))[0].quote, source.quote);
  assert.ok(compiled.messages.some(message=>message.content.includes(current.quote)));
  assert.ok(!compiled.optional_messages.some(message=>message.content.includes(current.quote) || message.content.includes('后来有一条不同的决定。')));
  assert.equal(compiled.messages.at(-1).content,ask);
  assert.ok(compiled.input_bytes<=budget);
  const ordinary = compileContext(options);
  assert.ok(ordinary.input_bytes<compiled.input_bytes);
  assert.doesNotMatch(ordinary.messages[0].content,/tormie-note-edit/);
  const constrained = compileContext({ ...options, budget:16000, noteEditTarget:target });
  assert.equal(constrained.note_edit_target_admitted,false);
  assert.ok(constrained.messages.some(message=>message.content.includes(current.quote)));
  assert.ok(constrained.input_bytes<=16000);
  const changed = compileContext({ ...options, budget:64000, noteEditTarget:{...target,source_hash:'b'.repeat(64)} });
  assert.equal(changed.note_edit_target_admitted,false);
  assert.doesNotMatch(changed.messages[0].content,/tormie-note-edit/);
  const distractors = Array.from({length:8},(_,index)=>({role:'user',text:'Another later note.',sources:[{
    record_id:'later-'+index,version:1,coordinate:'original_text',quote:'Unrelated later words '+index,
  }]}));
  const crowded = compileContext({ ...options,budget:32000,messages:[messages[0],...distractors,messages[1]],noteEditTarget:target });
  assert.equal(crowded.expanded_note_edit,true);
  assert.equal(crowded.historical_sources.length,8);
  assert.ok(crowded.historical_sources.some(item=>item.record_id===current.record_id));

  const verboseEncoding = { ...source, quote:'ab\n'.repeat(2400) };
  const escaped = compileContext({ ...options,sources:[verboseEncoding],noteEditTarget:{...target,quote_bytes:Buffer.byteLength(verboseEncoding.quote)} });
  assert.equal(escaped.note_edit_target_admitted,false);
  assert.notEqual(escaped.expanded_note_edit,true);
});

test('a grounded reply can propose an exact owner-selected version, with a separate human review and receipt', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-note-edit-'));
  const proposed = 'Synthetic written decision after review.';
  const reply = `A possible update follows.\n\n\`\`\`tormie-note-edit\n${proposed}\n\`\`\``;
  const prompts = [];
  const app = createApplication({
    config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic-provider-key', DEEPSEEK_BASE_URL: 'https://provider.example.invalid/v1' }),
    fetchImpl: async (url, options) => {
      assert.equal(new URL(url).origin, 'https://provider.example.invalid');
      prompts.push(JSON.parse(options.body));
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${server.address().port}/api/v1`;
  const owner = app.store.createUser('note-edit-owner@synthetic.invalid', 'synthetic-password').id;
  const peer = app.store.createUser('note-edit-peer@synthetic.invalid', 'synthetic-password').id;
  grantSyntheticProcessing(app, owner);
  const user = app.store.issueSession(owner).token;
  const other = app.store.issueSession(peer).token;
  const api = app.store.issueSession(owner, { kind: 'api', scopes: ['records:read', 'records:write', 'messages:read'] }).token;
  const request = async (path, { body, key, token = user } = {}) => {
    const result = await fetch(url + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json', 'Idempotency-Key': key } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: result.status, body: await result.json() };
  };
  const note = app.store.createRecord(owner, { text: 'Synthetic unchanged original.' }, 'target');
  const wrongNote = app.store.createRecord(owner, { text: 'Another synthetic note.' }, 'wrong-target');
  const target = { record_id: note.id, version: 1, coordinate: 'original_text' };
  const ask = { text: 'Draft an update to the selected note.', note_research: true, note_edit_target: target };
  assert.equal((await request('/messages', { key: 'missing', body: { ...ask, sources: [] } })).status, 400);
  const sent = await request('/messages', { key: 'send-edit-request', body: { ...ask, sources: [{ ...target, quote: note.text }] } });
  assert.equal(sent.status, 201);
  let complete;
  for (let i = 0; i < 100; i++) {
    complete = app.runs.get(owner, sent.body.run.id);
    if (['complete', 'failed'].includes(complete.status)) break;
    await delay(10);
  }
  assert.equal(complete.status, 'complete', JSON.stringify(complete.error));
  assert.equal(prompts.length, 1);
  assert.ok(JSON.stringify(prompts[0]).includes('tormie-note-edit'));
  const message = app.store.listMessages(owner, { conversation_id: sent.body.message.conversation_id }).messages.find(value => value.id === complete.message_id);
  const savedInput = JSON.parse(app.store.db.prepare('SELECT input FROM runs WHERE id=?').get(complete.id).input);
  assert.equal(message.note_edit_proposal, true, JSON.stringify({ text: message.text, sources: message.sources,
    target: savedInput.note_edit_target, admitted: savedInput.note_edit_target_admitted, grounding: savedInput.note_grounding_receipt }));
  const preview = await request('/messages/' + message.id + '/note-edit');
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.proposal, {
    record_id: note.id, base_version: 1, current_version: 1, current_text: note.text, text: proposed,
  });
  assert.equal((await request('/messages/' + message.id + '/note-edit', { token: other })).status, 404);
  assert.equal(app.store.getCurrentRecord(owner, note.id).version, 1);

  const apply = { message_id: message.id, expected_version: 1 };
  const path = '/records/' + note.id + '/note-edit';
  assert.equal((await request(path, { key: 'api-apply', body: apply, token: api })).status, 403);
  assert.equal((await request('/records/' + wrongNote.id + '/note-edit', { key: 'wrong', body: apply })).status, 409);
  assert.equal((await request(path, { key: 'inject', body: { ...apply, text: 'Unreviewed wording.' } })).status, 400);
  const historical = app.store.getRecordVersion(owner, note.id, 1).record;
  const writeSnapshot = app.store.db.prepare('UPDATE revisions SET snapshot=? WHERE record_id=? AND user_id=? AND version=1');
  writeSnapshot.run(JSON.stringify({ ...historical, text: 'Synthetic altered snapshot.' }), note.id, owner);
  const mismatch = await request(path, { key: 'hash-mismatch', body: apply });
  assert.equal(mismatch.body.error.code, 'note_edit_source_changed');
  assert.equal(app.store.getCurrentRecord(owner, note.id).version, 1);
  writeSnapshot.run(JSON.stringify(historical), note.id, owner);
  const saved = await request(path, { key: 'apply', body: apply });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.record.text, proposed);
  assert.deepEqual(saved.body.record.meta.note_edit, {
    message_id: message.id, message_sha256: sha(reply), conversation_id: message.conversation_id, from_version: 1, to_version: 2,
  });
  assert.deepEqual(await request(path, { key: 'apply', body: apply }), saved);
  assert.equal((await request(path, { key: 'stale', body: apply })).status, 409);
  const applied = await request('/messages/' + message.id + '/note-edit');
  assert.equal(applied.body.proposal.applied_version, 2);
  assert.equal(applied.body.proposal.base_text, note.text);
  app.store.updateRecord(owner, note.id, { text: 'Synthetic later human edit.', expected_version: 2 }, 'later');
  const reopened = await request('/messages/' + message.id + '/note-edit');
  assert.equal(reopened.body.proposal.applied_version, 2);
  assert.equal(reopened.body.proposal.current_version, 3);
  assert.equal(app.store.getCurrentRecord(owner, note.id).meta.note_edit, undefined);
  assert.equal(app.store.getRecordVersion(owner, note.id, 1).record.text, note.text);
});

test('direct edit tools cannot retarget, replace ambiguous text or overwrite a clipped or stale note',async()=>{
  const {draftCardEdit}=await import('../../server/chat-note-review.mjs');
  const source={record_id:'synthetic',version:2,coordinate:'original_text',source_hash:'hash',quote:'  Same\nSame\n🎧  '};
  const store={getCurrentRecord:()=>({version:2,text:source.quote})};
  const edit=(args,ref=source,full=true)=>draftCardEdit(store,'owner',ref,args,full);
  const addition={action:'append',text:'简体\n\n```\n合成内容\n```'};
  assert.equal(edit(addition).text,source.quote+'\n\n'+addition.text);
  assert.equal(edit({action:'replace',before:'🎧',text:'$&'}).text,'  Same\nSame\n$&  ');
  for(const result of [
    edit({...addition,record_id:'another'}),edit({...addition,approved:true}),
    edit(addition,{...source,coordinate:'derived_transcript'}),edit(addition,{...source,version:1}),
    edit(addition,source,false),edit(addition,{...source,quote:'Same'}),
    edit({action:'replace',before:'Same',text:'new'}),edit({action:'replace',before:'Missing',text:'new'}),
    edit({action:'rewrite',text:''}),edit({action:'rewrite',text:source.quote})
  ]){
    assert.equal(result.status,'not_applied');
    assert.equal(result.text,undefined);
  }
});

test('only a signed-in card turn from a review-capable client can request an edit tool',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-note-access-'));
  const requests=[];
  const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'});
  Object.assign(config.ai,{enabled:true,key:'synthetic',model:'synthetic',base_url:'https://synthetic.invalid/v1'});
  const app=createApplication({config,fetchImpl:async(_url,{body})=>{
    requests.push(JSON.parse(body).tools?.map(tool=>tool.function.name)??[]);
    return Response.json({choices:[{message:{content:'Synthetic discussion.'}}]});
  }});
  const server=createServer(app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await app.close();
    rmSync(directory,{recursive:true,force:true});
  });
  const user=app.store.createUser('synthetic-editor@example.invalid','synthetic-password').id;
  grantSyntheticProcessing(app,user);
  const token=app.store.issueSession(user).token;
  const note=app.store.createRecord(user,{text:'Synthetic original.'},'original');
  const anchor={record_id:note.id,version:1,coordinate:'original_text'};
  async function available(fields){
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1/messages',{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',
        'Idempotency-Key':randomUUID(),'X-Tormie-Chat-Tools':'1'},
      body:JSON.stringify({text:'Discuss this note.',agent_id:'tormie',request_ai:true,...fields})
    });
    const sent=await response.json();
    assert.equal(response.status,201,JSON.stringify(sent.error));
    let result;
    do{
      await delay(10);
      result=app.runs.get(user,sent.run.id);
    }while(['pending','running'].includes(result.status));
    assert.equal(result.status,'complete',JSON.stringify(result.error));
    return requests.at(-1).includes('tormie_edit_note');
  }
  assert.equal(await available({note_edit_review:true,sources:[anchor]}),false);
  assert.equal(await available({card_context:anchor}),false);
  assert.equal(await available({card_context:anchor,note_edit_review:true}),true);
  assert.equal(app.store.getCurrentRecord(user,note.id).version,1);
});

test('parallel text inherits a fenced body and keeps the original byte for byte',async()=>{
  const {draftCardEdit}=await import('../../server/chat-note-review.mjs');
  const append=(quote,text,extra={})=>{
    const original={quote,coordinate:'original_text',version:1};
    return draftCardEdit({getCurrentRecord:()=>({text:quote,version:1})},'owner',original,{action:'append',text,...extra},true).text;
  };
  const original='簡介\n\n```text\n繁體\n[連結](https://example.com)\n```';
  assert.equal(append(original,'\n\n简体\n[链接](https://example.com)'),original+'\n\n```text\n简体\n[链接](https://example.com)\n```');
  assert.equal(append(original,'```text\n简体\n```'),original+'\n\n```text\n简体\n```');
  assert.equal(append(original,'plain',{append_style:'verbatim'}),original+'\n\nplain');
  const mixed='A paragraph\n\n'+original;
  assert.equal(append(mixed,'plain'),mixed+'\n\nplain');
  const tilde='~~~~md\r\nfirst\r\n~~~~\r\n';
  assert.equal(append(tilde,'second'),tilde+'\r\n~~~~md\r\nsecond\r\n~~~~');
  const example=original+'\n\nSummary';
  assert.equal(append(example,'more'),example+'\n\nmore');
});
