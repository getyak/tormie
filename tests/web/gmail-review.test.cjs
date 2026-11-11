const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {workspace}=require('./helpers/workspace.cjs');

async function reviewFixture(t,{review=true}={}) {
 const f=await workspace(t);const body='Synthetic reply based on the selected note.\n'+'Readable complete paragraph.\n'.repeat(140)+'FINAL REVIEW LINE';
 const item={id:randomUUID(),connection_id:randomUUID(),service:'Synthetic Gmail',tool:'gmail_send_message',status:'awaiting_approval',arguments:{to:['recipient@example.test'],bcc:['audit@example.test'],subject:'Synthetic reply',body},...(review?{review:{type:'email',from:'sender@example.test',to:['recipient@example.test'],cc:['copy@example.test'],bcc:['audit@example.test'],subject:'Synthetic reply',body,attachments:[],thread_id:'synthetic-thread',in_reply_to:'<synthetic-parent@example.test>',references:'<synthetic-root@example.test>'}}:{})};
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
 const decisions=await f.page.evaluate(()=>window.gmailDecisions);assert.equal(decisions.length,1);assert.deepEqual(decisions[0].body,{approved:true});assert.ok(decisions[0].idempotencyKey);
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
 await page.getByText('Advanced tools and permissions',{exact:true}).click();
 assert.equal(await page.getByLabel('Grant gmail_read_thread').isChecked(),false);
 await page.getByLabel('Grant gmail_read_thread').check();await page.getByLabel('Enable Synthetic Gmail in Chat').check();
 await page.getByRole('button',{name:'Save permissions',exact:true}).click();
 await agent.selectOption(pi);await page.getByText('Advanced tools and permissions',{exact:true}).click();
 assert.equal(await page.getByLabel('Grant gmail_read_thread').isChecked(),false);
 await page.getByLabel('Grant gmail_send_message').check();await page.getByLabel('Enable Synthetic Gmail in Chat').check();
 assert.equal(await page.getByLabel('Allow gmail_send_message without asking').count(),0);
 await page.getByRole('button',{name:'Save permissions',exact:true}).click();
 assert.deepEqual(writes.map(x=>({agent:x.agent,tools:x.body?.tools})),[{agent:'tormie',tools:['gmail_read_thread']},{agent:pi,tools:['gmail_send_message']}]);
 assert.ok(writes.every(x=>x.body.expected_generation===1));
});
