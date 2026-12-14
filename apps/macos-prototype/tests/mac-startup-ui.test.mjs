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
