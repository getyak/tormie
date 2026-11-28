import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync,readlinkSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {TormieClient} from '../../packages/cli/client.mjs';
import {runCli} from '../fixtures/cli-before-rust/index.mjs';
const exec=promisify(execFile), entry=resolve('tests/fixtures/cli-before-rust/index.mjs');
async function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-cli-knowledge-'));
 let providers=0;
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory}),fetchImpl:async()=>{providers++;throw Error('No provider allowed');}});
 const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();rmSync(directory,{recursive:true,force:true});assert.equal(providers,0);});
 const user=app.store.createUser('synthetic-cli@example.invalid','synthetic-password');
 const other=app.store.createUser('synthetic-other@example.invalid','synthetic-password');
 const token=app.store.issueSession(user.id,{kind:'api',scopes:['records:read','space:read','messages:read']});
 const baseUrl=`http://127.0.0.1:${server.address().port}`,client=new TormieClient({baseUrl,token:token.token});
 const record=app.store.createRecord(user.id,{text:'Synthetic 工作记录: a smaller experiment. 🧠 Repeat evidence. '.repeat(10),tags:['Work'],captured_at:'2026-11-01T00:00:00Z'},'original');
 const alien=app.store.createRecord(other.id,{text:'ALIEN_SECRET synthetic 工作'},'alien');
 const memory={id:randomUUID(),title:'Experiment preference',text:'🧠小步实验更适合我。'.repeat(80),enabled:true,sources:[{record_id:record.id,version:1,quote:'Synthetic 工作记录'}]};
 const disabled={id:randomUUID(),title:'Disabled secret',text:'DISABLED_MEMORY_SECRET',enabled:false,sources:[]};
 const spaces=app.agents.spaces;
 const save=(items)=>spaces.save(user.id,{...spaces.get(user.id),memory:items,expected_version:spaces.get(user.id).version},randomUUID());
 save([memory,disabled]);
 return {app,user,token,client,baseUrl,record,alien,memory,disabled,save};
}
test('offline discovery gives executable schemas and focused help without API access',async()=>{
 const client={session(){throw Error('Discovery must be offline');}};
 const discovery=await runCli(['help','--json'],{client});
 assert.equal(discovery.schema_version,1);assert.ok(discovery.commands.some(x=>x.command==='context get'));
 const schema=await runCli(['schema','read'],{client});assert.ok(schema.input_schema.properties.requests);
 assert.ok((await runCli(['help','memory','read'],{client})).help.includes('--revision'));
 const {stdout,stderr}=await exec(process.execPath,[entry,'--help'],{env:{...process.env,TORMIE_API_URL:'invalid'},cwd:tmpdir()});
 assert.match(stdout,/context/);assert.match(stdout,/memory/);assert.equal(stderr,'');
});
test('CLI stats supports old service totals without widening a selected Agent grant',async t=>{
 const f=await fixture(t),original=f.client.fetch;let metadataReads=0;
 f.client.fetch=async(url,options)=>{
  if(url.includes('/card-tools/call'))return Response.json({error:{code:'invalid_card_tool'}},{status:400});
  if(url.includes('/records?')){metadataReads++;assert.match(url,/limit=1$/);}
  return original(url,options);
 };
 assert.equal((await runCli(['stats'],{client:f.client})).count,1);assert.equal(metadataReads,1);
 for(const args of [['stats','--agent','tormie'],['stats','--tag','Work']])await assert.rejects(runCli(args,{client:f.client}),e=>e.code==='invalid_card_tool');
 assert.equal(metadataReads,1);
});
test('invalid and ambiguous arguments fail before network access',async()=>{
 const client={session(){throw Error('Unexpected network access');}};
 for(const args of [['search','--qurey','x'],['search','--limit','no'],['search','--input','{bad'],['read','--id',randomUUID()],['search','--query','a','--query','b'],['help','nonsense'],['search','--input','{"query":"a"}','--query','b']]){
  await assert.rejects(runCli(args,{client}),e=>e.code==='invalid_arguments'||e.code==='unknown_command');
 }
 const result=await exec(process.execPath,[entry,'search','--qurey','SECRET_ARGUMENT'],{cwd:tmpdir()}).catch(e=>e);
 assert.equal(result.code,2);assert.equal(result.stdout,'');const error=JSON.parse(result.stderr).error;
 assert.equal(error.code,'invalid_arguments');assert.ok(error.next_action);assert.doesNotMatch(result.stderr,/SECRET_ARGUMENT/);
});
test('rich search and exact batch reads use the shared service and preserve evidence',async t=>{
 const f=await fixture(t);
 const result=await runCli(['search','--query','工作','--tag','Work','--limit','2'],{client:f.client});
 assert.equal(result.items.length,1);assert.equal(result.items[0].ref.record_id,f.record.id);assert.ok(result.items[0].read_args);
 assert.doesNotMatch(JSON.stringify(result),/ALIEN_SECRET/);
 const read=await runCli(['read','--input',JSON.stringify(result.items[0].read_args)],{client:f.client});
 assert.ok(read.text.includes('工作'));assert.equal(read.ref.version,1);
 const batch=await runCli(['read','--input',JSON.stringify({requests:[{record_id:f.record.id,version:1,offset:0,length:10}]})],{client:f.client});
 assert.equal(batch.items[0].text,[...f.record.text].slice(0,10).join(''));
 await assert.rejects(runCli(['read','--id',f.alien.id,'--version','1'],{client:f.client}),e=>e.status===404);
 await assert.rejects(runCli(['read','--id',f.record.id,'--version','1','--source-hash','0'.repeat(64)],{client:f.client}),e=>e.status===409);
});
test('CLI lists every saved attachment and verifies exact original downloads without overwriting',async t=>{
 const f=await fixture(t);
 const writer=f.app.store.issueSession(f.user.id,{kind:'api',scopes:['records:write']});
 const upload=new TormieClient({baseUrl:f.baseUrl,token:writer.token});
 const original=Buffer.from('Synthetic original attachment');
 const assets=[];
 for(let index=0;index<6;index++){
  const {asset}=await upload.request('/assets',{method:'POST',binary:original,headers:{'X-Filename':`sample-${index}.txt`}});
  assets.push(asset);
 }
 const record=f.app.store.createRecord(f.user.id,{text:'Synthetic note with files',assets:assets.slice(0,5)},'asset-note');
 f.app.store.updateRecord(f.user.id,record.id,{expected_version:1,append_asset_ids:[assets[5].id]},'append-file');
 const args=['--id',record.id,'--version','1'];
 const run=(...args)=>runCli(args,{client:f.client});
 const listed=await run('attachments','list',...args);
 assert.deepEqual(listed.attachments.map(a=>a.id),assets.slice(0,5).map(a=>a.id));
 assert.equal((await run('attachments','list','--id',record.id,'--version','2')).attachments.length,6);
 const target=mkdtempSync(join(tmpdir(),'tormie-attachment-test-'));
 t.after(()=>rmSync(target,{recursive:true,force:true}));
 const path=join(target,'original.txt'),download=['attachments','download',...args,'--asset-id',assets[4].id,'--output',path];
 assert.equal((await run(...download)).sha256,assets[4].sha256);
 assert.deepEqual(readFileSync(path),original);
 await assert.rejects(run(...download),e=>e.code==='attachment_output_exists');
 await assert.rejects(run('attachments','list',...args,'--agent','tormie'),e=>e.code==='invalid_arguments');
 await assert.rejects(run('attachments','list','--id',f.alien.id,'--version','1'),e=>e.status===404);
 await assert.rejects(run(...download.slice(0,-3),assets[5].id,'--output',join(target,'unrelated')),e=>e.status===404);
 const fetchAsset=f.client.fetch;
 f.client.fetch=(url,options)=>url.endsWith('/assets/'+assets[4].id)
  ? Promise.resolve(new Response('Wrong bytes'))
  : fetchAsset(url,options);
 const invalid=join(target,'invalid');
 await assert.rejects(run(...download.slice(0,-1),invalid),e=>e.code==='attachment_integrity_failed');
 assert.equal(existsSync(invalid),false);

 const scoped=f.app.store.issueSession(f.user.id,{kind:'api',scopes:['space:read']});
 const session=f.app.store.issueSession(f.user.id,{kind:'session'});
 for(const [token,code] of [[scoped.token,'scope_denied'],[session.token,'api_token_required']]){
  const client=new TormieClient({baseUrl:f.baseUrl,token});
  await assert.rejects(runCli(['attachments','list',...args],{client}),error=>error.code===code);
 }
 f.client.fetch=fetchAsset;
 const legacy=f.app.store.createRecord(f.user.id,{text:'Synthetic legacy asset',assets:[assets[0]]},'legacy-asset');
 f.app.store.db.prepare('UPDATE records SET assets=? WHERE id=?').run(JSON.stringify([assets[0].id]),legacy.id);
 const legacyArgs=['--id',legacy.id,'--version','1'];
 const [metadata]=(await run('attachments','list',...legacyArgs)).attachments;
 assert.equal(metadata.filename,assets[0].filename);
 assert.equal(metadata.sha256,assets[0].sha256);
 f.app.store.db.prepare('UPDATE records SET assets=? WHERE id=?').run(JSON.stringify([{id:assets[0].id,sha256:'0'.repeat(64)}]),legacy.id);
 await assert.rejects(run('attachments','list',...legacyArgs),e=>e.code==='attachment_integrity_failed');
 f.app.store.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(f.user.id,record.id,new Date().toISOString());
 await assert.rejects(run('attachments','list',...args),e=>e.code==='source_unavailable');
 await assert.rejects(run(...download.slice(0,-1),invalid),e=>e.code==='source_unavailable');
 assert.equal(existsSync(invalid),false);
});
test('context returns bounded exact evidence, search coverage and explicitly included Memory',async t=>{
 const f=await fixture(t);
 const result=await runCli(['context','get','--query','工作','--include-memory','--byte-budget','12000'],{client:f.client});
 assert.equal(result.kind,'tormie_context');assert.ok(result.context.evidence.length);assert.ok(result.search.coverage);
 assert.ok(result.memory.items.length);assert.equal(result.memory.layer,'curated_memory');
 assert.ok(Buffer.byteLength(JSON.stringify(result))<=12000);assert.equal(result.context.derived,true);
 assert.doesNotMatch(JSON.stringify(result),/DISABLED_MEMORY_SECRET|ALIEN_SECRET/);
 const only=await runCli(['context','get','--query','工作'],{client:f.client});assert.equal(only.memory,undefined);
});
test('Memory exposes eligible interpretations with revision-pinned Unicode continuation',async t=>{
 const f=await fixture(t);
 const list=await runCli(['memory','list'],{client:f.client});assert.equal(list.items.length,1);
 assert.equal(list.items[0].id,f.memory.id);assert.equal(list.layer,'curated_memory');assert.equal(list.items[0].text,undefined);
 const args=list.items[0].read_args;
 const first=await runCli(['memory','read','--input',JSON.stringify({...args,length:7})],{client:f.client});
 assert.equal(first.text,[...f.memory.text].slice(0,7).join(''));assert.equal(first.next_offset,7);assert.ok(first.sources[0].source_hash);
 const rest=await runCli(['memory','read','--input',JSON.stringify({...args,offset:7})],{client:f.client});assert.equal(first.text+rest.text,f.memory.text);
 await assert.rejects(runCli(['memory','read','--id',f.memory.id,'--revision','bad'],{client:f.client}),e=>e.code==='memory_revision_changed');
 f.save([{...f.memory,enabled:false},f.disabled]);
 await assert.rejects(runCli(['memory','read','--input',JSON.stringify(args)],{client:f.client}),e=>e.code==='memory_unavailable');
});
test('Memory cursors reject changed snapshots and deleted sources stop being usable',async t=>{
 const f=await fixture(t);f.save([f.memory,{...f.memory,id:randomUUID(),title:'Second'}]);
 const page=await runCli(['memory','list','--limit','1'],{client:f.client});assert.ok(page.next_cursor);
 f.save([{...f.memory,text:'Changed interpretation'}, {...f.memory,id:randomUUID()}]);
 await assert.rejects(runCli(['memory','list','--limit','1','--cursor',page.next_cursor],{client:f.client}),e=>e.code==='cursor_stale');
 f.app.store.deleteRecord(f.user.id,f.record.id,{expected_version:1},'delete-original');
 const gone=await runCli(['memory','list'],{client:f.client});assert.equal(gone.items.length,0);assert.equal(gone.omitted_unavailable,2);
});
test('knowledge reads pin expected identity and reject missing or revoked scopes',async t=>{
 const f=await fixture(t);
 await assert.rejects(runCli(['search','--query','工作','--expected-email','other@example.invalid'],{client:f.client}),e=>e.code==='workspace_mismatch');
 const narrow=f.app.store.issueSession(f.user.id,{kind:'api',scopes:['messages:read']});
 await assert.rejects(runCli(['search','--query','工作'],{client:new TormieClient({baseUrl:f.baseUrl,token:narrow.token})}),e=>e.status===403);
 f.app.store.db.prepare('DELETE FROM sessions WHERE user_id=?').run(f.user.id);
 await assert.rejects(runCli(['memory','list'],{client:f.client}),e=>e.status===401);
});
test('installer creates working commands without overwriting unrelated files',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'tormie-cli-install-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 await exec(process.execPath,[resolve('scripts/install-cli.mjs'),'--bin-dir',dir]);
 const {stdout}=await exec(join(dir,'tormie'),['help','--json'],{cwd:tmpdir()});assert.equal(JSON.parse(stdout).schema_version,1);
 assert.ok(readlinkSync(join(dir,'tormie-mcp')));
 await exec(process.execPath,[resolve('scripts/install-cli.mjs'),'--bin-dir',dir]);
 rmSync(join(dir,'tormie'));writeFileSync(join(dir,'tormie'),'unrelated command');
 const failure=await exec(process.execPath,[resolve('scripts/install-cli.mjs'),'--bin-dir',dir]).catch(e=>e);assert.notEqual(failure.code,0);
 rmSync(join(dir,'tormie'));
 writeFileSync(join(dir,'.tormie','tormie'),'unrelated backing file');
 const backingFailure=await exec(process.execPath,[resolve('scripts/install-cli.mjs'),'--bin-dir',dir]).catch(e=>e);assert.notEqual(backingFailure.code,0);
 assert.equal(readFileSync(join(dir,'.tormie','tormie'),'utf8'),'unrelated backing file');
});
test('ergonomic flags, stdin batches, context budgets and explicit Agent policies stay strict',async t=>{
 const f=await fixture(t);
 const {Readable}=await import('node:stream');
 const found=await runCli(['search','--input-stdin'],{client:f.client,stdin:Readable.from(['{"query":"工作","mode":"hybrid","limit":1}'])});
 assert.equal(found.semantic_available,true);assert.equal(found.effective_mode,'hybrid');assert.equal(found.semantic_method,'local_concepts');
 const partial=await runCli(['context','build','--refs',JSON.stringify([found.items[0].ref]),'--byte-budget','1000'],{client:f.client});
 assert.ok(Buffer.byteLength(JSON.stringify(partial))<=1000);assert.ok(partial.truncated);
 const available=await runCli(['search','--query','工作','--agent','tormie'],{client:f.client});
 assert.equal(available.items[0].ref.record_id,f.record.id);
 f.app.cardTools.save(f.user.id,'tormie',{expected_generation:0,enabled:false,tools:[],scope:{kind:'selected',refs:[]}},'synthetic-revoke-default-notes');
 await assert.rejects(runCli(['search','--query','工作','--agent','tormie'],{client:f.client}),e=>e.status===403);
 const offline={session(){throw Error('Unexpected network access');}};
 for(const args of [['search','--filters','{}','--tag','Work'],['read','--input',JSON.stringify({requests:[{record_id:f.record.id,version:1}],offset:5})],['search','--input-stdin','--token-stdin']])await assert.rejects(runCli(args,{client:offline}),e=>e.code==='invalid_arguments');
 const {stdout,stderr}=await exec(process.execPath,[entry,'search','--query','工作'],{cwd:tmpdir(),env:{...process.env,TORMIE_API_URL:f.baseUrl,TORMIE_TOKEN:f.token.token,TORMIE_EXPECTED_EMAIL:f.user.email}});
 assert.equal(JSON.parse(stdout).items[0].ref.record_id,f.record.id);assert.equal(stderr,'');
});
test('progressive group help and Memory replay schema agree with actual arguments',async()=>{
 const client={session(){throw Error('Help must stay offline');}};
 const group=await runCli(['help','memory','--json'],{client});assert.equal(group.commands.length,3);
 assert.ok((await runCli(['context','--help'],{client})).help.includes('context build'));
 const read=await runCli(['schema','memory','read'],{client});assert.ok(read.input_schema.properties.agent);
 assert.doesNotMatch((await runCli(['help','memory','read'],{client})).help,/Search convenience/);
 assert.doesNotMatch((await runCli(['help','context','build'],{client})).help,/Follow next_cursor/);
 assert.match((await runCli(['auth','--help'],{client})).help,/auth login/);
});
test('prototype-named flags and unknown nested browse filters fail before authentication',async()=>{
 const client={session(){throw Error('Unexpected network access');}};
 for(const args of [['search','--__proto__','ignored','--query','synthetic'],['notes','browse','--input','{"filters":{"misspelled":"synthetic"}}']])await assert.rejects(runCli(args,{client}),e=>e.code==='invalid_arguments');
});
test('Memory byte limits cannot return a nonadvancing empty continuation',async t=>{
 const f=await fixture(t),quote='\u0001'.repeat(1311);
 const original=f.app.store.createRecord(f.user.id,{text:'\u0001'.repeat(1400)},'control-original');
 const item={...f.memory,title:'aaaaaa',text:'x'.repeat(6000),sources:Array.from({length:4},()=>({record_id:original.id,version:1,quote}))};
 f.save([item]);
 const found=await runCli(['memory','list'],{client:f.client});
 await assert.rejects(runCli(['memory','read','--input',JSON.stringify(found.items[0].read_args)],{client:f.client}),e=>e.code==='output_budget_exceeded');
});
test('context budgets include the actual stdout bytes and source-bearing Spaces need both read grants',async t=>{
 const f=await fixture(t);
 for(let n=0;n<8;n++)f.app.store.createRecord(f.user.id,{text:`Synthetic context evidence ${n}. `.repeat(70)},`budget-${n}`);
 const {stdout}=await exec(process.execPath,[entry,'context','get','--query','Synthetic','--byte-budget','3000'],{cwd:tmpdir(),env:{...process.env,TORMIE_API_URL:f.baseUrl,TORMIE_TOKEN:f.token.token}});
 assert.ok(Buffer.byteLength(stdout)<=3000,`actual stdout is ${Buffer.byteLength(stdout)} bytes`);assert.ok(JSON.parse(stdout).context.evidence.length);
 const narrow=f.app.store.issueSession(f.user.id,{kind:'api',scopes:['space:read']});
 await assert.rejects(runCli(['memory','list'],{client:new TormieClient({baseUrl:f.baseUrl,token:narrow.token})}),e=>e.status===403);
 const schema=await runCli(['schema','memory','list']);assert.ok(schema.conditional_scopes.some(x=>x.scope==='records:read'));
});
test('budget-omitted context candidates retain an executable same-page recovery request',async t=>{
 const f=await fixture(t);
 for(let n=0;n<8;n++)f.app.store.createRecord(f.user.id,{text:`Synthetic context evidence ${n}. `.repeat(70)},`omission-${n}`);
 const result=await runCli(['context','get','--query','Synthetic','--byte-budget','2048'],{client:f.client});
 assert.ok(result.context.coverage.omitted>0);assert.equal(result.search.recovery.command,'search');
 const page=await runCli(['search','--input',JSON.stringify(result.search.recovery.input)],{client:f.client});
 assert.ok(page.items.length>result.context.evidence.length);assert.equal(page.next_cursor,result.search.next_cursor);
});
test('context recovery retains selected Agent policy and cannot widen to the token library',async t=>{
 const f=await fixture(t);
 const hidden=f.app.store.createRecord(f.user.id,{text:'Synthetic 工作 hidden outside the selected policy'},'policy-hidden');
 f.app.cardTools.save(f.user.id,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_search','tormie_context_build'],scope:{kind:'selected',refs:[{record_id:f.record.id,version:1}]}},'selected-grant');
 const result=await runCli(['context','get','--query','工作','--agent','tormie'],{client:f.client});
 assert.equal(result.search.recovery.input.agent,'tormie');
 const replay=await runCli(result.search.recovery.argv,{client:f.client,stdin:(await import('node:stream')).Readable.from([JSON.stringify(result.search.recovery.input)])});
 assert.deepEqual(replay.items.map(x=>x.ref.record_id),[f.record.id]);
 assert.ok(result.search.recovery.argv.includes(f.baseUrl));assert.ok(result.search.recovery.argv.includes(f.user.id));
 const page=await runCli(['search','--input',JSON.stringify(result.search.recovery.input)],{client:f.client});
 assert.deepEqual(page.items.map(x=>x.ref.record_id),[f.record.id]);assert.doesNotMatch(JSON.stringify(page),new RegExp(hidden.id));
});
test('global options before the command preserve knowledge routing',async t=>{
 const f=await fixture(t);
 const result=await runCli(['--base-url',f.baseUrl,'--expected-email',f.user.email,'search','--query','工作'],{client:f.client});
 assert.equal(result.items[0].ref.record_id,f.record.id);
 const schema=await runCli(['--json','help','memory']);assert.equal(schema.commands.length,3);
});
