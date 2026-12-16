import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {RunTools} from '../../server/run-tools.mjs';
import {sha} from '../../server/store.mjs';
import {TormieClient} from '../../packages/cli/client.mjs';
import {createTormieMcp} from '../../packages/mcp/index.mjs';
import {grantSyntheticProcessing} from '../helpers/privacy.mjs';

const scopes=['records:read','library:read','library:write'];
const example={format:'html',content:'<h1>One synthetic walk</h1>',title:'Walks'};
async function fixture(t,fetchImpl){
  const dir=mkdtempSync(join(tmpdir(),'tormie-collections-'));
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:dir,TORMIE_AI_PROVIDER:fetchImpl?'deepseek':'none',
    ...(fetchImpl?{DEEPSEEK_API_KEY:'synthetic-key',DEEPSEEK_BASE_URL:'https://model.example.invalid'}:{}),
    TORMIE_PAGE_SCRIPT_HASHES:sha(example.content)}),fetchImpl,startBackgroundWork:false});
  const listener=createServer(app.handle);
  await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>listener.close(resolve));
    await app.close();rmSync(dir,{recursive:true,force:true});
  });
  const baseUrl='http://127.0.0.1:'+listener.address().port;
  const owner=app.store.createUser('owner@example.invalid','synthetic-password');
  const peer=app.store.createUser('peer@example.invalid','synthetic-password');
  const connect=(account,grant)=>new TormieClient({baseUrl,expectedUserId:account.id,token:app.store.issueSession(account.id,grant?{kind:'api',scopes:grant}:{}).token});
  return {app,owner,peer,connect};
}
const post=(client,name,body,key=randomUUID())=>client.request('/library/collections/'+name,{method:'POST',body,key});
const photos={name:'Photos',layout:'gallery',fields:[{key:'place',label:'Location',type:'text'}],
  rule:{keywords:['#photo'],image:false},template:'<b>{{fields.place}}</b>'};
test('Notes, Library capture, rules and current versions converge without calling a model',async t=>{
  const {app,owner,peer,connect}=await fixture(t);
  const user=connect(owner),other=connect(peer);
  const note=text=>user.request('/records',{method:'POST',body:{text},key:randomUUID()});
  const source=await note('今天我和我爸爸一起去河边钓鱼。爸爸很喜欢钓鱼。');
  const dad={category:'person',title:'爸爸'};
  const first=(await post(user,'read',dad)).items[0];
  assert.equal(first.source.record_id,source.record.id);
  assert.equal(first.fields.observation,'爸爸很喜欢钓鱼');
  assert.match(first.fields.event,/河边/);
  await note('爸爸喜欢爬山。');
  assert.equal((await post(user,'read',dad)).total,2);
  assert.equal((await post(other,'read',dad)).total,0);
  await user.request('/library/captures',{method:'POST',body:{text:'我准备去看《复仇者联盟》。'},key:randomUUID()});
  const film={category:'film',title:'复仇者联盟'};
  assert.equal((await post(user,'read',film)).items[0].fields.status,'Want to watch');
  await note('我看完了《复仇者联盟》。');
  assert.deepEqual((await post(user,'read',film)).items.map(i=>i.fields.status),['Watched','Want to watch']);
  await note('如果我去看《猜测》，会喜欢吗？');
  assert.equal((await post(user,'browse',{category:'film'})).total,1);
  const id=source.record.id;
  app.store.updateRecord(owner.id,id,{text:'我读了《围城》。',expected_version:1},randomUUID());
  assert.equal((await post(user,'read',dad)).total,1);
  assert.equal((await post(user,'browse',{category:'book'})).items[0].fields.status,'Read');
  app.store.deleteRecord(owner.id,id,{expected_version:2},randomUUID());
  assert.equal((await post(user,'browse',{category:'book'})).total,0);
  const category=(await post(user,'define',photos,'once')).id;
  assert.equal((await post(user,'define',photos,'once')).id,category);
  await assert.rejects(post(other,'schema',{category}),{status:404});
  await note('A walk #photo\nLocation: By the river');
  assert.equal((await post(user,'browse',{category})).items[0].fields.place,'By the river');
  await post(user,'settings',{automatic:false});
  await note('No rule #photo');
  assert.equal((await post(user,'browse',{category})).total,1);
  await assert.rejects(post(user,'put',{category,title:'X',summary:'Y',fields_json:'{"invalid":1}'}),{status:400});
  await assert.rejects(post(other,'put',{category:'book',title:'X',summary:'Y',fields_json:'{}',source:{record_id:first.source.record_id,version:1}}),{status:404});
  await assert.rejects(post(user,'define',{...photos,category,expected_revision:3}),{status:409});
});

test('MCP collection tools use live scopes, explicit edit access and optimistic versions',async t=>{
  const {owner,peer,connect}=await fixture(t);
  const user=connect(owner),api=connect(owner,scopes);
  const server=await createTormieMcp({client:api,requestedScopes:scopes});
  const client=new Client({name:'synthetic-collections',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  await server.connect(b);await client.connect(a);
  t.after(async()=>{await client.close();await server.close();});
  assert.equal((await client.listTools()).tools.filter(x=>x.name.startsWith('tormie_collection_')).length,6);
  const call=async(action,args={})=>{
    const result=await client.callTool({name:'tormie_collection_'+action,arguments:args});
    assert.ok(!result.isError,JSON.stringify(result.content));
    return result.structuredContent.data;
  };
  await assert.rejects(post(api,'define',photos),{status:403});
  await post(user,'settings',{mode:'edit'});
  const {id:category}=await call('define',{...photos,idempotency_key:'a'});
  assert.equal((await call('schema',{category})).layout,'gallery');
  const args={category,title:'Sunset',summary:'Evening',fields_json:'{"place":"River"}'};
  const {id}=await call('put',{...args,idempotency_key:'b'});
  assert.equal((await call('browse',{category})).items[0].id,id);
  await call('put',{...args,id,expected_revision:1,summary:'Late',idempotency_key:'c'});
  assert.equal((await call('read',{category,title:'Sunset'})).items[0].summary,'Late');
  await assert.rejects(post(user,'put',{...args,id,expected_revision:1}),{status:409});
  await assert.rejects(post(connect(peer),'remove',{id,expected_revision:2}),{status:404});
  await call('remove',{id,expected_revision:2,idempotency_key:'d'});
  assert.equal((await post(user,'browse',{category})).total,0);
});
test('Tormie Agent collection actions require live and frozen access, including the DSH path',async t=>{
  const {app,owner,connect}=await fixture(t);
  const user=connect(owner);
  grantSyntheticProcessing(app,owner);
  const runtime=()=>{
    const m=app.store.createMessage(owner.id,{text:'Save a synthetic walk page.'},randomUUID());
    const run=app.runs.insert(owner.id,{kind:'conversation',message_id:m.id,tools_authorized:true,agent_id:'tormie',tool_session_hash:sha(user.token)});
    const row=app.runs.owned(owner.id,run.id);
    return new RunTools(app.runs,row,JSON.parse(row.input));
  };
  const before=runtime();
  await post(user,'settings',{mode:'edit'});
  assert.equal(before.collectionDefinitions().length,0);
  const tools=runtime();
  assert.ok(tools.prepareDshTools().some(t=>t.name==='tormie_collection_put'));
  const row=tools.row;
  tools.checkBudget({messages:[]});
  app.store.db.prepare("UPDATE runs SET status='running',lease='synthetic' WHERE id=?").run(row.id);
  row.lease='synthetic';row.status='running';
  const call={id:'walk-1',type:'function',function:{name:'tormie_collection_put',arguments:JSON.stringify({category:"person",title:"Dad",summary:"Enjoys fishing",fields_json:"{}"})}};
  await tools.acceptCall([call],'',new AbortController().signal);
  assert.equal((await post(user,'browse',{})).items[0].actor,'agent');
  await post(user,'settings',{mode:'read'});
  assert.equal(tools.collectionDefinitions().length,3);
  await assert.rejects(tools.acceptCall([{...call,id:'walk-2'}],'',new AbortController().signal),{status:403});
});
test('Image rules require an owned image and restore only current versions',async t=>{
  const {app,owner,connect}=await fixture(t);
  const client=connect(owner);
  const category=(await post(client,'define',{...photos,rule:{image:true,keywords:[]}})).id;
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  const response=await fetch(client.origin+'/api/v1/assets',{method:'POST',body:png,
    headers:{Authorization:'Bearer '+client.token,'Content-Type':'image/png','X-Filename':'Synthetic.png','X-Tormie-User-ID':owner.id}});
  assert.equal(response.status,201);
  const {asset}=await response.json();
  const save=body=>client.request('/records',{method:'POST',body,key:randomUUID()});
  await save({text:'Only words'});
  await save({text:'Evening\nLocation: Riverside',kind:'image',assets:[asset.id]});
  const page=await post(client,'browse',{category});
  assert.equal(page.total,1);
  assert.equal(page.items[0].image_id,asset.id);
  assert.equal(page.items[0].fields.place,'Riverside');
  const current=app.store.getCurrentRecord(owner.id,page.items[0].source.record_id);
  assert.equal(current.version,1);
});
