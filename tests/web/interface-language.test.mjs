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

test('context usage and default chat labels follow the selected interface language',async()=>{
 const {contextStatus}=await import('../../apps/web/account-conversation.mjs');
 const run={kind:'conversation',status:'complete',metrics:{last_input_tokens:250,context_input_limit:1000,context_reductions:1}};
 assert.equal(contextStatus(run,translator('ja')).label,'前回の入力 25% · 履歴を圧縮済み');
 assert.match(contextStatus(run,translator('zh-Hant')).detail,/250 \/ 1,000 個輸入 token/);
 assert.equal(contextStatus(run).label,'Last input 25% · History condensed');
 assert.equal(translator('zh-Hant')('chat.withAgent',{name:'Tormie'}),'與 Tormie 對話');
 assert.equal(translator('ja')('chat.sourceCount',{n:6}),'6 件の出典');
 assert.equal(translator('zh-Hans')('workspace.bootUnreachable'),'无法连接 Tormie。登录状态已保留，准备好后请重试。');
 assert.equal(translator('zh-Hans')('auth.serviceUnavailable'),'此服务暂时无法登录。');
 assert.equal(translator('zh-Hans')('auth.sessionEnded'),'登录已结束，请重新登录后继续。');
 assert.match(translator('zh-Hant')('auth.accountDeleted'),/帳號已刪除/);
 assert.match(translator('ja')('auth.unsavedWordsTitle'),/未保存/);
 assert.equal(translator('zh-Hant')('workspace.offlineReaderTitle'),'離線 · 最近的筆記 · 唯讀');
 assert.equal(translator('ja')('workspace.cancelOpening'),'Tormie を開くのをキャンセル');
 assert.match(translator('ja')('workspace.bootOfflineQueued'),/オフライン/);
 assert.equal(translator('zh-Hans')('notes.askAgent'),'问智能体');
 assert.equal(translator('zh-Hant')('notes.askAgent'),'詢問代理程式');
 assert.equal(translator('ja')('notes.askAgent'),'エージェントに聞く');
 assert.equal(translator('zh-Hans')('workspace.documentTitle'),'Tormie · 记录');
});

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

test('settings translate permissions, live edits and device controls without changing provider data',async t=>{
 const {page}=await settingsFixture(t,chromium,{device:true,privacy:true});
 await page.evaluate(()=>{
  Object.assign(window.privacyValue.disclosure.ai,{
   image_tools:true,provider:'OpenAI and DeepSeek',description:'Synthetic updated disclosure <new>',
   chat_models:[{id:'synthetic',label:'Synthetic model'}]
  });
 });
 for(const [lang,model,save,dirty,account,password] of [
  ['zh-Hans','对话模型','保存权限','更改尚未保存','登录方式','密码'],
  ['zh-Hant','對話模型','儲存權限','變更尚未儲存','登入方式','密碼'],
  ['ja','チャットモデル','権限を保存','未保存の変更があります','ログイン方法','パスワード'],
  ['en','Chat model','Save permissions','Unsaved changes','Sign-in methods','Password']
 ]){
  await page.locator('#as-nav-general').click();
  await page.locator('#as-interface-language').selectOption(lang);
  await page.locator('#as-nav-privacy').click();
  await page.locator('#as-chat-model').waitFor();
  assert.equal(await page.locator('label[for="as-chat-model"]').innerText(),model);
  assert.equal(await page.locator('#as-chat-model').inputValue(),'synthetic');
  assert.equal(await page.locator('[data-privacy-form] button[type=submit]').innerText(),save);
  assert.match(await page.locator('.as-disclosure').textContent(),/Synthetic updated disclosure <new>/);
  await page.locator('#as-permission-ai').evaluate(input=>{
   input.checked=true;
   input.dispatchEvent(new Event('change',{bubbles:true}));
  });
  assert.equal(await page.locator('[data-privacy-dirty]').innerText(),dirty);
  await page.locator('#as-nav-account').click();
  assert.ok((await page.locator('.as-panel').innerText()).includes(account));
  await page.locator('#as-nav-security').click();
  assert.equal(await page.locator('.as-group h3').first().innerText(),password);
 }
});

test('current and legacy service disclosures have complete translations',async()=>{
 const {AccountPrivacy}=await import('../../server/privacy.mjs');
 const {privacyMarkup}=await import('../../apps/web/account-privacy.mjs');
 const config={ai:{vision:true,dsh:true,provider:'deepseek',base_url:'https://api.deepseek.com'},voice:{provider:'doubao'},chat:{models:[]}};
 for(const legacyImages of [false,true])for(const legacyChat of [false,true]){
  const disclosure=AccountPrivacy.prototype.disclosure.call({config},{legacyImages,legacyChat});
  for(const lang of ['zh-Hans','zh-Hant','ja']){
   const html=privacyMarkup({data:{disclosure}},translator(lang));
   assert.doesNotMatch(html,/For a requested reply|When you request|For follow-up replies|Your selected model receives|Provider processing|Save permissions/);
   assert.ok(html.includes(disclosure.version));
  }
 }
});
