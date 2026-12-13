import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {settingsFixture} from './helpers/quiet-settings.cjs';
import {resolveLanguage,languageKey,translator} from '../../apps/web/interface-language.mjs';

test('interface language respects script, ordered preferences and workspace boundaries',()=>{
 for(const [candidates,expected] of [
  [['fr','ja-JP'],'ja'],[['zh-SG'],'zh-Hans'],[['zh-Hans-TW'],'zh-Hans'],
  [['zh-Hant-CN'],'zh-Hant'],[['zh-HK'],'zh-Hant'],[['zh-MO'],'zh-Hant'],
  [['bad tag','zh-Latn','en-US'],'en'],[[],'en']
 ])assert.equal(resolveLanguage('system',candidates),expected);
 assert.equal(resolveLanguage('ja',['zh']),'ja');
 const identity={origin:'https://example.invalid',userId:'10000000-0000-4000-8000-000000000001',workspaceKey:'test'};
 assert.equal(languageKey(identity),languageKey({...identity,generation:2}));
 for(const change of [{origin:'https://alt.invalid'},{userId:'10000000-0000-4000-8000-000000000002'},{workspaceKey:'demo'}])
  assert.notEqual(languageKey(identity),languageKey({...identity,...change}));
 assert.equal(languageKey({}),null);
 assert.throws(()=>translator('en')('unknown'));
});

for(const engine of [chromium,webkit]){
 test(engine.name()+': Web exposes General without Mac preferences and recovers from denied storage',async t=>{
  const {page}=await settingsFixture(t,engine);
  await page.locator('#as-nav-general').click();
  const picker=page.locator('#as-interface-language');
  assert.equal(await page.locator('[data-device-language]').count(),0);
  await picker.selectOption('zh-Hant');
  assert.equal(await page.locator('#as-section-title').innerText(),'一般');
  await page.locator('#as-nav-account').click();
  await page.locator('#as-nav-general').click();
  assert.equal(await picker.inputValue(),'zh-Hant');
  await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw Error('Denied')};});
  await picker.selectOption('ja');
  assert.equal(await picker.inputValue(),'zh-Hant');
  assert.match(await page.locator('[data-settings-status]').textContent(),/無法/);
 });
}

test('catalog substitution preserves user input exactly and rejects missing parameters',()=>{
 const query='東京 <img> {query} $&';
 assert.equal(translator('ja')('notes.noMatch',{query}),'「'+query+'」に一致するノートはありません。');
 assert.throws(()=>translator('ja')('notes.noMatch'));
});

test('share counts use the selected language without changing calendar facts or note text',async()=>{
 const {shareJourney,shareMetadata}=await import('../../apps/web/share-core.mjs');
 const stats={total:2,first_captured_at:'2026-03-08T06:00:00Z',as_of:'2026-03-09T05:00:00Z'};
 const options={showsNotes:true,showsDays:true,language:'ja'};
 assert.equal(shareJourney(stats,options,'America/New_York'),'2件のノート · 2日間');
 assert.equal(shareJourney(stats,{...options,language:'en'},'America/New_York'),'2 NOTES · 2 DAYS');
 const doc={kind:'conversation',blocks:[{text:'東京'}]};
 assert.equal(shareMetadata(doc,{language:'zh-Hans',showsCount:true}),'1 条消息');
 assert.equal(doc.blocks[0].text,'東京');
});
