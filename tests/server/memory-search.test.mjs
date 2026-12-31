import test from 'node:test';
import assert from 'node:assert/strict';
import {searchCuratedMemory} from '../../server/memory-search.mjs';

test('curated Memory search matches literal phrases, meaningful terms and unambiguous People aliases', () => {
  const items = [
    {id:'travel', title:'旅行偏好', text:'坐飞机时喜欢靠窗座位。'},
    {id:'drink', title:'饮品', text:'平时喝乌龙茶。'},
    {id:'person', title:'朋友', text:'林知秋喜欢桂花茶。'},
  ];
  const ids = (query, options) => searchCuratedMemory(items, query, options).map(item => item.id);
  assert.deepEqual(ids('旅行偏好'), ['travel']);
  assert.deepEqual(ids('旅行 靠窗'), ['travel']);
  assert.deepEqual(ids('靠窗座位？'), ['travel']);
  assert.deepEqual(ids('乌龙茶 咖啡'), []);
  assert.deepEqual(ids('小秋', {aliasDirectory:[{name:'林知秋',alias:'小秋'}]}), ['person']);
  assert.deepEqual(ids('小秋'), []);
  assert.deepEqual(ids('小秋', {aliasDirectory:[{name:'林知秋',alias:'小秋'},{name:'林秋',alias:'小秋'}]}), []);
  assert.deepEqual(ids('trip 靠窗'), ['travel']);
  assert.deepEqual(ids('trip 乌龙茶'), []);
});
