const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {settingsFixture}=require('./helpers/quiet-settings.cjs');

for(const engine of [chromium,webkit])test(engine.name()+': switch hosted chat model without changing audio consent',async t=>{
 const {page}=await settingsFixture(t,engine,{privacy:true});
 await page.evaluate(()=>{
  privacyValue.chat_model='deepseek';
  privacyValue.voice_transcription=true;
  privacyValue.disclosure.ai.chat_models=[{id:'deepseek',label:'DeepSeek'},{id:'gpt-6.2-sol',label:'OpenAI · GPT-6.2 Sol'}];
 });
 await page.locator('[data-settings-section=privacy]').click();
 const picker=page.getByLabel('Chat model',{exact:true});
 await picker.selectOption('gpt-6.2-sol');
 await page.getByRole('button',{name:'Save permissions',exact:true}).click();
 await page.waitForFunction(()=>privacyValue.chat_model==='gpt-6.2-sol');
 assert.equal(await picker.inputValue(),'gpt-6.2-sol');
 assert.equal(await page.evaluate(()=>privacyValue.voice_transcription),true);
 assert.equal(await page.evaluate(()=>privacyValue.ai_processing),false);
 await page.setViewportSize({width:390,height:760});
 assert.equal(await picker.evaluate(el=>el.getBoundingClientRect().right<=innerWidth),true);
});
