import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMentionEnvelope, findMentionQuery, selectMention, reconcileMentions, removeMentionRecipient, mentionPickerMarkup } from '../web/mentions.mjs';

const agents=[{id:'tormie',name:'Tormie',kind:'tormie',enabled:true},{id:'pi-reading',name:'Pi',kind:'pi',enabled:true}];
const selected={recipient_agent_ids:['tormie'],mentions:[{agent_id:'tormie',display:'Tormie',range_utf16:[3,10]}],dispatch_mode:'single'};
test('admission validates exact UTF16 authored ranges and stable owned identities',()=>{
  assert.deepEqual(validateMentionEnvelope('📝 @Tormie Read this',selected,agents),selected);
  assert.deepEqual(validateMentionEnvelope('📝 @Tormie Read this',selected,[{...agents[0],name:'Renamed'}]),selected);
  for(const bad of [{...selected,recipient_agent_ids:['foreign']},{...selected,mentions:[{...selected.mentions[0],range_utf16:[2,9]}]},{...selected,mentions:[{...selected.mentions[0],display:'Pi'}]},{...selected,recipient_agent_ids:['tormie','tormie']}]) assert.throws(()=>validateMentionEnvelope('📝 @Tormie Read this',bad,agents));
});
test('text alone never supplies a recipient; multiple recipients require deliberate separate mode',()=>{
  assert.deepEqual(validateMentionEnvelope('@Tormie hello',{},agents),{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'});
  assert.throws(()=>validateMentionEnvelope('hello',{recipient_agent_ids:['tormie','pi-reading'],dispatch_mode:'single'},agents));
  assert.equal(validateMentionEnvelope('hello',{recipient_agent_ids:['tormie','pi-reading'],dispatch_mode:'separate'},agents).dispatch_mode,'separate');
});
test('code, quotes, escapes and email-like tokens cannot carry routing mentions',()=>{
  for(const text of ['> @Tormie hello','> quoted line\n@Tormie still quoted','```md\n@Tormie\n```','~~~\n@Tormie\n~~~','`@Tormie`','    @Tormie','me@Tormie.example','\\@Tormie','<blockquote>@Tormie</blockquote>']) {
    const start=text.indexOf('@Tormie');
    assert.throws(()=>validateMentionEnvelope(text,{...selected,mentions:[{agent_id:'tormie',display:'Tormie',range_utf16:[start,start+7]}]},agents),text);
  }
});
test('picker suggestions come only from authored non-composing input, never paste or code',()=>{
  assert.deepEqual(findMentionQuery('Think @Tor',10,{inputType:'insertText'}),{start:6,end:10,query:'Tor'});
  for(const text of ['mail@Tor','> @Tor','`@Tor','```\n@Tor']) assert.equal(findMentionQuery(text,text.length,{inputType:'insertText'}),null,text);
  for(const options of [{inputType:'insertFromPaste'},{inputType:'insertFromDrop'},{inputType:'insertText',isComposing:true}]) assert.equal(findMentionQuery('@Tor',4,options),null);
});
test('selection snapshots names and ranges; text edits shift intact spans and delete altered authority',()=>{
  const draft=selectMention('📝 @Tor idea',{start:3,end:7,query:'Tor'},agents[0],{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'});
  assert.equal(draft.text,'📝 @Tormie idea');assert.deepEqual(draft.mentions[0].range_utf16,[3,10]);
  const shifted=reconcileMentions(draft.text,'First '+draft.text,draft);
  assert.deepEqual(shifted.mentions[0].range_utf16,[9,16]);
  const changed=reconcileMentions(draft.text,'📝 @TormieX idea',draft);
  assert.deepEqual(changed.recipient_agent_ids,[]);assert.deepEqual(changed.mentions,[]);
  const quoted=reconcileMentions(draft.text,'> '+draft.text,draft);assert.deepEqual(quoted.recipient_agent_ids,[]);
  const removed=removeMentionRecipient(draft,'tormie');assert.deepEqual(removed.mentions,[]);assert.equal(removed.dispatch_mode,'none');
  assert.equal(draft.text,'📝 @Tormie idea');
});
test('picker names, locations and unavailable status remain visible and escaped',()=>{
  const html=mentionPickerMarkup([{...agents[1],name:'<Pi>',availability:'Needs connection',location:'On My Mac'}],0,'capture');
  assert.match(html,/&lt;Pi&gt;/);assert.match(html,/On My Mac/);assert.match(html,/Needs connection/);assert.match(html,/role="option"/);
});
test('selection leaves a real writing space before a paragraph end and advances past an existing space',()=>{
 for(const suffix of ['','\n',' Read']) {
  const draft=selectMention('@Tor'+suffix,{start:0,end:4,query:'Tor'},agents[0]);
  assert.equal(draft.text.slice(0,8),'@Tormie ');assert.equal(draft.caret,8);assert.equal(draft.replace_end,suffix.startsWith(' ')?5:4);
 }
});

test('contact picker presents shared identity, one-line purpose and honest status without exposing instruction markup',async()=>{
 const {agentIdentityMarkup}=await import('../web/mentions.mjs');
 const person={id:'pi-research',name:'Research companion',kind:'pi',instructions:'Compare sources <script>never execute</script>\nKeep differences.',availability:'Needs connection',availabilityTone:'failed'};
 const html=mentionPickerMarkup([person],0,'reply');
 assert.match(html,/mention-description/);assert.match(html,/Compare sources &lt;script&gt;/);assert.doesNotMatch(html,/<script>/);
 assert.match(html,/mention-picker-footer/);assert.match(html,/data-availability="attention"/);assert.match(html,/aria-label="Choose an Agent"/);
 const identity=agentIdentityMarkup(person);assert.ok(html.includes(identity));assert.match(identity,/data-tone=/);assert.match(identity,/<svg/);assert.match(identity,/agent-glyph/);
 assert.equal(agentIdentityMarkup({...person,name:'Renamed'}),identity,'a rename must retain the same decorative identity');
 assert.notEqual(agentIdentityMarkup({...person,id:'another-owned-agent'}),identity);
 assert.match(agentIdentityMarkup({id:'tormie',kind:'tormie',name:'Tormie'}),/src="\/wave.png"/);
 assert.doesNotMatch(agentIdentityMarkup({id:'<unsafe>',kind:'<svg onload=x>',name:'<img src=x>'}),/<svg onload|<img src=x>/);
});

test('selected recipients render as composer-internal identity pills with adjacent switch and remove controls',async()=>{
 const {recipientStripMarkup}=await import('../web/mentions.mjs');
 const html=recipientStripMarkup({recipients:[agents[1]],envelope:{recipient_agent_ids:['pi-reading'],mentions:[],dispatch_mode:'single'},composer:'reply',version:3});
 assert.match(html,/mention-recipient-avatar/);assert.match(html,/data-action="choose-recipient"/);assert.match(html,/aria-label="Change recipient: Pi"/);
 assert.match(html,/aria-label="Remove Pi recipient"/);assert.match(html,/Based on this card v3/);assert.doesNotMatch(html,/>Reply to Pi</);
 const escaped=recipientStripMarkup({recipients:[{id:'x',name:'<Reader>',kind:'pi',unavailable:true}],envelope:{dispatch_mode:'single'},composer:'capture'});
 assert.match(escaped,/&lt;Reader&gt;/);assert.match(escaped,/Unavailable/);assert.doesNotMatch(escaped,/<Reader>/);
});

test('formerly colliding personal Agents retain distinguishable rendered glyphs across rename, reorder and shared surfaces',async()=>{
 const {agentIdentityMarkup,recipientStripMarkup}=await import('../web/mentions.mjs');
 const people=[{id:'synthetic-agent-1',name:'First',kind:'pi'},{id:'synthetic-agent-5',name:'Second',kind:'pi'}];
 const original=people.map(agentIdentityMarkup);
 // Compare the drawing itself: metadata alone cannot distinguish the resting rail.
 const drawing=html=>html.match(/<svg[\s\S]*<\/svg>/)?.[0];
 assert.notEqual(drawing(original[0]),drawing(original[1]));
 for(const [index,person] of [...people].reverse().map(person=>({...person,name:'Renamed'})).entries()) {
  const identity=original[1-index];assert.equal(agentIdentityMarkup(person),identity);
  assert.ok(mentionPickerMarkup([person]).includes(identity));
  assert.ok(recipientStripMarkup({recipients:[person]}).includes(identity));
 }
 assert.equal(agentIdentityMarkup({id:'tormie',kind:'tormie',name:'Tormie'}),'<span class="agent-identity" data-tone="sage" data-kind="tormie" aria-hidden="true"><img src="/wave.png" alt=""></span>');
});

test('changing a recipient updates its authored draft token, preserving the body and exact source metadata',async()=>{
 const {changeRecipientSelection}=await import('../web/mentions.mjs');
 const original='@Pi Read 📝 this exact body.';
 const input={recipient_agent_ids:['pi-reading'],mentions:[{agent_id:'pi-reading',display:'Pi',range_utf16:[0,3]}],dispatch_mode:'single'};
 const next=changeRecipientSelection(original,'pi-reading',agents[0],input);
 assert.equal(next.text,'@Tormie Read 📝 this exact body.');assert.deepEqual(next.recipient_agent_ids,['tormie']);assert.deepEqual(next.mentions[0].range_utf16,[0,7]);
 assert.equal(original,'@Pi Read 📝 this exact body.');assert.deepEqual(input.recipient_agent_ids,['pi-reading']);
 const persistent=changeRecipientSelection('Keep this body.','pi-reading',agents[0],{recipient_agent_ids:['pi-reading'],mentions:[],dispatch_mode:'single'});
 assert.equal(persistent.text,'Keep this body.');assert.deepEqual(persistent.mentions,[]);assert.equal(persistent.replacement,null);
 const whitespace=changeRecipientSelection('@Pi\t  Read this.','pi-reading',agents[0],input);
 assert.equal(whitespace.text,'@Tormie\t  Read this.');assert.equal(whitespace.replacement,'@Tormie');assert.equal(whitespace.replace_end,3);
 assert.throws(()=>changeRecipientSelection(original,'pi-reading',{...agents[0],name:'Invalid\nAgent'},input));
});
