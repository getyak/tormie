const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {randomUUID}=require('node:crypto');
const {mkdir}=require('node:fs/promises');
const {resolve}=require('node:path');

test('real chat discovers a local MCP tool and resumes only after visible consent',async t=>{
 const {chatToolsFixture}=await import('../../apps/ios/Tests/chat-tools-fixture.mjs');const fixture=await chatToolsFixture();
 const browser=await chromium.launch({headless:true});t.after(async()=>{await browser.close();await fixture.close()});
 const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
 const signed=await context.request.post(fixture.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-live-chat@example.invalid',password:'synthetic-password',client:'web'}});assert.equal(signed.status(),201);
 const user=(await signed.json()).user;
 const connected=await context.request.post(fixture.origin+'/api/v1/agents/tormie/connections',{data:{name:'Synthetic counter',url:fixture.remoteURL,auth:{type:'none'}},headers:{'Idempotency-Key':randomUUID(),'X-Tormie-User-ID':user.id}});assert.equal(connected.status(),201);
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(fixture.origin+'/?view=chat');await page.getByRole('button',{name:'Skip for now',exact:true}).click();
 await page.locator('#chatInput').fill('Add seven to the synthetic counter.');
 const outgoing=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/v1/messages'&&request.method()==='POST');
 await page.getByRole('button',{name:'Send',exact:true}).click();
 assert.equal((await outgoing).headers()['x-tormie-chat-tools'],'1','Only the new client advertises its approval UI support');
 const allow=page.getByRole('button',{name:'Allow once',exact:true});await allow.waitFor();assert.equal(fixture.calls,0);
 await page.locator('#chatInput').fill('Synthetic draft remains through consent.');
 await allow.click();await page.getByText('The connected synthetic counter is now 7.',{exact:true}).waitFor();assert.equal(fixture.calls,1);
 assert.equal(await page.locator('#chatInput').inputValue(),'Synthetic draft remains through consent.');
 await mkdir(resolve('.local/chat-tools'),{recursive:true});await page.screenshot({path:resolve('.local/chat-tools/web-real-mcp-result.png')});
 await page.locator('#chatInput').fill('A second synthetic request.');await page.getByRole('button',{name:'Send',exact:true}).click();await page.getByRole('button',{name:'Decline',exact:true}).click();
 await page.getByText('The synthetic request was declined; no tool was run.',{exact:true}).waitFor();assert.equal(fixture.calls,1);
 assert.equal(fixture.app.store.listRecords(user.id).records.length,0);assert.equal(fixture.app.store.listMessages(user.id).messages.filter(m=>m.role==='user').length,2);assert.deepEqual(errors,[]);
});
