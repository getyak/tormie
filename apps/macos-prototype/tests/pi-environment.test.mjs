import test from 'node:test';
import assert from 'node:assert/strict';
import { selectedPiTools, selectedSkillInstructions, cardRunPrompt, withPreferredPiModel, localModelFailure } from '../pi-environment.mjs';
import * as environment from '../pi-environment.mjs';
import {validateFrozenCapabilities} from '../capability-library.mjs';
test('the explicit Pi allowlist includes the registered service tool only when granted',()=>{
 const service={id:'service',tools:[{name:'lookup'}]};
 assert.deepEqual(selectedPiTools({tools:['read'],capabilitySnapshot:{connections:[service]}}),['read','tormie_service']);
 assert.deepEqual(selectedPiTools({tools:[],capabilitySnapshot:{connections:[service]}}),['tormie_service']);
 assert.deepEqual(selectedPiTools({tools:[],capabilitySnapshot:{connections:[]}}),[]);
});

test('each Pi turn receives its frozen language without rewriting the original or stored request',async()=>{
 const {cardRunPrompt}=await import('../pi-environment.mjs');
 const thread={recordId:'exact-id',recordVersion:2,originalText:'Synthetic English original.',messages:[]};
 const run={id:'run',replyLanguage:'zh-Hans'},prompt=cardRunPrompt(run,thread,'/synthetic/source.json');
 assert.match(prompt,/Simplified Chinese/);assert.match(prompt,/Synthetic English original\./);assert.equal(thread.originalText,'Synthetic English original.');
 const followup={id:'new',replyLanguage:'en',followup:'说清楚一点。'};
 assert.match(cardRunPrompt(followup,{...thread,messages:[{role:'assistant',runId:'run',text:'Earlier reply.'}]},'/synthetic/source.json'),/Reply in English/);
 assert.equal(followup.followup,'说清楚一点。');
});
test('selected instruction Skills remain usable without file tools and retain distinct names and versions',()=>{
 const body=selectedSkillInstructions({tools:[],capabilitySnapshot:{skills:[{id:'a',name:'阅读',version:1,instructions:'Use twenty minutes.'},{id:'b',name:'写作',version:2,instructions:'Keep one sentence.'}]}});
 assert.match(body,/阅读/);assert.match(body,/写作/);assert.match(body,/twenty minutes/);assert.match(body,/version 2/);
});

test('an Agent switched into a card discussion receives the frozen source before its first follow-up',async()=>{
 const {cardRunPrompt}=await import('../pi-environment.mjs');
 const thread={recordId:'exact-id',recordVersion:3,originalText:'Exact synthetic older original.',messages:[{role:'user',runId:'new',text:'Compare it.'},{role:'assistant',runId:'new',text:''}]};
 const prompt=cardRunPrompt({id:'new',followup:'Compare it.'},thread,'/synthetic/source.json');
 assert.match(prompt,/Source reference:.*exact-id/);assert.match(prompt,/Exact synthetic older original/);assert.match(prompt,/version: 3/);assert.match(prompt,/Compare it/);
 const continued=cardRunPrompt({id:'later',followup:'Make it shorter.'},{...thread,messages:[{role:'assistant',runId:'new',text:'A finished reply.'}]},'/synthetic/source.json');
 assert.doesNotMatch(continued,/Exact synthetic older original/);assert.match(continued,/Make it shorter/);
});

test('a direct chat keeps the frozen language and authored question without fabricating a record',()=>{
 const prompt=cardRunPrompt({id:'direct',replyLanguage:'zh-Hans',followup:'My exact question.'},{direct:true,messages:[]});
 assert.match(prompt,/Simplified Chinese/);assert.match(prompt,/My exact question/);assert.doesNotMatch(prompt,/Source reference|original record|undefined/);
});

test('a remote phone turn uses explicit bounded history and quoted references without local context',()=>{
 const sources=[{record_id:'quoted-record',version:2,source_hash:'exact-hash',quote:'  Exact synthetic quote.  '}];
 const history=[{role:'user',text:'Synthetic earlier question.'},{role:'assistant',text:'Synthetic earlier answer.'}];
 const prompt=cardRunPrompt({id:'remote',replyLanguage:'en',remoteChat:{prompt:'Compare the quote.',sources,history}},{direct:true,messages:[{role:'user',text:'Unrelated local discussion.'}],originalText:'Unrelated local record.'},'/private/local/source.json');
 assert.match(prompt,/Compare the quote\./);assert.ok(prompt.includes(JSON.stringify(sources)));assert.ok(prompt.includes(JSON.stringify(history)));
 assert.doesNotMatch(prompt,/Unrelated local|\/private\/local|undefined/);assert.match(prompt,/conversation.only|conversation access only/i);
 const automatic=cardRunPrompt({id:'remote',replyLanguage:'auto',remoteChat:{prompt:'The current phone message.',sources,history}},{direct:true,messages:[]});assert.match(automatic,/language of the person’s current request/);assert.doesNotMatch(automatic,/original note’s language/);
});

test('remote conversations retain identity and model while clearing all inherited abilities without freezing files',()=>{
 assert.equal(typeof environment.remoteChatProfile,'function');
 const agent={id:'agent',name:'Synthetic Pi',kind:'pi',revision:2,model:'synthetic-model',provider:'synthetic-provider',instructions:'Keep answers concise.',workspace:'/synthetic/work',tools:['read','write'],skillPaths:['/missing/SKILL.md'],skills:['Private method'],capabilities:{skills:[{id:'private'}],connections:[{id:'private',tools:['read']}]},capabilitySnapshot:{skills:[{id:'private',requires:['private']}],connections:[{id:'private',tools:['read']}]}},before=structuredClone(agent);
 const profile=environment.remoteChatProfile(agent);
 assert.deepEqual(selectedPiTools(profile),[]);assert.equal(selectedSkillInstructions(profile),'');assert.deepEqual(profile.skillPaths,[]);assert.deepEqual(profile.capabilities,{skills:[],connections:[]});
 assert.equal(profile.instructions,'Keep answers concise.');assert.equal(profile.provider,'synthetic-provider');assert.equal(profile.model,'synthetic-model');assert.equal(profile.revision,2);
 assert.doesNotThrow(()=>validateFrozenCapabilities({data:{}},profile,agent));assert.deepEqual(agent,before);
});


test('the app-local Pi model default resolves only an available model and preserves the original host',()=>{
 const host={provider:'old',model:'invalid-key-model',models:[{provider:'working',id:'flash',name:'Working Flash'}]};const preferred=withPreferredPiModel(host,'working/flash');assert.equal(preferred.model,'flash');assert.equal(preferred.provider,'working');assert.equal(host.model,'invalid-key-model');assert.equal(withPreferredPiModel(host,'missing'),host);
 assert.match(localModelFailure('Pi','401 invalid_key'),/Edit setup/);assert.match(localModelFailure('Pi','429 quota'),/usage limit/);assert.doesNotMatch(localModelFailure('Pi','private diagnostic secret'),/private diagnostic/);
});

test('Codex card prompts use exact source metadata and selected tools without suggesting file access',()=>{
 const thread={recordId:'synthetic',recordVersion:1,originalText:'Synthetic original',messages:[]};
 const prompt=cardRunPrompt({id:'run',profile:{kind:'codex'}},thread,'/synthetic/source.json');
 assert.match(prompt,/Synthetic original/);assert.match(prompt,/record_id.*synthetic/);assert.doesNotMatch(prompt,/preferences\.json|save a Markdown|\/synthetic\/source\.json/);assert.match(prompt,/review|selected/i);
});

test('new Pi defaults reuse this workspace’s last successful available model, preserving explicit choices and other workspaces',()=>{
 const host={provider:'old',model:'old-model',models:[{provider:'old',id:'old-model',name:'Old model'},{provider:'working',id:'flash',name:'Working Flash'}]};
 const success={status:'completed',profile:{kind:'pi',provider:'working',model:'flash'}};
 const ignored=[{status:'failed',profile:{kind:'pi',provider:'old',model:'old-model'}},{status:'completed',profile:{kind:'codex',provider:'old',model:'old-model'}},{status:'completed',profile:{kind:'pi',provider:'removed',model:'gone'}}];
 assert.equal(withPreferredPiModel(host,undefined,[success,...ignored]).model,'flash');
 assert.equal(withPreferredPiModel(host,'old/old-model',[success]).model,'old-model');
 assert.equal(withPreferredPiModel(host,undefined,[]),host);
 assert.equal(host.model,'old-model');assert.equal(success.profile.model,'flash');
});

test('every card reply path supplies inline citation syntax without widening authority',()=>{
 const thread={recordId:'176f044b-0604-471e-85da-231ab429ea8a',recordVersion:3,sourceLayer:'derived_transcript',originalText:'  Synthetic recognized words.  ',messages:[]};
 const remote={prompt:'Compare these cards.',agent_id:'remote-agent',history:[],sources:[{record_id:thread.recordId,version:3,coordinate:'derived_transcript',source_hash:'synthetic-exact-hash',quote:thread.originalText}]};
 const runs=[{id:'pi',profile:{kind:'pi'}},{id:'codex',profile:{kind:'codex'}},{id:'followup',followup:'Explain the source.'},{id:'remote',remoteChat:remote},{id:'delegated',delegation:{prompt:'Inspect only this excerpt.',sources:remote.sources}}];
 const before=structuredClone({thread,runs});
 for(const run of runs){
  const context=run.followup?{...thread,messages:[{role:'assistant',runId:'prior',text:'Prior answer.'}]}:thread;
  const prompt=cardRunPrompt(run,context,'/synthetic/source.json');
  assert.ok(prompt.includes('[short label](#tormie-source/UUID/VERSION/COORDINATE)'));
  assert.match(prompt,/original_text.*derived_transcript/);
  assert.match(prompt,/each material.*claim.*nearby/i);
  assert.match(prompt,/only.*supplied exact.*successful.*read/i);
  assert.match(prompt,/search.*group.*not.*inspected evidence/i);
  assert.match(prompt,/no.*citation.*quota|no.*fixed.*citation.*count/i);
  assert.match(prompt,/hash.*receipt.*not.*URL/i);
 }
 const codex=cardRunPrompt(runs[1],thread,'/synthetic/source.json');
 assert.match(codex,/Source reference:.*"version":3,"coordinate":"derived_transcript"/);
 const unknown=cardRunPrompt(runs[1],{...thread,sourceLayer:undefined},'/synthetic/source.json');
 assert.doesNotMatch(unknown,/Source reference:.*coordinate/);
 const remotePrompt=cardRunPrompt(runs[3],thread,'/private/source.json');
 assert.match(remotePrompt,/Native file, terminal and vendor-global tools remain disabled/);
 assert.match(remotePrompt,/explicitly selected account tools and portable Skill versions/);assert.match(remotePrompt,/host-scoped protocol/);
 assert.doesNotMatch(remotePrompt,/\/private\/source\.json/);
 assert.deepEqual({thread,runs},before);
});

test('Pi exposes the scoped Skill reader for frozen selected versions without granting workspace reads',()=>{
 assert.deepEqual(selectedPiTools({tools:[],capabilitySnapshot:{connections:[],skills:[{id:'method',version:2}]}}),['tormie_skills']);
});
