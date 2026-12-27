import test from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('Local Notes shares card width, shows Tags and offers a direct sign-in',async t=>{
  const {page,errors,state}=await fixture(t,webkit,{native:true});
  await page.setViewportSize({width:1450,height:920});
  await page.locator('#sidebar-nav-tags').waitFor();
  assert.equal(await page.locator('#app.common-desktop-root [data-mac-notes]').count(),1);
  assert.equal(await page.locator('#capture-slot,.mac-notes-heading,[data-note-cache]:visible').count(),0);
  assert.equal(await page.locator('[data-sidebar-item="calendar-page"]:visible').count(),1);
  const footer=page.locator('.local-account');
  assert.match(await footer.textContent(),/On this Mac/);
  assert.equal(await footer.getByRole('button',{name:'Sign in'}).count(),1);
  const bounds=await page.evaluate(()=>['[data-desktop-capture] .capture','.note-card'].map(selector=>{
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

test('Mac account sync status follows the selected interface language',async t=>{
  const {page}=await fixture(t,webkit,{native:true});
  const labels=await page.evaluate(async()=>{
    const {syncLabel}=await import('/account-ui.mjs');
    return [
      syncLabel({syncStatus:'loading',loaded:1234,total:9999},'zh-Hans'),
      syncLabel({syncStatus:'offline'},'en'),
      syncLabel({needsReview:1},'zh-Hans'),
      syncLabel({pendingUploads:2},'zh-Hans'),
      syncLabel({syncStatus:'synced'},'ja'),
    ];
  });
  assert.deepEqual(labels,['正在加载笔记，已加载 1,234 / 9,999 条','Showing saved records','1 条记录待检查','2 条记录等待同步','最新の状態です']);
});
