import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
const engine=process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium;
import {fixture} from './helpers/mac-surface.mjs';

test('Trash navigates in the workspace and keeps its search through background updates and the writing draft on return',async t=>{
  const {page,state,errors,mutations}=await fixture(t,engine,{timeout:20000});
  await page.route('**/api/records/trash?**',route=>route.fulfill({json:{records:[],total:0,next_cursor:null}}));
  await page.getByRole('textbox',{name:'New record',exact:true}).fill('Synthetic unsent draft');
  await page.getByRole('button',{name:'More',exact:true}).click();await page.getByRole('menuitem',{name:'Agents',exact:true}).click();
  await page.getByRole('button',{name:'More',exact:true}).click();await page.getByRole('menuitem',{name:'Trash',exact:true}).click();
  await page.getByRole('heading',{name:'Trash',exact:true}).waitFor();
  assert.equal(await page.getByRole('dialog').count(),0);
  assert.equal(await page.locator('.record-trash-page').isVisible(),true);
  const search=page.getByRole('searchbox',{name:'Search deleted notes'});
  await search.fill('Synthetic search');
  await page.evaluate(next=>window.emitSyntheticState(next),state);
  assert.equal(await search.inputValue(),'Synthetic search');
  assert.equal(await search.evaluate(node=>node===document.activeElement),true);
  await page.locator('#sidebar-nav-records').click();
  assert.equal((await page.getByRole('textbox',{name:'New record',exact:true}).innerText()).trim(),'Synthetic unsent draft');
  assert.equal(await page.locator('.record-trash-page').count(),0);
  assert.deepEqual(mutations,[]);assert.deepEqual(errors,[]);
});

test('Trash shows filtered original notes and restores the exact deletion from its page',async t=>{
  const {page,state,errors}=await fixture(t,engine,{timeout:20000});
  await page.setViewportSize({width:1440,height:960});
  const deleted_at=new Date(Date.now()-86400000).toISOString(),expiry=days=>new Date(Date.now()+days*86400000).toISOString();
  let rows=[
    {id:'synthetic-text',version:1,text:'A quieter start to the day\n\nLeave the first half hour open. A notebook, a coffee, and one thing worth returning to.\n\n#everyday',assets:[],deleted_at,expires_at:expiry(6)},
    {id:'synthetic-voice',version:2,text:'A thought from the walk home\n\nThe useful part was having a little room between the conversation and the next thing.',assets:[{mime_type:'audio/m4a'}],deleted_at,expires_at:expiry(.5)},
    {id:'synthetic-photo',version:1,text:'The afternoon light at the corner table.\n\n#places',assets:[{mime_type:'image/jpeg'}],deleted_at,expires_at:expiry(3)}
  ];
  await page.route('**/api/records/trash?**',route=>route.fulfill({json:{records:rows,total:rows.length,next_cursor:null}}));
  let restored;
  await page.route('**/api/records/*/restore',route=>{
    const id=new URL(route.request().url()).pathname.split('/').at(-2);restored={id,...route.request().postDataJSON()};
    const item=rows.find(row=>row.id===id);rows=rows.filter(row=>row.id!==id);return route.fulfill({json:{restored:true,record:item,state}});
  });
  await page.getByRole('button',{name:'More',exact:true}).click();await page.getByRole('menuitem',{name:'Trash',exact:true}).click();
  const surface=page.locator('.record-trash-page');await surface.locator('[data-restore]').nth(2).waitFor();
  if(process.env.TORMIE_TRASH_PAGE_SCREENSHOT)await page.screenshot({path:process.env.TORMIE_TRASH_PAGE_SCREENSHOT});
  await surface.getByRole('button',{name:'Voice',exact:true}).click();
  assert.equal(await surface.locator('[data-restore]').count(),1);
  await surface.getByLabel('Recovery deadline').selectOption('day');
  await surface.getByRole('button',{name:'Restore',exact:true}).click();
  await surface.getByText('No notes match these filters.',{exact:true}).waitFor();
  assert.equal(restored.id,'synthetic-voice');assert.equal(restored.expected_deleted_at,deleted_at);
  assert.equal(await page.locator('.record-trash-page').isVisible(),true);
  assert.deepEqual(errors,[]);
});
