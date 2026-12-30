const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {randomUUID}=require('node:crypto');
const {mkdir}=require('node:fs/promises');
const {resolve}=require('node:path');

async function openReview(t){
 const {chatToolsFixture}=await import('../../apps/ios/Tests/chat-tools-fixture.mjs');const fixture=await chatToolsFixture();
 const browser=await chromium.launch({headless:true});t.after(async()=>{await browser.close();await fixture.close()});
 const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
 const signed=await context.request.post(fixture.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-live-chat@example.invalid',password:'synthetic-password',client:'web'}});assert.equal(signed.status(),201);
 const user=(await signed.json()).user;
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(fixture.app,user);
 const connected=await context.request.post(fixture.origin+'/api/v1/agents/tormie/connections',{data:{name:'Synthetic counter',url:fixture.remoteURL,auth:{type:'none'}},headers:{'Idempotency-Key':randomUUID(),'X-Tormie-User-ID':user.id}});assert.equal(connected.status(),201);
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(fixture.origin+'/?view=chat');await page.locator('.account-conversation').waitFor();
 const conversation=page.locator('.account-conversation');
 await conversation.getByRole('textbox',{name:'Message',exact:true}).fill('Add seven to the synthetic counter.');
 const outgoing=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/v1/messages'&&request.method()==='POST');
 await conversation.getByRole('button',{name:'Send',exact:true}).click();
 assert.equal((await outgoing).headers()['x-tormie-chat-tools'],'1','Only the new client advertises its approval UI support');
 const allow=conversation.getByRole('button',{name:'Allow once',exact:true});await allow.waitFor();assert.equal(fixture.calls,0);
 assert.equal(await conversation.getByRole('button',{name:'Stop reply'}).count(),0);
 return {page,conversation,fixture,user,allow,errors};
}

test('real chat discovers a local MCP tool and resumes only after visible consent',async t=>{
 const {page,conversation,fixture,user,allow,errors}=await openReview(t);
 await conversation.getByRole('textbox',{name:'Message',exact:true}).fill('Synthetic draft remains through consent.');
 await allow.click();await conversation.getByText('The connected synthetic counter is now 7.',{exact:true}).waitFor();assert.equal(fixture.calls,1);
 assert.equal(await conversation.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Synthetic draft remains through consent.');
 await mkdir(resolve('.local/chat-tools'),{recursive:true});await page.screenshot({path:resolve('.local/chat-tools/web-real-mcp-result.png')});
 await conversation.getByRole('textbox',{name:'Message',exact:true}).fill('A second synthetic request.');await conversation.getByRole('button',{name:'Send',exact:true}).click();await conversation.getByRole('button',{name:'Decline',exact:true}).click();
 await conversation.getByText('The synthetic request was declined; no tool was run.',{exact:true}).waitFor();assert.equal(fixture.calls,1);
 assert.equal(fixture.app.store.listRecords(user.id).records.length,0);assert.equal(fixture.app.store.listMessages(user.id).messages.filter(m=>m.role==='user').length,2);assert.deepEqual(errors,[]);
});

test('remembering exact MCP arguments and restoring Ask every time survives a reload',async t=>{
 const {page,conversation,fixture,user,allow,errors}=await openReview(t);
 const send=async text=>{
  await conversation.getByRole('textbox',{name:'Message',exact:true}).fill(text);
  await conversation.getByRole('button',{name:'Send',exact:true}).click();
 };
 assert.equal(await allow.isVisible(), true);
 assert.equal(await conversation.getByRole('button',{name:'Always allow',exact:true}).isVisible(),true);
 assert.equal(await conversation.locator('select[data-permission]').count(),0);
 assert.equal(await conversation.locator('.chat-tool-arguments[open]').count(),0);
 assert.equal(fixture.calls,0);
 await conversation.getByRole('button',{name:'Always allow',exact:true}).click();
 const result=conversation.getByText('The connected synthetic counter is now 7.',{exact:true});
 await result.waitFor();
 assert.equal(fixture.calls,1);
 assert.equal(fixture.app.runs.permissions.list(user.id).length,1);
 await send('Repeat the synthetic request.');
 await result.nth(1).waitFor();
 assert.equal(fixture.calls,2);
 await page.getByRole('button',{name:'Sources',exact:true}).first().click();
 await page.getByRole('button',{name:'Saved permissions'}).click();
 await page.getByRole('button',{name:'Ask every time'}).click();
 await page.getByText(/No saved permissions/).waitFor();
 assert.equal(fixture.app.runs.permissions.list(user.id).length,0);
 await page.reload();
 await send('Test after revocation.');
 await allow.waitFor();
 assert.equal(fixture.calls,2);
 assert.deepEqual(errors,[]);
});

test('Settings restores a saved Chat permission to Ask every time without invoking the service',async t=>{
 const {page,conversation,fixture,user,allow,errors}=await openReview(t);
 page.setDefaultTimeout(10000);
 assert.equal(await conversation.getByRole('button',{name:'Allow for task'}).isVisible(),true);
 await conversation.getByRole('button',{name:'Always allow',exact:true}).click();
 await conversation.getByText('The connected synthetic counter is now 7.',{exact:true}).waitFor();
 await page.locator('.account-row[data-desktop-route="settings"]').click();
 await page.locator('#as-nav-permissions').click();
 const saved=page.locator('[data-saved-permissions]');
 await saved.getByText(/Synthetic counter/).waitFor();
 await saved.getByRole('button',{name:'Ask every time'}).click();
 await saved.getByText(/No saved permissions/).waitFor();
 assert.deepEqual(fixture.app.runs.permissions.list(user.id),[]);
 await page.goto(fixture.origin+'/?view=chat');
 await conversation.getByRole('textbox',{name:'Message',exact:true}).fill('Repeat after revocation from Settings.');
 await conversation.getByRole('button',{name:'Send',exact:true}).click();
 await allow.waitFor();
 assert.equal(fixture.calls,1);
 assert.deepEqual(errors,[]);
});

test('Chat presents an editable contact before saving and restores its receipt',async t=>{
 const {chatToolsFixture}=await import('../../apps/ios/Tests/chat-tools-fixture.mjs');
 const fixture=await chatToolsFixture(({body,results,call})=>{
   if(!results.length){
     assert.ok(body.tools.some(t=>t.function.name==='tormie_contacts_search'));
     return call('tormie_contacts_search',{query:'Jules'});
   }
   if(results.length===1)return call('tormie_contact_propose',{search_id:JSON.parse(results[0].content).result.search_id,
     changes:{name:'Jules',relationship:'Friend',tags:['Running'],memory:'We met at the river trail.'}});
   return {content:'Please review the contact.'};
 });
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await fixture.close()});
 const context=await browser.newContext({viewport:{width:1220,height:880},serviceWorkers:'block'});
 const signed=await context.request.post(fixture.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-contacts@example.invalid',password:'synthetic-password',client:'web'}});
 const {user}=await signed.json();
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(fixture.app,user);
 const page=await context.newPage();
 page.setDefaultTimeout(12000);
 await page.goto(fixture.origin+'/?view=chat');
 const chat=page.locator('.account-conversation');
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('Add my friend Jules as a contact. Tag Running. We met at the river trail.');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 const card=chat.locator('.people-card');
 await card.waitFor();
 const search=()=>fixture.app.library.contacts.search(user.id,{query:'Jules'}).items;
 assert.equal(search().length,0);
 if(process.env.TORMIE_COLLECTION_SHOTS)await page.screenshot({path:resolve(process.env.TORMIE_COLLECTION_SHOTS,'chat-contact.png')});
 const memory=card.getByRole('textbox',{name:'Memory'});
 assert.equal(await memory.inputValue(),'We met at the river trail.');
 const revised='We met at the river trail.\nWe run together on Fridays.';
 await memory.fill(revised);
 await card.locator('[type=submit]').click();
 await chat.locator('[data-contact-state=saved]').waitFor();
 assert.equal(search()[0].profile.notes,revised);
 await page.reload();
 await chat.locator('[data-contact-state=saved]').waitFor();
 assert.equal(await card.locator('button').count(),0);
 assert.ok((await card.textContent()).includes(revised));
});
