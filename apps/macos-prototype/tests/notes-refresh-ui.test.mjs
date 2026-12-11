import test from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

test('Mac Notes pulls to sync on release, keeps writing and reports a cache fallback',{timeout:30_000},async t=>{
 const calls=[];
 let offline=false,enteredSync,finish;
 const syncEntered=new Promise(resolve=>{enteredSync=resolve;});
 const {page,state,errors}=await fixture(t,webkit,{desktop:true,signedIn:true,
  async sync({route,state}){
   calls.push(route.request().postDataJSON());
   if(offline)return route.fulfill({json:{syncStatus:'offline'}});
   state.records.unshift({id:'fresh',version:1,text:'Synthetic from another device.',createdAt:'2026-11-11T01:00:00Z'});
   await new Promise(resolve=>{finish=resolve;enteredSync();});
   await route.fulfill({json:{syncStatus:'synced',pendingUploads:0,needsReview:0}});
  },
  searchPage:({route,state})=>offline
   ?route.fulfill({status:503,json:{error:'Synthetic offline'}})
   :route.fulfill({json:{records:state.records,next_cursor:null}}),
 });
 const feed=page.getByRole('region',{name:'Saved notes'}),pill=page.locator('.mac-notes-refresh');
 await feed.getByText('Synthetic current version.').waitFor();
 const draft=page.getByRole('textbox',{name:'New record',exact:true});
 await draft.fill('Synthetic unsent draft');
 const drag=(steps,where='feed')=>page.evaluate(({steps,where})=>{
  const target=document.querySelector(where==='feed'?'[data-desktop-feed]':'.feed-heading');
  const {x,y,width}=target.getBoundingClientRect();
  for(const [phase,dy,dx=0] of steps)window.dispatchEvent(new CustomEvent('tormie-notes-scroll',{detail:{phase,dy,dx,x:x+width/2,y:y+10}}));
 },{steps,where});
 await drag([['begin',18],['end',0]]);
 await drag([['begin',90],['change',-48],['end',0]]);
 await drag([['begin',90],['cancel',0]]);
 await drag([['begin',30,60],['change',110],['end',0]]);
 await drag([['begin',1],['change',80,200],['end',0]]);
 await drag([['begin',90],['end',0]],'heading');
 assert.equal(calls.length,0);
 await drag([['begin',10],['change',130],['change',-25]]);
 assert.equal(await pill.getAttribute('data-stage'),'armed');
 assert.equal(calls.length,0);
 await drag([['end',0]]);
 await page.waitForFunction(()=>document.querySelector('.mac-notes-refresh')?.dataset.stage==='syncing');
 await page.evaluate(()=>window.dispatchEvent(new Event('tormie-refresh-notes')));
 await syncEntered;
 assert.deepEqual(calls,[{wait:true}]);
 // The background read may observe the new head while uploads are still syncing.
 await feed.getByText('Synthetic from another device.').waitFor();
 assert.equal(await page.locator('[data-mac-notes-scroll]').evaluate(node=>node.scrollTop),0);
 finish();
 await page.waitForFunction(()=>document.querySelector('.mac-notes-refresh')?.dataset.stage==='done');
 assert.equal(await feed.locator('[data-record]').first().getAttribute('data-record'),'fresh');
 assert.equal(await draft.innerText(),'Synthetic unsent draft');
 assert.equal(await draft.evaluate(node=>node===document.activeElement),true);
 offline=true;
 assert.equal(await page.getByRole('button',{name:'Sync Notes',exact:true}).count(),0);
 await page.evaluate(()=>window.dispatchEvent(new Event('tormie-refresh-notes')));
 await page.waitForFunction(()=>document.querySelector('.mac-notes-refresh')?.dataset.stage==='cached');
 assert.equal(calls.length,2);
 assert.equal(await feed.getByText('Synthetic from another device.').count(),1);
 assert.equal(await draft.innerText(),'Synthetic unsent draft');
 assert.ok(state.records.length>0);
 assert.deepEqual(errors,[]);
});
