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

test('feedback does not submit on open, rejects contact details locally and completes with the keyboard',async t=>{
 const {page}=await workspace(t,{count:1});let posts=0;
 await page.route('**/api/v1/feedback',async route=>{posts++;await route.fulfill({contentType:'application/json',body:JSON.stringify({filed:true,count:1})});});
 if(await page.locator('#application').getAttribute('data-sidebar-state')==='closed')await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();await page.getByRole('button',{name:'Open account',exact:true}).click();await page.getByRole('button',{name:'Send feedback',exact:true}).click();assert.equal(posts,0);
 await page.getByLabel('Topic',{exact:true}).fill('quiet-reading');await page.getByLabel('Public summary',{exact:true}).fill('Contact person@example.invalid.');
 await page.getByRole('button',{name:'Send feedback',exact:true}).click();await page.getByRole('alert').filter({hasText:'public sentence'}).waitFor();assert.equal(posts,0);
 await page.getByLabel('Public summary',{exact:true}).fill('The reading controls are easy to use.');await page.getByLabel('Feedback type',{exact:true}).selectOption('positive-feedback');await page.getByRole('button',{name:'Send feedback',exact:true}).focus();await page.keyboard.press('Enter');await page.getByText('Feedback sent.',{exact:true}).waitFor();assert.equal(posts,1);
});
