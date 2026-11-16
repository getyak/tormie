import test from 'node:test';
import assert from 'node:assert/strict';
import {knowledgeGuidance} from '../../../packages/knowledge/retrieval-guidance.mjs';
const cards={id:'tormie-cards',scope:'selected',tools:[{name:'tormie_notes_search'},{name:'tormie_notes_read'},{name:'tormie_context_build'}]};
for(const route of ['pi','mcp','cloud'])test(route+' receives executable knowledge discovery without granting absent abilities',()=>{
 const result=knowledgeGuidance({route,connections:[cards]});
 assert.match(result,/retrieve/i);assert.match(result,/exact/i);assert.match(result,/Memory/);assert.match(result,/selected/);
 if(route==='pi'){assert.match(result,/tormie_service/);assert.match(result,/describe/);assert.doesNotMatch(result,/action:.*list/);}
 if(route==='cloud')assert.match(result,/search_tools/);
 if(route==='mcp')assert.match(result,/tormie_notes_search/);
 const none=knowledgeGuidance({route,connections:[]});assert.doesNotMatch(none,/tormie_notes_search|search_tools|tormie_service/);assert.match(none,/not.*claim.*search/i);
});
test('a partial Custom grant never promises read/context tools that are absent',()=>{
 const result=knowledgeGuidance({route:'mcp',connections:[{id:'tormie-cards',scope:'selected',tools:[{name:'tormie_notes_search'}]}]});
 assert.match(result,/tormie_notes_search/);assert.doesNotMatch(result,/tormie_notes_read|tormie_context_build/);
});
test('overlong private socket paths fail before leaving a live listener',async t=>{
 const {mkdtemp,mkdir,rm}=await import('node:fs/promises'),{join}=await import('node:path'),{tmpdir}=await import('node:os');
 const {startCapabilityBridge}=await import('../capability-bridge.mjs');
 const root=await mkdtemp(join(tmpdir(),'socket-limit-'));t.after(()=>rm(root,{recursive:true,force:true}));const directory=join(root,'x'.repeat(100));await mkdir(directory,{mode:0o700});
 const before=new Set(process._getActiveHandles());let failure;
 try{await startCapabilityBridge({directory,runId:'synthetic',broker:async()=>({valid:true}),onCancel:()=>{}});}catch(error){failure=error;}
 const leaked=process._getActiveHandles().filter(h=>!before.has(h)&&h.constructor.name==='Server'&&h.listening);
 // Close only the leaked fixture listener even when the regression fires.
 for(const server of leaked)await new Promise(r=>server.close(r));
 assert.ok(failure);assert.equal(leaked.length,0);
});

test('MCP guidance follows the actual advertised discovery surface rather than a guessed catalog threshold',()=>{
 const many={...cards,tools:[...cards.tools,...Array.from({length:20},(_,i)=>({name:'tormie_notes_synthetic_'+i}))]};
 const direct=knowledgeGuidance({connections:[many],advertisedTools:many.tools.map(t=>t.name)});
 assert.doesNotMatch(direct,/Use tormie_tools_list/);
 const progressive=knowledgeGuidance({connections:[cards],advertisedTools:['tormie_tools_list','tormie_tool_describe','tormie_tool_call']});
 assert.match(progressive,/Use tormie_tools_list/);
});
