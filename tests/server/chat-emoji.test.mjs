import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileContext} from '../../server/context.mjs';
import {personalityVersion} from '../../server/personality.mjs';
import {modelInputCost, reactionTool, reactionToolInstruction, reactionToolReserve} from '../../server/reaction-tool.mjs';

test('emoji expression preferences and uncertainty survive the smallest context budget', () => {
  for (const budget of [2000, 36000]) {
    const context=compileContext({budget,messages:[{role:'user',text:'Please use no emoji.'}]});
    const core=context.messages[0].content;
    assert.match(core,/occasional emoji/i);
    assert.match(core,/respect.*fewer or no emoji/i);
    assert.match(core,/never proof of emotion or permission/i);
    assert.match(core,/only tools explicitly supplied/i);
    assert.ok(modelInputCost(context.messages)<=budget);
  }
  assert.notEqual(personalityVersion,'2026-10-30.1');
});

test('emoji-only current text and exact source bytes remain available before optional reactions', () => {
  const text='👍🏽❤️👨‍👩‍👧‍👦🇨🇳1️⃣';
  const quote='Synthetic cafe\u0301';
  const context=compileContext({budget:2000,messages:[{role:'user',text}],sources:[{record_id:'synthetic',version:1,quote}],reactionActions:[{type:'message.reaction.set',message_id:'old',actor:'user',emoji:'❤️'}]});
  assert.deepEqual(Buffer.from(context.messages.at(-1).content),Buffer.from(text));
  assert.ok(context.messages.some(message=>message.content.includes(quote)));
  assert.ok(modelInputCost(context.messages)<=2000);
  assert.deepEqual(context.reaction_message_ids,[]);
});

test('the added expression rule still fits the actual reserved tool envelope', () => {
  const budget=2000+reactionToolReserve;
  const context=compileContext({budget:budget-reactionToolReserve,messages:[{role:'user',text:'👍🏽'}]});
  context.messages[0].content+=reactionToolInstruction;
  assert.ok(modelInputCost(context.messages,[reactionTool])<=budget);
  assert.equal(reactionTool.function.parameters.additionalProperties,false);
});
