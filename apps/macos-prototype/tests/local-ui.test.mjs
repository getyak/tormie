import test from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('Local Notes shares card width, shows Tags and offers a direct sign-in',async t=>{
  const {page,errors,state}=await fixture(t,webkit,{native:true});
  await page.setViewportSize({width:1450,height:920});
  await page.locator('#sidebar-nav-tags').waitFor();
  const footer=page.locator('.local-account');
  assert.match(await footer.textContent(),/On this Mac/);
  assert.equal(await footer.getByRole('button',{name:'Sign in'}).count(),1);
  const bounds=await page.evaluate(()=>['.capture','.note-card'].map(selector=>{
    const node=document.querySelector(selector).getBoundingClientRect();
    return [node.left,node.right];
  }));
  assert.deepEqual(bounds[0],bounds[1]);
  state.localLanguage='zh-Hans';
  await page.evaluate(next=>window.emitSyntheticState(next),state);
  await footer.getByRole('button',{name:'登录'}).waitFor();
  await page.locator('#sidebar-account').click();
  assert.equal(await page.locator('#local-language').inputValue(),'zh-Hans');
  assert.equal(await page.locator('#reply-language option:checked').textContent(),'自动');
  const login=await page.evaluate(async()=>{
    const {loginView}=await import('/account-ui.mjs');
    return loginView({status:'signed_out',providers:{email:true}},{localLanguage:'zh-Hans'},true);
  });
  assert.match(login,/继续使用本地工作区/);
  assert.match(login,/lang="zh-Hans"/);
  assert.deepEqual(errors,[]);
});
