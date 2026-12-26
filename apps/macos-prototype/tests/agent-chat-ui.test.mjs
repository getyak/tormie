import test from 'node:test';import assert from 'node:assert/strict';
import {fixture} from './helpers/mac-surface.mjs';
import {chromium,webkit} from 'playwright';
test('Agent shortcuts open local conversations directly and preserve separate drafts',async t=>{
 const {page,state,errors}=await fixture(t);for(const item of state.agents)Object.assign(item,{tools:[],skills:[],tags:[],workspaceLabel:'Synthetic',workspace:'/synthetic',routing:'manual'});const calls=[];
 await page.route('**/api/agents/*/chat',route=>{const id=new URL(route.request().url()).pathname.split('/')[3];calls.push(id);let thread=state.threads.find(x=>x.direct&&x.agentId===id);if(!thread){thread={id:'direct-'+id,direct:true,recordId:null,recordVersion:null,agentId:id,agentRevision:1,messages:[]};state.threads.push(thread);}return route.fulfill({json:{threadId:thread.id,state}});});
 await page.locator('#sidebar-agent-one').click();await page.getByRole('textbox',{name:'Reply to Pi',exact:true}).waitFor();assert.equal(await page.locator('.agent-chat').count(),1);assert.equal(state.runs.length,2);
 await page.locator('#reply').fill('An unsent thought for Pi');
 await page.getByRole('combobox',{name:'Choose responder',exact:true}).selectOption('two');await page.getByRole('textbox',{name:'Reply to Review companion',exact:true}).waitFor();assert.equal(await page.locator('#reply').inputValue(),'');await page.locator('#reply').fill('A different draft');
 await page.locator('#sidebar-agent-one').click();await page.getByRole('textbox',{name:'Reply to Pi',exact:true}).waitFor();assert.equal(await page.locator('#reply').inputValue(),'An unsent thought for Pi');assert.equal(state.runs.length,2);assert.deepEqual(errors,[]);assert.deepEqual(calls,['one','two','one']);
 let sent=0;await page.route('**/api/threads/direct-one/messages',route=>{sent++;assert.equal(route.request().postDataJSON().text,'An unsent thought for Pi');return route.fulfill({json:{threadId:'direct-one',state}});});
 await page.locator('#reply').press('Meta+Enter');await page.waitForTimeout(100);assert.equal(sent,1,JSON.stringify({errors,toast:await page.locator('#toast').innerText(),disabled:await page.locator('[data-action=send-reply]').isDisabled()}));assert.equal(await page.locator('#reply').inputValue(),'');assert.equal(sent,1);
 await page.getByRole('button',{name:'Agent details',exact:true}).click();await page.getByRole('heading',{name:'Pi',exact:true}).waitFor();
});
test('every signed-in Harness has a usable setup entrance',async t=>{
 const {page,state,errors}=await fixture(t);state.harnesses=['pi','codex','claude'].map(kind=>({kind,displayName:{pi:'Pi',codex:'Codex',claude:'Claude Code'}[kind],installed:true,status:'detected',connected:true,version:'1.2.3'}));await page.route('**/api/state',route=>route.fulfill({json:state}));await page.evaluate(state=>window.emitSyntheticState(state),state);await page.waitForTimeout(100);
 await page.locator('#sidebar-add-agent').click();await page.getByRole('button',{name:'Continue with Codex',exact:true}).click();await page.getByRole('heading',{name:'Set up Codex',exact:true}).waitFor();assert.equal(await page.locator('#agent-name').inputValue(),'Codex');assert.equal(await page.locator('input[name="tool"]').count(),0);assert.deepEqual(errors,[]);
});

test('Codex and Claude setup names update validity without requiring the Pi preview',async t=>{
 const {page,state,errors}=await fixture(t);
 state.harnesses=['codex','claude'].map(kind=>({kind,displayName:kind==='codex'?'Codex':'Claude Code',installed:true,status:'detected',connected:true,version:'1.2.3'}));
 await page.evaluate(state=>window.emitSyntheticState(state),state);
 for(const [kind,label] of [['codex','Codex'],['claude','Claude Code']]) {
  await page.locator('#sidebar-add-agent').click();
  await page.getByRole('dialog',{name:'Add an Agent',exact:true}).getByRole('button',{name:'Continue with '+label,exact:true}).click();
  await page.getByRole('heading',{name:'Set up '+label,exact:true}).waitFor();
  await page.locator('#agent-name').fill('');
  assert.equal(await page.locator('#agent-form [type=submit]').isDisabled(),true);
  await page.locator('#agent-name').fill('Reading '+kind);
  assert.equal(await page.locator('#agent-form [type=submit]').innerText(),'Create Reading '+kind);
  assert.equal(await page.locator('#agent-form [type=submit]').isDisabled(),false);
  assert.deepEqual(errors,[]);
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
 }
});

test('new Pi setup keeps the advertised default instead of silently overriding an explicit app preference',async t=>{
 const {page,state,errors}=await fixture(t);
 state.host={connected:true,provider:'preferred',model:'chosen',modelName:'Chosen model',models:[{provider:'preferred',id:'chosen',name:'Chosen model'},{provider:'working',id:'flash',name:'Working Flash'}]};
 state.harnesses=[{kind:'pi',displayName:'Pi',installed:true,status:'detected',connected:true}];
 state.runs[0].model={provider:'working',id:'flash'};
 await page.evaluate(state=>window.emitSyntheticState(state),state);
 await page.locator('#sidebar-add-agent').click();
 await page.getByRole('button',{name:'Continue with Pi',exact:true}).click();
 await page.getByRole('heading',{name:'Set up Pi',exact:true}).waitFor();
 assert.equal(await page.locator('#model-select').inputValue(),'');
 assert.equal(await page.locator('input[name="tool"]:checked, #quiet-planning').count(),0);
 assert.equal(await page.locator('#instructions').inputValue(),'');
 assert.doesNotMatch(await page.locator('.setup').innerText(),/test record|Reading workspace|Quiet planning/);
 assert.match(await page.locator('#model-select option:checked').textContent(),/Use Tormie default · Chosen model/);
 await page.locator('details.environment summary').click();
 await page.locator('#model-select').selectOption('working/flash');
 assert.equal(await page.locator('#model-select').inputValue(),'working/flash');
 assert.deepEqual(errors,[]);
});

for(const [name,engine] of [['chromium',chromium],['webkit',webkit]])test(name+': opening Add an Agent from the narrow drawer leaves its dialog and setup reachable',async t=>{
 const {page,state,errors}=await fixture(t,engine);
 await page.setViewportSize({width:380,height:800});
 state.harnesses=[{kind:'codex',displayName:'Codex',installed:true,status:'detected',connected:true}];
 await page.evaluate(state=>window.emitSyntheticState(state),state);
 await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();
 await page.locator('#sidebar-add-agent').click();
 await page.getByRole('dialog',{name:'Add an Agent',exact:true}).getByRole('button',{name:'Continue with Codex',exact:true}).click({timeout:2000});
 await page.getByRole('heading',{name:'Set up Codex',exact:true}).waitFor();
 await page.locator('#agent-name').fill('Narrow writing companion');
 assert.equal(await page.getByRole('button',{name:'Create Narrow writing companion',exact:true}).isEnabled(),true);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.deepEqual(errors,[]);
});

for(const engine of [chromium,webkit])test(engine.name()+': an active local reply keeps typing and queued sends available inside calm cards',async t=>{
 const {page,state,errors}=await fixture(t,engine);const thread={id:'direct-one',direct:true,agentId:'one',agentRevision:1,messages:[{id:'ask',role:'user',text:'How many notes?',at:'2026-11-14T09:23:00Z',runId:'local-working'},{id:'reply',role:'assistant',text:'',at:'2026-11-14T09:23:00Z',runId:'local-working'}]};
 state.threads.push(thread);state.runs.push({id:'local-working',threadId:thread.id,agentId:'one',status:'running',activity:[],artifacts:[]});
 await page.route('**/api/agents/one/chat',route=>route.fulfill({json:{threadId:thread.id,state}}));
 await page.locator('#sidebar-agent-one').click();await page.locator('.agent-chat').waitFor();
 const input=page.getByRole('textbox',{name:'Reply to Pi',exact:true});assert.equal(await input.isEnabled(),true);
 await input.fill('Please also show the latest note.');let sent=0;
 await page.route('**/api/threads/direct-one/messages',route=>{sent++;assert.equal(route.request().postDataJSON().text,'Please also show the latest note.');return route.fulfill({json:{threadId:thread.id,state}});});
 await input.press('Enter');await page.waitForFunction(()=>!document.querySelector('#reply').value);assert.equal(sent,1);
 assert.equal(await input.isEnabled(),true);await input.fill('A draft while waiting.');
 assert.equal(await page.locator('.message.assistant').count(),1);assert.equal(await page.locator('.reply-state').innerText(),'Thinking…');
 assert.doesNotMatch(await page.locator('.conversation').innerText(),/has this record|reply will appear|Completed|on My Mac/);
 assert.equal(await page.locator('.message-details[open]').count(),0);
 await page.locator('.message-details > summary').click();assert.equal(await page.locator('.message-details[open]').count(),1);await page.locator('.message-details > summary').click();
 state.runs.at(-1).status='completed';thread.messages.at(-1).text='You have 42 notes.';
 await page.evaluate(next=>window.emitSyntheticState(next),state);await page.getByText('You have 42 notes.',{exact:true}).waitFor();
 assert.equal(await input.inputValue(),'A draft while waiting.');assert.equal(await page.locator('.reply-state').count(),0);
 if(process.env.TORMIE_CHAT_SCREENSHOT)await page.screenshot({path:process.env.TORMIE_CHAT_SCREENSHOT+'-desktop-'+engine.name()+'.png'});
 await page.setViewportSize({width:380,height:500});assert.equal(await input.isEnabled(),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 if(process.env.TORMIE_CHAT_SCREENSHOT)await page.screenshot({path:process.env.TORMIE_CHAT_SCREENSHOT+'-'+engine.name()+'.png'});
 assert.deepEqual(errors,[]);
});

test('the signed-in Mac sidebar opens the local thread and ignores a superseded opening', async t=>{
 const {page,state,errors}=await fixture(t,webkit,{signedIn:true,desktop:true});
 const pi=page.locator('[data-desktop-agent="one"]');
 let entered,release,returned;
 const requested=new Promise(resolve=>entered=resolve);
 const blocked=new Promise(resolve=>release=resolve);
 const settled=new Promise(resolve=>returned=resolve);
 const thread={id:'direct-one',direct:true,recordId:null,recordVersion:null,agentId:'one',agentRevision:1,messages:[]};
 state.threads.push(thread);
 let opened=0;
 await page.route('**/api/agents/one/chat',async route=>{
  if(++opened===1){entered();await blocked;}
  await route.fulfill({json:{threadId:thread.id,state}});
  returned();
 });
 await pi.click();
 await requested;
 await page.locator('#sidebar-nav-records').click();
 release();await settled;
 await pi.click();
 await page.getByRole('textbox',{name:'Reply to Pi',exact:true}).waitFor();
 assert.equal(opened,2);
 assert.equal(await page.locator('.profile-header').count(),0);
 assert.deepEqual(errors,[]);
});

for(const [name,engine] of [['chromium',chromium],['webkit',webkit]])test(name+': Add an Agent supersedes a pending local conversation',async t=>{
 const {page,state,errors}=await fixture(t,engine);
 const id=state.agents[0].id;
 const thread={id:'synthetic-pending-direct',direct:true,recordId:null,recordVersion:null,agentId:id,agentRevision:1,messages:[]};
 state.threads.push(thread);
 let arrived,release;
 const requested=new Promise(resolve=>{arrived=resolve;});
 const pending=new Promise(resolve=>{release=resolve;});
 t.after(()=>release());
 await page.route('**/api/agents/*/chat',async route=>{
  arrived();
  await pending;
  await route.fulfill({json:{threadId:thread.id,state}});
 });
 await page.locator('#sidebar-agent-one').click();
 await requested;
 await page.locator('#sidebar-add-agent').click();
 const discovery=page.getByRole('dialog',{name:'Add an Agent',exact:true});
 await discovery.waitFor();
 const response=page.waitForResponse(reply=>new URL(reply.url()).pathname.endsWith('/agents/'+id+'/chat'));
 release();
 await (await response).finished();
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(await discovery.isVisible(),true);
 assert.equal(await page.locator('.agent-chat').count(),0);
 assert.deepEqual(errors,[]);
});
