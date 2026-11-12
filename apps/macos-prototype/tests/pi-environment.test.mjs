import test from 'node:test';
import assert from 'node:assert/strict';
import { selectedPiTools, selectedSkillInstructions, cardRunPrompt, withPreferredPiModel, localModelFailure } from '../pi-environment.mjs';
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


test('the app-local Pi model default resolves only an available model and preserves the original host',()=>{
 const host={provider:'old',model:'invalid-key-model',models:[{provider:'working',id:'flash',name:'Working Flash'}]};const preferred=withPreferredPiModel(host,'working/flash');assert.equal(preferred.model,'flash');assert.equal(preferred.provider,'working');assert.equal(host.model,'invalid-key-model');assert.equal(withPreferredPiModel(host,'missing'),host);
 assert.match(localModelFailure('Pi','401 invalid_key'),/Edit setup/);assert.match(localModelFailure('Pi','429 quota'),/usage limit/);assert.doesNotMatch(localModelFailure('Pi','private diagnostic secret'),/private diagnostic/);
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
