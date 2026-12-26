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
  const gallery=page.locator('.space-card'),links=page.locator('.desktop-more + .space-directory [data-space-id]');
  await gallery.nth(1).waitFor();
  assert.equal(await page.locator('[data-library-action=projects],.desktop-panels').count(),0);
  assert.equal(await page.locator('#workspace-sidebar .agent-group:visible').count(),0);
  assert.ok(await page.locator('#sidebar-nav-conversation').isVisible());
  assert.equal(await links.count(),0);
  await gallery.filter({hasText:'Synthetic walks'}).locator('[data-page=shortcut]').click();
  await links.waitFor();
  assert.equal(await gallery.count(),2);
  assert.match(await links.innerText(),/Synthetic walks/);
  await page.emulateMedia({colorScheme:'dark'});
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
  await page.locator('[data-page=words]').click();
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
