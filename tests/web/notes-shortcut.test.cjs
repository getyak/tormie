const {test}=require('node:test');
const assert=require('node:assert/strict');
const {workspace}=require('./helpers/workspace.cjs');
const {randomUUID}=require('node:crypto');
const {join}=require('node:path');

async function notes(t,width=1440){
 const f=await workspace(t,{count:3,viewport:{width,height:860}});
 await f.context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,record_tags:true,shared_library:true,conversation_context_management:true,focused_card_discussions:true,shared_agent_conversation:true,ai:false}}}));
 await f.context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'}]}}));
 await f.context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await f.page.reload();
 await f.page.getByRole('region',{name:'Saved notes'}).locator('[data-record]').first().waitFor();
 return f;
}
for(const width of [1440,390,375])test(`Notes search hint, mouse and keyboard preserve writing at ${width}px`,async t=>{
 const {page,calls}=await notes(t,width);
 const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 await page.locator('[data-capture-rest]').click();
 const capture=page.getByRole('textbox',{name:'New record',exact:true});
 await capture.fill('Synthetic unsent note for shortcut QA.');
 assert.equal(await search.getAttribute('placeholder'),'⌘K');
 assert.equal(await search.getAttribute('aria-keyshortcuts'),'Meta+K Control+K');
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,`web-hint-${width}.png`)});
 const resting=await search.boundingBox();
 await search.click();
 assert.ok((await search.boundingBox()).width>resting.width+20,'Focus expands the search');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await capture.click();
 await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await search.evaluate(node=>node.blur());await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true,'A Notes window with body focus accepts the shortcut');
 await search.fill('note 2');await search.press('Enter');
 await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===1);
 await capture.click();
 assert.ok((await search.boundingBox()).width>resting.width+20,'An active query stays readable');
 await search.click();
 await search.press('Escape');
 assert.equal(await search.inputValue(),'');
 await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===3);
 await capture.click();
 assert.ok(Math.abs((await search.boundingBox()).width-resting.width)<2,'Empty search contracts after blur');
 await page.keyboard.press('Control+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic unsent note for shortcut QA.');
 assert.equal(calls.some(call=>call.endpoint==='/messages'&&call.method==='POST'),false);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,`web-focused-${width}.png`)});
});

test('Notes leaves composed, modified, handled and modal shortcuts alone',async t=>{
 const {page}=await notes(t);
 await page.locator('[data-capture-rest]').click();
 const capture=page.getByRole('textbox',{name:'New record',exact:true});
 for(const detail of [{isComposing:true},{keyCode:229},{shiftKey:true},{altKey:true},{ctrlKey:true},{repeat:true},{handled:true}]){
  await capture.click();
  const result=await capture.evaluate((node,detail)=>{
   const {handled,...init}=detail,event=new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true,...init});
   if(handled)event.preventDefault();node.dispatchEvent(event);
   return document.activeElement===node;
  },detail);
  assert.equal(result,true,JSON.stringify(detail));
 }
 await capture.dispatchEvent('compositionstart');await page.keyboard.press('Meta+k');
 assert.equal(await capture.evaluate(node=>node===document.activeElement),true);
 await capture.dispatchEvent('compositionend');
 await page.evaluate(()=>{const dialog=document.createElement('dialog');dialog.setAttribute('aria-label','Synthetic Ask AI');dialog.innerHTML='<textarea aria-label="Synthetic AI draft">Synthetic unsent AI draft.</textarea>';document.querySelector('.common-desktop-root').append(dialog);dialog.show();dialog.querySelector('textarea').focus();});
 const ai=page.getByRole('textbox',{name:'Synthetic AI draft'});
 await page.keyboard.press('Meta+k');
 assert.equal(await ai.evaluate(node=>node===document.activeElement),true);
 assert.equal(await ai.inputValue(),'Synthetic unsent AI draft.');
 await page.evaluate(()=>document.querySelector('dialog[aria-label="Synthetic Ask AI"]').remove());
});

test('Product 09 opens the same Notes search from Library and Chat',async t=>{
 const {page,context,calls}=await notes(t);
 const conversationID=randomUUID();
 await context.route('**/api/v1/conversation',route=>route.fulfill({json:{conversation:{id:conversationID,agent_id:'tormie',kind:'daily',is_primary:true}}}));
 await context.route('**/api/v1/conversations?*',route=>route.fulfill({json:{conversations:[]}}));
 await context.route('**/api/v1/conversations/'+conversationID+'/context',route=>route.fulfill({json:{context:{revision:1,sources:[]}}}));
 const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 const saved=page.getByRole('region',{name:'Saved notes'});
 const messageSelector='.web-conversations-page textarea[name="message"]';
 const message=page.locator(messageSelector);
 for(const route of ['library','conversation']){
  await page.locator('#sidebar-nav-'+route).click();
  await saved.waitFor({state:'hidden'});
  if(route==='conversation'){
   await message.fill('Synthetic unsent Chat draft.');
   await message.dispatchEvent('compositionstart');
   await page.keyboard.press('Meta+k');
   assert.equal(await message.evaluate(node=>node===document.activeElement),true);
   await message.dispatchEvent('compositionend');
  }
  await page.keyboard.press('Meta+k');
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search Notes');
  await page.keyboard.type('note 2x');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Meta+k');
  assert.equal(await search.count(),1);
  assert.equal(await search.evaluate(node=>node===document.activeElement),true);
  assert.equal(await search.inputValue(),'note 2');
  await search.press('Enter');
  await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===1);
  await search.press('Escape');
  assert.equal(await search.inputValue(),'');
  assert.equal(await search.evaluate(node=>node!==document.activeElement),true);
  await page.waitForFunction(()=>document.querySelectorAll('#saved-notes [data-record]').length===3);
 }
 await page.locator('#sidebar-nav-conversation').click();
 await page.locator(messageSelector+':enabled').waitFor();
 assert.equal(await message.inputValue(),'Synthetic unsent Chat draft.');
 assert.equal(calls.some(call=>call.endpoint==='/messages'&&call.method==='POST'),false);
});
