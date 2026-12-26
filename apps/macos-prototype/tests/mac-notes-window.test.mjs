import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

// A long account keeps every loaded note in memory but only a window of cards in
// the document, so an appended page does not re-lay out thousands of cards.
const TOTAL=700,WINDOW_TOTAL=600;
const records=Array.from({length:TOTAL},(_,index)=>({
  id:'window-note-'+String(index).padStart(4,'0'),
  version:1,
  kind:'text',
  text:'Synthetic windowed note '+index,
  createdAt:new Date(Date.UTC(2026,10,10,0,0,0)-index*60000).toISOString(),
  captured_at:new Date(Date.UTC(2026,10,10,0,0,0)-index*60000).toISOString(),
  tags:[],
  assets:[],
  synthetic:true
}));

const cards=page=>page.evaluate(()=>{
  const scroller=document.querySelector('[data-mac-notes-scroll]');
  const list=document.querySelector('.records-list');
  const top=scroller.getBoundingClientRect().top;
  const nodes=[...list.children].filter(node=>node.dataset.record);
  const first=nodes.find(node=>node.getBoundingClientRect().bottom>top);
  return {
    count:nodes.length,
    firstId:nodes[0]?.dataset.record||null,
    lastId:nodes[nodes.length-1]?.dataset.record||null,
    visibleId:first?.dataset.record||null,
    visibleOffset:first?Math.round(first.getBoundingClientRect().top-top):null,
    scrollTop:Math.round(scroller.scrollTop),
    scrollHeight:scroller.scrollHeight
  };
});
const has=page=>id=>page.evaluate(value=>!!document.querySelector('.records-list [data-record="'+value+'"]'),id);

for(const engine of [chromium,webkit])test(`${engine.name()}: a long account keeps a bounded card window and rebuilds it while scrolling`,async t=>{
  const {page,errors}=await fixture(t,engine,{signedIn:true,native:true,desktop:true,
    searchPage:({route,params})=>route.fulfill({json:{records,tag_scope:params.get('tag')||null,next_cursor:null,total:TOTAL}})});
  await page.locator('.records-list [data-record]').first().waitFor();
  const initial=await cards(page);
  assert.equal(initial.count,600,'the document holds one window of cards, not the whole account');
  assert.equal(initial.firstId,records[0].id,'the window opens at the newest note');
  assert.equal(initial.lastId,records[599].id);

  // Reading to the end moves the window down without growing the document.
  for(let round=0;round<6;round++){
    await page.evaluate(()=>{const scroller=document.querySelector('[data-mac-notes-scroll]');scroller.scrollTop=scroller.scrollHeight;});
    await page.waitForTimeout(120);
  }
  const bottom=await cards(page);
  assert.equal(bottom.count,600,'the window stays bounded at the end of the account');
  assert.equal(bottom.lastId,records[TOTAL-1].id,'the oldest note is reachable at the end');
  assert.notEqual(bottom.firstId,records[0].id,'the newest note left the document');

  // Scrolling back up rebuilds the notes above the window. The card that was on
  // screen must never be the one that disappears.
  let previous=await cards(page);
  let reveals=0;
  const scrollStep=900;
  // Card heights vary by browser and fonts. Budget the distance through all
  // loaded notes, including the cards prepended when each window rebuilds.
  const maxScrolls=Math.max(160,Math.ceil(bottom.scrollHeight*TOTAL/(WINDOW_TOTAL*scrollStep))+4);
  for(let round=0;round<maxScrolls&&previous.firstId!==records[0].id;round++){
    const visible=previous.visibleId;
    await page.evaluate(async step=>{
      const scroller=document.querySelector('[data-mac-notes-scroll]');
      scroller.scrollTop=Math.max(0,scroller.scrollTop-step);
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    },scrollStep);
    const now=await cards(page);
    if(now.firstId!==previous.firstId){
      reveals++;
      assert.ok(now.count<=600,'a rebuilt window never exceeds the cap');
      assert.equal(await has(page)(visible),true,'the visible card stays in the document across a rebuild: '+visible);
    }
    previous=now;
  }
  assert.ok(reveals>0,'scrolling up rebuilt the window at least once');
  assert.equal(previous.firstId,records[0].id,'scrolling back reaches the newest note');
  assert.deepEqual(errors,[]);
});

// An open edit is pinned: the window may grow to keep it, but it must never drop
// the card that holds unsent writing.
for(const engine of [chromium,webkit])test(`${engine.name()}: an open edit stays in the document while the window moves`,async t=>{
  const {page,errors}=await fixture(t,engine,{signedIn:true,native:true,desktop:true,
    searchPage:({route,params})=>route.fulfill({json:{records,tag_scope:params.get('tag')||null,next_cursor:null,total:TOTAL}})});
  await page.locator('.records-list [data-record]').first().waitFor();
  const card=page.locator('.records-list [data-record="'+records[0].id+'"]');
  await card.locator('.record-body').dblclick();
  const editor=card.getByRole('textbox',{name:'Edit note',exact:true});
  await editor.waitFor();
  await editor.fill('Synthetic windowed edit that must survive');
  for(let round=0;round<8;round++){
    await page.evaluate(()=>{const scroller=document.querySelector('[data-mac-notes-scroll]');scroller.scrollTop=scroller.scrollHeight;});
    await page.waitForTimeout(150);
  }
  const state=await page.evaluate(id=>{
    const nodes=[...document.querySelectorAll('.records-list > [data-record]')];
    return {count:nodes.length,lastId:nodes[nodes.length-1]?.dataset.record||null,kept:!!document.querySelector('.records-list [data-record="'+id+'"]')};
  },records[0].id);
  assert.equal(state.kept,true,'the card being edited never leaves the document');
  assert.equal(state.lastId,records[TOTAL-1].id,'reading still reaches the oldest note');
  assert.ok(state.count<=601,'only the pinned editor may extend the window');
  assert.equal(await editor.evaluate(node=>node.value??node.textContent),'Synthetic windowed edit that must survive','the open edit keeps its exact text');
  assert.equal(await editor.evaluate(node=>node===document.activeElement),true,'scrolling keeps editor focus');
  assert.deepEqual(errors,[]);
});

// Dragging the scrollbar to an end is one long jump, not a page of reading, so it
// lands on that end of the loaded notes instead of walking the window a screen at
// a time.
for(const engine of [chromium,webkit])test(`${engine.name()}: a scrollbar jump to an end lands on that end of the loaded notes`,async t=>{
  const {page,errors}=await fixture(t,engine,{signedIn:true,native:true,desktop:true,
    searchPage:({route,params})=>route.fulfill({json:{records,tag_scope:params.get('tag')||null,next_cursor:null,total:TOTAL}})});
  await page.locator('.records-list [data-record]').first().waitFor();
  await page.evaluate(()=>{const scroller=document.querySelector('[data-mac-notes-scroll]');scroller.scrollTop=scroller.scrollHeight;});
  await page.waitForTimeout(300);
  const bottom=await cards(page);
  assert.equal(bottom.count,600,'the window stays bounded after a jump');
  assert.equal(bottom.lastId,records[TOTAL-1].id,'one jump to the end reaches the oldest note');
  assert.equal(bottom.firstId,records[TOTAL-WINDOW_TOTAL].id,'the window moved to the end of the loaded notes');
  await page.evaluate(()=>{document.querySelector('[data-mac-notes-scroll]').scrollTop=0;});
  await page.waitForTimeout(300);
  const top=await cards(page);
  assert.equal(top.count,600);
  assert.equal(top.firstId,records[0].id,'one jump back to the top reaches the newest note');
  assert.equal(top.scrollTop,0,'the reader lands on the top of the list');
  // Half way down the thumb is half way through the loaded notes, not half way
  // through whichever window happened to be on screen.
  await page.evaluate(()=>{const scroller=document.querySelector('[data-mac-notes-scroll]');scroller.scrollTop=Math.round((scroller.scrollHeight-scroller.clientHeight)/2);});
  await page.waitForTimeout(300);
  const middle=await cards(page);
  const middleIndex=records.findIndex(note=>note.id===middle.visibleId);
  assert.equal(middle.count,600,'a mid-list jump keeps the window bounded');
  assert.ok(middleIndex>=0&&Math.abs(middleIndex-(TOTAL-1)/2)<=40,'half way down the thumb lands half way through the notes: '+middleIndex);
  assert.deepEqual(errors,[]);
});
