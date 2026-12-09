import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {join} from 'node:path';
import {fixture} from './helpers/mac-surface.mjs';

test('Mac WebKit actual desktop entry moves receiving defaults into Settings and keeps them across save and reload',async t=>{
 const {page,state,errors}=await fixture(t,webkit,{desktop:true,signedIn:true,native:true});
 const saved=[];
 await page.route('**/api/shared/config',route=>route.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true}}}));
 await page.route('**/api/shared/auth/session',route=>route.fulfill({json:{user:{id:state.account.userId,email:'synthetic@example.invalid',providers:['email']}}}));
 await page.route('**/api/shared/onboarding',route=>route.fulfill({json:{onboarding:{status:'complete'}}}));
 await page.route('**/api/account/sync',route=>route.fulfill({json:{}}));
 await page.route('**/api/records?receipt=local',route=>{
  const payload=route.request().postDataJSON();saved.push(payload);const record={id:crypto.randomUUID(),version:1,text:payload.text,createdAt:'2026-11-27T00:00:00Z',syncState:saved.length===2?'pending':'synced'};state.records.unshift(record);state.recordsRevision='saved-'+saved.length;
  return route.fulfill({json:{recordId:record.id,record}});
 });
 const open=async()=>{await page.locator('#accountButton').click();await page.locator('[data-settings-section="capture"]').click();return page.getByRole('combobox',{name:'Default after saving',exact:true});};
 assert.equal(await page.locator('[data-desktop-capture] select').count(),0);
 const control=await open();assert.equal(await control.inputValue(),'');await control.selectOption('rules');await page.locator('[data-settings-status]').getByText('Saved on this device.',{exact:true}).waitFor();
 if(process.env.DEV_ARTIFACT_DIR)await page.locator('.account-settings').screenshot({path:join(process.env.DEV_ARTIFACT_DIR,'synthetic-mac-capture-settings.png')});
 await page.locator('[data-workspace-close]').click();
 await page.getByRole('button',{name:'New note',exact:true}).click();
 const input=page.getByRole('textbox',{name:'New record',exact:true});await input.fill('Synthetic Mac capture with the stored receiving default');
 await input.press('Meta+Enter');await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent.includes('Saved to your account.'));
 assert.equal(saved.length,1);assert.equal(saved[0].reception,'rules');
 await page.reload();assert.equal(await (await open()).inputValue(),'rules');await page.locator('[data-workspace-close]').click();
 await page.getByRole('button',{name:'New note',exact:true}).click();
 await page.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic next Mac note');await page.locator('[data-capture-save]').click();
 const status=page.locator('[data-capture-status]');
 await page.waitForFunction(()=>document.querySelector('[data-capture-status]')?.textContent==='Saved on this device.');
 assert.equal(await status.evaluate(node=>getComputedStyle(node).clipPath),'inset(50%)');
 assert.equal(saved[1].reception,'rules');assert.deepEqual(errors,[]);
 if(process.env.DEV_ARTIFACT_DIR)await page.locator('[data-desktop-capture]').screenshot({path:join(process.env.DEV_ARTIFACT_DIR,'synthetic-mac-clean-composer.png')});
});
