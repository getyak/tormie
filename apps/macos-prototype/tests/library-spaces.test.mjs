import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {webkit} from 'playwright';
import {configuration} from '../../../server/config.mjs';
import {createApplication} from '../../../server/http.mjs';
import {createPreviewServer,closePreviewServer} from '../../../scripts/serve.mjs';
import {handleAccountAPI} from '../account-api.mjs';
import {serviceRequest} from '../service-transport.mjs';
import {fixture} from './helpers/mac-surface.mjs';

test('Mac Library keeps spaces in the gallery and only pinned shortcuts below More',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'tormie-mac-spaces-'));
  const application=createApplication({config:configuration({TORMIE_DATA_DIR:dir,TORMIE_AI_PROVIDER:'none'}),startBackgroundWork:false});
  const server=createPreviewServer({application});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let surface;
  t.after(async()=>{
    await surface?.unrouteAll({behavior:'wait'});
    await closePreviewServer(server,application);
    rmSync(dir,{recursive:true,force:true});
  });
  const origin='http://127.0.0.1:'+server.address().port;
  const user=application.store.createUser('synthetic@example.invalid','synthetic-password');
  const {token}=application.store.issueSession(user.id);
  const store={},account={epoch:7,store,session:{user},
    current(epoch,s){return epoch===this.epoch&&s===store;},
    signedInRequest(path,options){return serviceRequest(origin,path,{...options,token,owner:user.id});}
  };
  for(const title of ['Synthetic walks','Synthetic reading']){
    await account.signedInRequest('library/pages/create',{method:'POST',receipt:randomUUID(),
      body:{format:'html',content:'<h1>'+title+'</h1>',title}});
  }
  const {page,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,openCapture:false,
    capabilities:{desktop_application:true,shared_library:true,library_pages:true,note_words:true,spaces_panel:true,shared_agent_conversation:true}});
  surface=page;
  await page.route(/\/api\/shared\/library\/(?:pages\/.*|words)$/,async route=>{
    const req=route.request(),url=new URL(req.url());
    const json=await handleAccountAPI({account,store,epoch:7,path:url.pathname.slice('/api/shared'.length)+url.search,
      method:req.method(),body:req.postDataJSON()??undefined,headers:req.headers()});
    await route.fulfill({json});
  });
  await page.locator('#sidebar-nav-library').click();
  const gallery=page.locator('.space-card:has([data-page=open])'),links=page.locator('.desktop-more + .space-directory [data-space-id]');
  await gallery.nth(1).waitFor();
  const expectActions=async(index=-1)=>{
    await page.waitForFunction(active=>[...document.querySelectorAll('.space-actions')].every((actions,i)=>{
      const style=getComputedStyle(actions);
      return style.opacity===(i===active?'1':'0') && style.pointerEvents===(i===active?'auto':'none');
    }),index);
  };
  const checkCards=async()=>{
    await page.mouse.move(1,1);
    await expectActions();
    const metrics=await page.locator('.space-card').evaluateAll(cards=>cards.map(card=>{
      const bounds=card.getBoundingClientRect();
      return ['.space-open','.space-art','.space-caption','.space-actions [data-page=pin]','.space-actions summary'].map(selector=>{
        const node=card.querySelector(selector);
        const rect=node.getBoundingClientRect();
        return [Math.round(bounds.right-rect.right),Math.round(bounds.bottom-rect.bottom),
          Math.round(rect.height),Math.round(rect.width)];
      });
    }));
    assert.equal(metrics.length,3);
    for(const item of metrics){
      assert.deepEqual(item,metrics[0]);
      assert.ok(item[3][0]>=item[4][0]+item[4][3]);
      assert.ok(item[2][3]>=item[0][3]-1);
    }
  };
  await checkCards();
  assert.equal(await page.locator('[data-library-action=projects],.desktop-panels').count(),0);
  assert.equal(await page.locator('#workspace-sidebar .agent-group:visible').count(),0);
  assert.ok(await page.locator('#sidebar-nav-conversation').isVisible());
  assert.equal(await links.count(),0);
  const walks=gallery.filter({hasText:'Synthetic walks'});
  const wordsCard=page.locator('.space-card:has(.words-cover)');
  const before=await wordsCard.boundingBox();
  await wordsCard.hover();
  await expectActions(0);
  assert.deepEqual(await wordsCard.boundingBox(),before);
  await walks.hover();
  await expectActions(await walks.evaluate(card=>Array.from(card.parentNode.children).indexOf(card)));
  await walks.locator('[data-page=pin]').click();
  await links.waitFor();
  assert.equal(await gallery.count(),2);
  assert.match(await links.innerText(),/Synthetic walks/);
  const firstCard=page.locator('.space-card').first();
  await firstCard.locator('[data-page=pin]:not([data-id=words])[aria-pressed=true]').waitFor();
  assert.match(await firstCard.innerText(),/Synthetic walks/);
  const wordPin=page.locator('[data-page=pin][data-id=words]');
  const wordLink=page.locator('[data-space-id=words]');
  await page.mouse.move(1,1);
  await expectActions();
  await wordsCard.locator('.space-open').focus();
  await page.keyboard.press('Tab');
  await expectActions(1);
  await wordPin.press('Enter');
  await wordLink.waitFor();
  assert.equal(await firstCard.locator('.words-cover').count(),1);
  assert.equal(await page.locator('.words-cover').count(),1);
  await wordLink.click();
  await page.locator('.word-space [data-page=pin][data-id=words][aria-pressed=true]').waitFor();
  assert.equal(await wordLink.getAttribute('aria-current'),'page');
  await wordPin.click();
  await wordLink.waitFor({state:'detached'});
  await page.locator('[data-back]').click();
  await firstCard.locator('[data-page=pin]:not([data-id=words])[aria-pressed=true]').waitFor();
  assert.equal(await wordPin.getAttribute('aria-pressed'),'false');
  await page.emulateMedia({colorScheme:'dark'});
  await page.setViewportSize({width:890,height:690});
  await checkCards();
  await page.setViewportSize({width:390,height:690});
  await checkCards();
  await page.setViewportSize({width:890,height:690});
  assert.equal(await page.locator('#workspace-sidebar [aria-label="Create a space"]').count(),0);
  assert.ok(await page.locator('.spaces-heading [data-page=new]').isVisible());
  assert.ok(await page.locator('.desktop-library').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await links.click();
  await page.frameLocator('.pg > iframe').getByText('Synthetic walks').waitFor();
  await page.locator('[data-page=pin]').click();
  await links.waitFor({state:'detached'});
  assert.equal(await page.locator('#workspace-sidebar .space-directory').isVisible(),false);
  await page.locator('[data-page=list]').click();
  await gallery.nth(1).waitFor();
  assert.equal(await links.count(),0);
  application.store.createRecord(user.id,{text:'Synthetic garden garden.'},'words-a');
  application.store.createRecord(user.id,{text:'Synthetic garden.'},'words-b');
  const wordMenu=page.locator('.space-card:has(.words-cover) summary');
  await wordMenu.press('Enter');
  await page.locator('[data-page=word-sort][data-sort=frequent]').click();
  await page.locator('.word-controls [data-sort=frequent][aria-pressed=true]').waitFor();
  await page.locator('[data-term]').filter({hasText:'garden'}).click();
  await page.getByText(/3 mentions in 2 notes/).waitFor();
  assert.equal(await page.locator('.word-note').count(),2);
  await page.locator('[data-back]').click();
  await page.locator('[data-term]').first().waitFor();
  await page.locator('[data-back]').click();
  await gallery.nth(1).waitFor();
  assert.deepEqual(errors,[]);
});

test('Mac Library keeps the same heading, navigation and actions across sections', async t => {
  const {page,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,openCapture:false,
    capabilities:{desktop_application:true,shared_library:true,library_pages:true,library_collections:true,note_words:true}});
  await page.route('**/api/shared/library/pages/list',route=>route.fulfill({json:{items:[]}}));
  await page.route('**/api/shared/library/pages/access',route=>route.fulfill({json:{mode:'off'}}));
  const categories=[{id:'person',name:'People'},{id:'film',name:'Films'},{id:'book',name:'Books'}];
  await page.route('**/api/shared/library/collections/browse',route=>route.fulfill({json:{items:[],categories}}));
  const library=page.locator('.desktop-library');
  const measure=()=>library.evaluate(root=>{
    const metrics={overflow:root.scrollWidth>root.clientWidth};
    for(const selector of ['h1','.library-sections','.library-sections button:last-child','.library-icon','.library-create']){
      const element=root.querySelector(selector);
      const {x,y,width,height}=element.getBoundingClientRect();
      const {fontSize,borderRadius}=getComputedStyle(element);
      metrics[selector]={x,y,width,height,fontSize,borderRadius};
    }
    return metrics;
  });
  await page.locator('#sidebar-nav-library').click();
  for(const [width,colorScheme] of [[1710,'light'],[890,'dark'],[390,'light']]){
    await page.setViewportSize({width,height:750});
    await page.emulateMedia({colorScheme});
    await library.locator('.words-cover').waitFor();
    const before=await measure();
    assert.equal(before.overflow,false);
    await library.locator('[data-library-action=browse]').click();
    await library.locator('.library-empty').waitFor();
    assert.deepEqual(await measure(),before);
    await library.locator('[data-library-action=pages]').click();
  }
  assert.deepEqual(errors,[]);
});
