import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('a signed-in Mac mounts the account workspace before remote capabilities arrive', async t => {
 const {page,state}=await fixture(t,chromium,{signedIn:true,native:true,openCapture:false});
 assert.equal(await page.locator('#app.common-desktop-root').count(),1);
 await page.getByRole('button',{name:'Write a note',exact:true}).waitFor();
 await page.locator('#sidebar-nav-records').evaluate(node=>{window.initialNotesButton=node;});
 await page.evaluate(next=>window.emitSyntheticState({...next,account:{...next.account,capabilities:{desktop_application:true}}}),state);
 assert.equal(await page.locator('#sidebar-nav-records').evaluate(node=>node===window.initialNotesButton),true);
});

test('Mac-local pages and chats keep the same account workspace mounted', async t => {
 const {page,state}=await fixture(t,chromium,{signedIn:true,native:true,desktop:true});
 await page.locator('#sidebar-nav-records').evaluate(node=>{window.initialNotesButton=node;});
 async function checkShell() {
  assert.equal(await page.locator('#app.common-desktop-root').count(),1);
  assert.equal(await page.locator('#sidebar-nav-records').evaluate(node=>node===window.initialNotesButton),true);
  assert.equal(await page.getByRole('button',{name:'Account workspace',exact:true}).count(),0);
 }
 for(const name of ['On this Mac','Local notes']){
  await page.getByText('More',{exact:true}).click();
  await page.getByRole('menuitem',{name,exact:true}).click();
  await page.getByRole('heading',{name:name==='On this Mac'?'Agents':'Local notes',exact:true}).waitFor({timeout:2500});
  await checkShell();
  await page.locator('#sidebar-nav-records').click();
 }
 const thread={id:'direct-one',direct:true,agentId:'one',agentRevision:1,messages:[]};
 state.threads.push(thread);
 await page.route('**/api/agents/one/chat',route=>route.fulfill({json:{threadId:thread.id,state}}));
 await page.locator('[data-desktop-agent="one"]').click();
 await page.getByRole('textbox',{name:'Reply to Pi',exact:true}).waitFor();
 await checkShell();
});

test('Notes Ask AI and Chat share the mounted composer, saved turn order and Mac responders', async t => {
 const caps={desktop_application:true,conversation_context_management:true,shared_agent_conversation:true,
  remote_agent_chat:true,remote_note_research_scope:true,note_research_scope:true,conversation_run_retry:true,ai:true};
 const engine=process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium;
 const {page,mutations}=await fixture(t,engine,{signedIn:true,native:true,desktop:true,openCapture:false,capabilities:caps});
 const id='30000000-0000-4000-8000-000000000001';
 const agents=[
  {id:'tormie',name:'Tormie',location:'cloud',status:'available'},
  {id:'20000000-0000-4000-8000-000000000001',name:'Pi',kind:'pi',location:'mac',status:'online'},
  {id:'20000000-0000-4000-8000-000000000002',name:'Codex',kind:'codex',location:'mac',status:'online'},
 ];
 const conversation={id,title:'With Tormie',agent_id:'tormie',kind:'primary',is_primary:true};
 const created_at='2026-11-10T00:00:00.000Z';
 const first={id:'50000000-0000-4000-8000-000000000001',conversation_id:id,role:'user',text:'Earlier saved question',created_at};
 const oldRun={id:'60000000-0000-4000-8000-000000000001',kind:'conversation',status:'failed',agent_id:'tormie',conversation_id:id,trigger_message_id:first.id,tool_requests:[]};
 const messages=[first],runs=[oldRun],sent=[];
 await page.route('**/api/shared/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname.replace('/api/shared','');
  if(path==='/config')return route.fulfill({json:{capabilities:caps}});
  if(path==='/conversation-agents')return route.fulfill({json:{agents}});
  if(path==='/conversation')return route.fulfill({json:{conversation}});
  if(path===`/conversations/${id}/context`)return route.fulfill({json:{context:{revision:1,sources:[]}}});
  if(path==='/messages'&&request.method()==='GET')return route.fulfill({json:{conversation,conversation_id:id,messages,runs}});
  if(path==='/messages'&&request.method()==='POST'){
   const body=request.postDataJSON();
   sent.push(body);
   const message={id:body.id,conversation_id:id,role:'user',text:body.text,created_at};
   const response={id:`70000000-0000-4000-8000-00000000000${sent.length}`,conversation_id:id,role:'assistant',
    text:`Synthetic reply from ${agents.find(agent=>agent.id===body.agent_id).name}`,agent_id:body.agent_id,created_at};
   messages.push(message,response);
   const run={id:`80000000-0000-4000-8000-00000000000${sent.length}`,kind:'conversation',status:'complete',
    agent_id:body.agent_id,conversation_id:id,trigger_message_id:message.id,message_id:response.id,tool_requests:[]};
   runs.unshift(run);
   return route.fulfill({json:{conversation,message,run:{...run,status:'pending'}}});
  }
  const run=runs.find(item=>path==='/runs/'+item.id);
  if(run)return route.fulfill({json:{run}});
  return route.fallback();
 });

 assert.equal(await page.getByText('Your agents',{exact:true}).isVisible(),false);
 const search=page.getByRole('searchbox',{name:'Search Notes'});
 await search.fill('current');await search.press('Enter');
 await page.getByRole('button',{name:'Ask AI',exact:true}).click();
 const input=page.getByRole('textbox',{name:'Message',exact:true});
 const responder=page.getByRole('combobox',{name:'Choose responder'});
 await input.waitFor();
 await page.waitForFunction(()=>document.querySelector('textarea[name="message"]').value.includes('current'));
 await input.evaluate(node=>{window.originalComposer=node;});
 await responder.selectOption(agents[1].id);
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.getByText('Synthetic reply from Pi',{exact:true}).waitFor();
 assert.equal(sent[0].note_research_scope.q,'current');

 await input.fill('Draft kept while expanding Chat.');
 await page.locator('#sidebar-nav-conversation').click();
 await page.locator('dialog.web-conversations-page[open]').waitFor();
 assert.equal(await input.evaluate(node=>node===window.originalComposer),true);
 assert.equal(await input.inputValue(),'Draft kept while expanding Chat.');
 assert.equal(await responder.inputValue(),agents[1].id);
 await responder.selectOption(agents[2].id);
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.getByText('Synthetic reply from Codex',{exact:true}).waitFor();

 await responder.selectOption('tormie');
 await input.fill('One last turn on the same conversation.');
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.getByText('Synthetic reply from Tormie',{exact:true}).waitFor();
 assert.deepEqual(sent.map(body=>[body.conversation_id,body.agent_id]),[[id,agents[1].id],[id,agents[2].id],[id,'tormie']]);
 assert.equal(mutations.some(path=>/^\/api\/agents\/[^/]+\/chat$/.test(path)),false);
 const firstRow=page.locator(`[data-message-id="${first.id}"]`);
 assert.match(await firstRow.evaluate(row=>row.nextElementSibling.textContent),/Reply interrupted/);

 await page.getByText('More',{exact:true}).click();
 await page.getByRole('menuitem',{name:'Agents',exact:true}).click();
 await page.getByRole('button',{name:'Configure Mac Agents',exact:true}).click();
 await page.locator('.agent-contact[data-id="one"]').click();
 await page.getByRole('button',{name:'Open Chat',exact:true}).click();
 await page.getByText('Synthetic reply from Tormie',{exact:true}).waitFor();
 assert.equal(await page.getByRole('combobox',{name:'Choose responder'}).inputValue(),'tormie');
 assert.equal(mutations.some(path=>/^\/api\/agents\/[^/]+\/chat$/.test(path)),false);
});
