'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {workspace}=require('./helpers/workspace.cjs');

test('feedback opens deliberately, retries the same direct submission and preserves words across reopen',async t=>{
 const {page}=await workspace(t,{count:0,viewport:{width:390,height:844}});await page.emulateMedia({reducedMotion:'reduce'});const sent=[];
 await page.route('**/api/v1/feedback',async route=>{sent.push({body:route.request().postDataJSON(),key:route.request().headers()['idempotency-key']});await route.fulfill({status:sent.length===1?503:200,contentType:'application/json',body:JSON.stringify(sent.length===1?{error:{code:'feedback_delivery_unavailable',message:'Delivery is unavailable. Your words are still here.'}}:{filed:true,subject:'search-after-clear',count:1})});});
 if(await page.locator('#application').getAttribute('data-sidebar-state')==='closed')await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();await page.getByRole('button',{name:'Open account',exact:true}).click();await page.getByRole('button',{name:'Send feedback',exact:true}).click();
 await page.getByLabel('Topic',{exact:true}).fill('search-after-clear');await page.getByLabel('Public summary',{exact:true}).fill('Search stops after clearing the query.');
 await page.screenshot({path:'.local/web-tests/product-feedback-mobile.png'});
 await page.getByRole('button',{name:'Send feedback',exact:true}).click();await page.getByRole('alert').filter({hasText:'Delivery is unavailable'}).waitFor();
 assert.equal(await page.getByLabel('Public summary',{exact:true}).inputValue(),'Search stops after clearing the query.');
 await page.getByRole('button',{name:'Close dialog',exact:true}).click();if(await page.locator('#application').getAttribute('data-sidebar-state')==='closed')await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();await page.getByRole('button',{name:'Open account',exact:true}).click();await page.getByRole('button',{name:'Send feedback',exact:true}).click();
 assert.equal(await page.getByLabel('Public summary',{exact:true}).inputValue(),'Search stops after clearing the query.');await page.getByRole('button',{name:'Send feedback',exact:true}).click();await page.getByText('Feedback sent.',{exact:true}).waitFor();
 assert.equal(sent.length,2);assert.equal(sent[0].key,sent[1].key);assert.deepEqual(sent[0].body,sent[1].body);assert.equal(sent[0].body.action,'feedback_file');assert.equal(sent[0].body.confirmed_summary,sent[0].body.summary);assert.equal(sent[0].body.context_ref,undefined);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
});

test('feedback topics accept human phrases and normalize to stable server slugs',async()=>{
 const {feedbackSubject}=await import('../../apps/web/product-feedback.mjs');
 assert.equal(feedbackSubject('Search after clear'),'search-after-clear');
 assert.equal(feedbackSubject('  search-after-clear  '),'search-after-clear');
 assert.match(feedbackSubject('A bug in 日本語 title'),/^topic-[0-9a-f]{8}$/);
 assert.match(feedbackSubject('搜索后空白'),/^topic-[0-9a-f]{8}$/);
 assert.notEqual(feedbackSubject('搜索后空白'),feedbackSubject('搜索没有结果'));
 assert.match(feedbackSubject('喜欢这个阅读页','positive-feedback'),/^praise-[0-9a-f]{8}$/);
 assert.equal(feedbackSubject('123 ideas'),'topic-123-ideas');
 assert.equal(feedbackSubject('Search','positive-feedback'),'praise-search');
 assert.notEqual(feedbackSubject('Praise search'),feedbackSubject('Search','positive-feedback'));
 assert.equal(feedbackSubject('a'.repeat(80),'positive-feedback').length,64);
 assert.ok(feedbackSubject('a'.repeat(80)).length<=64);
});

test('shared desktop settings open feedback with a human topic and return focus',async t=>{
 const {page,context}=await workspace(t,{count:1,viewport:{width:1200,height:820}});
 const sent=[];
 await context.route('**/api/v1/config',route=>route.fulfill({json:{auth:{providers:{email:true},identity_policy:'email-scoped-v1'},capabilities:{desktop_application:true,shared_workspace:true,record_tags:true,record_trash:true,ai:false}}}));
 await context.route('**/api/v1/conversation-agents',route=>route.fulfill({json:{agents:[{id:'tormie',name:'Tormie',location:'cloud',status:'online'}]}}));
 await context.route('**/api/v1/record-work?*',route=>route.fulfill({json:{work:[]}}));
 await context.route('**/api/v1/onboarding',route=>route.fulfill({json:{onboarding:{version:1,status:'completed',step:'finish'}}}));
 await context.route('**/api/v1/feedback',async route=>{sent.push(route.request().postDataJSON());await route.fulfill({json:{filed:true,count:1}});});
 await page.reload();
 await page.locator('[data-record]').first().waitFor();
 await page.locator('#sidebar-more-toggle').click();
 await page.locator('[data-more-route=recovery]').click();
 await page.locator('#accountDialog[open] #productFeedbackButton').click();
 await page.locator('#accountDialog #feedbackSubject').fill('Synthetic draft');
 await page.locator('#accountDialog #closeDialog').click();
 await page.locator('#accountDialog').waitFor({state:'hidden'});
 assert.equal(sent.length,0);
 await page.locator('#accountButton[data-desktop-route="settings"]').click();
 const entry=page.locator('[data-product-feedback]');
 await entry.waitFor();
 assert.match(await entry.getAttribute('aria-label'),/Send feedback/);
 await entry.click();
 const dialog=page.locator('dialog.product-feedback-dialog');
 await dialog.waitFor();
 assert.equal(await dialog.getAttribute('aria-labelledby'),'productFeedbackTitle');
 assert.equal(await page.locator('#productFeedback').count(),1);
 assert.equal(await dialog.getByLabel('Topic',{exact:true}).inputValue(),'Synthetic draft');
 await dialog.getByLabel('Topic',{exact:true}).fill('搜索后空白');
 await dialog.getByLabel('Public summary',{exact:true}).fill('Clearing the search box leaves the previous results on screen.');
 await page.setViewportSize({width:390,height:844});
 assert.equal(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.emulateMedia({colorScheme:'dark'});
 await page.waitForFunction(()=>{const dialog=document.querySelector('dialog.product-feedback-dialog'),button=dialog?.querySelector('.solid-button');return dialog&&button&&getComputedStyle(dialog).backgroundColor==='rgb(32, 40, 33)'&&getComputedStyle(button).backgroundColor==='rgb(156, 201, 168)'&&getComputedStyle(button).color==='rgb(32, 40, 33)';},null,{timeout:10000});
 const darkStyle=await dialog.evaluate(node=>{const style=getComputedStyle(node),button=getComputedStyle(node.querySelector('.solid-button')),note=getComputedStyle(node.querySelector('.dialog-note'));return {background:style.backgroundColor,color:style.color,buttonBackground:button.backgroundColor,buttonColor:button.color,noteBackground:note.backgroundColor};});
 assert.deepEqual(darkStyle,{background:'rgb(32, 40, 33)',color:'rgb(238, 242, 234)',buttonBackground:'rgb(156, 201, 168)',buttonColor:'rgb(32, 40, 33)',noteBackground:'rgb(42, 53, 44)'});
 await page.emulateMedia({colorScheme:'light'});
 const close=await dialog.locator('.product-feedback-close').boundingBox();
 assert.ok(close.width>=44&&close.height>=44);
 for (const topic of ['   ','person@example.invalid','123 456 7890','https://example.invalid']){
   await dialog.getByLabel('Topic',{exact:true}).fill(topic);
   await dialog.getByRole('button',{name:'Send feedback',exact:true}).click();
   await dialog.getByRole('alert').waitFor();
   assert.equal(sent.length,0);
 }
 await dialog.getByLabel('Topic',{exact:true}).fill('搜索后空白');
 await dialog.getByRole('button',{name:'Send feedback',exact:true}).click();
 await dialog.getByText('Feedback sent.',{exact:true}).waitFor();
 assert.equal(sent.length,1);
 assert.match(sent[0].subject,/^topic-[0-9a-f]{8}$/);
 assert.equal(sent[0].action,'feedback_file');
 assert.equal(sent[0].summary,'Clearing the search box leaves the previous results on screen.');
 assert.equal(sent[0].confirmed_summary,sent[0].summary);
 await dialog.getByRole('button',{name:'Close',exact:true}).click();
 await dialog.waitFor({state:'detached'});
 assert.equal(await entry.evaluate(node=>document.activeElement===node),true);
});

test('feedback does not submit on open, rejects contact details locally and completes with the keyboard',async t=>{
 const {page}=await workspace(t,{count:1});let posts=0;
 await page.route('**/api/v1/feedback',async route=>{posts++;await route.fulfill({contentType:'application/json',body:JSON.stringify({filed:true,count:1})});});
 if(await page.locator('#application').getAttribute('data-sidebar-state')==='closed')await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();await page.getByRole('button',{name:'Open account',exact:true}).click();await page.getByRole('button',{name:'Send feedback',exact:true}).click();assert.equal(posts,0);
 await page.getByLabel('Topic',{exact:true}).fill('quiet-reading');await page.getByLabel('Public summary',{exact:true}).fill('Contact person@example.invalid.');
 await page.getByRole('button',{name:'Send feedback',exact:true}).click();await page.getByRole('alert').filter({hasText:'public sentence'}).waitFor();assert.equal(posts,0);
 await page.getByLabel('Public summary',{exact:true}).fill('The reading controls are easy to use.');await page.getByLabel('Feedback type',{exact:true}).selectOption('positive-feedback');await page.getByRole('button',{name:'Send feedback',exact:true}).focus();await page.keyboard.press('Enter');await page.getByText('Feedback sent.',{exact:true}).waitFor();assert.equal(posts,1);
});

for (const transition of ['switch','retire']) test('account feedback closes on workspace '+transition,async t=>{
 const {settingsFixture}=require('./helpers/quiet-settings.cjs');
 const {page}=await settingsFixture(t,require('playwright').chromium,{device:true});
 await page.locator('[data-product-feedback]').click();
 const dialog=page.locator('dialog.product-feedback-dialog');
 await dialog.locator('#feedbackSubject').fill('Synthetic unsent topic');
 await page.evaluate(transition=>{
   if(transition==='retire') desktop.retire();
   else window.identity={...identity,userId:'10000000-0000-4000-8000-000000000002',generation:2};
 },transition);
 await dialog.waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>calls.filter(call=>call.path==='/feedback').length),0);
});
