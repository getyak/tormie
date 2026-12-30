import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

// A long account keeps every loaded note in memory but only a window of cards in
// the document, so an appended page does not re-lay out thousands of cards.
const TOTAL=700;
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
  assert.ok(initial.count>6&&initial.count<50,'one viewport with a buffer costs less than a full page');
  assert.equal(initial.firstId,records[0].id,'the window opens at the newest note');
  assert.equal(initial.lastId,records[initial.count-1].id);

  // Reading to the end moves the window down without growing the document.
  for(let round=0;round<6;round++){
    await page.evaluate(()=>{const scroller=document.querySelector('[data-mac-notes-scroll]');scroller.scrollTop=scroller.scrollHeight;});
    await page.waitForTimeout(120);
  }
  const bottom=await cards(page);
  assert.ok(bottom.count<50,'the window stays bounded after the writer resizes the viewport');
  assert.ok(bottom.scrollHeight>60*TOTAL,'the scrollbar includes unmounted cards');
  assert.equal(bottom.lastId,records[TOTAL-1].id,'the oldest note is reachable at the end');
  assert.notEqual(bottom.firstId,records[0].id,'the newest note left the document');

  // Scrolling back up rebuilds the notes above the window. The card that was on
  // screen must never be the one that disappears.
  let previous=await cards(page);
  let reveals=0;
  const scrollStep=900;
  // Card heights vary by browser and fonts. Budget the distance through all
  // loaded notes, including the cards prepended when each window rebuilds.
  const maxScrolls=Math.max(160,Math.ceil(bottom.scrollHeight/scrollStep)+4);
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
      assert.ok(now.count<50,'a rebuilt window never exceeds the cap');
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
  assert.ok(state.count<=50,'only the pinned editor may extend the window');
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
  assert.ok(bottom.count<50,'the window stays bounded after a jump');
  assert.equal(bottom.lastId,records[TOTAL-1].id,'one jump to the end reaches the oldest note');
  assert.equal(bottom.firstId,records[TOTAL-bottom.count].id,'the window moved to the end of the loaded notes');
  await page.evaluate(()=>{document.querySelector('[data-mac-notes-scroll]').scrollTop=0;});
  await page.waitForTimeout(300);
  const top=await cards(page);
  assert.ok(top.count<50);
  assert.equal(top.firstId,records[0].id,'one jump back to the top reaches the newest note');
  assert.equal(top.scrollTop,0,'the reader lands on the top of the list');
  // Half way down the thumb is half way through the loaded notes, not half way
  // through whichever window happened to be on screen.
  await page.evaluate(()=>{const scroller=document.querySelector('[data-mac-notes-scroll]');scroller.scrollTop=Math.round((scroller.scrollHeight-scroller.clientHeight)/2);});
  await page.waitForTimeout(300);
  const middle=await cards(page);
  const middleIndex=records.findIndex(note=>note.id===middle.visibleId);
  assert.ok(middle.count<50,'a mid-list jump keeps the window bounded');
  assert.ok(middleIndex>=0&&Math.abs(middleIndex-(TOTAL-1)/2)<=40,'half way down the thumb lands half way through the notes: '+middleIndex);
  assert.deepEqual(errors,[]);
});

// When the editor is taller than the viewport, taking the reading position
// after removing it incorrectly anchors the reader to the next note.
for(const engine of [chromium,webkit])test(`${engine.name()}: closing a long inline edit keeps the line in place without writing an empty draft`,async t=>{
  const notes=records.slice(0,60).map((note,index)=>index===3
    ?{...note,text:Array.from({length:40},(_,i)=>'Synthetic line '+i+'.').join('\n\n')}:note);
  const {page,errors}=await fixture(t,engine,{signedIn:true,native:true,desktop:true,openCapture:false,
    searchPage:({route})=>route.fulfill({json:{records:notes,next_cursor:null,total:notes.length}})});
  const changes=[];
  page.on('request',request=>{
    if(request.method()!=='GET'&&new URL(request.url()).pathname==='/api/client-drafts')changes.push(request.method());
  });
  const card=page.locator('[data-record="'+notes[3].id+'"]');
  const line=card.locator('.record-body p').nth(12);
  await line.evaluate(node=>node.scrollIntoView({block:'center'}));
  const before=await line.boundingBox();
  for(const modified of [false,true]){
    await line.dblclick();
    const editor=card.getByRole('textbox',{name:'Edit note',exact:true});
    await editor.waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-inline-editor] [contenteditable=true]:focus'));
    if(modified)await page.keyboard.insertText(' 中文');
    await page.keyboard.press('Escape');
    await line.waitFor();
    assert.ok(Math.abs((await line.boundingBox()).y-before.y)<2,'the same paragraph stays at its reading position');
    assert.equal(await card.evaluate(node=>node===document.activeElement),true);
    assert.equal(await line.textContent(),'Synthetic line 12.');
    if(!modified)assert.deepEqual(changes,[]);
  }
  assert.ok(changes.includes('PUT')&&changes.at(-1)==='DELETE','a changed draft is still persisted and explicitly discarded');
  assert.deepEqual(errors,[]);
});

for(const engine of [chromium,webkit])test(`${engine.name()}: reversing over variable heights keeps the visible node and pixel offset`,async t=>{
  const notes=records.slice(0,130).map((note,i)=>({...note,text:note.text+'\n\n'+('Synthetic paragraph.\n\n'.repeat(i%7))}));
  const {page,errors}=await fixture(t,engine,{signedIn:true,native:true,desktop:true,openCapture:false,
    searchPage:({route})=>route.fulfill({json:{records:notes,next_cursor:null,total:notes.length}})});
  await page.locator('[data-record="'+notes[5].id+'"]').waitFor();
  const metrics=await page.evaluate(async()=>{
    const port=document.querySelector('[data-mac-notes-scroll]');
    const list=document.querySelector('[data-note-card-list]');
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const top=port.getBoundingClientRect().top;
    let maxDelta=0,replaced=0,empty=0,shifts=0;
    for(const step of [410,-410]){
      for(let i=0;i<40;i++){
        const first=list.querySelector('[data-record]');
        port.scrollTop+=step;
        const card=[...list.querySelectorAll(':scope > [data-record]')].find(node=>{
          const box=node.getBoundingClientRect();
          return box.bottom>top&&box.top<top+port.clientHeight;
        });
        if(!card){empty++;continue;}
        const y=card.getBoundingClientRect().top;
        await frame();
        if(!card.isConnected)replaced++;
        if(first!==list.querySelector('[data-record]'))shifts++;
        maxDelta=Math.max(maxDelta,Math.abs(card.getBoundingClientRect().top-y));
      }
    }
    return {maxDelta,replaced,empty,shifts,end:port.scrollTop};
  });
  assert.ok(metrics.shifts>2);
  assert.equal(metrics.empty,0);
  assert.equal(metrics.replaced,0);
  assert.ok(metrics.maxDelta<2,JSON.stringify(metrics));
  assert.ok(metrics.end<2,JSON.stringify(metrics));
  assert.deepEqual(errors,[]);
});

for(const engine of [chromium,webkit])test(`${engine.name()}: a late portrait above the reader preserves the visible paragraph`,async t=>{
  const notes=records.slice(0,50);
  notes[0]={...notes[0],assets:[{id:'portrait',mime_type:'image/png',filename:'Synthetic portrait.png',url:'/api/v1/assets/portrait'}]};
  const {default:sharp}=await import('sharp');
  const body=await sharp({create:{width:420,height:700,channels:3,background:'#bbddcc'}}).png().toBuffer();
  let listReady,decode;
  const gate=new Promise(resolve=>{listReady=resolve;});
  const image=new Promise(resolve=>{decode=resolve;});
  const {page,errors}=await fixture(t,engine,{signedIn:true,native:true,desktop:true,openCapture:false,
    searchPage:async({route})=>{await gate;return route.fulfill({json:{records:notes,next_cursor:null,total:notes.length}});}});
  await page.route('**/api/account/assets/**',async route=>{await image;return route.fulfill({body,contentType:'image/png'});});
  listReady();
  const tile=page.locator('[data-note-photo]');
  const paragraph=page.locator('[data-record="'+notes[4].id+'"] .record-body');
  await tile.waitFor();
  await paragraph.evaluate(node=>node.scrollIntoView({block:'start'}));
  const before=await paragraph.boundingBox(),height=(await tile.boundingBox()).height;
  decode();
  await page.locator('[data-note-photo][data-photo-state=ready]').waitFor({timeout:5000});
  assert.ok((await tile.boundingBox()).height>height+80,'portrait changes the card height');
  assert.ok(Math.abs((await paragraph.boundingBox()).y-before.y)<2);
  assert.deepEqual(errors,[]);
});
