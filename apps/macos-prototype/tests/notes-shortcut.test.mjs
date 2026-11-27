import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';
import {join} from 'node:path';

test('shipping Mac account entry supports the compact Notes shortcut without stealing modal input',async t=>{
 const {page,errors,writes}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true});
 const capture=page.getByRole('textbox',{name:'New record',exact:true});
 const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
 await capture.fill('Synthetic Mac note draft.');
 assert.equal(await search.getAttribute('placeholder'),'⌘K');
 await search.click();assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await capture.click();await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true);
 await search.evaluate(node=>node.blur());await page.keyboard.press('Meta+k');
 assert.equal(await search.evaluate(node=>node===document.activeElement),true,'A Notes window with body focus accepts the shortcut');
 await search.fill('Synthetic');await page.keyboard.press('Meta+k');
 assert.equal(await search.inputValue(),'Synthetic');
 await search.press('Escape');
 assert.equal(await search.inputValue(),'');
 for(const detail of [{isComposing:true},{keyCode:229},{shiftKey:true},{altKey:true},{ctrlKey:true},{repeat:true},{handled:true}]){
  await capture.click();
  assert.equal(await capture.evaluate((node,detail)=>{const {handled,...init}=detail,event=new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true,...init});if(handled)event.preventDefault();node.dispatchEvent(event);return document.activeElement===node;},detail),true,JSON.stringify(detail));
 }
 await capture.dispatchEvent('compositionstart');await page.keyboard.press('Meta+k');
 assert.equal(await capture.evaluate(node=>node===document.activeElement),true);
 await capture.dispatchEvent('compositionend');
 await page.evaluate(()=>{const dialog=document.createElement('dialog');dialog.setAttribute('aria-label','Synthetic Ask AI');dialog.innerHTML='<textarea aria-label="Synthetic AI draft">Synthetic Mac AI draft.</textarea>';document.querySelector('.common-desktop-root').append(dialog);dialog.show();dialog.querySelector('textarea').focus();});
 const ai=page.getByRole('textbox',{name:'Synthetic AI draft'});
 await page.keyboard.press('Meta+k');assert.equal(await ai.evaluate(node=>node===document.activeElement),true);
 await page.evaluate(()=>document.querySelector('dialog[aria-label="Synthetic Ask AI"]').remove());
 await search.focus();
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,'mac-account-focused.png')});
 assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic Mac note draft.');
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
});

test('On this Mac keeps its existing search panel behind the named shortcut',async t=>{
 const {page,errors,writes}=await fixture(t,webkit,{signedIn:true,native:true});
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
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,'mac-local-panel.png')});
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
 if(process.env.TORMIE_SEARCH_SCREENSHOTS)await page.screenshot({path:join(process.env.TORMIE_SEARCH_SCREENSHOTS,'mac-local-hint-390.png')});
 assert.equal(await capture.evaluate(node=>node.value??node.textContent),'Synthetic Mac Notes draft.');
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
});
