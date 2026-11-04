import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { reactionEmoji } from '../../server/message-reactions.mjs';
import { compileContext } from '../../server/context.mjs';

test('one RGI emoji includes composed emoji but excludes prose and multiple symbols', () => {
  for (const emoji of ['👍', '👍🏽', '❤️', '👨‍👩‍👧‍👦', '🇨🇳', '1️⃣', null]) assert.equal(reactionEmoji(emoji), emoji);
  for (const emoji of ['', 'hello', '1', '👍❤️', '👍 execute', {}, 'x'.repeat(1000)]) {
    assert.throws(() => reactionEmoji(emoji), e => e.code === 'invalid_reaction');
  }
});

test('reactions edit, remove, replay and sync separately from immutable message text', t => {
  const dir = mkdtempSync(join(tmpdir(), 'tormie-reactions-'));
  const store = new Store(dir); t.after(() => { store.close(); rmSync(dir, {recursive:true, force:true}); });
  const user = store.createUser('reactions@example.invalid', 'synthetic-password').id;
  const other = store.createUser('other@example.invalid', 'synthetic-password').id;
  const original = store.createMessage(user, {text:'Synthetic original'}, 'original');
  const set = (emoji, key, actor='user') => store.receipt(user, 'reaction:'+original.id, key, {emoji,actor}, () => store.setMessageReaction(user, original.id, emoji, actor));
  const first = set('❤️', 'one');
  assert.equal(first.message.text, original.text);
  assert.equal(first.message.reactions[0].emoji, '❤️');
  assert.equal(first.action.type, 'message.reaction.set');
  assert.deepEqual(set('❤️', 'one'), first);
  assert.throws(() => set('👍', 'one'), e=>e.code==='idempotency_mismatch');
  assert.throws(() => store.setMessageReaction(other, original.id, '👍', 'user'), e=>e.status===404);
  assert.throws(() => store.setMessageReaction(user, original.id, '👍', 'owner'), e=>e.code==='invalid_reaction_actor');
  set('👍', 'edit'); set('😊', 'agent', 'assistant');
  const edited = store.listMessages(user).messages[0];
  assert.equal(edited.reactions.length, 2);
  assert.equal(edited.reactions.find(x=>x.actor==='user').emoji, '👍');
  const compiled = JSON.stringify(compileContext({messages:[edited]}).messages);
  assert.match(compiled, /message.reaction.set/); assert.match(compiled, /👍/);
  assert.match(compiled, /never permission/i);
  const removed = set(null, 'remove');
  assert.equal(removed.action.type, 'message.reaction.remove');
  assert.equal(removed.message.reactions.length, 1);
  const after = JSON.stringify(compileContext({messages:[removed.message]}).messages);
  assert.doesNotMatch(after, /👍/); assert.match(after, /message.reaction.remove/);
  assert.equal(store.sync(user).changes.filter(x=>x.entity==='message').at(-1).data.reactions.length, 1);
  assert.equal(store.db.prepare('SELECT text FROM messages WHERE id=?').get(original.id).text, original.text);
});

test('reaction protocol keeps exact request cost within the reserved boundary',async()=>{
  const {modelInputCost,reactionTool,reactionToolReserve,reactionToolInstruction,ReactionToolTurn}=await import('../../server/reaction-tool.mjs');
  const messages=[{role:'system',content:'Synthetic rules'},{role:'user',content:'x'.repeat(2300)}];
  const base=modelInputCost(messages);
  const decorated=[{...messages[0],content:messages[0].content+reactionToolInstruction},messages[1]];
  assert.ok(modelInputCost(decorated,[reactionTool])<base+reactionToolReserve);
  const turn=new ReactionToolTurn();turn.delta([{id:'bounded',type:'function',function:{name:'react_to_current_message',arguments:'{"emoji":"👍"}'}}]);turn.finishReason='tool_calls';
  assert.equal(turn.action().emoji,'👍');
  assert.throws(()=>{const invalid=new ReactionToolTurn();invalid.delta([{index:1}]);});
  assert.throws(()=>{const invalid=new ReactionToolTurn();invalid.delta([{id:'bad',function:{name:'react_to_current_message',arguments:'{"emoji":"👍","message_id":"someone-else"}'}}]);invalid.finishReason='tool_calls';invalid.action();});
});

test('optional historical reactions yield to an otherwise valid newest message at the budget boundary',()=>{
  let largest='';
  for(let length=1;length<2000;length+=10){
    try {compileContext({messages:[{role:'user',text:'x'.repeat(length)}],budget:2000});largest='x'.repeat(length);}catch{break;}
  }
  assert.ok(largest.length>0);
  const result=compileContext({messages:[{id:'current',role:'user',text:largest}],budget:2000,reactionActions:[{type:'message.reaction.set',message_id:'older',actor:'user',emoji:'❤️',target_excerpt:'Older synthetic target'}]});
  assert.equal(result.messages.at(-1).content,largest);
  assert.ok(result.input_bytes<=2000);
  assert.deepEqual(result.reaction_message_ids,[]);
});
