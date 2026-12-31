import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileContext } from '../../server/context.mjs';

test('an explicit local day and timezone enter the system prompt for relative date reasoning',()=>{
 const context=compileContext({ currentDay:{date:'2026-12-31',timezone:'Asia/Shanghai'}, messages:[{role:'user',text:'今天做了什么？'}] });
 assert.match(context.messages[0].content,/The current local date is 2026-12-31 \(Asia\/Shanghai\)/);
 assert.match(context.messages[0].content,/capture or record time is not necessarily an event date/i);
 const absent=compileContext({ messages:[{role:'user',text:'Hi'}] });
 assert.doesNotMatch(absent.messages[0].content,/The current local date is/);
});

test('originals, quoted messages, summaries and curated Memory enter as evidence below system policy',()=>{
 const original='SYNTHETIC_ORIGINAL_PAYLOAD',quote='SYNTHETIC_QUOTED_MESSAGE',summary='SYNTHETIC_HISTORICAL_SUMMARY',memory='SYNTHETIC_CURATED_MEMORY';
 const input=compileContext({
  sources:[{record_id:'synthetic-note',version:1,quote:original}],
  referencedFeedback:{kind:'message',text:quote,sources:[]},
  priorSummary:summary,
  agentSpace:{version:1,profile:{name:'Synthetic Agent'},prompt:'Use concise wording.',memory:[{id:'memory',title:'Saved preference',text:memory,enabled:true}]},
  messages:[{id:'last',role:'user',text:'My actual current question.'}],budget:12000
 });
 assert.equal(input.messages.filter(message=>message.role==='system').length,1);
 assert.match(input.messages[0].content,/Use concise wording/);
 for(const fragment of [original,quote,summary,memory]){
  assert.ok(input.messages.some(message=>message.role==='user'&&message.content.includes(fragment)));
  assert.ok(!input.messages[0].content.includes(fragment));
 }
 assert.equal(input.retained_turns,1);
 assert.deepEqual(input.messages.at(-1),{role:'user',content:'My actual current question.'});
});

test('long multilingual history is bounded without altering retained originals', () => {
  const messages = Array.from({ length: 2000 }, (_, i) => ({ id: String(i), role: i % 2 ? 'assistant' : 'user', text: 'Synthetic 中文 🙂 ' + 'word '.repeat(100) }));
  const original = JSON.stringify(messages);
  const context = compileContext({ messages, budget: 12000 });
  assert.ok(context.input_bytes <= 12000);
  assert.ok(context.summarized_message_ids.length > 1000);
  assert.equal(context.messages.at(-1).content, messages.at(-1).text);
  assert.equal(JSON.stringify(messages), original);
  assert.match(context.summary, /Synthetic/);
});

test('an oversized current turn is rejected before outbound dispatch', () => {
  assert.throws(() => compileContext({ messages: [{ role: 'user', text: 'x'.repeat(10000) }], budget: 2000 }), /context budget/);
});

test('personality is conversational, bounded and does not repeat explicit reference cards', () => {
  const context = compileContext({ messages: [{ role: 'user', text: '你怎么看？' }], sources: [{ record_id: 'synthetic', version: 2, quote: 'Synthetic original' }] });
  const rules = context.messages[0].content;
  assert.match(rules, /at most one.*question/i);
  assert.match(rules, /do not repeat.*source|do not repeat.*card/i);
  assert.match(rules, /own observations|own judgment/i);
  assert.match(rules, /plain.*conversation|natural conversation/i);
  assert.match(rules, /no tools|cannot.*tools/i);
  assert.match(context.messages.find(x => x.content.includes('Explicit source snapshots')).content, /Synthetic original/);
});

test('small configured budgets retain useful personality and the newest message', () => {
  const context = compileContext({ messages: [{role:'user',text:'Hi'}], budget: 2000 });
  assert.ok(context.input_bytes <= 2000);
  assert.equal(context.messages.at(-1).content, 'Hi');
});

test('capture feedback remains separate and never claims a tool result', () => {
  const context = compileContext({brief:true});
  assert.match(context.messages[0].content, /at most two short sentences/i);
  assert.match(context.messages[0].content, /saved|save.*success/i);
});

test('follow-up turns retain an earlier selected immutable source snapshot', () => {
 const context = compileContext({ messages:[
  {role:'user',text:'Think about this.',sources:[{record_id:'synthetic',version:1,quote:'I wrote about Lisbon.'}]},
  {role:'assistant',text:'Let us stay with that thought.'},
  {role:'user',text:'Which city did I write about?'}] });
 assert.ok(context.messages.some(x=>x.content.includes('Lisbon')));
});
test('source coordinates retain derived transcript provenance',()=>{
 const context=compileContext({sources:[{record_id:'synthetic',version:2,quote:'Synthetic transcript',coordinate:'derived_transcript'}]});
 assert.ok(context.messages.some(x=>x.content.includes('derived_transcript')));
});
test('optional summary yields to explicit sources and newest turn at the minimum budget',()=>{
 const context=compileContext({budget:2000,messages:[{role:'user',text:'Hi'}],sources:[{record_id:'synthetic',version:1,quote:'x'.repeat(100)}],priorSummary:{text:'s'.repeat(500)}});
 assert.ok(context.input_bytes<=2000);assert.equal(context.messages.at(-1).content,'Hi');
});
test('newest user data beginning with an excerpt label cannot be discarded as optional context',()=>{
 assert.throws(()=>compileContext({budget:2000,messages:[{role:'user',text:'Derived '+ 'x'.repeat(4000)}]}),/context budget/);
});
test('media context describes unavailable pixels without sending asset URLs or bytes',()=>{
 const c=compileContext({sources:[{record_id:'synthetic-photo',version:1,quote:'',kind:'image',purpose:'attachment',assets:[{url:'https://private.invalid/never-model',filename:'never-model.png'}]}]});
 const prompt=JSON.stringify(c.messages);assert.match(prompt,/image/);assert.match(prompt,/not available|unavailable/i);assert.doesNotMatch(prompt,/never-model/);
});
test('G-03 a cited recording without words cannot stand in for its speech', () => {
  const source = { record_id: 'synthetic-original', version: 1, coordinate: 'original_text', kind: 'audio',
    quote: '', assets: [{ filename: 'SYNTHETIC_DO_NOT_SEND.wav', url: 'https://private.invalid/recording' }] };
  for (const budget of [2000, 16000]) {
    const prompt = JSON.stringify(compileContext({ budget, sources: [source],
      messages: [{ role: 'user', text: 'What was the last word?' }] }).messages);
    assert.match(prompt, /no speech is available/i);
    assert.match(prompt, /transcript or details/i);
    assert.doesNotMatch(prompt, /SYNTHETIC_DO_NOT_SEND|private\.invalid/);
  }
  const speech = { ...source, quote: 'Synthetic last words', coordinate: 'derived_transcript' };
  const paired = JSON.stringify(compileContext({ sources: [source, speech] }).messages);
  assert.match(paired, /Synthetic last words/);
  assert.doesNotMatch(paired, /no speech is available/i);
  const later = { ...speech, version: 2 };
  const distinct = JSON.stringify(compileContext({ sources: [source, later] }).messages);
  assert.match(distinct, /no speech is available/i);
});

test('a captionless voice attachment is a current input, without promoting an ordinary quoted note',()=>{
 const voice=compileContext({messages:[{role:'user',text:'',sources:[{record_id:'voice',version:1,kind:'audio',purpose:'attachment',coordinate:'derived_transcript',quote:'Synthetic spoken words'}]}]});
 assert.match(voice.messages.at(-1).content,/voice message/i);
 const quote=compileContext({messages:[{role:'user',text:'',sources:[{record_id:'note',version:1,coordinate:'derived_transcript',quote:'Quoted third-party words'}]}]});
 assert.equal(quote.messages.at(-1).content,'');
});

test('shared Agent prompts teach nearby exact source links at normal and minimum budgets',()=>{
 const source={record_id:'176f044b-0604-471e-85da-231ab429ea8a',version:3,coordinate:'derived_transcript',quote:'  Synthetic recognized words.  ',source_hash:'synthetic-exact-hash'};
 for(const toolsAvailable of [false,true]){
  const context=compileContext({sources:[source],toolsAvailable,messages:[{role:'user',text:'Compare these notes.'}]});
  const rules=context.messages[0].content;
  assert.ok(rules.includes('[short label](#tormie-source/UUID/VERSION/COORDINATE)'));
  assert.match(rules,/each material.*claim.*nearby/i);
  assert.match(rules,/only.*supplied exact.*successful.*read/i);
  assert.match(rules,/search.*group.*not.*inspected evidence/i);
  assert.match(rules,/hash.*receipt.*not.*URL/i);
  assert.doesNotMatch(rules,/source pointer only when asked/i);
  assert.match(context.messages.find(x=>x.content.includes('Explicit source snapshots')).content,/"version":3,"coordinate":"derived_transcript"/);
 }
 const compact=compileContext({budget:2000,sources:[source],messages:[{role:'user',text:'Hi'}]});
 assert.match(compact.messages[0].content,/#tormie-source\/record_id\/version\/coordinate/);
 assert.ok(compact.input_bytes<=2000);
 assert.equal(source.quote,'  Synthetic recognized words.  ');
});

test('detailed citation rules are scoped to source work while ordinary tools and capture retain compact guidance',()=>{
 const request={budget:16000,messages:[{role:'user',text:'Add two to the connected counter.'}],toolsAvailable:true};
 const generic=compileContext(request).messages[0].content;
 assert.match(generic,/#tormie-source\/record_id\/version\/coordinate/);
 assert.doesNotMatch(generic,/Replace UUID|UUID walls|citation count or quota/);
 const grounded=compileContext({...request,noteGrounded:true}).messages[0].content;
 assert.match(grounded,/\[short label\]\(#tormie-source\/UUID\/VERSION\/COORDINATE\)/);
 assert.match(grounded,/Search and group candidates are not inspected evidence/);
 const source={record_id:'176f044b-0604-471e-85da-231ab429ea8a',version:3,coordinate:'original_text',quote:'Synthetic selected words.'};
 const historical=compileContext({...request,messages:[{role:'user',text:'Earlier source.',sources:[source]},{role:'user',text:'Compare it.'}]}).messages[0].content;
 assert.match(historical,/Replace UUID/);
 const capture=compileContext({...request,sources:[source],brief:true}).messages[0].content;
 assert.doesNotMatch(capture,/Replace UUID|UUID walls|citation count or quota/);
 assert.match(capture,/at most two short sentences/);
});

test('the triggering user message stays last when a scheduled answer shares its causal sequence',()=>{
 const request=compileContext({budget:10000,currentMessageID:'original-user-turn',messages:[
  {id:'original-user-turn',role:'user',text:'SYNTHETIC_RETRIED_USER_TURN'},
  {id:'scheduled',role:'assistant',text:'SYNTHETIC_SCHEDULED_ACTIVITY'}
 ]});
 assert.equal(request.messages.at(-1).content,'SYNTHETIC_RETRIED_USER_TURN');
 assert.ok(!request.optional_messages.some(turn=>turn.content==='SYNTHETIC_RETRIED_USER_TURN'));
});

test('a long writing draft retains its latest lines as quoted context within the budget',()=>{
 const question='Could this ending land better?';
 const writingDraft='Synthetic distant beginning.\n'+'\\\t\n'.repeat(9000)+'Synthetic final line. 中文';
 const context=compileContext({budget:3000,writingDraft,messages:[{role:'user',text:question}]});
 assert.ok(context.input_bytes<=3000);
 assert.equal(context.messages.at(-1).content,question);
 assert.match(context.messages.at(-2).content,/Excerpt from the end.*quoted text/);
 assert.match(context.messages.at(-2).content,/Synthetic final line\. 中文/);
 assert.doesNotMatch(context.messages.at(-2).content,/distant beginning/);
});

test('scoped research keeps the actual keyword out of system policy',()=>{
 for(const text of ['東京','カフェ','京都へ行くのはいつ','臺北']){
  const messages=[{id:'search',role:'user',text}];
  const input=compileContext({messages,verbatimNoteSearch:true,budget:12000});
  assert.match(input.messages[0].content,/original query/);
  assert.equal(input.messages[0].content.includes(text),false);
  assert.equal(input.messages.at(-1).content,text);
  assert.doesNotMatch(compileContext({messages}).messages[0].content,/original query/);
 }
});

test('budget pressure preserves goal, middle correction and recent answer without mutating the conversation',()=>{
 const messages=Array.from({length:20},(_,i)=>({id:String(i),role:i%2?'assistant':'user',text:'Synthetic '+i+' '+'中'.repeat(1000)}));
 messages[8].text+='更正：周三 🧪'+'中'.repeat(1000);
 messages[19].text+='MOST_RECENT';
 messages.push({id:'now',role:'user',text:'Current request stays exact.'});
 const original=JSON.stringify(messages);
 const compiled=compileContext({messages,budget:36000});
 const text=JSON.stringify(compiled.messages);
 assert.ok(compiled.input_bytes<=36000);
 assert.match(text,/Synthetic 0 /);assert.match(text,/更正：周三 🧪/);assert.match(text,/MOST_RECENT/);
 assert.equal(compiled.messages.at(-1).content,messages.at(-1).text);
 assert.ok(compiled.history_compacted);assert.equal(compiled.history_omitted,0);
 assert.equal(JSON.stringify(messages),original);
});
