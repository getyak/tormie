'use strict';
const{test}=require('node:test');const assert=require('node:assert/strict');const{createServer}=require('node:http');const{readFile,mkdtemp,rm}=require('node:fs/promises');const{join}=require('node:path');const{tmpdir}=require('node:os');const{randomUUID}=require('node:crypto');const{chromium,webkit}=require('playwright');
const repo=join(__dirname,'../..');const engine=()=>process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium;
async function fixture(t){
 const server=createServer(async(req,res)=>{if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><html lang="en"><title>Synthetic tools</title><link rel="stylesheet" href="/account-conversation.css"><main id="chat" style="height:900px"></main></html>');try{const path=req.url.startsWith('/vendor/')?join(repo,'node_modules',req.url.slice(8)):join(repo,'apps/web',req.url.slice(1));const bytes=await readFile(path);res.writeHead(200,{'Content-Type':req.url.endsWith('.css')?'text/css':'text/javascript'}).end(bytes);}catch{res.writeHead(404).end();}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const profile=await mkdtemp(join(tmpdir(),'tormie-tools-'));const context=await engine().launchPersistentContext(profile,{headless:true});const page=await context.newPage();page.setDefaultTimeout(6000);t.after(async()=>{await context.close();await new Promise(resolve=>server.close(resolve));await rm(profile,{recursive:true,force:true});});await page.goto('http://127.0.0.1:'+server.address().port);
 const setup=async()=>page.evaluate(async()=>{const{WorkspaceDrafts}=await import('/workspace-drafts.mjs');const{createAccountConversation}=await import('/account-conversation.mjs');window.identity={origin:location.origin,userId:'10000000-0000-4000-8000-000000000001',generation:1};window.calls=[];window.originals=[];window.decisions=[];window.run={id:'30000000-0000-4000-8000-000000000001',conversation_id:'20000000-0000-4000-8000-000000000001',status:'awaiting_approval',partial_text:'Synthetic waiting reply',tool_requests:[{id:'40000000-0000-4000-8000-000000000001',service:'Synthetic connected service',tool:'write_exact',arguments:{text:'Exact synthetic tool words\nNext line',nested:{amount:7}},status:'awaiting_approval'}]};window.drafts=new WorkspaceDrafts({getIdentity:()=>identity});window.request=async(path,options={})=>{calls.push({path,body:options.body,key:options.idempotencyKey,owner:options.expectedUserID,origin:options.expectedOrigin,generation:options.expectedGeneration});if(path.endsWith('/decision')){decisions.push(calls.at(-1));if(window.decisionGate)await decisionGate;if(window.loseDecision){loseDecision=false;throw new Error('Synthetic uncertain decision');}run={...run,status:'complete',tool_requests:run.tool_requests.map(item=>({...item,status:options.body.approved?'complete':'denied',...(options.body.approved?{result:{derived:true,evidence:[{ref:{record_id:'50000000-0000-4000-8000-000000000001',version:2},preview:'Exact source preview'}],text:'Synthetic exact result'}}:{})}))};return{run};}if(path.includes('/conversation'))return{conversation:{id:run.conversation_id}};if(path.startsWith('/messages?'))return{messages:[],conversation_id:run.conversation_id,runs:window.hideTools?[]:[run]};if(path.startsWith('/runs/'))return{run};throw new Error('Unexpected synthetic request '+path);};window.makeChat=()=>window.chat=createAccountConversation({root:document.querySelector('#chat'),getIdentity:()=>identity,request,drafts,capabilities:{ai:true,chat_tools:true},onOriginal:source=>originals.push(source)});});await setup();return{page,setup};
}

test('shared Conversation displays exact tool arguments and permits deliberate Allow once with owner pinning',async t=>{const{page}=await fixture(t);await page.evaluate(()=>makeChat().open());const card=page.locator('[data-chat-tool]').first();await card.waitFor();assert.equal(await page.getByRole('button',{name:'Allow once',exact:true}).count(),1);assert.match(await card.innerText(),/Exact synthetic tool words/);assert.equal(await page.evaluate(()=>decisions.length),0);await card.getByRole('button',{name:'Allow once',exact:true}).click();await page.getByText('External result',{exact:true}).waitFor();const decision=await page.evaluate(()=>decisions[0]);assert.deepEqual(decision.body,{approved:true});assert.equal(decision.owner,'10000000-0000-4000-8000-000000000001');assert.equal(decision.generation,1);assert.ok(decision.key);assert.equal(await page.locator('.message.user').count(),0);});

test('shared arbitrary Agent can Decline without running a tool or fabricating a message',async t=>{const{page}=await fixture(t);await page.evaluate(()=>makeChat().open({agentID:'synthetic-research-agent'}));await page.getByRole('button',{name:'Decline',exact:true}).click();await page.getByText('Declined · no tool was run',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>decisions.map(item=>item.body)),[{approved:false}]);assert.equal(await page.evaluate(()=>calls.filter(item=>item.path==='/messages').length),0);});

test('uncertain tool decision survives reload with same exact-action key and no automatic decision',async t=>{const{page,setup}=await fixture(t);await page.evaluate(async()=>{loseDecision=true;await makeChat().open();});await page.getByRole('button',{name:'Allow once',exact:true}).click();await page.getByText(/Synthetic uncertain decision/).waitFor();const key=await page.evaluate(()=>decisions[0].key);await page.reload();await setup();await page.evaluate(()=>makeChat().open());assert.equal(await page.evaluate(()=>decisions.length),0);await page.getByRole('button',{name:'Allow once',exact:true}).click();await page.getByText('External result',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>decisions[0].key),key);});

test('tool approval result cannot reveal prior owner arguments after A to B switch',async t=>{const{page}=await fixture(t);await page.evaluate(()=>makeChat().open());await page.evaluate(()=>{decisionGate=new Promise(resolve=>window.releaseDecision=resolve);});await page.getByRole('button',{name:'Allow once',exact:true}).click();await page.waitForFunction(()=>decisions.length===1);await page.evaluate(async()=>{identity={...identity,userId:'10000000-0000-4000-8000-000000000002',generation:2};hideTools=true;await chat.refresh();releaseDecision();});await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,150)));assert.equal(await page.locator('[data-chat-tool]').count(),0);assert.equal((await page.locator('#chat').innerText()).includes('Exact synthetic tool words'),false);assert.equal(await page.evaluate(()=>decisions.length),1);});

test('tool result inspection opens the exact cited source without a message, provider call or inferred authority',async t=>{const{page}=await fixture(t);await page.evaluate(async()=>{run={...run,status:'complete',tool_requests:run.tool_requests.map(item=>({...item,status:'complete',result:{derived:true,evidence:[{ref:{record_id:'50000000-0000-4000-8000-000000000001',version:2},preview:'Exact synthetic original version2'}]}}))};await makeChat().open();});await page.getByRole('button',{name:'Inspect source · version 2',exact:true}).click();const result=await page.evaluate(()=>({originals,posts:calls.filter(item=>item.body).length}));assert.equal(result.originals[0].record_id,'50000000-0000-4000-8000-000000000001');assert.equal(result.originals[0].version,2);assert.equal(result.posts,0);});

test('real local service and MCP resume the shared Conversation only after explicit consent',async t=>{const{chatToolsFixture}=await import('../../apps/ios/Tests/chat-tools-fixture.mjs');const f=await chatToolsFixture();const browser=await engine().launch({headless:true});t.after(async()=>{await browser.close();await f.close();});const context=await browser.newContext({serviceWorkers:'block'});const signed=await context.request.post(f.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-common-tools@example.invalid',password:'synthetic-password',client:'web'}});assert.equal(signed.status(),201);const user=(await signed.json()).user;(await import('../helpers/privacy.mjs')).grantSyntheticProcessing(f.app,user);const connected=await context.request.post(f.origin+'/api/v1/agents/tormie/connections',{data:{name:'Synthetic counter',url:f.remoteURL,auth:{type:'none'}},headers:{'Idempotency-Key':randomUUID(),'X-Tormie-User-ID':user.id}});assert.equal(connected.status(),201);const page=await context.newPage();page.setDefaultTimeout(10000);await page.route('**/common-tools-fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="en"><link rel="stylesheet" href="/account-conversation.css"><main id="chat" style="height:900px"></main></html>'}));await page.goto(f.origin+'/common-tools-fixture');await page.evaluate(async userID=>{const{TormieAPI}=await import('/api.mjs');const{WorkspaceDrafts}=await import('/workspace-drafts.mjs');const{createAccountConversation}=await import('/account-conversation.mjs');const api=new TormieAPI();api.bindUser(userID);const identity={origin:location.origin,userId:userID,generation:1};const chat=createAccountConversation({root:document.querySelector('#chat'),request:(path,options)=>api.request(path,options),getIdentity:()=>identity,drafts:new WorkspaceDrafts({getIdentity:()=>identity}),capabilities:{ai:true,chat_tools:true}});await chat.open();},user.id);await page.getByRole('textbox',{name:'Message',exact:true}).fill('Add seven to the synthetic counter.');await page.getByRole('button',{name:'Send',exact:true}).click();await page.getByRole('button',{name:'Allow once',exact:true}).waitFor();assert.equal(f.calls,0);await page.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic unsent draft kept during approval.');await page.getByRole('button',{name:'Allow once',exact:true}).click();await page.getByText('The connected synthetic counter is now 7.',{exact:true}).waitFor();assert.equal(f.calls,1);assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic unsent draft kept during approval.');await page.getByRole('textbox',{name:'Message',exact:true}).fill('A second synthetic request.');await page.getByRole('button',{name:'Send',exact:true}).click();await page.getByRole('button',{name:'Decline',exact:true}).click();await page.getByText('The synthetic request was declined; no tool was run.',{exact:true}).waitFor();assert.equal(f.calls,1);assert.equal(f.app.store.listRecords(user.id).records.length,0);});

test('a double activation submits one decision and stale pending refresh cannot resurrect approval controls',async t=>{const{page}=await fixture(t);await page.evaluate(async()=>{window.originalRun=structuredClone(run);decisionGate=new Promise(resolve=>window.releaseDecision=resolve);await makeChat().open();});await page.getByRole('button',{name:'Allow once',exact:true}).evaluate(button=>{button.click();button.click();});await page.waitForFunction(()=>decisions.length===1);await page.evaluate(()=>releaseDecision());await page.getByText('External result',{exact:true}).waitFor();await page.evaluate(async()=>{run=originalRun;await chat.refresh();});assert.equal(await page.getByRole('button',{name:'Allow once',exact:true}).count(),0);assert.equal(await page.evaluate(()=>decisions.length),1);});

test('changed arguments cannot reuse an uncertain prior approval identity',async t=>{const{page}=await fixture(t);await page.evaluate(async()=>{loseDecision=true;await makeChat().open();});await page.getByRole('button',{name:'Allow once',exact:true}).click();await page.getByText(/Synthetic uncertain decision/).waitFor();await page.evaluate(async()=>{run.tool_requests[0].arguments.text='Changed synthetic arguments';await chat.refresh();});await page.getByRole('button',{name:'Allow once',exact:true}).click();await page.getByText(/These tool arguments changed after an earlier decision/).waitFor();assert.equal(await page.evaluate(()=>decisions.length),1);});

test('an account switch during durable decision admission prevents any decision request',async t=>{const{page}=await fixture(t);await page.evaluate(async()=>{await makeChat().open();const pin=drafts.forIdentity.bind(drafts);window.saveGate=new Promise(resolve=>window.releaseSave=resolve);drafts.forIdentity=owner=>{const storage=pin(owner);return{read:key=>storage.read(key),remove:key=>storage.remove(key),save:async(key,value)=>{if(Object.keys(value?.toolDecisions||{}).length){window.savingDecision=true;await saveGate;}return storage.save(key,value);}};};});await page.getByRole('button',{name:'Allow once',exact:true}).click();await page.waitForFunction(()=>window.savingDecision);await page.evaluate(async()=>{identity={...identity,userId:'10000000-0000-4000-8000-000000000002',generation:2};hideTools=true;await chat.refresh();releaseSave();});await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));assert.equal(await page.evaluate(()=>decisions.length),0);assert.equal(await page.evaluate(()=>drafts.read('account-conversation:tormie')),null);});

test('a user can decline after an uncertain Allow without being forced to retry approval',async t=>{const{page}=await fixture(t);await page.evaluate(async()=>{loseDecision=true;await makeChat().open();});await page.getByRole('button',{name:'Allow once',exact:true}).click();await page.getByText(/Synthetic uncertain decision/).waitFor();await page.getByRole('button',{name:'Decline',exact:true}).click();await page.getByText('Declined · no tool was run',{exact:true}).waitFor();const attempts=await page.evaluate(()=>decisions);assert.deepEqual(attempts.map(item=>item.body),[{approved:true},{approved:false}]);assert.notEqual(attempts[0].key,attempts[1].key);});

test('the side pane keeps completed note reads inspectable without opening raw results or hiding approvals', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    const { createChatTools } = await import('/workspace-chat-tools.mjs');
    const controller = createChatTools({ root: document.querySelector('#chat'), isCurrent: () => true,
      request: async () => { throw new Error('This review should remain unsent'); }, compactNoteReads: true });
    const note = (id, tool, text) => ({ id, connection_id: 'tormie_cards', service: 'Tormie cards', tool,
      status: 'complete', arguments: {}, result: { text } });
    window.renderSyntheticTools = rewritten => controller.update({ id: 'synthetic-run', tool_requests: [
      note('search', 'tormie_notes_search', rewritten ? 'Refreshed synthetic raw result' : 'Synthetic raw search result'),
      note('read', 'tormie_notes_read', 'Synthetic raw source result'),
      { id: 'failed-read', connection_id: 'tormie_cards', service: 'Tormie cards', tool: 'tormie_notes_read',
        status: 'failed', arguments: {}, error: 'Synthetic note read failed' },
      { id: 'approval', connection_id: 'synthetic-external', service: 'Synthetic external tool', tool: 'write_exact',
        status: 'awaiting_approval', arguments: { text: 'Synthetic approval words' } },
    ] });
    window.renderSyntheticTools(false);
  });
  const activities = page.locator('details.chat-note-activity');
  await activities.getByText('Note activity', { exact: true }).waitFor();
  assert.equal(await activities.evaluate(node => node.open), false);
  assert.equal(await page.getByText('Synthetic note read failed', { exact: true }).isVisible(), true);
  assert.equal(await page.getByText(/Synthetic raw search result/).isVisible(), false);
  assert.equal(await page.getByRole('button', { name: 'Allow once', exact: true }).isVisible(), true);
  await activities.locator('summary').first().click();
  const result = activities.locator('details.chat-tool-result').first();
  assert.equal(await result.evaluate(node => node.open), false);
  await result.locator('summary').click();
  await page.getByText(/Synthetic raw search result/).waitFor();
  await page.evaluate(() => window.renderSyntheticTools(true));
  await page.getByText(/Refreshed synthetic raw result/).waitFor();
  assert.equal(await activities.evaluate(node => node.open), true);
  assert.equal(await page.getByRole('button', { name: 'Allow once', exact: true }).isVisible(), true);
});

test('Agent note review retains source, selection and approval scope through polling and IME composition', async t => {
  const {page} = await fixture(t);
  const external = [];
  await page.route('https://example.invalid/**', route => { external.push(route.request().url()); return route.abort(); });
  const original = '![Synthetic](https://example.invalid/image)\r\n\r\n<aside>Private</aside>';
  await page.evaluate(async text => {
    const {createChatTools} = await import('/workspace-chat-tools.mjs');
    const item = {id:'create',connection_id:'tormie-note-review',tool:'tormie_create_note',
      status:'awaiting_approval',arguments:{text},permission_choices:['once','always']};
    const entry = {id:'review-run',tool_requests:[item]};
    const controller = createChatTools({root:document.querySelector('#chat'), isCurrent:()=>true,
      request: async (_path, {body}) => {
        decisions.push(body);
        return {run:{...entry,tool_requests:[{...item,status:'complete'}]}};
      }});
    window.pollReview = () => controller.update(structuredClone(entry));
    pollReview();
  }, original);
  const card = page.getByRole('article',{name:'Note draft'});
  assert.equal(await card.locator('aside,img').count(),0);
  await card.getByRole('button',{name:'Edit',exact:true}).click();
  const field = card.getByRole('textbox',{name:'Note text Markdown source'});
  await field.evaluate(node => {
    node.setSelectionRange(2,6);
    window.pollReview();
    node.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  });
  const always = card.getByRole('button',{name:'Always allow'});
  assert.equal(await always.isEnabled(),false);
  assert.equal(await card.getByRole('button',{name:'Save note'}).isEnabled(),false);
  await field.evaluate(node => node.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
  await card.getByRole('button',{name:'Preview'}).click();
  await card.getByRole('button',{name:'Edit',exact:true}).click();
  assert.deepEqual(await field.evaluate(node => [node.selectionStart,node.selectionEnd]),[2,6]);
  await always.click();
  await page.getByText('Saved to Notes',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>decisions),[{approved:true,permission:'always',confirmation:{type:'note_create',text:original}}]);
  assert.deepEqual(external,[]);
});

test('an expanded Notes read renders only inspected text, separating partial transcripts from originals', async t => {
  const {page} = await fixture(t);
  await page.evaluate(async () => {
    const {createChatTools} = await import('/workspace-chat-tools.mjs');
    const controller = createChatTools({root: document.querySelector('#chat'), isCurrent: () => true, inlineActivity: true});
    const ref = {record_id: crypto.randomUUID(), version: 3};
    const read = {id:'read', connection_id:'tormie_cards', tool:'tormie_notes_read', status:'complete',
      result:{items:[
        {ref, text:'```js\nconst x = 1;\n```'},
        {ref:{...ref, coordinate:'derived_transcript'}, text:'**Synthetic** #Winter', text_truncated:true},
        {ref:{...ref, version:4}, error:'Unavailable', text:'Not admitted'},
      ]}};
    window.reloadRead = () => controller.update({id:'read-run',status:'complete',tool_requests:[read]});
    reloadRead();
  });
  const trace = page.locator('.chat-trace-disclosure');
  assert.equal(await trace.locator('.note-card').count(),0);
  await trace.locator(':scope > summary').click();
  await trace.getByRole('article',{name:'Note · Version 3'}).locator('pre code').waitFor();
  const transcript = trace.getByRole('article',{name:'Transcript excerpt · Version 3'});
  assert.equal(await transcript.locator('strong').textContent(),'Synthetic');
  assert.equal(await transcript.locator('[data-record-tag],button').count(),0);
  await page.evaluate(() => reloadRead());
  assert.equal(await trace.locator('.note-card').count(),2);
  assert.equal(await trace.locator('details.chat-tool-result').evaluate(node=>node.open),false);
  assert.equal(await page.evaluate(()=>calls.length),0);
});

test('tool activity stays in the turn that ran it instead of trailing later messages', async t => {
  const { page } = await fixture(t);
  await page.evaluate(async () => {
    const question = { id: '60000000-0000-4000-8000-000000000001', role: 'user', text: 'How many notes?', created_at: '2026-01-01T10:00:00.000Z' };
    const reply = { id: '60000000-0000-4000-8000-000000000002', role: 'assistant', text: 'You have 5079 notes.', created_at: '2026-01-01T10:00:05.000Z' };
    const later = { id: '60000000-0000-4000-8000-000000000003', role: 'user', text: 'Show the distribution.', created_at: '2026-01-01T10:01:00.000Z' };
    run = { ...run, status: 'complete', message_id: reply.id, created_at: '2026-01-01T10:00:02.000Z',
      tool_requests: run.tool_requests.map(item => ({ ...item, status: 'complete', result: { text: 'Synthetic exact result' } })) };
    window.request = async (path, options = {}) => {
      if (path.includes('/conversation')) return { conversation: { id: run.conversation_id } };
      if (path.startsWith('/messages?')) return { messages: [question, reply, later], conversation_id: run.conversation_id, runs: [run] };
      if (path.startsWith('/runs/')) return { run };
      throw new Error('Unexpected synthetic request ' + path);
    };
    await makeChat().open();
  });
  await page.locator('[data-chat-tool]').first().waitFor();
  assert.equal(await page.locator('[data-message-id="60000000-0000-4000-8000-000000000002"] [data-chat-tool]').count(), 1);
  assert.equal(await page.locator('.conversation-tools [data-chat-tool]').count(), 0);
  const order = await page.evaluate(() => [...document.querySelectorAll('#chat [data-message-id],[data-chat-tool]')].map(node => node.dataset.messageId || 'tool'));
  assert.deepEqual(order, ['60000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000002', 'tool', '60000000-0000-4000-8000-000000000003']);
});

test('web approval keeps exact outgoing searches and every available decision visible without opening details', async t => {
  const {page}=await fixture(t);
  const queries=['December 16 2026 today world news headlines Reuters AP','2026年12月16日 今日 新闻 新加坡 联合早报'];
  await page.evaluate(async queries=>{
    const {createChatTools}=await import('/workspace-chat-tools.mjs');
    const root=document.querySelector('#chat');
    root.className='account-conversation desktop-chat';
    document.body.setAttribute('data-chat-page','');
    const controller=createChatTools({root,inlineActivity:true,isCurrent:()=>true,request:async(path,options)=>{
      decisions.push(options.body);
      return {run:{id:'review',tool_requests:[{...item,permission:options.body.permission,status:'complete'}]}};
    }});
    const item={id:'web',connection_id:'tormie-web',tool:'web_search',service:'DeepSeek web',
      status:'awaiting_approval',arguments:{queries},permission_choices:['once','task','always']};
    window.refreshTool=changes=>controller.update({id:'review',tool_requests:[{...item,...changes}]});
    refreshTool();
  },queries);
  const card=page.locator('[data-chat-tool]');
  assert.deepEqual(await card.locator('li bdi').allTextContents(),queries);
  assert.equal(await card.locator('pre').isVisible(),false);
  for(const width of [700,360,290]){
    await page.locator('#chat').evaluate((el,w)=>el.style.width=w+'px',width);
    assert.deepEqual(await card.locator('button:visible').allTextContents(),['Allow once','Allow for task','Always allow','Decline']);
    assert.ok(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.clientWidth>200));
  }
  await card.locator('summary').click();
  assert.deepEqual(JSON.parse(await card.locator('pre').innerText()),{queries});
  await card.locator('summary').click();
  await page.evaluate(()=>refreshTool({arguments:{queries:['<img src=x>','X'.repeat(128)]},permission_choices:['once']}));
  assert.equal(await card.locator('img').count(),0);
  assert.equal(await card.locator('button').count(),2);
  assert.ok(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.evaluate(()=>refreshTool({tool:'web_fetch',arguments:{url:'https://example.invalid/synthetic?q=rain&day=1'}}));
  assert.equal(await card.locator('li bdi').textContent(),'https://example.invalid/synthetic?q=rain&day=1');
  assert.equal(await card.locator('pre').isVisible(),false);
  await page.evaluate(()=>refreshTool({connection_id:'third-party'}));
  assert.equal(await card.locator('.web-approval').count(),0);
  assert.equal(await card.locator('pre').isVisible(),true);
  await page.evaluate(()=>refreshTool());
  await page.evaluate(()=>refreshTool({arguments:{queries:['synthetic'],extra:'must be visible'}}));
  assert.match(await card.innerText(),/must be visible/);
  await page.evaluate(()=>refreshTool());
  assert.deepEqual(await page.evaluate(()=>decisions),[]);
  assert.equal(await card.locator('[data-scope=task]').count(),1);
  await page.evaluate(()=>refreshTool({permission_choices:['once','task','always','tool_task','tool_always'],permission_target:'search'}));
  assert.match(await card.innerText(),/new searches by Tormie/);
  assert.equal(await card.locator('button').count(),4);
  assert.equal(await card.locator('[data-scope=always]').count(),0);
  await card.locator('[data-scope=tool_task]').click();
  await card.locator('[data-state=complete]').waitFor();
  assert.deepEqual(await page.evaluate(()=>decisions),[{approved:true,permission:'tool_task'}]);
  assert.match(await card.innerText(),/This task only/);
  assert.equal(await card.locator('details[open]').count(),0);
});
