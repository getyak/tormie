import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('owned local discussions survive missing originals; assistant settings stay outside primary navigation',async t=>{
 const {page,state,mutations}=await fixture(t,chromium);
 state.threads[0].recordId='removed';state.threads[0].messages.unshift({role:'user',text:'An older human question',at:'2026-11-10T01:00:00Z'});
 await page.evaluate(value=>window.emitSyntheticState(value),state);
 assert.deepEqual(await page.locator('.sidebar nav button>span:first-of-type').allTextContents(),['Notes','Conversations']);
 await page.getByRole('button',{name:'Conversations',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:/An older human question.*On this Mac/}).count(),1);
 assert.equal(await page.locator('[data-location="local"]').count(),1);
 await page.getByRole('button',{name:/An older human question.*On this Mac/}).click();
 await page.getByText('Original unavailable',{exact:true}).waitFor();
 assert.ok(await page.locator('.inspector .conversation').innerText().then(x=>x.includes('An older human question')));
 assert.equal(await page.locator('#reply').count(),0);
 assert.equal(mutations.length,0);
 await page.getByRole('button',{name:'Tormie assistant settings'}).click();
 await page.getByRole('button',{name:'Manage agents'}).waitFor();
 await page.getByRole('button',{name:'Tools & connections'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Activity and history'}).count(),1);
});
