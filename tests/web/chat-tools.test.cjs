const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {mkdir}=require('node:fs/promises');
const {resolve}=require('node:path');
const {workspace}=require('./helpers/workspace.cjs');
const {chooseView}=require('./helpers/ui.cjs');

async function toolsFixture(t) {
 const f=await workspace(t); const {page}=f;
 const id=randomUUID(), requestID=randomUUID();
 let run={id,status:'awaiting_approval',tool_requests:[{id:requestID,connection_id:randomUUID(),service:'Synthetic calendar',tool:'create_event',arguments:{title:'Synthetic planning',calendar:'Personal'},status:'pending'}]};
 const decisions=[];
 await page.route('**/api/v1/config',route=>route.fulfill({json:{auth:{mode:'server',providers:{email:true}},capabilities:{ai:true,voice:true,sync:true,mcp_connections:true,chat_tools:true}}}));
 await page.route('**/api/v1/messages*',async route=>{
  if(route.request().method()==='POST') {const body=route.request().postDataJSON();const message={...body,role:'user'};f.messages.push(message);return route.fulfill({json:{message,run}});}
  return route.fulfill({json:{messages:f.messages,runs:[run]}});
 });
 await page.route('**/api/v1/runs/**',async route=>{
  if(route.request().method()==='POST') {const body=route.request().postDataJSON();decisions.push({body,key:route.request().headers()['idempotency-key']});run={...run,status:'complete',tool_requests:run.tool_requests.map(item=>({...item,status:body.approved?'complete':'denied',...(body.approved?{result:{content:[{type:'text',text:'Synthetic event created.'}]}}:{})}))};}
  return route.fulfill({json:{run}});
 });
 await page.reload();await page.locator('#chatInput').waitFor({state:'attached'});
 return {...f,decisions,setRun(value){run=value},getRun(){return run}};
}

test('chat reviews exact external arguments, submits only consent and keeps mounted drafts',async t=>{
 const {page,decisions}=await toolsFixture(t);
 await chooseView(page,'split');
 await page.locator('#captureInput').fill('Synthetic original draft.');
 await page.locator('#chatInput').fill('Synthetic next message draft.');
 const card=page.locator('[data-chat-tool]').first();await card.waitFor();
 assert.match(await card.innerText(),/Synthetic calendar/);assert.match(await card.innerText(),/create_event/);
 assert.match(await card.innerText(),/Synthetic planning/);
 await page.locator('#chatInput').focus();
 await page.waitForResponse(response=>response.url().includes('/api/v1/messages?')&&response.request().method()==='GET');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'chatInput','background run refresh preserves input focus');
 await mkdir(resolve('.local/chat-tools'),{recursive:true});await page.screenshot({path:resolve('.local/chat-tools/web-approval-desktop.png')});
 await card.getByRole('button',{name:'Allow once',exact:true}).click();
 await page.getByText('Synthetic event created.',{exact:false}).waitFor();
 assert.deepEqual(decisions[0].body,{approved:true});assert.ok(decisions[0].key);
 assert.equal(await page.locator('#chatInput').inputValue(),'Synthetic next message draft.');assert.equal(await page.locator('#captureInput').inputValue(),'Synthetic original draft.');
 assert.equal(await page.locator('.message.user').count(),0);
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:resolve('.local/chat-tools/web-result-phone.png')});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
});

test('declining an external request stays a tool event and cross-device completion refreshes it',async t=>{
 const f=await toolsFixture(t),{page,decisions}=f;
 await chooseView(page,'chat');
 await page.getByRole('button',{name:'Decline',exact:true}).click();
 await page.getByText('Declined · no tool was run',{exact:true}).waitFor();
 assert.deepEqual(decisions[0].body,{approved:false});assert.equal(await page.locator('.message.user').count(),0);
 const run=f.getRun();f.setRun({...run,tool_requests:run.tool_requests.map(item=>({...item,status:'complete',result:{text:'Synthetic result from another device.'}}))});
 await page.getByText('Synthetic result from another device.',{exact:false}).waitFor();
});

test('connection presets and exact named grants require deliberate settings changes',async t=>{
 const {page}=await toolsFixture(t);const writes=[];let enabled=true,grants=[];
 const connection={id:randomUUID(),name:'Synthetic docs',url:'https://docs.example.invalid/mcp',status:'connected',auth_type:'none',tools:[{name:'read_docs',description:'Synthetic read tool',inputSchema:{type:'object'}}]};
 await page.route('**/api/v1/agents/tormie/connection-presets',r=>r.fulfill({json:{presets:[{id:'managed',name:'Tormie managed gateway',description:'Synthetic operator-managed service',auth_type:'none',available:true},{id:'unavailable',name:'Workspace OAuth',description:'Synthetic OAuth setup',auth_type:'oauth',available:false,reason:'Operator setup required'}]}}));
 await page.route('**/api/v1/agents/tormie/connections**',r=>{const request=r.request();if(request.method()==='PUT'){const body=request.postDataJSON();writes.push(body);enabled=body.enabled;grants=body.auto_approved_tools;return r.fulfill({json:{connection:{...connection,enabled,auto_approved_tools:grants}}});}if(request.method()==='POST'){writes.push(request.postDataJSON());return r.fulfill({json:{connection:{...connection,enabled,auto_approved_tools:grants}}});}return r.fulfill({json:{connections:[{...connection,enabled,auto_approved_tools:grants}]}});});
 await page.getByRole('button',{name:'Open account',exact:true}).click();await page.getByRole('button',{name:'Tormie’s connections',exact:true}).click();
 await Promise.all([page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/api/v1/agents/tormie/connections'),page.getByRole('button',{name:'Connect Tormie managed gateway',exact:true}).click()]);assert.deepEqual(writes[0],{preset_id:'managed'});
 await page.getByText('Advanced tools and permissions',{exact:true}).click();
 const auto=page.getByLabel('Allow read_docs without asking');assert.equal(await auto.isChecked(),false);await auto.check();
 await Promise.all([page.waitForResponse(response=>response.request().method()==='PUT'&&new URL(response.url()).pathname.endsWith('/policy')),page.getByRole('button',{name:'Save permissions',exact:true}).click()]);assert.deepEqual(writes[1],{enabled:true,auto_approved_tools:['read_docs']});
 await page.screenshot({path:resolve('.local/chat-tools/web-connection-settings.png')});
});

test('an old in-flight run cannot reveal its external arguments after an account switch',async t=>{
 const {page}=await toolsFixture(t);await chooseView(page,'chat');
 let release,arrived;const waiting=new Promise(r=>arrived=r),gate=new Promise(r=>release=r);
 const oldRun={id:randomUUID(),status:'awaiting_approval',tool_requests:[{id:randomUUID(),connection_id:randomUUID(),service:'PRIVATE PREVIOUS OWNER SERVICE',tool:'old_tool',arguments:{text:'PRIVATE PREVIOUS OWNER ARGUMENT'},status:'pending'}]};
 await page.route('**/api/v1/runs/**',async route=>{if(route.request().method()!=='GET')return route.fallback();arrived();await gate;await route.fulfill({json:{run:oldRun}});});
 await page.locator('#chatInput').fill('Synthetic request starts a run.');await page.getByRole('button',{name:'Send',exact:true}).click();await waiting;
 await page.getByRole('button',{name:'Open account',exact:true}).click();await page.getByRole('button',{name:'Sign out',exact:true}).click();await page.locator('#authForm').waitFor();
 await page.route('**/api/v1/auth/email/login',r=>r.fulfill({json:{user:{id:randomUUID(),email:'peer@synthetic.invalid'}}}));
 await page.route('**/api/v1/messages*',r=>r.fulfill({json:{messages:[],runs:[]}}));
 await page.route('**/api/v1/records*',r=>r.fulfill({json:{records:[],total:0}}));
 await page.locator('#authEmail').fill('peer@synthetic.invalid');await page.locator('#authPassword').fill('synthetic-password');await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.locator('#recordList').waitFor({state:'attached'});
 const response=page.waitForResponse(r=>r.url().includes('/api/v1/runs/'));release();await response;
 await page.waitForTimeout(150);
 assert.equal(await page.locator('[data-chat-tool]').count(),0,'late responses from an old session never enter the new owner’s activity');
 assert.equal((await page.locator('body').textContent()).includes('PRIVATE PREVIOUS OWNER'),false);
 assert.equal((await page.locator('#chatStatus').textContent()).includes('The account changed'),false,'an old run error cannot overwrite the new account’s status');
});
