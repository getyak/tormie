import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';
import {join} from 'node:path';

for(const desktop of [true,false])test(`Mac ${desktop?'account':'local'} Notes keeps its existing panel behind the named shortcut`,async t=>{
 const {page,errors,writes}=await fixture(t,webkit,{signedIn:true,native:true,desktop});
 const capture=page.getByRole('textbox',{name:'New record',exact:true});
 await capture.fill('Synthetic Mac Notes draft.');
 const trigger=page.getByRole('button',{name:'Search Notes',exact:true});
 assert.equal(await trigger.innerText(),'⌘K');
 await trigger.click();
 const panel=page.getByRole('region',{name:'Search notes',exact:true});
 const search=panel.getByRole('searchbox');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await search.fill('Synthetic');
 await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 assert.equal(await search.inputValue(),'Synthetic');
 await search.evaluate(node=>node.blur());await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,`mac-${desktop?'account':'local'}-panel.png`)});
 await search.press('Escape');assert.equal(await panel.count(),0);
 for(const detail of [{isComposing:true},{keyCode:229},{shiftKey:true},{altKey:true},{ctrlKey:true},{repeat:true},{handled:true}]){
  await capture.click();
  assert.equal(await capture.evaluate((node,detail)=>{const {handled,...init}=detail,event=new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true,...init});if(handled)event.preventDefault();node.dispatchEvent(event);return document.activeElement===node;},detail),true,JSON.stringify(detail));
 }
 await capture.dispatchEvent('compositionstart');await page.keyboard.press('Meta+k');
 assert.equal(await capture.evaluate(node=>node===document.activeElement),true);
 await capture.dispatchEvent('compositionend');
 await page.setViewportSize({width:390,height:820});
 assert.equal(await trigger.innerText(),'⌘K');
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,`mac-${desktop?'account':'local'}-hint-390.png`)});
 assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic Mac Notes draft.');
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
});
