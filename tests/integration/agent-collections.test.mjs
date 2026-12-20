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
import {organizerResponse} from '../fixtures/library-agent.mjs';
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
  template:'<b>{{fields.place}}</b>'};
const capture=(client,text,key=randomUUID())=>client.request('/library/captures',{method:'POST',body:{text},key});
const enable=(app,owner)=>{
  grantSyntheticProcessing(app,owner);
  app.library.setSettings(owner.id,{enabled:true,disclosure_version:app.library.privacy.disclosure().version});
};
const title='复仇者联盟', plain='今天去看了复仇者联盟';
const film={type:'film.watch',date:'今天',day_offset:0,primary:{type:'film',name:title},evidence_kind:'direct_experience',quote:plain,summary:plain,fields:{title}};
test('disabled organization and legacy matching settings cannot create entries or call a provider',async t=>{
  let calls=0;
  const {app,owner,connect}=await fixture(t,async()=>{calls++;return organizerResponse({});});
  const user=connect(owner);
  const old={...photos,id:randomUUID(),revision:1,builtin:false,rule:{keywords:['#photo'],image:false,enabled:true}};
  app.store.db.prepare('INSERT INTO collection_types VALUES(?,?,?,?)').run(owner.id,old.id,'photos',JSON.stringify(old));
  const schema=await post(user,'schema',{category:old.id});
  assert.equal(schema.organize,false);
  assert.equal(schema.rule,undefined);
  const text='爸爸喜欢钓鱼。看了《夜王》。读了《围城》。#photo';
  await capture(user,text);
  await user.request('/records',{method:'POST',body:{text},key:randomUUID()});
  assert.equal(await app.library.processNext(),false);
  assert.equal((await post(user,'browse',{})).total,0);
  assert.equal(calls,0);
  enable(app,owner);
  await capture(user,text);
  await app.library.processNext();
  assert.equal(calls,1);
  assert.equal((await post(user,'browse',{})).total,0);
});
test('Agent tools organize unquoted films, plans and custom categories with live sources',async t=>{
  let category,requests=[];
  const plan='我准备去看复仇者联盟',walk='Took a walk by the river';
  const {app,owner,peer,connect}=await fixture(t,async(url,options)=>{
    const request=JSON.parse(options.body);
    requests.push(request);
    const {text}=JSON.parse(request.messages.at(-1).content);
    if(text===plain)return organizerResponse({entries:[film,film]});
    const entry=text===plan?{category:'film',title,fields_json:'{"status":"Want to watch"}'}
      :{category,title:'walk',fields_json:'{"place":"river"}'};
    return organizerResponse({collections:[{...entry,summary:text,quote:text},{...entry,summary:text,quote:text}]});
  });
  const user=connect(owner),other=connect(peer);
  enable(app,owner);
  const def={...photos,organize:true,instructions:'Record locations of walks.'};
  category=(await post(user,'define',def,'once')).id;
  assert.equal((await post(user,'define',def,'once')).id,category);
  await assert.rejects(post(other,'schema',{category}),{status:404});
  const read=()=>post(user,'read',{category:'film',title});
  await capture(user,plan);
  await app.library.processNext();
  assert.equal((await read()).items[0].fields.status,'Want to watch');
  const {record}=await capture(user,plain,'plain');
  await capture(user,plain,'plain');
  assert.equal(requests.length,1);
  await app.library.processNext();
  assert.equal(requests.length,2);
  assert.deepEqual(requests[1].tools.map(x=>x.function.name),['tormie_library_record','tormie_collection_put']);
  assert.equal(requests[1].response_format,undefined);
  const input=JSON.parse(requests[1].messages.at(-1).content);
  assert.equal(input.categories.find(c=>c.id===category).instructions,def.instructions);
  const page=await read();
  assert.deepEqual(page.items.map(i=>i.fields.status),['Watched','Want to watch']);
  assert.equal(page.items[0].source.record_id,record.id);
  assert.equal((await post(other,'browse',{})).total,0);
  app.store.updateRecord(owner.id,record.id,{text:walk,expected_version:1},randomUUID());
  assert.equal(await app.library.processNext(),false);
  assert.equal(requests.length,2);
  assert.equal((await read()).total,1);
  assert.equal((await post(user,'browse',{category})).total,0);
  const {record:created}=await capture(user,walk);
  await app.library.processNext();
  const custom=await post(user,'browse',{category});
  assert.equal(custom.total,1);
  assert.equal(custom.items[0].fields.place,'river');
  assert.deepEqual(custom.items[0].source,{record_id:created.id,version:1,quote:walk});
  assert.equal(app.library.organization(owner.id,created.id).organization.entry_count,1);
  await assert.rejects(post(user,'put',{category,title:'X',summary:'Y',fields_json:'{"invalid":1}'}),{status:400});
  await assert.rejects(post(other,'put',{category:'book',title:'X',summary:'Y',fields_json:'{}',source:{record_id:record.id,version:2}}),{status:404});
  await assert.rejects(post(user,'define',{...photos,category,expected_revision:3}),{status:409});
  app.store.deleteRecord(owner.id,created.id,{expected_version:1},randomUUID());
  assert.equal(await app.library.processNext(),false);
  assert.equal((await post(user,'browse',{category})).total,0);
});
test('tool feedback repairs an invalid quote without committing a partial or duplicate batch',async t=>{
  let calls=0;
  const {app,owner,connect}=await fixture(t,async(url,opts)=>{
    const {messages}=JSON.parse(opts.body);
    if(++calls===1)return organizerResponse({entries:[{...film,quote:'not in the source'}]});
    assert.equal(messages.at(-1).role,'tool');
    assert.match(messages.at(-1).content,/Nothing saved/);
    return organizerResponse({entries:[film]});
  });
  enable(app,owner);
  const user=connect(owner);
  await capture(user,plain);
  await app.library.processNext();
  assert.equal(calls,2);
  assert.equal((await post(user,'read',{category:'film',title})).total,1);
});
test('a category disabled while the provider runs blocks the whole batch',async t=>{
  let user,category;
  const {app,owner,connect}=await fixture(t,async()=>{
    await post(user,'define',{...photos,category,expected_revision:1,organize:false});
    return organizerResponse({entries:[film],collections:[{category,title,quote:plain,summary:plain,fields_json:'{}'}]});
  });
  enable(app,owner);
  user=connect(owner);
  category=(await post(user,'define',{...photos,organize:true})).id;
  await capture(user,plain);
  await app.library.processNext();
  assert.equal((await post(user,'browse',{})).total,0);
});
test('background calls cannot override a source or write a manual category',async t=>{
  let category,forged=false;
  const {app,owner,connect}=await fixture(t,async()=>organizerResponse({entries:[film],collections:[
    {category,title,summary:plain,quote:plain,fields_json:'{}',...(forged?{id:randomUUID()}:{} )}]}));
  enable(app,owner);
  const user=connect(owner);
  category=(await post(user,'define',photos)).id;
  await capture(user,plain);
  await app.library.processNext();
  assert.equal((await post(user,'browse',{})).total,0);
  forged=true;
  await post(user,'define',{...photos,category,expected_revision:1,organize:true});
  await capture(user,plain);
  await app.library.processNext();
  assert.equal((await post(user,'browse',{})).total,0);
});

test('MCP collection tools use live scopes, explicit edit access and optimistic versions',async t=>{
  const {owner,peer,connect}=await fixture(t);
  const user=connect(owner),api=connect(owner,scopes);
  const server=await createTormieMcp({client:api,requestedScopes:scopes});
  const client=new Client({name:'synthetic-collections',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  await server.connect(b);await client.connect(a);
  t.after(async()=>{await client.close();await server.close();});
  assert.equal((await client.listTools()).tools.filter(x=>x.name.startsWith('tormie_collection_')).length,8);
  const call=async(action,args={})=>{
    const result=await client.callTool({name:'tormie_collection_'+action,arguments:args});
    assert.ok(!result.isError,JSON.stringify(result.content));
    return result.structuredContent.data;
  };
  await assert.rejects(post(api,'define',photos),{status:403});
  await post(user,'settings',{mode:'edit'});
  await assert.rejects(post(api,'define',{...photos,organize:true}),{status:403});
  const log={title:'North Wind',status:'Watched',stars:5,impression:'Quiet ending.',artwork:'Summit',idempotency_key:'film-1'};
  const saved=await call('log_film',log);
  assert.deepEqual(await call('log_film',log),saved);
  assert.equal((await call('films',{status:'Watched'})).items[0].film.stars,5);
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
  const filmCall={...call,id:'film-1',function:{name:'tormie_collection_log_film',arguments:JSON.stringify({title:'North Wind',status:'Watching'})}};
  assert.ok(tools.prepareDshTools().some(t=>t.name===filmCall.function.name));
  await tools.acceptCall([filmCall],'',new AbortController().signal);
  assert.equal((await post(user,'films',{})).items[0].actor,'agent');
  await post(user,'settings',{mode:'read'});
  await assert.rejects(tools.acceptCall([{...filmCall,id:'film-2'}],'',new AbortController().signal),{status:403});
  assert.equal(tools.collectionDefinitions().length,4);
  await assert.rejects(tools.acceptCall([{...call,id:'walk-2'}],'',new AbortController().signal),{status:403});
});
test('Image attachments require an explicit collection write',async t=>{
  const {app,owner,connect}=await fixture(t);
  const client=connect(owner);
  const category=(await post(client,'define',photos)).id;
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  const response=await fetch(client.origin+'/api/v1/assets',{method:'POST',body:png,
    headers:{Authorization:'Bearer '+client.token,'Content-Type':'image/png','X-Filename':'Synthetic.png','X-Tormie-User-ID':owner.id}});
  assert.equal(response.status,201);
  const {asset}=await response.json();
  const save=body=>client.request('/records',{method:'POST',body,key:randomUUID()});
  await save({text:'Only words'});
  const {record}=await save({text:'Evening\nLocation: Riverside',kind:'image',assets:[asset.id]});
  assert.equal((await post(client,'browse',{category})).total,0);
  await post(client,'put',{category,title:'Evening',summary:'Evening',fields_json:'{"place":"Riverside"}',source:{record_id:record.id,version:1}});
  const page=await post(client,'browse',{category});
  assert.equal(page.total,1);
  assert.equal(page.items[0].image_id,asset.id);
  assert.equal(page.items[0].fields.place,'Riverside');
  const current=app.store.getCurrentRecord(owner.id,page.items[0].source.record_id);
  assert.equal(current.version,1);
  const source={record_id:record.id,version:1};
  await post(client,'log_film',{title:'Evening',status:'Want to watch',source:{...source,quote:'Evening'},
    template:'<strong>{{title}}</strong>'});
  const plan=(await post(client,'films',{})).items[0];
  assert.equal(plan.summary,'Evening');
  assert.equal(plan.template,'<strong>{{title}}</strong>');
  await post(client,'log_film',{title:'Evening',status:'Watched'});
  const shelf=()=>post(client,'films',{});
  assert.deepEqual((await shelf()).items[0].film.cover,{...source,image_id:asset.id});
  app.store.deleteRecord(owner.id,record.id,{expected_version:1},randomUUID());
  assert.equal((await shelf()).items[0].film.cover,undefined);
});

test('Film shelf groups visible entries before sorting, filtering and pagination',async t=>{
  const {owner,peer,connect}=await fixture(t);
  const user=connect(owner),api=connect(owner,scopes);
  const plan={title:'Zebra',status:'Want to watch',artwork:'Forest'};
  await assert.rejects(post(api,'log_film',plan),{status:403});
  await post(user,'log_film',plan);
  await post(user,'log_film',{title:'A Train',status:'Watching'});
  await post(user,'log_film',{title:'Zebra',status:'Watched',stars:5});
  await post(user,'log_film',{title:'Night',status:'Watched',stars:3});
  await assert.rejects(post(user,'log_film',{...plan,stars:6}),{status:400});
  const first=await post(user,'films',{sort:'rating',status:'Watched',limit:1});
  assert.deepEqual(first.film_counts,{all:3,'Want to watch':0,Watching:1,Watched:2});
  assert.equal(first.total,2);
  assert.equal(first.next_offset,1);
  assert.equal(first.items[0].count,2);
  assert.equal(first.items[0].film.cover.artwork,'Forest');
  assert.equal((await post(user,'films',{sort:'rating',status:'Watched',offset:1})).items[0].title,'Night');
  assert.equal((await post(user,'films',{sort:'title'})).items[0].title,'A Train');
  assert.equal((await post(user,'films',{query:'zebra'})).film_counts.all,1);
  assert.equal((await post(connect(peer),'films',{})).total,0);
});
