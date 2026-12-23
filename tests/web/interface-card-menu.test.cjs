'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

test('note actions menu follows the workspace interface language', async t => {
  const { page } = await workspace(t, { count: 2 });
  await page.evaluate(() => { document.documentElement.lang = 'zh-Hans'; });
  await page.locator('[data-card-menu]').first().click();
  const menu = page.getByRole('menu', { name: '笔记操作', exact: true });
  await menu.waitFor({ state: 'visible' });
  assert.deepEqual(await menu.getByRole('menuitem').evaluateAll(list => list.map(item => item.getAttribute('aria-label'))),
    ['分享', '编辑', '讨论', '在对话中引用', '在新窗口打开', '置顶', '浮动窗口', '关联笔记', '添加批注', '复制链接', '更多', '删除']);
  assert.match(await menu.locator('.card-menu-meta').innerText(), /4 词 · 版本 1/);
  await menu.getByRole('menuitem', { name: '更多', exact: true }).click();
  await page.locator('.card-menu-sub').waitFor({ state: 'visible' });
  assert.deepEqual((await page.locator('.card-menu-sub [role=menuitem]').evaluateAll(list => list.map(item => item.getAttribute('aria-label')))).slice(0, 5),
    ['原文与版本', '日程', '提醒我', '复制文本', '导出 Markdown…']);
});
