import test from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('Mac restores the account Notes workspace before service configuration and keeps it offline',async t=>{
  const {page,state,errors}=await fixture(t,webkit,{
    signedIn:true,
    native:true,
    desktop:true,
    openCapture:false,
    account:{configurationLoading:true,configuration:null,capabilities:{},syncStatus:'offline'},
    searchPage:({route})=>route.fulfill({status:503,json:{error:'Synthetic service unavailable'}}),
    initScript:()=>{
      window.mountedLegacyNotes=false;
      new MutationObserver(mutations=>{
        for(const {addedNodes} of mutations){
          for(const node of addedNodes){
            if(node.nodeType===Node.ELEMENT_NODE&&(node.matches('.mac-notes-heading')||node.querySelector('.mac-notes-heading'))){
              window.mountedLegacyNotes=true;
            }
          }
        }
      }).observe(document,{subtree:true,childList:true});
    },
  });
  const feed=page.getByRole('region',{name:'Saved notes'});
  await feed.getByText('Synthetic current version.',{exact:true}).waitFor();
  assert.equal(await page.locator('.mac-notes-heading').count(),0);

  await page.getByRole('button',{name:'Write a note',exact:true}).click();
  const editor=page.getByRole('textbox',{name:'New record',exact:true});
  await editor.fill('Synthetic offline draft.');
  await page.evaluate(account=>window.emitSyntheticState(account),{
    ...state,
    account:{...state.account,configurationLoading:false},
  });
  await feed.getByText('Synthetic current version.',{exact:true}).waitFor();
  assert.equal(await page.locator('.mac-notes-heading').count(),0);

  await page.evaluate(account=>window.emitSyntheticState(account),{
    ...state,
    account:{...state.account,configurationLoading:false,capabilities:{desktop_application:true,shared_library:true}},
  });
  await page.getByRole('button',{name:'Library',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.mountedLegacyNotes),false);
  assert.equal(await editor.innerText(),'Synthetic offline draft.');
  assert.deepEqual(errors,[]);
});

test('Spaces becomes available inside an open Library without losing the current search',async t=>{
  const {page,state,errors}=await fixture(t,webkit,{
    signedIn:true,native:true,desktop:true,openCapture:false,
    capabilities:{shared_library:true},
  });
  await page.route('**/api/shared/library/pages/list',route=>route.fulfill({json:{items:[]}}));
  await page.route('**/api/shared/library/pages/access',route=>route.fulfill({json:{mode:'off'}}));
  await page.locator('#sidebar-nav-library').click();
  const search=page.locator('[data-library-search] input');
  await search.fill('Synthetic search');
  assert.equal(await page.locator('.library-sections').count(),0);
  const account={...state.account,capabilities:{...state.account.capabilities,library_pages:true,note_words:true}};
  await page.evaluate(next=>window.emitSyntheticState(next),{...state,account});
  const spaces=page.locator('[data-library-action=pages]');
  await spaces.waitFor();
  assert.equal(await search.inputValue(),'Synthetic search');
  assert.equal(await search.evaluate(input=>input===document.activeElement),true);
  await spaces.click();
  await page.locator('.words-cover').waitFor();
  assert.deepEqual(errors,[]);
});
