import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('Mac Notes opens search from its header and keeps the query while reading a transcript match', async t=>{
  const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true});
  state.records[0].meta={transcript:{text:'晨间海边散步'}};
  await page.evaluate(value=>window.emitSyntheticState(value),state);
  const search=page.locator('.feed-heading, .mac-notes-heading').getByRole('button',{name:'Search notes',exact:true});
  await search.click();
  const dialog=page.getByRole('dialog',{name:'Search notes'});
  const input=dialog.getByRole('searchbox');
  assert.equal(await input.evaluate(element=>element===document.activeElement),true);
  await input.fill('海边');
  assert.equal(await dialog.locator('mark').first().textContent(),'海边');
  await dialog.getByRole('button',{name:/Synthetic current version/}).click();
  await dialog.getByRole('region',{name:'Note',exact:true}).getByText('晨间海边散步',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Back to results'}).click();
  assert.equal(await input.inputValue(),'海边');
  await input.press('Escape');
  await search.click();
  await dialog.getByText('Recently opened',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
});

test('Account search merges cache with cloud results, applies filters and falls back without closing the panel', async t=>{
  let offline = false;
  const today = new Date().toISOString();
  const remote = {id:'cloud',version:1,kind:'image',text:'远处的山 · cloud',captured_at:today,tags:['#Trip/Hikes']};
  const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,
    searchPage:({route,params,state})=>{
      if(params.get('q') && offline)return route.fulfill({status:503,json:{error:{message:'Offline'}}});
      const records=params.get('q')?[remote]:state.records;
      return route.fulfill({json:{records,tag_scope:params.get('tag')||null,next_cursor:null}});
    }});
  state.records[0].text='近处的山 · cached';
  state.records[0].tags=['#Trip/Hikes'];
  state.records[0].kind='image';
  state.records[0].captured_at=today;
  await page.evaluate(value=>window.emitSyntheticState(value),state);
  const search=page.locator('.feed-heading').getByRole('button',{name:'Search notes',exact:true});
  await search.click();
  const dialog=page.getByRole('dialog',{name:'Search notes'});
  const input=dialog.getByRole('searchbox');
  await input.fill('的山');
  await dialog.getByRole('button',{name:/cached/}).waitFor();
  await dialog.getByRole('button',{name:/cloud/}).waitFor();
  assert.equal(await dialog.getByRole('button',{name:/cached/}).count(),0);
  await dialog.getByRole('combobox',{name:'Note type'}).selectOption('photo');
  await dialog.getByRole('combobox',{name:'Capture date'}).selectOption('7');
  await dialog.getByRole('textbox',{name:'Tag filter'}).fill('#Trip');
  await dialog.getByRole('button',{name:/cloud/}).waitFor();
  offline = true;
  await input.press('Enter');
  await dialog.getByText('Showing notes cached on this Mac.',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:/cached/}).waitFor();
  assert.equal(await dialog.getByRole('button',{name:/cloud/}).count(),0);
  offline = false;
  await dialog.getByRole('button',{name:'Search all account notes'}).click();
  await dialog.getByRole('button',{name:/cloud/}).waitFor();
  await page.setViewportSize({width:390,height:580});
  assert.equal(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
  await input.press('Escape');
  assert.deepEqual(errors,[]);
});
