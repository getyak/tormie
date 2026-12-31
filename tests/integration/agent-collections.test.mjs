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
test('anonymous people never create Library identities or suppress independent experiences',async t=>{
  const observation=(subject,quote)=>({type:'person.observation',primary:{type:'person',name:subject},
    evidence_kind:'observation',fields:{subject,observation:quote},quote,summary:quote});
  const examples=new Map([
    ['我朋友发来消息。\n错过了末班车。',[observation('我朋友','错过了末班车。')]],
    ['我的一个朋友换了工作。',[observation('我的一个朋友','我的一个朋友换了工作。')]],
    ['朋友到了。',[observation('朋友','朋友到了。')]],
    ['My friend arrived.',[observation('My friend','My friend arrived.')]],
    ['他刚到。',[observation('他','他刚到。')]],
    ['友達が来た。',[observation('友達','友達が来た。')]],
    ['小林来电。小陈说晚点出发。',[observation('小林','小陈说晚点出发。')]],
  ]);
  const together='我同事和小林也在。'+plain;
  examples.set(together,[observation('我同事',together),{...film,quote:together,
    participants:[{type:'person',name:'我同事'},{type:'person',name:'小林'}]}]);
  const named='我朋友小林发来消息。她错过了末班车。';
  examples.set(named,[observation('小林',named)]);
  const dad='爸爸学会了游泳。';
  examples.set(dad,[observation('爸爸',dad)]);
  const {app,owner,connect}=await fixture(t,async(url,opts)=>{
    const {text}=JSON.parse(JSON.parse(opts.body).messages[1].content);
    return organizerResponse({entries:examples.get(text)});
  });
  enable(app,owner);
  const user=connect(owner);
  let companion;
  for(const text of examples.keys()){
    const {record}=await capture(user,text);
    await app.library.processNext();
    const {organization}=await user.request('/library/records/'+record.id+'/organization');
    assert.equal(organization.status,'ready',text);
    assert.equal((await user.request('/records/'+record.id)).record.text,text);
    if(text===together){
      assert.equal(organization.entry_count,1);
      assert.deepEqual(organization.entries[0].entities.map(e=>e.name).sort(),[title,'小林'].sort());
      companion=organization.entries[0].entities.find(e=>e.role==='participant').id;
    }else if(text===named||text===dad){
      assert.equal(organization.entry_count,1);
      const [entry]=organization.entries;
      assert.equal(entry.source.quote,text);
      assert.equal(entry.entities[0].name,text===named?'小林':'爸爸');
      if(text===named)assert.equal(entry.entities[0].id,companion);
    }else{
      assert.equal(organization.entry_count,0,text);
      assert.deepEqual(organization.entities,[]);
    }
  }
  assert.equal((await post(user,'browse',{category:'person'})).total,2);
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
  assert.ok(!tools.prepareDshTools().some(t=>t.name==='tormie_collection_put'));
  const row=tools.row;
  tools.checkBudget({messages:[]});
  app.store.db.prepare("UPDATE runs SET status='running',lease='synthetic' WHERE id=?").run(row.id);
  row.lease='synthetic';row.status='running';
  const call={id:'walk-1',type:'function',function:{name:'tormie_collection_put',arguments:JSON.stringify({category:"person",title:"Dad",summary:"Enjoys fishing",fields_json:"{}"})}};
  const invoke=(name,args)=>tools.invokeDshTool(name,args,new AbortController().signal);
  const callByName=call=>invoke('tormie_call_tool',{name:call.function.name,arguments_json:call.function.arguments});
  await assert.rejects(callByName(call),{code:'tool_not_loaded'});
  const found=await invoke('search_tools',{namespace:'collections',query:call.function.name});
  assert.ok(found.tools[0].parameters);
  await callByName(call);
  assert.equal((await post(user,'browse',{})).items[0].actor,'agent');
  const filmCall={...call,id:'film-1',function:{name:'tormie_collection_log_film',arguments:JSON.stringify({title:'North Wind',status:'Watching'})}};
  await invoke('search_tools',{query:filmCall.function.name});
  await callByName(filmCall);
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

test('Contact cards require a People search, a signed-in owner and explicit, versioned review',async t=>{
  const {app,owner,peer,connect}=await fixture(t);
  const user=connect(owner),people=app.library.contacts;
  grantSyntheticProcessing(app,owner);
  await post(user,'settings',{mode:'edit'});
  const m=app.store.createMessage(owner.id,{text:'Create a contact for my friend.'},randomUUID());
  const run=app.runs.insert(owner.id,{kind:'conversation',message_id:m.id,tools_authorized:true,agent_id:'tormie',
    dshClient:{contacts:true},tool_session_hash:sha(user.token)});
  const row=app.runs.owned(owner.id,run.id);
  const tools=new RunTools(app.runs,row,JSON.parse(row.input));
  tools.prepareDshTools();tools.checkBudget({messages:[]});
  app.store.db.prepare("UPDATE runs SET status='running',lease='synthetic' WHERE id=?").run(row.id);
  row.lease='synthetic';row.status='running';
  const invoke=(name,args)=>tools.invokeDshTool(name,args,new AbortController().signal);
  const call=async(name,args)=>{
    await invoke('search_tools',{namespace:'contacts',query:name});
    const result=await invoke('tormie_call_tool',{name,arguments_json:JSON.stringify(args)});
    return result.result??result;
  };
  const propose=args=>call('tormie_contact_propose',args);
  const search=query=>call('tormie_contacts_search',{query});
  const review=(who,action,body,key=randomUUID())=>who.request('/library/contacts/'+action,{method:'POST',body,key});
  assert.ok((await propose({search_id:randomUUID(),changes:{name:'Test Person'}})).error);
  const {search_id}=await search('Test Person');
  assert.ok(search_id);
  assert.equal((await propose({search_id,changes:{name:'我朋友',tags:['runner']}})).needs_name,true);
  const attach=()=>app.store.transaction(()=>app.store.insertAssistantResult(owner.id,{text:'Review',conversation_id:m.conversation_id},
    id=>people.attach(owner.id,id,tools.state.contact_drafts.splice(0))));
  const reply=attach();
  const [draft]=people.cards(owner.id,reply.id);
  assert.equal(draft.profile.name,'');
  assert.equal((await search('')).items.length,0);
  const profile={...draft.profile,name:'Test Person',alias:'Sky',notes:'Friends since school'};
  const body={profile,card_id:draft.id},key=randomUUID();
  await assert.rejects(review(connect(peer),'save',body),{status:404});
  await assert.rejects(review(connect(owner,scopes),'save',body),{status:403});
  await assert.rejects(review(user,'save',{...body,profile:{...profile,name:'我朋友'}}),{status:400});
  const saved=await review(user,'save',body,key);
  assert.deepEqual(await review(user,'save',body,key),saved);
  assert.equal(people.cards(owner.id,reply.id)[0].state,'saved');
  await assert.rejects(review(user,'save',{profile}),{status:409});
  const found=await search('sky');
  assert.equal(found.items[0].profile.name,profile.name);
  assert.equal(found.items[0].profile.memory,profile.notes);
  assert.equal((await search('since school')).items.length,1);
  assert.equal(people.search(peer.id,{query:'school'}).items.length,0);
  const target=found.items[0].target;
  people.decide(owner.id,'save',{profile:{name:'Other Person',alias:'',relationship:'',company:'',email:'',phone:'',notes:'',tags:[]}},randomUUID());
  app.store.createRecord(owner.id,{text:'Test Person and Other Person went hiking.',kind:'text',meta:{source:'web'}},randomUUID());
  const related=await call('tormie_contacts_related',{search_id:found.search_id,target_id:target.id});
  assert.equal(related.related[0].title,'Other Person');
  assert.equal(related.related[0].count,1);
  assert.ok((await propose({search_id,target_id:target.id,changes:{company:'Office'}})).error);
  assert.equal((await propose({search_id:found.search_id,target_id:target.id,changes:{company:'Office',memory:'We volunteer together.'}})).operation,'update');
  await propose({search_id:found.search_id,target_id:target.id,changes:{memory:'We volunteer together.'}});
  const [update]=people.cards(owner.id,attach().id);
  assert.equal(update.profile.company,'Office');
  assert.deepEqual(update.profile.tags,['runner']);
  assert.equal(update.previous.company,'');
  assert.equal(update.previous.notes,profile.notes);
  assert.equal(update.profile.notes,profile.notes+'\nWe volunteer together.');
  await propose({search_id:found.search_id,target_id:target.id,changes:{memory:'Friends since college'},replace_memory:true});
  assert.equal(people.cards(owner.id,attach().id)[0].profile.notes,'Friends since college');
  await assert.rejects(review(user,'save',{target,profile:{...profile,notes:'A'.repeat(8001)}}),{status:400});
  await review(user,'save',{target,profile:{...profile,notes:'Newer edit'}});
  await assert.rejects(review(user,'save',{card_id:update.id,profile:update.profile}),{status:409});
  assert.equal((await review(user,'dismiss',{card_id:update.id})).state,'dismissed');
  assert.equal((await search('Sky')).items[0].profile.memory,'Newer edit');
  await post(user,'settings',{mode:'off'});
  assert.equal(tools.contactDefinitions().length,0);
});

test('New signups get built-in access once, with processing gated on the current disclosure',async t=>{
  const {app,owner,connect}=await fixture(t,async()=>{throw Error('Unexpected model request');});
  const {store,library}=app;
  const {user}=await connect(owner).request('/auth/email/register',{method:'POST',body:{client:'cli',email:'fresh@example.invalid',password:'synthetic-password'}});
  const identity={provider:'apple',subject:'new-test',email:'apple@example.invalid',email_verified:true};
  const apple=store.resolveIdentity(identity);
  for(const {id} of [user,apple]){
    assert.equal(library.collections.settings(id).mode,'edit');
    assert.equal(library.pages.access(id),'edit');
    assert.equal(library.settings(id).agent_read_enabled,true);
    assert.equal(store.privacy.read(id).ai_processing,false);
    assert.equal(store.personalMemory.settings(id).chat,false);
    grantSyntheticProcessing(app,id);
    assert.equal(library.settings(id).enabled,true);
    assert.equal(store.personalMemory.settings(id).chat,true);
    assert.equal(store.proactive.preference(id).cards,true);
    library.collections.settings(id,{mode:'off'});
    library.setSettings(id,{enabled:false});
    grantSyntheticProcessing(app,id);
    assert.equal(library.settings(id).enabled,false);
  }
  assert.equal(library.collections.settings(store.resolveIdentity(identity).id).mode,'off');
  assert.equal(library.collections.settings(owner.id).mode,'off');
});
