import test from 'node:test';
import assert from 'node:assert/strict';
import { selectedPiTools, selectedSkillInstructions } from '../pi-environment.mjs';
test('the explicit Pi allowlist includes the registered service tool only when granted',()=>{
 const service={id:'service',tools:[{name:'lookup'}]};
 assert.deepEqual(selectedPiTools({tools:['read'],capabilitySnapshot:{connections:[service]}}),['read','tormie_service']);
 assert.deepEqual(selectedPiTools({tools:[],capabilitySnapshot:{connections:[service]}}),['tormie_service']);
 assert.deepEqual(selectedPiTools({tools:[],capabilitySnapshot:{connections:[]}}),[]);
});
test('selected instruction Skills remain usable without file tools and retain distinct names and versions',()=>{
 const body=selectedSkillInstructions({tools:[],capabilitySnapshot:{skills:[{id:'a',name:'阅读',version:1,instructions:'Use twenty minutes.'},{id:'b',name:'写作',version:2,instructions:'Keep one sentence.'}]}});
 assert.match(body,/阅读/);assert.match(body,/写作/);assert.match(body,/twenty minutes/);assert.match(body,/version 2/);
});
