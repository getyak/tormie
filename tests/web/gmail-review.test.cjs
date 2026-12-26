const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {workspace}=require('./helpers/workspace.cjs');

async function reviewFixture(t,{review=true}={}) {
 const f=await workspace(t);const body='Synthetic reply based on the selected note.\n'+'Readable complete paragraph.\n'.repeat(140)+'FINAL REVIEW LINE';
 const item={id:randomUUID(),connection_id:randomUUID(),service:'Synthetic Gmail',tool:'gmail_send_message',status:'awaiting_approval',arguments:{to:['recipient@example.test'],bcc:['audit@example.test'],subject:'Synthetic reply',body},...(review?{review_digest:'c'.repeat(64),review:{type:'email',from:'sender@example.test',to:['recipient@example.test'],cc:['copy@example.test'],bcc:['audit@example.test'],subject:'Synthetic reply',body,attachments:[],thread_id:'synthetic-thread',in_reply_to:'<synthetic-parent@example.test>',references:'<synthetic-root@example.test>'}}:{})};
 const run={id:randomUUID(),status:'awaiting_approval',tool_requests:[item]};
 await f.page.evaluate(async run=>{
  const {createChatTools}=await import('/workspace-chat-tools.mjs');
  const root=document.createElement('section');root.id='gmailReviewTest';root.className='connected-app';document.body.replaceChildren(root);
  window.gmailDecisions=[];
  window.gmailTools=createChatTools({root,isCurrent:()=>true,request:async(path,options)=>{
   window.gmailDecisions.push({path,...options});
   return {run:{...run,status:'complete',tool_requests:run.tool_requests.map(item=>({...item,status:options.body.approved?'complete':'denied',...(options.body.approved?{result:{message_id:'synthetic-sent-id'}}:{})}))}};
  }});
  window.gmailTools.update(run);
 },run);
 return {...f,body,run};
}

test('Gmail send shows complete trusted sender, Bcc and reply context and dispatches only after Send',async t=>{
 const f=await reviewFixture(t);const card=f.page.locator('#gmailReviewTest');
 assert.equal(await card.locator('.email-send-review').count(),1);
 assert.match(await card.innerText(),/sender@example.test/);assert.match(await card.innerText(),/audit@example.test/);
 assert.match(await card.innerText(),/synthetic-parent@example.test/);assert.match(await card.innerText(),/synthetic-root@example.test/);
 assert.match(await card.innerText(),/No attachments/);assert.equal(await card.locator('[data-email-body]').textContent(),f.body);
 assert.deepEqual(await f.page.evaluate(()=>window.gmailDecisions),[]);
 await card.getByRole('button',{name:'Send email',exact:true}).click();
 const decisions=await f.page.evaluate(()=>window.gmailDecisions);assert.equal(decisions.length,1);assert.deepEqual(decisions[0].body,{approved:true,confirmation:{type:'email_send',review_digest:'c'.repeat(64)}});assert.ok(decisions[0].idempotencyKey);
 assert.equal(await card.getByRole('button',{name:'Send email',exact:true}).count(),0);
});

test('canceling a Gmail send submits only denial and a missing trusted preview cannot be sent',async t=>{
 const f=await reviewFixture(t);await f.page.locator('#gmailReviewTest').getByRole('button',{name:'Cancel send',exact:true}).click();
 assert.deepEqual((await f.page.evaluate(()=>window.gmailDecisions)).map(x=>x.body),[{approved:false}]);
 const g=await reviewFixture(t,{review:false});
 assert.equal(await g.page.locator('#gmailReviewTest').getByRole('button',{name:'Send email',exact:true}).count(),0);
 assert.equal(await g.page.locator('#gmailReviewTest').getByRole('button',{name:'Allow once',exact:true}).count(),0);
 assert.match(await g.page.locator('#gmailReviewTest').innerText(),/preview.*unavailable/i);
 assert.deepEqual(await g.page.evaluate(()=>window.gmailDecisions),[]);
});

test('shared connection settings bind exact tools independently to Tormie and Pi without reconnecting',async t=>{
 const f=await workspace(t);const {page}=f,pi=randomUUID(),connection=randomUUID(),writes=[];
 let grants=[];
 const tools=[{name:'gmail_read_thread',description:'Read a selected synthetic thread',inputSchema:{type:'object'}},{name:'gmail_send_message',description:'Send a reviewed message',requires_confirmation:true,inputSchema:{type:'object'}}];
 await page.route('**/api/v1/config',r=>r.fulfill({json:{auth:{mode:'server',providers:{email:true}},capabilities:{ai:true,sync:true,mcp_connections:true,chat_tools:true,shared_connections:true}}}));
 await page.route('**/api/v1/agents',r=>r.fulfill({json:{agents:[{id:'tormie',name:'Tormie'},{id:pi,name:'Synthetic Pi'}]}}));
 await page.route('**/api/v1/connections',r=>{if(r.request().method()==='POST'){writes.push({create:r.request().postDataJSON()});return r.fulfill({json:{connection:{id:connection}}});}return r.fulfill({json:{gmail:{available:true},connections:[{id:connection,account_owned:true,kind:'gmail',name:'Synthetic Gmail',url:'https://gmail.googleapis.com/',auth_type:'oauth',status:'connected',account:{email:'sender@example.test'},generation:1,tools,grants}]}});});
 await page.route('**/api/v1/agents/*/connections**',r=>{
  const path=new URL(r.request().url()).pathname;
  if(r.request().method()==='PUT'){const agent=path.split('/')[4],body=r.request().postDataJSON();writes.push({agent,body});grants=grants.filter(x=>x.agent_id!==agent).concat({agent_id:agent,...body});return r.fulfill({json:{connection:{id:connection}}});}
  return r.fulfill({json:{connections:[]}});
 });
 await page.route('**/api/v1/agents/tormie/connection-presets',r=>r.fulfill({json:{presets:[]}}));
 await page.reload();await page.locator('#recordList').waitFor();
 await page.getByRole('button',{name:'Open account',exact:true}).click();await page.getByRole('button',{name:'Tormie’s connections',exact:true}).click();
 const agent=page.getByLabel('Account tools for');await agent.waitFor();
 async function savePermissions(agentID){
  const [response]=await Promise.all([
   page.waitForResponse(value=>value.request().method()==='PUT'&&new URL(value.url()).pathname===`/api/v1/agents/${agentID}/connections/${connection}/policy`),
   page.getByRole('button',{name:'Save permissions',exact:true}).click(),
  ]);
  assert.equal(response.ok(),true);
 }
 await page.getByText('Advanced tools and permissions',{exact:true}).click();
 assert.equal(await page.getByLabel('Grant gmail_read_thread').isChecked(),false);
 await page.getByLabel('Grant gmail_read_thread').check();await page.getByLabel('Enable Synthetic Gmail in Chat').check();
 await savePermissions('tormie');
 await agent.selectOption(pi);await page.getByText('Advanced tools and permissions',{exact:true}).click();
 assert.equal(await page.getByLabel('Grant gmail_read_thread').isChecked(),false);
 await page.getByLabel('Grant gmail_send_message').check();await page.getByLabel('Enable Synthetic Gmail in Chat').check();
 assert.equal(await page.getByLabel('Allow gmail_send_message without asking').count(),0);
 await savePermissions(pi);
 assert.deepEqual(writes.map(x=>({agent:x.agent,tools:x.body?.tools})),[{agent:'tormie',tools:['gmail_read_thread']},{agent:pi,tools:['gmail_send_message']}]);
 assert.ok(writes.every(x=>x.body.expected_generation===1));
});

test('late discovery adds connections to the open account without resetting its details',async t=>{
 const {page}=await workspace(t);
 const gate=Promise.withResolvers();
 await page.route('**/api/v1/config',async route=>{
  await gate.promise;
  await route.fulfill({json:{auth:{mode:'server'},capabilities:{sync:true,mcp_connections:true,shared_connections:true}}});
 });
 const details=page.locator('#accountDetails');
 const entrance=page.getByRole('button',{name:'Tormie’s connections',exact:true});
 try{
  await page.reload();
  await page.getByRole('button',{name:'Open account',exact:true}).click();
  await details.locator('summary').first().click();
  await details.locator('summary').first().focus();
  assert.equal(await entrance.count(),0);
 }finally{gate.resolve();}
 await entrance.waitFor();
 assert.equal(await entrance.count(),1);
 assert.equal(await details.evaluate(el=>el.open&&el.contains(document.activeElement)),true);
});

async function openConnections(page,shared=true,unified=false){
 await page.route('**/api/v1/config',r=>r.fulfill({json:{auth:{mode:'server',providers:{email:true}},capabilities:{ai:true,sync:true,mcp_connections:true,shared_connections:shared,unified_capabilities:unified}}}));
 await page.reload();await page.locator('#recordList').waitFor();
 await page.getByRole('button',{name:'Open account',exact:true}).click();
 await page.getByRole('button',{name:'Tormie’s connections',exact:true}).click();
}
test('Connect Apps shows the actual provider flow and reuses connected accounts',async t=>{
 const {page}=await workspace(t);const writes=[];let connections=[];
 const presets=[
  {id:'context7-public',name:'Context7 Docs',auth_type:'none',flow:'public',description:'Read public library documentation.',category:'development',mark:'C7',available:true},
  {id:'context7',name:'Context7',auth_type:'oauth',flow:'browser',description:'Read library documentation.',access_summary:'Sign in to Context7.',mark:'C7',available:true},
  {id:'deepwiki',name:'DeepWiki',auth_type:'none',flow:'public',description:'Read public repositories.',access_summary:'No account required.',mark:'DW',available:true},
  {id:'github',name:'GitHub',auth_type:'bearer',flow:'credential',description:'Work with repositories.',available:true}
 ];
 await page.route('**/api/v1/connection-catalog',r=>r.fulfill({json:{presets}}));
 await page.context().route('**/api/v1/connections/oauth/start?state=synthetic',r=>r.fulfill({body:'Synthetic provider consent'}));
 await page.route('**/api/v1/connections',r=>{
  if(r.request().method()!=='POST')return r.fulfill({json:{gmail:{available:false},connections}});
  const body=r.request().postDataJSON();writes.push(body);
  const p=presets.find(p=>p.id===body.preset_id);
  const connection={id:randomUUID(),name:p.name,preset_id:p.id,status:p.flow==='browser'?'authorization_required':'connected',tools:[],grants:[]};
  connections.push(connection);
  return r.fulfill({json:{connection,...(p.flow==='browser'?{authorization_url:'/api/v1/connections/oauth/start?state=synthetic'}:{})}});
 });
 await page.route('**/api/v1/capability-library',r=>r.fulfill({json:{library:{connections,agents:[{id:'tormie',name:'Tormie'}],skills:[],links:[]}}}));
 const setup={connections:[],skills:[],links:[]};
 await page.route('**/api/v1/workspace-setup',r=>r.fulfill({json:{setup,revision:0}}));
 await page.route('**/api/v1/agents/tormie/capabilities',r=>r.fulfill({json:{setup,revision:0,mode:'custom'}}));
 await openConnections(page,true,true);
 await page.setViewportSize({width:390,height:800});
 const directory=page.getByRole('dialog',{name:'Connections & Skills'});
 await directory.getByRole('combobox',{name:'Configure'}).selectOption('tormie');
 await directory.getByRole('button',{name:'Connect Apps',exact:true}).click();
 await directory.getByRole('heading',{name:'Recommended for Tormie'}).waitFor();
 assert.equal(await directory.getByLabel('GitHub access token').isVisible(),false);
 const search=directory.getByRole('searchbox',{name:'Search apps'});
 await search.fill('developer tools');
 await directory.getByRole('button',{name:'Add Context7 Docs'}).waitFor();
 assert.equal(await directory.getByRole('button',{name:'Add DeepWiki'}).count(),0);
 await search.clear();
 await directory.getByText('Advanced setup',{exact:true}).click();
 await directory.getByRole('button',{name:'View GitHub',exact:true}).click();
 await directory.getByLabel('GitHub access token').waitFor();
 await directory.getByRole('button',{name:'Browse plugins',exact:true}).click();
 await directory.getByRole('button',{name:'Add DeepWiki',exact:true}).click();
 await directory.getByRole('button',{name:'Review tools',exact:true}).click();
 await directory.locator('summary').filter({hasText:'DeepWiki'}).waitFor();
 assert.equal(await directory.getByRole('combobox',{name:'Configure'}).inputValue(),'tormie');
 await directory.getByRole('button',{name:'Back to DeepWiki',exact:true}).click();
 await directory.getByRole('button',{name:'Browse plugins',exact:true}).click();
 await directory.getByRole('button',{name:'Manage DeepWiki',exact:true}).waitFor();
 assert.deepEqual(writes,[{preset_id:'deepwiki'}]);
 const [popup]=await Promise.all([page.waitForEvent('popup'),directory.getByRole('button',{name:'Connect Context7'}).click()]);
 await popup.getByText('Synthetic provider consent').waitFor();
 await popup.close();
 await directory.getByRole('link',{name:'Continue authorization'}).waitFor();
 await directory.getByRole('button',{name:'Browse plugins',exact:true}).click();
 await directory.getByRole('button',{name:'Manage Context7',exact:true}).waitFor();
 assert.deepEqual(writes,[{preset_id:'deepwiki'},{preset_id:'context7'}]);
});

for(const outcome of ['transient failure','unsupported despite advertised capability','network failure'])test('connection writes stay disabled during detection and '+outcome,async t=>{
 const {page}=await workspace(t);const writes=[];let release;const gate=new Promise(r=>release=r);
 await page.route('**/api/v1/agents/tormie/connections',r=>{if(r.request().method()==='POST')writes.push('legacy');return r.fulfill({json:{connections:[]}});});
 await page.route('**/api/v1/connections',async r=>{if(r.request().method()==='POST'){writes.push('account');return r.fulfill({json:{}});}await gate;if(outcome==='network failure')return r.abort('failed');return r.fulfill({status:outcome==='transient failure'?500:404,json:{error:{message:'Synthetic unavailable'}}});});
 await openConnections(page,outcome==='unsupported despite advertised capability');await page.getByText('Add a remote MCP service',{exact:true}).click();
 await page.locator('#connectionName').fill('Synthetic');await page.locator('#connectionURL').fill('https://synthetic.example/mcp');
 const submit=()=>page.locator('#connectionForm').evaluate(form=>form.dispatchEvent(new Event('submit',{cancelable:true})));
 try{await submit();assert.equal(await page.locator('#connectionForm button').isDisabled(),true);}finally{release();}
 await page.waitForFunction(()=>!document.querySelector('#connectionsStatus').textContent.includes('Loading'));
 await submit();assert.equal(await page.locator('#connectionForm button').isDisabled(),true);
 assert.deepEqual(writes,[]);
});

test('direct send preserves the receipt after lost acknowledgement and uncertain replay',async t=>{
 const {page}=await workspace(t);const decisions=[],prepares=[];const connection=randomUUID(),id=randomUUID();
 const review={type:'email',from:'sender@example.test',to:['recipient@example.test'],cc:[],bcc:[],subject:'Synthetic',body:'Synthetic body',attachments:[]};
 const call={id,review,review_digest:'e'.repeat(64),status:'prepared'};let decisionStatus='uncertain';
 await page.route('**/api/v1/connections',r=>r.fulfill({json:{gmail:{available:true},connections:[{id:connection,name:'Synthetic Gmail',kind:'gmail',generation:1,status:'connected',tools:[{name:'gmail_send_message',requires_confirmation:true}],grants:[{agent_id:'tormie',enabled:true,tools:['gmail_send_message']}]}]}}));
 await page.route('**/api/v1/agents/tormie/connections/*/calls**',r=>{
  const path=new URL(r.request().url()).pathname;
  if(path.endsWith('/decision')){decisions.push({path,body:r.request().postDataJSON()});if(decisions.length===1)return r.abort('failed');return r.fulfill({json:{call:{...call,status:decisionStatus}}});}
  if(r.request().method()==='GET')return r.fulfill({json:{call:{...call,status:decisionStatus}}});
  prepares.push(path);return r.fulfill({json:{call}});
 });
 await openConnections(page);await page.getByText('Advanced tools and permissions',{exact:true}).click();await page.getByRole('button',{name:'Review gmail_send_message'}).click();
 const prepare=async()=>{await page.locator('#approveConnectionTool').check();await page.locator('#connectionToolForm button').click();};
 await prepare();await page.getByRole('button',{name:'Send email',exact:true}).click();
 await page.waitForFunction(()=>/inspect/i.test(document.querySelector('#toolStatus').textContent));
 await prepare();const send=page.getByRole('button',{name:'Send email',exact:true});if(await send.count())await send.click();
 await page.waitForFunction(()=>/inspect Gmail/i.test(document.querySelector('#toolStatus').textContent));assert.equal(await page.locator('#toolResult').isVisible(),false);
 for(const status of ['dispatching','uncertain']){decisionStatus=status;await prepare();await page.waitForFunction(()=>/inspect Gmail/i.test(document.querySelector('#toolStatus').textContent));assert.equal(await page.locator('#toolResult').isVisible(),false);assert.match(await page.locator('#toolStatus').textContent(),/inspect Gmail/i);}
 decisionStatus='expired';await prepare();await page.getByText('Review expired · no tool was run').waitFor();assert.equal(await page.locator('#toolResult').isVisible(),false);
 assert.equal(prepares.length,1);assert.equal(decisions.length,2);assert.deepEqual(decisions[0],decisions[1]);assert.deepEqual(decisions[0].body,{approved:true,automatic:false,confirmation:{type:'email_send',review_digest:call.review_digest}});
 await prepare();decisionStatus='denied';await page.getByRole('button',{name:'Cancel send',exact:true}).click();await page.getByText('Declined · no tool was run').waitFor();
 assert.deepEqual(decisions.at(-1).body,{approved:false,automatic:false});
});
