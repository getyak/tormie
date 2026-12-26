import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Store,sha} from '../../server/store.mjs';
import {RunService} from '../../server/runs.mjs';
import {RunTools} from '../../server/run-tools.mjs';
import {productHelp,helpAvailable,normalizeHelpLinks} from '../../server/product-help.mjs';

function fixture(t,text){
  const dir=mkdtempSync(join(tmpdir(),'tormie-help-'));
  const store=new Store(dir);
  const user=store.createUser('help@example.invalid','synthetic-password').id;
  const session=store.issueSession(user);
  const service=new RunService({store,connections:{searchTools:async()=>[]},config:{ai:{enabled:false,input_budget:48000}}});
  t.after(async()=>{await service.close();store.close();rmSync(dir,{recursive:true,force:true});});
  store.createMessage(user,{text:'Synthetic outdated copy: only Mac, Web and iPhone.'},randomUUID());
  const message=store.createMessage(user,{text},randomUUID());
  const run=service.insert(user,{kind:'conversation',message_id:message.id,tools_authorized:true,tool_session_hash:sha(session.token)});
  store.db.prepare("UPDATE runs SET status='running',lease='test-lease' WHERE id=?").run(run.id);
  const row=service.owned(user,run.id),input=JSON.parse(row.input);
  return new RunTools(service,row,input);
}

test('a current platform question exposes one direct hosted tool and records the dated result',async t=>{
  const runtime=fixture(t,'你现在支持多少个端？');
  const tools=runtime.prepareDshTools();
  assert.equal(tools.filter(t=>t.name==='tormie_help').length,1);
  const context=runtime.service.context(runtime.row,runtime.input);
  assert.match(context.messages[0].content,/consult tormie_help/);
  runtime.checkBudget(context);
  const {result}=await runtime.invokeDshTool('tormie_help',{topic:'platforms'},new AbortController().signal);
  assert.deepEqual(result.platforms.filter(p=>p.access==='public').map(p=>p.id),['web','windows','iphone','mac']);
  const publicClients=result.platforms.filter(p=>p.access==='public');
  assert.equal(result.availability.public_entry_count,publicClients.length);
  assert.deepEqual(result.availability.public_entry_points,publicClients.map(p=>p.name));
  assert.deepEqual(result.availability.dependent_companions,['Apple Watch']);
  assert.equal(result.availability.listed_platform_count,result.platforms.length);
  assert.match(result.source,/docs\/#platforms$/);
  assert.match(result.reviewed,/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(runtime.toolActivity().completed,1);
  assert.equal(runtime.state.requests[0].tool,'tormie_help');
  assert.ok(!result.chat);
});

test('unrelated chat can discover help and only exposes admitted operations',async t=>{
  const runtime=fixture(t,'Hello');
  assert.ok(!runtime.prepareDshTools().some(t=>t.name==='tormie_help'));
  runtime.checkBudget({messages:[{role:'user',content:'Hello'}]});
  const signal=new AbortController().signal;
  const found=await runtime.invokeDshTool('search_tools',{namespace:'product'},signal);
  assert.deepEqual(found.tools.map(x=>x.name),['tormie_help']);
  const {result}=await runtime.invokeDshTool('tormie_call_tool',{name:'tormie_help',arguments_json:'{"topic":"capabilities"}'},signal);
  assert.deepEqual(result.chat.gmail,[]);
  assert.deepEqual(result.chat.notes,[]);
  assert.doesNotMatch(JSON.stringify(result),/example.invalid|token_hash|user_id/);
});

test('no extra arguments, unauthorized modes, or raw connection metadata',()=>{
  const row={kind:'conversation'},input={agent_id:'tormie',tools_authorized:true,tool_session_hash:'synthetic',
    capability_manifest:{mode:'custom',connections:[{name:'private',location:'account',status:'connected',kind:'gmail',grantRevision:1,tools:[{name:'gmail_search'}]}]}};
  const runtime={row,input,core:new Set(['web_fetch']),localActor:()=>true};
  for(const args of [{topic:'__proto__'},{topic:'platforms',query:'private'},{}])
    assert.throws(()=>productHelp(args,runtime),{code:'invalid_help_topic'});
  for(const changes of [{tools_authorized:false},{agent_id:'other'},{note_research:true},{capability_manifest:{mode:'none'}},{terminal_read_tools:true}])
    assert.ok(!helpAvailable(row,{...input,...changes}));
  const {chat}=productHelp({topic:'capabilities'},runtime);
  assert.deepEqual(chat.gmail,['gmail_search']);
  assert.deepEqual(chat.web,['web_fetch']);
  assert.ok(!JSON.stringify(chat).includes('private'));
  input.builtin_tools_only=true;
  assert.deepEqual(productHelp({topic:'capabilities'},runtime).chat.gmail,[]);
});

test('only repair returned guide links, keeping note and unrelated references intact',()=>{
  const source='https://tormie.com/docs/#capabilities';
  const bad=`[Docs](#tormie-source/${source})`;
  const other='[Note](#tormie-source/abc/1/original_text) [Other](#tormie-source/https://tormie.com/docs/#notes)';
  const input={tool_state:{requests:[{connection_id:'tormie-help',tool:'tormie_help',arguments:{topic:'capabilities'},result:{source},status:'complete'}]}};
  assert.equal(normalizeHelpLinks(bad,{}),bad);
  assert.equal(normalizeHelpLinks(bad+' '+other,input),`[Docs](${source}) ${other}`);
});
