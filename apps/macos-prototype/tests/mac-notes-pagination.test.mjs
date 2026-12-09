import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

// A reader who reaches the end while a page is still loading must get the next page
// once that read finishes. Only a refresh used to schedule that retry, so an appended
// page that did not fill the viewport left the list looking finished.
const TOTAL=53,FIRST=50;
const records=Array.from({length:TOTAL},(_,index)=>({
  id:'page-note-'+String(index).padStart(4,'0'),
  version:1,
  kind:'text',
  text:'Synthetic paged note '+index,
  createdAt:new Date(Date.UTC(2026,10,10,0,0,0)-index*60000).toISOString(),
  captured_at:new Date(Date.UTC(2026,10,10,0,0,0)-index*60000).toISOString(),
  tags:[],
  assets:[],
  synthetic:true
}));

for(const engine of [chromium,webkit])test(`${engine.name()}: reaching the end during an in-flight page still loads the next page`,async t=>{
  const cursors=[];
  // The appended page is held until the reader has reached the end again, so the
  // second reach is certain to happen while that read is in flight.
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const {page,errors}=await fixture(t,engine,{signedIn:true,native:true,desktop:true,
    searchPage:async({route,params})=>{
      const cursor=params.get('cursor');
      cursors.push(cursor||'first');
      const start=cursor?Number(cursor):0;
      const size=start===0?FIRST:1;
      if(start===FIRST)await held;
      return route.fulfill({json:{records:records.slice(start,start+size),tag_scope:params.get('tag')||null,next_cursor:start+size<TOTAL?String(start+size):null,total:TOTAL}});
    }});
  await page.locator('.records-list [data-record]').first().waitFor();
  const scroller=page.locator('[data-mac-notes-scroll]');
  await scroller.evaluate(node=>{node.scrollTop=node.scrollHeight;});
  await page.waitForFunction(()=>document.querySelectorAll('.records-list > [data-record]').length===50,{timeout:8000}).catch(()=>{});
  await page.waitForTimeout(200);
  // The reader reaches for the end again while the appended page is still in flight.
  await scroller.evaluate(node=>{node.scrollTop=node.scrollHeight;});
  await page.waitForTimeout(200);
  release();
  // The next page has to be appended, not merely requested: a prefetch may already
  // have asked for it without the reader ever receiving it.
  await page.waitForFunction(count=>document.querySelectorAll('.records-list > [data-record]').length>=count,FIRST+2,{timeout:8000});
  assert.ok(cursors.includes(String(FIRST+1)),'the page after the in-flight read is requested: '+JSON.stringify(cursors));
  assert.deepEqual(errors,[]);
});
