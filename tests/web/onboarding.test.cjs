const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm,mkdir}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {chromium}=require('playwright');
const {legacyContext}=require('./helpers/legacy-capabilities.cjs');

// Keep coverage of the retained older-service entry point. Shared account-guide
// entry/continuity is exercised by desktop-workspace and client-parity tests.

async function fixture(t, {connections,fetchImpl} = {}) {
 const [{createApplication},{configuration},{createPreviewServer}]=await Promise.all([import('../../server/http.mjs'),import('../../server/config.mjs'),import('../../scripts/serve.mjs')]);
 const directory=await mkdtemp(join(tmpdir(),'tormie-onboarding-web-'));
 const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'});if(connections)config.connections=connections;
 const app=createApplication({config,...(fetchImpl?{fetchImpl}:{})});
 const server=createPreviewServer({application:app});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.launch({headless:true});
 t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));await app.close();await rm(directory,{recursive:true,force:true});});
 const context=await legacyContext(browser,{viewport:{width:1280,height:900},serviceWorkers:'block'});
 const signed=await context.request.post(origin+'/api/v1/auth/email/register',{data:{email:'synthetic-onboarding@example.invalid',password:'synthetic-password',client:'web'}});
 assert.equal(signed.status(),201);
 const user=(await signed.json()).user;
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));
 return {app,browser,context,page,origin,user};
}

async function enterGuide(page,origin){
 await page.goto(origin);
 await page.locator('#onboardingGuide').waitFor({state:'attached'});
 if(await page.locator('#application').getAttribute('data-sidebar-mode')==='drawer' && await page.locator('#application').getAttribute('data-sidebar-state')!=='open')await page.locator('#sidebar-toggle').click();
 await page.locator('#accountButton').click();
 await page.getByRole('button',{name:'Open getting started guide',exact:true}).click();
 await page.locator('#onboardingGuide').waitFor();
}

test('first use guides a real save in Chat and keeps completion in place until a deliberate exit',async t=>{
 const {app,context,page,origin,user}=await fixture(t);
 await enterGuide(page,origin);
 await mkdir(resolve('.local/onboarding'),{recursive:true});await page.screenshot({path:resolve('.local/onboarding/desktop-welcome.png')});
 assert.equal(await page.locator('#workspace').getAttribute('data-view'),'chat');
 await page.getByRole('button',{name:'Write my first note',exact:true}).click();
 const original='  A synthetic first moment.  ';
 await page.getByLabel('Your first record',{exact:true}).fill(original);
 await page.getByRole('button',{name:'Save my first note',exact:true}).click();
 await page.getByText('Your first note is saved.',{exact:true}).waitFor();
 await page.screenshot({path:resolve('.local/onboarding/desktop-first-save.png')});
 assert.equal(app.store.listRecords(user.id).records[0].text,original);
 assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n,0);
 await page.getByRole('button',{name:'Keep chatting',exact:true}).click();
 assert.equal(await page.locator('#workspace').getAttribute('data-view'),'chat');
 assert.equal((await (await context.request.get(origin+'/api/v1/onboarding',{headers:{'X-Tormie-User-ID':user.id}})).json()).onboarding.status,'completed');
 await page.reload();
 await page.locator('#workspace[data-view="chat"]').waitFor();
 const fresh=await context.newPage();await fresh.goto(origin);
 await fresh.locator('#workspace[data-view="records"]').waitFor();
 assert.equal(await fresh.locator('#onboardingGuide').count(),0);
 await mkdir(resolve('.local/onboarding'),{recursive:true});
 await fresh.screenshot({path:resolve('.local/onboarding/completed-records.png')});
});

test('first-use skip needs no note or connection, survives a fresh client and does not copy credentials',async t=>{
 const {context,page,origin,app,user}=await fixture(t);
 await enterGuide(page,origin);
 await page.setViewportSize({width:390,height:844});await mkdir(resolve('.local/onboarding'),{recursive:true});await page.screenshot({path:resolve('.local/onboarding/mobile-welcome.png')});
 await page.getByRole('button',{name:'Skip for now',exact:true}).click();
 const result=await (await context.request.get(origin+'/api/v1/onboarding',{headers:{'X-Tormie-User-ID':user.id}})).json();
 assert.equal(result.onboarding.status,'skipped');
 assert.equal(app.store.listRecords(user.id).records.length,0);
 await page.getByRole('button',{name:'Browse records',exact:true}).waitFor();
 const peer=await legacyContext(context.browser(),{viewport:{width:390,height:844},serviceWorkers:'block'});
 await peer.addCookies(await context.cookies());const next=await peer.newPage();await next.goto(origin);
 await next.locator('#workspace[data-view="records"]').waitFor();
 assert.equal(await next.evaluate(()=>localStorage.length),0);
 await mkdir(resolve('.local/onboarding'),{recursive:true});
 await next.screenshot({path:resolve('.local/onboarding/mobile-records.png')});
 await peer.close();
});

test('an unconfirmed real save keeps its draft and reuses one record on retry', async t => {
 const {app,page,user,origin}=await fixture(t);
 let writes=0;
 await page.route('**/api/v1/records',async route=>{
  if(route.request().method()!=='POST')return route.continue();
  writes++;const response=await route.fetch();
  if(writes===1)return route.abort('failed');
  return route.fulfill({response});
 });
 await enterGuide(page,origin);await page.getByRole('button',{name:'Write my first note',exact:true}).click();
 await page.getByLabel('Your first record',{exact:true}).fill('  Synthetic uncertain original.  ');
 await page.getByRole('button',{name:'Save my first note',exact:true}).click();
 await page.getByText('Cannot reach Tormie. Your unsaved words are still in this open tab.',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('Your first record',{exact:true}).inputValue(),'  Synthetic uncertain original.  ');
 assert.equal(app.store.listRecords(user.id).records.length,1);
 await page.getByRole('button',{name:'Save my first note',exact:true}).click();
 await page.getByText('Your first note is saved.',{exact:true}).waitFor();
 assert.equal(writes,2);assert.equal(app.store.listRecords(user.id).records.length,1);
});

test('empty-account guide failure keeps capture mounted, retries inline and honors an explicit chat link',async t=>{
 const {page,origin,context}=await fixture(t);
 let reads=0;
 await page.route('**/api/v1/onboarding',async route=>{
  if(route.request().method()==='GET'&&reads++===0)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'Synthetic interrupted entry'}})});
  return route.continue();
 });
 await page.goto(origin);await page.locator('#workspace').waitFor({timeout:3000});await page.getByRole('button',{name:'Try getting started again',exact:true}).waitFor();
 assert.equal(await page.locator('#captureInput').isVisible(),true);
 await page.locator('#captureInput').evaluate(node=>{window.syntheticEntryCapture=node;});
 await page.locator('#captureInput').fill('Synthetic draft authored while the empty-account guide is unavailable.');
 assert.equal(await page.getByRole('button',{name:'Save',exact:true}).isEnabled(),true);
 await page.getByRole('button',{name:'Try getting started again',exact:true}).click();await page.locator('#onboardingGuide').waitFor({state:'attached'});
 assert.equal(await page.locator('#captureInput').inputValue(),'Synthetic draft authored while the empty-account guide is unavailable.');
 assert.equal(await page.locator('#captureInput').evaluate(node=>node===syntheticEntryCapture),true);
 assert.equal(await page.locator('#lateOnboardingRecovery').count(),0);
 await page.locator('[data-card-nav="conversation"]').click();await page.locator('#onboardingGuide').waitFor();
 await page.getByRole('button',{name:'Skip for now',exact:true}).click();
 // The guide is removed only after the service acknowledges the account change.
 await page.locator('#onboardingGuide').waitFor({state:'detached'});
 const next=await context.newPage();await next.goto(origin+'/?view=chat');
 await next.locator('#workspace[data-view="chat"]').waitFor();
 assert.equal(await next.locator('#onboardingGuide').count(),0);
});

test('a real synthetic MCP connection discovers tools, reviews one call and disconnects without sharing credentials',async t=>{
 const [{createServer},{McpServer},{StreamableHTTPServerTransport},{z}]=await Promise.all([import('node:http'),import('@modelcontextprotocol/sdk/server/mcp.js'),import('@modelcontextprotocol/sdk/server/streamableHttp.js'),import('zod')]);
 const secret='synthetic-browser-connection-secret-9541';let calls=0, requests=0;
 const remote=createServer(async(req,res)=>{
  requests++;
  if(req.headers.authorization!=='Bearer '+secret){res.writeHead(401).end();return;}
  if(req.method!=='POST'){res.writeHead(405).end();return;}
  const mcp=new McpServer({name:'synthetic-browser-service',version:'1.0.0'});
  mcp.registerTool('echo',{description:'Returns the reviewed synthetic text.',inputSchema:{value:z.string()}},async({value})=>{calls++;return {content:[{type:'text',text:value}]};});
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>{transport.close();mcp.close();});await mcp.connect(transport);await transport.handleRequest(req,res);
 });
 await new Promise(r=>remote.listen(0,'127.0.0.1',r));
 t.after(async()=>{remote.closeAllConnections();await new Promise(r=>remote.close(r));});
 const remoteEndpoint=`https://127.0.0.1:${remote.address().port}/mcp`;
 // Explicit Node-test-only transport: the UI retains its HTTPS contract, while
 // actual MCP JSON-RPC goes to a local synthetic HTTP server with no TLS fixture.
 const localTransport=(url,init)=>{const target=new URL(url);target.protocol='http:';return fetch(target,init);};
 const {app,page,context,origin,user}=await fixture(t,{connections:{test_network:{allow_loopback:true}},fetchImpl:localTransport});
 await enterGuide(page,origin);await page.getByRole('button',{name:'Write my first note',exact:true}).click();
 await page.getByLabel('Your first record',{exact:true}).fill('Synthetic connection context.');await page.getByRole('button',{name:'Save my first note',exact:true}).click();
 await page.getByRole('button',{name:'Connect a service',exact:true}).click();
 await page.getByText('Add a remote MCP service',{exact:true}).click();
 await page.getByLabel('Service name',{exact:true}).fill('Synthetic service');
 await page.getByLabel('Remote HTTPS endpoint',{exact:true}).fill(remoteEndpoint);
 await page.getByLabel('Authorization',{exact:true}).selectOption('bearer');
 await page.getByLabel('Service access token',{exact:true}).fill(secret);
 await page.getByRole('button',{name:'Connect service',exact:true}).click();
 await page.locator('.connection-status').filter({hasText:'Connected'}).waitFor();
 assert.ok(requests>0);assert.equal(calls,0);
 assert.equal(await page.getByLabel('Service access token',{exact:true}).inputValue(),'');
 assert.equal((await page.locator('body').textContent()).includes(secret),false);
 assert.equal(await page.evaluate(()=>localStorage.length),0);
 assert.equal(app.store.listMessages(user.id).messages.length,0);
 assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n,0);
 assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM connection_grants').get().n,0,'connecting does not grant any Agent');
 await page.getByText('Advanced tools and permissions',{exact:true}).click();
 await page.getByLabel('Grant echo',{exact:true}).check();await page.getByLabel('Enable Synthetic service in Chat',{exact:true}).check();
 await page.getByRole('button',{name:'Save permissions',exact:true}).click();await page.getByText('Connection permissions saved.',{exact:true}).waitFor();
 await page.getByText('Advanced tools and permissions',{exact:true}).click();
 await page.getByRole('button',{name:'Review echo',exact:true}).click();
 await page.getByLabel('Arguments (JSON)',{exact:true}).fill(JSON.stringify({value:'<script>window.syntheticUntrusted=true</script>'}));
 await page.getByRole('button',{name:'Run reviewed tool',exact:true}).click();assert.equal(calls,0,'unchecked consent cannot run');
 await page.getByLabel('Send these arguments to Synthetic service and run echo once.',{exact:true}).check();
 await page.getByRole('button',{name:'Run reviewed tool',exact:true}).click();
 await page.getByText('Tool result · returned by Synthetic service',{exact:true}).waitFor();assert.equal(calls,1);
 assert.equal(await page.evaluate(()=>window.syntheticUntrusted),undefined);
 assert.match(await page.locator('#toolResult').textContent(),/<script>/);
 await page.getByLabel('Arguments (JSON)',{exact:true}).fill(JSON.stringify({value:'Synthetic ambiguous tool outcome.'}));
 let outcomes=0;const invocationKeys=[];
 await page.route('**/api/v1/agents/tormie/connections/*/calls/*/decision',async route=>{invocationKeys.push(route.request().headers()['idempotency-key']);outcomes++;const response=await route.fetch();if(outcomes===1)return route.abort('failed');return route.fulfill({response});});
 await page.getByLabel('Send these arguments to Synthetic service and run echo once.',{exact:true}).check();await page.getByRole('button',{name:'Run reviewed tool',exact:true}).click();
 await page.getByText(/The tool outcome is not confirmed/).waitFor();assert.equal(calls,2);
 await page.getByLabel('Send these arguments to Synthetic service and run echo once.',{exact:true}).check();await page.getByRole('button',{name:'Run reviewed tool',exact:true}).click();
 await page.getByText('Tool result · returned by Synthetic service',{exact:true}).waitFor();assert.equal(calls,2);assert.equal(invocationKeys[0],invocationKeys[1]);
 await page.screenshot({path:resolve('.local/onboarding/desktop-connections.png')});
 await page.getByRole('button',{name:'Disconnect',exact:true}).click();await page.locator('.connection-status').filter({hasText:'Disconnected'}).waitFor();
 const listed=await(await context.request.get(origin+'/api/v1/connections',{headers:{'X-Tormie-User-ID':user.id}})).json();assert.equal(listed.connections[0].status,'disconnected');assert.deepEqual(listed.connections[0].tools,[]);
 await page.getByRole('button',{name:'Close dialog',exact:true}).click();
 assert.equal(await page.locator('#workspace').getAttribute('data-view'),'chat');
 await page.getByRole('button',{name:'Keep chatting',exact:true}).click();
});

test('same-tab layout is scoped to the signed-in account and deliberate restart reopens the guide',async t=>{
 const {app,page,origin,context,user}=await fixture(t);
 await enterGuide(page,origin);await page.getByRole('button',{name:'Skip for now',exact:true}).click();
 await page.locator('.onboarding-guide[hidden]').waitFor({state:'attached'});
 assert.equal(await page.locator('#workspace').getAttribute('data-view'),'chat');
 const other=app.store.createUser('synthetic-layout-peer@example.invalid','synthetic-peer-password');
 const signed=await context.request.post(origin+'/api/v1/auth/email/login',{data:{email:other.email,password:'synthetic-peer-password',client:'web'}});assert.equal(signed.status(),200);
 const progress=(await(await context.request.get(origin+'/api/v1/onboarding',{headers:{'X-Tormie-User-ID':other.id}})).json()).onboarding;
 const skipped=await context.request.put(origin+'/api/v1/onboarding',{data:{expected_version:progress.version,status:'skipped'},headers:{'Idempotency-Key':crypto.randomUUID(),'X-Tormie-User-ID':other.id}});assert.equal(skipped.status(),200);
 await page.reload();await page.locator('#workspace[data-view="records"]').waitFor();
 const restored=await context.request.post(origin+'/api/v1/auth/email/login',{data:{email:user.email,password:'synthetic-password',client:'web'}});assert.equal(restored.status(),200);
 const gate=Promise.withResolvers();
 await page.route('**/api/v1/onboarding',async route=>{
  if(route.request().method()==='GET')await gate.promise;
  return route.continue();
 });
 await page.reload();await page.locator('#workspace[data-view="chat"]').waitFor();
 const restart=page.getByRole('button',{name:'Open getting started guide',exact:true});
 try {
  await page.getByRole('button',{name:'Open account',exact:true}).click();
  await page.locator('#accountDialog[open] #accountDetails').waitFor({state:'attached'});
  assert.equal(await restart.count(),0);
 } finally { gate.resolve(); }
 await restart.click();
 await page.locator('#accountDialog').waitFor({state:'hidden'});await page.locator('#onboardingGuide').waitFor();
 assert.equal((await(await context.request.get(origin+'/api/v1/onboarding',{headers:{'X-Tormie-User-ID':user.id}})).json()).onboarding.status,'active');
 assert.equal(app.store.listRecords(user.id).records.length,0);
});

test('a concurrent skip refreshes progress without rewinding the account or forcing a mounted page',async t=>{
 const {page,origin,context,user}=await fixture(t);
 await enterGuide(page,origin);
 const progress=(await(await context.request.get(origin+'/api/v1/onboarding',{headers:{'X-Tormie-User-ID':user.id}})).json()).onboarding;
 const skipped=await context.request.put(origin+'/api/v1/onboarding',{data:{expected_version:progress.version,status:'skipped'},headers:{'Idempotency-Key':crypto.randomUUID(),'X-Tormie-User-ID':user.id}});assert.equal(skipped.status(),200);
 await page.getByRole('button',{name:'Write my first note',exact:true}).click();
 await page.locator('#onboardingGuide').waitFor({state:'detached'});
 assert.equal(await page.locator('#workspace').getAttribute('data-view'),'chat');
 assert.equal((await(await context.request.get(origin+'/api/v1/onboarding',{headers:{'X-Tormie-User-ID':user.id}})).json()).onboarding.status,'skipped');
});

test('OAuth remains pending after cancellation and rejects an unrelated authorization URL',async t=>{
 const {createServer}=await import('node:http');let remoteOrigin;
 const remote=createServer(async(req,res)=>{
  const json=value=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(value));
  if(req.url.startsWith('/.well-known/oauth-protected-resource'))return json({resource:remoteOrigin.replace('http:','https:')+'/mcp',authorization_servers:[remoteOrigin],scopes_supported:['tools:use']});
  if(req.url.startsWith('/.well-known/oauth-authorization-server'))return json({issuer:remoteOrigin,authorization_endpoint:remoteOrigin+'/authorize',token_endpoint:remoteOrigin+'/token',registration_endpoint:remoteOrigin+'/register',response_types_supported:['code'],grant_types_supported:['authorization_code'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none']});
  if(req.url==='/register'){let raw='';for await(const c of req)raw+=c;return json({...JSON.parse(raw),client_id:'synthetic-browser-oauth'});}
  if(req.url.startsWith('/authorize'))return res.writeHead(200,{'Content-Type':'text/html'}).end('<h1>Synthetic authorization</h1>');
  if(req.url==='/mcp')return res.writeHead(401,{'WWW-Authenticate':`Bearer resource_metadata="${remoteOrigin}/.well-known/oauth-protected-resource"`}).end();
  res.writeHead(404).end();
 });
 await new Promise(r=>remote.listen(0,'127.0.0.1',r));remoteOrigin=`http://127.0.0.1:${remote.address().port}`;
 t.after(async()=>{remote.closeAllConnections();await new Promise(r=>remote.close(r));});
 const {page,origin,context}=await fixture(t,{connections:{test_network:{allow_loopback:true}},fetchImpl:(url,init)=>{const target=new URL(url);target.protocol='http:';return fetch(target,init);}});
 await enterGuide(page,origin);
 await page.getByRole('button',{name:'Open account',exact:true}).click();await page.getByRole('button',{name:'Tormie’s connections',exact:true}).click();
 await page.getByText('Add a remote MCP service',{exact:true}).click();await page.getByLabel('Service name',{exact:true}).fill('Synthetic OAuth');await page.getByLabel('Remote HTTPS endpoint',{exact:true}).fill(remoteOrigin.replace('http:','https:')+'/mcp');await page.getByLabel('Authorization',{exact:true}).selectOption('oauth');const adding=page.waitForResponse(response=>response.url().endsWith('/api/v1/connections')&&response.request().method()==='POST');await page.getByRole('button',{name:'Connect service',exact:true}).click();const added=await(await adding).json();assert.equal(added.connection?.status,'authorization_required',JSON.stringify(added));
 await page.locator('.connection-status').filter({hasText:'Authorization required'}).waitFor();
 const link=page.getByRole('link',{name:'Continue authorization',exact:true});await link.waitFor();assert.match(await link.getAttribute('href'),new RegExp('^'+origin.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'/api/v1/connections/oauth/start\\?state='));
 const pending=context.waitForEvent('page');await link.click();const popup=await pending;await popup.waitForLoadState();await popup.close();
 await page.getByRole('button',{name:'Refresh connections',exact:true}).click();await page.locator('.connection-status').filter({hasText:'Authorization required'}).waitFor();assert.equal(await page.getByRole('button',{name:'Run reviewed tool',exact:true}).count(),0);
 await page.route('**/api/v1/connections/*/connect',async route=>{const response=await route.fetch();const value=await response.json();value.authorization_url='https://unrelated.example.invalid/steal';await route.fulfill({response,json:value});});
 await page.getByRole('button',{name:'Authorize',exact:true}).click();await page.getByText('The authorization link was not accepted. Refresh or reconnect the service.',{exact:true}).waitFor();
 assert.equal(await page.locator('a[href*="unrelated.example"]').count(),0);
});

test('a short phone viewport keeps the first-record draft and ordinary chat distinct and usable',async t=>{
 const {page,origin,app,user}=await fixture(t);
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(app,user);
 await page.setViewportSize({width:390,height:520});await page.emulateMedia({reducedMotion:'reduce'});
 await enterGuide(page,origin);await page.getByRole('button',{name:'Write my first note',exact:true}).click();
 const input=page.getByLabel('Your first record',{exact:true});await input.fill('Synthetic small-screen draft.');
 await page.screenshot({path:resolve('.local/onboarding/mobile-record-draft-short.png')});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
 await page.getByLabel('Conversation input',{exact:true}).fill('Synthetic question, not a record.');
 await page.getByRole('button',{name:'Send',exact:true}).click();await page.locator('.message.user').waitFor();
 assert.equal(await input.inputValue(),'Synthetic small-screen draft.');assert.equal(app.store.listRecords(user.id).records.length,0);
 await page.getByRole('button',{name:'Save my first note',exact:true}).click();await page.getByText('Your first note is saved.',{exact:true}).waitFor();assert.equal(app.store.listRecords(user.id).records[0].text,'Synthetic small-screen draft.');
});
