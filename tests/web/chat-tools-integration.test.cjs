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
 let sawContactState=false;
 const fixture=await chatToolsFixture(({body,results,call})=>{
   const lastUser=[...body.messages].reverse().find(message=>message.role==='user');
   const text=typeof lastUser?.content==='string'?lastUser.content:'';
   if(text.includes('What do I remember about Jules')){
     const envelope=body.messages.find(message=>message.role==='user'&&typeof message.content==='string'&&
       message.content.startsWith('Latest current state of editable conversation cards'));
     assert.ok(envelope,'The contact edit enters the next model turn');
     const cards=JSON.parse(envelope.content.slice(envelope.content.indexOf('\n')+1));
     const card=cards.find(item=>item.kind==='contact');
     assert.match(card.profile.memory,/We run together on Fridays/);
     assert.doesNotMatch(card.profile.memory,/We also share books/);
     sawContactState=true;
     return {content:'You remember your Friday runs together.'};
   }
   if(!results.length){
     assert.ok(body.tools.some(t=>t.function.name==='tormie_contacts_search'));
     return call('tormie_contacts_search',{query:'Jules'});
   }
   if(results.length===1)return call('tormie_contact_propose',{search_id:JSON.parse(results[0].content).result.search_id,
     changes:{name:'Jules',relationship:'Friend',tags:['Running'],memory:'We met at the river trail.'}});
   return {content:'Please review the contact.'};
 },{input_budget:60000});
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await fixture.close()});
 const context=await browser.newContext({viewport:{width:1220,height:880},serviceWorkers:'block'});
 const signed=await context.request.post(fixture.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-contacts@example.invalid',password:'synthetic-password',client:'web'}});
 const {user}=await signed.json();
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(fixture.app,user);
 const page=await context.newPage();
 page.setDefaultTimeout(30000);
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
 assert.equal(await card.locator('[data-contact="undo"]').count(),0);
 await card.locator('[data-contact="edit"]').click();
 const editMemory=card.getByRole('textbox',{name:'Memory'});
 await editMemory.waitFor();
 assert.equal(await editMemory.inputValue(),revised);
 await editMemory.fill('A discarded contact draft.');
 await editMemory.press('Escape');
 await editMemory.waitFor({state:'detached'});
 assert.equal(await card.locator('[data-contact="edit"]').count(),1);
 assert.equal(search()[0].profile.notes,revised);
 assert.ok((await card.textContent()).includes(revised));
 await card.locator('[data-contact="edit"]').click();
 await editMemory.waitFor();
 assert.equal(await editMemory.inputValue(),revised);
 const expanded='We met at the river trail.\nWe run together on Fridays.\nWe also share books.';
 await editMemory.fill(expanded);
 await editMemory.press('Control+Enter');
 await card.locator('[data-contact="undo"]').waitFor();
 assert.equal(search()[0].profile.notes,expanded);
 await card.locator('[data-contact="undo"]').click();
 await card.locator('[data-contact="undo"]').waitFor({state:'detached'});
 assert.equal(search()[0].profile.notes,revised);
 await page.reload();
 await chat.locator('[data-contact-state=saved]').waitFor();
 assert.equal(await card.locator('[data-contact="undo"]').count(),0);
 assert.equal(await card.locator('[data-contact="edit"]').count(),1);
 assert.ok((await card.textContent()).includes(revised));
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('What do I remember about Jules?');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 await chat.getByText('You remember your Friday runs together.',{exact:true}).waitFor();
 assert.equal(sawContactState,true);
 const removed=search()[0];
 fixture.app.library.collections.write(user.id,'remove',{id:removed.target.id,expected_revision:removed.target.revision},'owner');
 await page.reload();
 await page.waitForFunction(()=>!document.querySelector('.people-card'));
});

test('Chat turns a Library write into an editable collection card with undo, conflict reload and dismiss',async t=>{
 const {chatToolsFixture}=await import('../../apps/ios/Tests/chat-tools-fixture.mjs');
 let sawCardState=false;
 const fixture=await chatToolsFixture(({body,results,call})=>{
  const lastUser=[...body.messages].reverse().find(message=>message.role==='user');
  const text=typeof lastUser?.content==='string'?lastUser.content:'';
  if(text.includes('What did I rate')){
   const envelope=body.messages.find(message=>message.role==='user'&&typeof message.content==='string'&&
     message.content.startsWith('Latest current state of editable conversation cards'));
   assert.ok(envelope,'The next turn receives the latest card state envelope');
   const cards=JSON.parse(envelope.content.slice(envelope.content.indexOf('\n')+1));
   const card=cards.find(item=>item.kind==='collection');
   assert.equal(card.profile.fields.stars,5);
   assert.equal(card.profile.fields.status,'Watching');
   assert.match(card.profile.fields.impression,/train scene/);
   sawCardState=true;
   return {content:'You rated it 5 stars.'};
  }
  if(!results.length){
   assert.ok(body.tools.some(tool=>tool.function.name==='tormie_collection_log_film'),'The built-in Agent sees the collection tool');
   return call('tormie_collection_log_film',{title:'Spirited Away',status:'Watched',stars:4,impression:'Loved the score.',artwork:'Rain'});
  }
  return {content:'Logged Spirited Away in Films.'};
 },{input_budget:60000});
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await fixture.close();});
 const context=await browser.newContext({viewport:{width:1220,height:900},serviceWorkers:'block'});
 const signed=await context.request.post(fixture.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-films@example.invalid',password:'synthetic-password',client:'web'}});
 const {user}=await signed.json();
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(fixture.app,user);
 const page=await context.newPage();
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(fixture.origin+'/?view=chat');
 const chat=page.locator('.account-conversation');
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('I watched Spirited Away. Four stars, and I loved the score.');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 const card=chat.locator('.collection-card');
 await card.waitFor();
 assert.equal(await card.getAttribute('data-collection-card-state'),'saved');
 assert.match(await card.innerText(),/Spirited Away/);
 assert.match(await card.innerText(),/Loved the score\./);
 assert.equal(await card.locator('[data-collection-quick="status"][aria-pressed="true"]').innerText(),'Watched');
 assert.equal(await card.locator('[data-collection-quick="stars"][aria-pressed="true"]').count(),4);
 const list=()=>fixture.app.library.collections.browse(user.id,{category:'film',title:'Spirited Away'},fixture.app.library.collections.types(user.id),'owner').items;
 assert.equal(list()[0].fields.stars,4);
 await card.locator('[data-collection-quick="stars"][data-value="5"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('.collection-card [data-collection-quick="stars"][aria-pressed="true"]').length===5);
 assert.equal(list()[0].fields.stars,5);
 assert.equal(await card.locator('[data-collection-action="undo"]').count(),1);
 await card.locator('[data-collection-action="undo"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('.collection-card [data-collection-quick="stars"][aria-pressed="true"]').length===4);
 assert.equal(list()[0].fields.stars,4);
 assert.equal(await card.locator('[data-collection-action="undo"]').count(),0);
 await card.locator('[data-collection-action="edit"]').click();
 const form=card.locator('form.collection-editor');
 await form.waitFor();
 const impression=form.locator('[data-field="impression"]');
 await impression.fill('A discarded impression.');
 await impression.press('Escape');
 await form.waitFor({state:'detached'});
 assert.match(await card.innerText(),/Loved the score\./);
 assert.doesNotMatch(await card.innerText(),/A discarded impression\./);
 assert.equal(list()[0].fields.impression,'Loved the score.');
 await card.locator('[data-collection-action="edit"]').click();
 await form.waitFor();
 assert.equal(await form.locator('[data-field="impression"]').inputValue(),'Loved the score.');
 await form.locator('[data-field="impression"]').fill('The train scene stayed with me.');
 await form.locator('[data-field="status"]').selectOption('Watching');
 await form.locator('[data-field="stars"]').selectOption('5');
 await form.locator('[data-field="artwork"]').selectOption('Eclipse');
 await form.locator('[data-field="impression"]').press('Control+Enter');
 await form.waitFor({state:'detached'});
 assert.match(await card.innerText(),/The train scene stayed with me\./);
 assert.equal(await card.locator('[data-collection-quick="status"][aria-pressed="true"]').innerText(),'Watching');
 assert.equal(list()[0].fields.status,'Watching');
 assert.equal(list()[0].fields.stars,5);
 assert.equal(list()[0].fields.artwork,'Eclipse');
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('What did I rate Spirited Away?');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 await chat.getByText('You rated it 5 stars.',{exact:true}).waitFor();
 assert.equal(sawCardState,true);
 const entry=list()[0];
 fixture.app.library.collections.write(user.id,'put',{category:'film',title:'Spirited Away',id:entry.id,
   expected_revision:entry.revision,summary:'External change',fields_json:JSON.stringify({status:'Watched',stars:3,impression:'External change'})},'owner');
 await card.locator('[data-collection-action="edit"]').click();
 await form.waitFor();
 await form.locator('[data-field="impression"]').fill('My local change.');
 await form.locator('[data-collection-action="save"]').click();
 await card.locator('.collection-conflict').waitFor();
 assert.equal(await form.locator('[data-field="impression"]').inputValue(),'My local change.');
 await card.locator('[data-collection-action="refresh"]').click();
 await card.locator('.collection-conflict').waitFor({state:'detached'});
 assert.equal(await form.locator('[data-field="impression"]').inputValue(),'External change');
 assert.equal(await form.locator('[data-field="status"]').inputValue(),'Watched');
 await form.locator('[data-collection-action="cancel"]').click();
 await form.waitFor({state:'detached'});
 assert.match(await card.innerText(),/External change/);
 await card.locator('[data-collection-action="dismiss"]').click();
 await page.waitForFunction(()=>document.querySelector('.collection-card')?.dataset.collectionCardState==='dismissed');
 assert.match(await card.innerText(),/Spirited Away/);
 await page.reload();
 await chat.locator('.collection-card').waitFor();
 assert.equal(await chat.locator('.collection-card').getAttribute('data-collection-card-state'),'dismissed');
 assert.equal(list().length,1);
 assert.deepEqual(errors,[]);
});

test('Chat proposes a personal Memory card that can be edited, saved, corrected and undone before the next turn uses it',async t=>{
 const {chatToolsFixture}=await import('../../apps/ios/Tests/chat-tools-fixture.mjs');
 let sawMemory=false;
 const fixture=await chatToolsFixture(({body,results,call})=>{
  const lastUser=[...body.messages].reverse().find(message=>message.role==='user');
  const text=typeof lastUser?.content==='string'?lastUser.content:'';
  if(text.includes('What do you remember about herbs')){
   assert.ok(body.messages.some(message=>message.role==='user'&&typeof message.content==='string'&&
     message.content.includes('Personal context shared by the owner')&&message.content.includes('I avoid cilantro in food.')));
   const envelope=body.messages.find(message=>message.role==='user'&&typeof message.content==='string'&&
     message.content.startsWith('Latest current state of editable conversation cards'));
   assert.ok(envelope,'The Memory card state enters the next model turn');
   const cards=JSON.parse(envelope.content.slice(envelope.content.indexOf('\n')+1));
   const memoryCard=cards.find(item=>item.kind==='memory');
   assert.ok(memoryCard,'The envelope carries the Memory card');
   assert.equal(memoryCard.state,'saved');
   assert.equal(memoryCard.profile.value,'I avoid cilantro in food.');
   assert.equal(memoryCard.profile.section,'ongoing');
   assert.ok(memoryCard.target&&Number.isInteger(memoryCard.target.revision));
   sawMemory=true;
   return {content:'You avoid cilantro in food.'};
  }
  if(!results.length){
   assert.ok(body.tools.some(tool=>tool.function.name==='tormie_personal_memory_propose'),'The explicit remember request exposes the Memory tool');
   return call('tormie_personal_memory_propose',{value:'I do not eat cilantro.',section:'ongoing'});
  }
  return {content:'Please review this Memory before I keep it.'};
 },{input_budget:60000});
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await fixture.close();});
 const context=await browser.newContext({viewport:{width:1100,height:900},serviceWorkers:'block'});
 const signed=await context.request.post(fixture.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-memory-card@example.invalid',password:'synthetic-password',client:'web'}});
 const {user}=await signed.json();
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(fixture.app,user);
 const page=await context.newPage();page.setDefaultTimeout(30000);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(fixture.origin+'/?view=chat');
 const chat=page.locator('.account-conversation');
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('Remember that I do not eat cilantro.');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 const card=chat.locator('.memory-card');
 await card.waitFor();
 assert.equal(await card.getAttribute('data-memory-card-state'),'pending');
 assert.equal(await card.locator('[data-memory-field="value"]').inputValue(),'I do not eat cilantro.');
 assert.equal(await card.locator('[data-memory-field="section"]').inputValue(),'ongoing');
 await card.locator('[data-memory-field="value"]').fill('I avoid cilantro in food.');
 await card.locator('[data-memory-action="save"]').click();
 await card.locator('[data-memory-action="edit"]').waitFor();
 assert.equal(await card.getAttribute('data-memory-card-state'),'saved');
 const items=()=>fixture.app.store.personalMemory.inspect(user.id).items.map(item=>item.value);
 assert.ok(items().includes('I avoid cilantro in food.'));
 assert.equal(await card.locator('[data-memory-action="undo"]').count(),0);
 await card.locator('[data-memory-action="edit"]').click();
 const editValue=card.locator('[data-memory-field="value"]');
 await editValue.fill('I avoid cilantro in food and strongly prefer parsley.');
 await editValue.press('Escape');
 await editValue.waitFor({state:'detached'});
 assert.equal(await card.locator('[data-memory-action="edit"]').count(),1);
 assert.match(await card.innerText(),/I avoid cilantro in food\./);
 assert.ok(!items().includes('I avoid cilantro in food and strongly prefer parsley.'));
 await card.locator('[data-memory-action="edit"]').click();
 await editValue.waitFor();
 assert.equal(await editValue.inputValue(),'I avoid cilantro in food.');
 await editValue.fill('I avoid cilantro in food and strongly prefer parsley.');
 await editValue.press('Control+Enter');
 await card.locator('[data-memory-action="undo"]').waitFor();
 assert.ok(items().includes('I avoid cilantro in food and strongly prefer parsley.'));
 await card.locator('[data-memory-action="undo"]').click();
 await card.locator('[data-memory-action="undo"]').waitFor({state:'detached'});
 assert.ok(items().includes('I avoid cilantro in food.'));
 assert.ok(!items().includes('I avoid cilantro in food and strongly prefer parsley.'));
 await page.reload();
 await chat.locator('[data-memory-card-state="saved"]').waitFor();
 assert.match(await chat.locator('.memory-card').innerText(),/I avoid cilantro in food\./);
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('What do you remember about herbs?');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 await chat.getByText('You avoid cilantro in food.',{exact:true}).waitFor();
 assert.equal(sawMemory,true);
 assert.deepEqual(errors,[]);
});

test('two collection cards for the same entry converge after an edit and reload',async t=>{
 const {chatToolsFixture}=await import('../../apps/ios/Tests/chat-tools-fixture.mjs');
 let created=null,secondCalled=false;
 const fixture=await chatToolsFixture(({body,results,call})=>{
  const lastUser=[...body.messages].reverse().find(message=>message.role==='user');
  const text=typeof lastUser?.content==='string'?lastUser.content:'';
  if(text.includes('another impression')){
   if(!secondCalled){
    secondCalled=true;
    return call('tormie_collection_put',{category:'film',title:'Spirited Away',id:created.id,
      expected_revision:created.revision,summary:'Second impression',fields_json:JSON.stringify({status:'Watched',stars:4,impression:'Second impression.'})});
   }
   return {content:'Added the second impression.'};
  }
  if(!created){
   if(!results.length)return call('tormie_collection_log_film',{title:'Spirited Away',status:'Watched',stars:3,impression:'First impression.'});
   created=JSON.parse(results.at(-1).content).result;
  }
  return {content:'Logged the first impression.'};
 },{input_budget:60000});
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await fixture.close();});
 const context=await browser.newContext({viewport:{width:1100,height:900},serviceWorkers:'block'});
 const signed=await context.request.post(fixture.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-card-sync@example.invalid',password:'synthetic-password',client:'web'}});
 const {user}=await signed.json();
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(fixture.app,user);
 const page=await context.newPage();page.setDefaultTimeout(30000);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(fixture.origin+'/?view=chat');
 const chat=page.locator('.account-conversation');
 const send=async text=>{
  await chat.getByRole('textbox',{name:'Message',exact:true}).fill(text);
  await chat.getByRole('button',{name:'Send',exact:true}).click();
 };
 await send('I watched Spirited Away.');
 await chat.locator('.collection-card').waitFor();
 await chat.locator('.collection-card').getByText('First impression.',{exact:true}).waitFor();
 await send('Log another impression of this film.');
 await page.waitForFunction(()=>document.querySelectorAll('.collection-card').length===2);
 const latest=chat.locator('.collection-card').last();
 await latest.getByText('Second impression.',{exact:true}).waitFor();
 await latest.locator('[data-collection-action="edit"]').click();
 const form=latest.locator('form.collection-editor');
 await form.waitFor();
 await form.locator('[data-field="impression"]').fill('Final shared impression.');
 await form.locator('[data-field="stars"]').selectOption('5');
 await form.locator('[data-collection-action="save"]').click();
 await form.waitFor({state:'detached'});
 await page.waitForFunction(()=>[...document.querySelectorAll('.collection-card')].every(card=>card.textContent.includes('Final shared impression.')));
 await page.reload();
 await page.waitForFunction(()=>document.querySelectorAll('.collection-card').length===2);
 for(const card of await chat.locator('.collection-card').all()){
  assert.match(await card.innerText(),/Final shared impression\./);
  assert.equal(await card.locator('[data-collection-quick="stars"][aria-pressed="true"]').count(),5);
 }
 const entry=fixture.app.library.collections.browse(user.id,{category:'film',title:'Spirited Away'},fixture.app.library.collections.types(user.id),'owner').items[0];
 fixture.app.library.collections.write(user.id,'remove',{id:entry.id,expected_revision:entry.revision},'owner');
 await page.reload();
 await page.waitForFunction(()=>document.querySelectorAll('.collection-card').length===0);
 assert.deepEqual(errors,[]);
});

test('a Book collection card edits its status and impression with the book schema',async t=>{
 const {chatToolsFixture}=await import('../../apps/ios/Tests/chat-tools-fixture.mjs');
 const fixture=await chatToolsFixture(({body,results,call})=>{
  if(!results.length){
   assert.ok(body.tools.some(tool=>tool.function.name==='tormie_collection_put'),'The book request exposes collection tools');
   return call('tormie_collection_put',{category:'book',title:'Piranesi',summary:'Reading it slowly.',
     fields_json:JSON.stringify({status:'Reading',impression:'Reading it slowly.',stars:8,artwork:'Synthetic cover'})});
  }
  return {content:'Added Piranesi to Books.'};
 },{input_budget:60000});
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await fixture.close();});
 const context=await browser.newContext({viewport:{width:1100,height:900},serviceWorkers:'block'});
 const signed=await context.request.post(fixture.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-book-card@example.invalid',password:'synthetic-password',client:'web'}});
 const {user}=await signed.json();
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(fixture.app,user);
 const books=fixture.app.library.collections.types(user.id).find(type=>type.id==='book');
 fixture.app.library.collections.define(user.id,{...books,category:books.id,expected_revision:books.revision,
  fields:[...books.fields,{key:'stars',type:'number',label:'Score'},{key:'artwork',type:'text',label:'Cover'}]},'owner');
 const page=await context.newPage();page.setDefaultTimeout(30000);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(fixture.origin+'/?view=chat');
 const chat=page.locator('.account-conversation');
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('Add Piranesi to my books as currently reading.');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 const card=chat.locator('.collection-card');
 await card.waitFor();
 assert.match(await card.innerText(),/Books/);
 assert.match(await card.innerText(),/Piranesi/);
 assert.match(await card.innerText(),/Reading it slowly\./);
 const list=()=>fixture.app.library.collections.browse(user.id,{category:'book',title:'Piranesi'},fixture.app.library.collections.types(user.id),'owner').items;
 assert.equal(list()[0].fields.status,'Reading');
 await card.locator('[data-collection-action="edit"]').click();
 const form=card.locator('form.collection-editor');
 await form.waitFor();
 assert.equal(await form.locator('[data-field="status"]').inputValue(),'Reading');
 await form.locator('[data-field="status"]').selectOption('Read');
 await form.locator('[data-field="impression"]').fill('An endless house of statues.');
 await form.locator('[data-collection-action="save"]').click();
 await form.waitFor({state:'detached'});
 assert.equal(list()[0].fields.status,'Read');
 assert.equal(list()[0].fields.impression,'An endless house of statues.');
 assert.equal(list()[0].fields.stars,8);
 assert.equal(list()[0].fields.artwork,'Synthetic cover');
 assert.match(await card.innerText(),/An endless house of statues\./);
 await card.locator('[data-collection-action="undo"]').waitFor();
 assert.deepEqual(errors,[]);
});

test('a custom category card renders and edits its typed fields end to end',async t=>{
 const {chatToolsFixture}=await import('../../apps/ios/Tests/chat-tools-fixture.mjs');
 let category=null,put=false;
 const fixture=await chatToolsFixture(({body,results,call})=>{
  if(!results.length){
   assert.ok(body.tools.some(tool=>tool.function.name==='tormie_collection_define'),'The collection request exposes category tools');
   return call('tormie_collection_define',{name:'Cafés',layout:'list',fields:[
     {key:'drink',label:'Drink',type:'text'},{key:'price',label:'Price',type:'number'},
     {key:'visited',label:'Visited',type:'date'},{key:'favorite',label:'Favorite',type:'boolean'}],template:''});
  }
  if(!category){
   category=JSON.parse(results.at(-1).content).result;
   return call('tormie_collection_put',{category:category.id,title:'Maple Café',summary:'A latte by the window.',
     fields_json:JSON.stringify({drink:'latte',price:6.5,visited:'2026-12-30',favorite:true})});
  }
  if(!put){put=true;return {content:'Added Maple Café to your collection.'};}
  return {content:'Added Maple Café.'};
 },{input_budget:60000});
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await fixture.close();});
 const context=await browser.newContext({viewport:{width:1100,height:900},serviceWorkers:'block'});
 const signed=await context.request.post(fixture.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-custom-card@example.invalid',password:'synthetic-password',client:'web'}});
 const {user}=await signed.json();
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(fixture.app,user);
 const page=await context.newPage();page.setDefaultTimeout(30000);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(fixture.origin+'/?view=chat');
 const chat=page.locator('.account-conversation');
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('Add a café to my collection.');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 const card=chat.locator('.collection-card');
 await card.waitFor();
 assert.match(await card.innerText(),/Cafés/);
 assert.match(await card.innerText(),/Maple Café/);
 assert.match(await card.innerText(),/A latte by the window\./);
 assert.match(await card.innerText(),/latte/);
 assert.match(await card.innerText(),/6\.5/);
 assert.match(await card.innerText(),/Yes/);
 const fields=()=>fixture.app.library.collections.browse(user.id,{category:category.id,title:'Maple Café'},fixture.app.library.collections.types(user.id),'owner').items[0].fields;
 assert.deepEqual(fields(),{drink:'latte',price:6.5,visited:'2026-12-30',favorite:true});
 await card.locator('[data-collection-action="edit"]').click();
 const form=card.locator('form.collection-editor');
 await form.waitFor();
 assert.equal(await form.locator('[data-field="drink"]').inputValue(),'latte');
 assert.equal(await form.locator('[data-field="price"]').inputValue(),'6.5');
 assert.equal(await form.locator('[data-field="visited"]').inputValue(),'2026-12-30');
 assert.equal(await form.locator('[data-field="favorite"]').isChecked(),true);
 await form.locator('[data-field="drink"]').fill('oat latte');
 await form.locator('[data-field="price"]').fill('7');
 await form.locator('[data-field="visited"]').fill('2026-12-31');
 await form.locator('[data-field="favorite"]').uncheck();
 await form.locator('[data-collection-action="save"]').click();
 await form.waitFor({state:'detached'});
 assert.deepEqual(fields(),{drink:'oat latte',price:7,visited:'2026-12-31',favorite:false});
 assert.match(await card.innerText(),/oat latte/);
 assert.match(await card.innerText(),/No/);
 assert.deepEqual(errors,[]);
});


test('Chat answers a saved-places question with a Places card that expands its notes and hides unlocated notes',async t=>{
 const {chatToolsFixture}=await import('../../apps/ios/Tests/chat-tools-fixture.mjs');
 let answered=false;
 const fixture=await chatToolsFixture(({body,results,call})=>{
  if(!results.length){
   assert.ok(body.tools.some(tool=>tool.function.name==='tormie_places_summary'),'The chat exposes the Places summary tool');
   return call('tormie_places_summary',{});
  }
  const result=JSON.parse(results[0].content).result;
  assert.equal(result.place_count,1);
  assert.deepEqual(result.place_names,['Kyoto']);
  answered=true;
  return {content:'You saved two notes in Kyoto.'};
 },{input_budget:60000});
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await fixture.close();});
 const context=await browser.newContext({viewport:{width:1100,height:900},serviceWorkers:'block'});
 const signed=await context.request.post(fixture.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-place-card@example.invalid',password:'synthetic-password',client:'web'}});
 const {user}=await signed.json();
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(fixture.app,user);
 const note=(text,city,key)=>fixture.app.store.createRecord(user.id,
   {text,meta:city?{capture_context:{place:{city}}}:{},tags:['#Places']},key);
 note('A quiet morning in Kyoto.','Kyoto','synthetic-place-note-1');
 note('Tea by the river.','Kyoto','synthetic-place-note-2');
 note('No place attached.',null,'synthetic-place-note-3');
 const page=await context.newPage();page.setDefaultTimeout(30000);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(fixture.origin+'/?view=chat');
 const chat=page.locator('.account-conversation');
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('Where have I saved places in my notes?');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 const card=chat.locator('.place-card');
 await card.waitFor();
 assert.equal(answered,true);
 const text=await card.innerText();
 assert.match(text,/Places/);
 assert.match(text,/1 place\n/);
 assert.match(text,/Kyoto/);
 assert.match(text,/2 notes/);
 assert.equal(await card.getByText('No place attached.').count(),0);
 assert.equal(await card.locator('details.place-row[open]').count(),0);
 await card.locator('details.place-row summary').click();
 await card.locator('details.place-row[open]').waitFor();
 assert.equal(await card.locator('.place-note').count(),2);
 assert.equal(await card.locator('.place-note').first().getAttribute('data-place-note-version'),'1');
 await card.getByText('A quiet morning in Kyoto.').waitFor();
 await card.getByText('Tea by the river.').waitFor();
 if(process.env.TORMIE_COLLECTION_SHOTS)await page.screenshot({path:resolve(process.env.TORMIE_COLLECTION_SHOTS,'chat-place.png')});
 await page.reload();
 const reloaded=chat.locator('.place-card');
 await reloaded.waitFor();
 assert.match(await reloaded.innerText(),/2 notes/);
 assert.equal(await reloaded.locator('details.place-row[open]').count(),0);
 await reloaded.locator('details.place-row summary').click();
 await reloaded.locator('details.place-row[open]').waitFor();
 await reloaded.getByText('Tea by the river.').waitFor();
 assert.deepEqual(errors,[]);
});


test('Chat proposes a local Reminder card that saves, survives reload, edits and dismisses',async t=>{
 const {chatToolsFixture}=await import('../../apps/ios/Tests/chat-tools-fixture.mjs');
 let noteID=null,secondTarget=null,sawReminderState=false,sawReminderDismissed=false;
 const fixture=await chatToolsFixture(({body,results,call})=>{
  const lastUser=[...body.messages].reverse().find(message=>message.role==='user');
  const userText=typeof lastUser?.content==='string'?lastUser.content:'';
  if(userText.includes('When will you remind me')){
   const envelope=body.messages.find(message=>message.role==='user'&&typeof message.content==='string'&&message.content.startsWith('Latest current state of editable conversation cards'));
   assert.ok(envelope,'The local reminder state enters the next model turn');
   const cards=JSON.parse(envelope.content.slice(envelope.content.indexOf('\n')+1));
   const reminder=cards.find(item=>item.kind==='reminder');
   assert.ok(reminder,'The envelope carries the reminder card state');
   assert.equal(reminder.state,'saved');
   assert.equal(reminder.source.version,1);
   assert.equal(reminder.at,new Date(secondTarget).toISOString());
   sawReminderState=true;
   return {content:'Your reminder is set.'};
  }
  if(userText.includes('Did you keep that reminder')){
   const envelope=body.messages.find(message=>message.role==='user'&&typeof message.content==='string'&&message.content.startsWith('Latest current state of editable conversation cards'));
   assert.ok(envelope,'The dismissed reminder state enters the next model turn');
   const cards=JSON.parse(envelope.content.slice(envelope.content.indexOf('\n')+1));
   const reminder=cards.find(item=>item.kind==='reminder');
   assert.ok(reminder,'The envelope carries the dismissed reminder card');
   assert.equal(reminder.state,'dismissed');
   assert.equal(reminder.source.version,1);
   sawReminderDismissed=true;
   return {content:'No reminder was saved.'};
  }
  if(!results.length){
   assert.ok(body.tools.some(tool=>tool.function.name==='tormie_reminder_propose'),'The reminder request exposes the Reminder proposal tool');
   return call('tormie_reminder_propose',{record_id:noteID,version:1});
  }
  const result=JSON.parse(results[0].content).result;
  assert.equal(result.status,'ready');
  assert.equal(result.reminder.version,1);
  return {content:'Choose a time in the reminder card below.'};
 },{input_budget:60000});
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();await fixture.close();});
 const context=await browser.newContext({viewport:{width:1100,height:900},serviceWorkers:'block'});
 await context.grantPermissions(['notifications'],{origin:fixture.origin});
 const signed=await context.request.post(fixture.origin+'/api/v1/auth/email/register',{data:{email:'synthetic-reminder-card@example.invalid',password:'synthetic-password',client:'web'}});
 const {user}=await signed.json();
 (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(fixture.app,user);
 const note=fixture.app.store.createRecord(user.id,{text:'Book the Kyoto tea house before the trip.'},'synthetic-reminder-note');
 noteID=note.id;
 const page=await context.newPage();page.setDefaultTimeout(30000);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(fixture.origin+'/?view=chat');
 const chat=page.locator('.account-conversation');
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('Remind me about my Kyoto tea house note.');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 const card=chat.locator('.reminder-card');
 await card.waitFor();
 await chat.getByText('Choose a time in the reminder card below.',{exact:true}).waitFor();
 assert.equal(await card.getAttribute('data-reminder-card-state'),'pending');
 const text=await card.innerText();
 assert.match(text,/Book the Kyoto tea house before the trip\./);
 assert.match(text,/Version 1/);
 if(process.env.TORMIE_COLLECTION_SHOTS)await page.screenshot({path:resolve(process.env.TORMIE_COLLECTION_SHOTS,'chat-reminder.png')});
 const local=ms=>{const d=new Date(ms);const p=n=>String(n).padStart(2,'0');
  return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+'T'+p(d.getHours())+':'+p(d.getMinutes());};
 const input=card.locator('[data-reminder-field="at"]');
 assert.ok((await input.inputValue()).length>=16);
 const firstTarget=local(Date.now()+2*3600000);
 await input.fill(firstTarget);
 await card.locator('[data-reminder-action="save"]').click();
 await chat.locator('.reminder-card[data-reminder-card-state="scheduled"]').waitFor();
 assert.match(await card.innerText(),/Scheduled/);
 assert.match(await card.innerText(),/Saved reminder/);
 if(process.env.TORMIE_COLLECTION_SHOTS)await page.screenshot({path:resolve(process.env.TORMIE_COLLECTION_SHOTS,'chat-reminder-saved.png')});
 await page.reload();
 const reloaded=chat.locator('.reminder-card');
 await reloaded.waitFor();
 await chat.locator('.reminder-card[data-reminder-card-state="scheduled"]').waitFor();
 assert.match(await reloaded.innerText(),/Scheduled/);
 await reloaded.locator('[data-reminder-action="change"]').click();
 await reloaded.locator('[data-reminder-field="at"]').waitFor();
 await reloaded.locator('[data-reminder-field="at"]').fill(local(Date.now()+3*3600000));
 await reloaded.locator('[data-reminder-field="at"]').press('Escape');
 await reloaded.locator('.reminder-when').waitFor();
 assert.equal(await reloaded.locator('[data-reminder-field="at"]').count(),0);
 secondTarget=local(Date.now()+4*3600000);
 await reloaded.locator('[data-reminder-action="change"]').click();
 await reloaded.locator('[data-reminder-field="at"]').fill(secondTarget);
 await reloaded.locator('[data-reminder-field="at"]').press('Control+Enter');
 await reloaded.locator('.reminder-when').waitFor();
 await page.reload();
 await chat.locator('.reminder-card[data-reminder-card-state="scheduled"]').waitFor();
 const edited=chat.locator('.reminder-card');
 await edited.locator('[data-reminder-action="change"]').click();
 assert.equal(await edited.locator('[data-reminder-field="at"]').inputValue(),secondTarget);
 await edited.locator('[data-reminder-field="at"]').press('Escape');
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('When will you remind me about the Kyoto note?');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 await chat.getByText('Your reminder is set.',{exact:true}).waitFor();
 assert.equal(sawReminderState,true);
 await edited.locator('[data-reminder-action="remove"]').click();
 await chat.locator('.reminder-card[data-reminder-card-state="pending"]').waitFor();
 assert.match(await edited.innerText(),/Reminder cancelled\./);
 await edited.locator('[data-reminder-action="dismiss"]').click();
 await chat.locator('.reminder-card[data-reminder-card-state="dismissed"]').waitFor();
 await page.reload();
 await chat.locator('.reminder-card[data-reminder-card-state="dismissed"]').waitFor();
 assert.match(await chat.locator('.reminder-card').innerText(),/Not saved/);
 await chat.getByRole('textbox',{name:'Message',exact:true}).fill('Did you keep that reminder?');
 await chat.getByRole('button',{name:'Send',exact:true}).click();
 await chat.getByText('No reminder was saved.',{exact:true}).waitFor();
 assert.equal(sawReminderDismissed,true);
 assert.deepEqual(errors,[]);
});
