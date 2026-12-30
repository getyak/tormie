import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

for(const engine of [chromium,webkit]) {
  test(`${engine.name()}: collapsed navigation keeps writing essentials and contains a long account identity`,async t=>{
    const {page,state,errors}=await fixture(t,engine,{signedIn:true});
    state.account.email='a-long-synthetic-account-name@example.invalid';
    state.agents.push(...[3,4,5].map(id=>({id:String(id),name:'Synthetic Agent '+id,kind:'pi',enabled:true,tags:[]})));
    await page.evaluate(next=>window.emitSyntheticState(next),state);
    const editor=page.getByRole('textbox',{name:'New record',exact:true});
    await editor.fill('Synthetic unsent writing draft.');
    await page.locator('#sidebar-resize').focus();await page.keyboard.press('Home');
    await page.mouse.move(700,300);await page.locator('#sidebar-resize').blur();
    await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarState==='rail');
    assert.equal(await page.locator('.nav > button:visible').count(),2);
    assert.equal(await page.locator('.agent-group .agent-nav:visible').count(),3);
    assert.equal(await page.locator('#sidebar-host').isVisible(),false);
    assert.equal(await page.locator('.account-row-copy').isVisible(),false);
    assert.equal(await page.locator('#sidebar-more-toggle').isVisible(),true);
    const geometry=await page.evaluate(()=>{
      const rail=document.querySelector('.sidebar').getBoundingClientRect();
      const nodes=[...document.querySelectorAll('.sidebar-bottom,.sidebar-bottom *')].filter(n=>n.getClientRects().length);
      return {width:rail.width,contained:nodes.every(n=>{const r=n.getBoundingClientRect();return r.left>=rail.left&&r.right<=rail.right&&r.bottom<=rail.bottom;})};
    });
    assert.equal(geometry.width,60);assert.equal(geometry.contained,true);
    await page.locator('#sidebar-more-toggle').focus();await page.keyboard.press('Enter');
    await page.waitForTimeout(180);
    assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'rail');
    assert.equal(await page.locator('#sidebar-more-menu').isVisible(),true);
    await page.keyboard.press('Escape');
    assert.equal(await editor.innerText(),'Synthetic unsent writing draft.');
    await page.locator('#sidebar-toggle').click();
    assert.equal(await page.locator('.account-row-copy').isVisible(),true);
    assert.equal(await page.locator('#sidebar-host').count(),0);
    assert.equal(await page.locator('#sidebar-more-menu').isVisible(),false);
    const row=page.locator('#sidebar-account');
    assert.equal(await row.locator('strong').innerText(),'a-long-synthetic-account-name');
    assert.equal(await row.locator('strong').getAttribute('title'),state.account.email);
    const baseline=await row.evaluate(n=>{
      const name=n.querySelector('strong').getBoundingClientRect(),status=n.querySelector('.account-row-status').getBoundingClientRect(),footer=n.closest('footer');
      return {sameLine:Math.abs(name.bottom-status.bottom)<5,contained:footer.scrollWidth<=footer.clientWidth};
    });
    assert.deepEqual(baseline,{sameLine:true,contained:true});
    assert.equal(await page.locator('.nav > button[data-page="conversation"]').count(),0);
    assert.equal(await page.locator('.nav > button[data-page="account-agent"]').count(),0);
    assert.deepEqual(errors,[]);
  });

  test(`${engine.name()}: More remains reachable by keyboard, closes deliberately and preserves the mounted draft`,async t=>{
    const {page,state,errors}=await fixture(t,engine,{signedIn:true});
    const editor=page.getByRole('textbox',{name:'New record',exact:true});
    await editor.fill('Synthetic draft kept while navigating.');
    const more=page.getByRole('button',{name:'More',exact:true});
    await more.focus();await page.keyboard.press('ArrowDown');
    const menu=page.getByRole('menu',{name:'More workspace options'});
    await menu.waitFor();assert.equal(await page.locator('#sidebar-more-conversations').evaluate(n=>n===document.activeElement),true);
    for(const name of ['Conversations','Account Agent','Agents','Library','Activity','Trash','On this Mac','Settings'])assert.equal(await menu.getByRole('menuitem',{name,exact:true}).isVisible(),true);
    await page.keyboard.press('End');assert.equal(await page.locator('#sidebar-more-settings').evaluate(n=>n===document.activeElement),true);
    await page.keyboard.press('Escape');assert.equal(await menu.isVisible(),false);assert.equal(await more.evaluate(n=>n===document.activeElement),true);
    await more.click();await page.setViewportSize({width:780,height:600});await menu.waitFor({state:'hidden'});assert.equal(await menu.isVisible(),false);
    await more.click();await menu.getByRole('menuitem',{name:'Activity',exact:true}).click();
    await page.locator('.full-pane h1').filter({hasText:'Activity'}).waitFor();
    await page.locator('#sidebar-nav-records').click();assert.equal(await editor.innerText(),'Synthetic draft kept while navigating.');
    await page.setViewportSize({width:380,height:420});
    await page.locator('#sidebar-toggle').click();await more.click();await menu.waitFor();
    const bounds=await menu.boundingBox();assert.ok(bounds.x>=0&&bounds.x+bounds.width<=380&&bounds.y>=0&&bounds.y+bounds.height<=420,JSON.stringify(bounds));
    await page.keyboard.press('Escape');assert.equal(await menu.isVisible(),false);
    await more.click();
    await page.evaluate(account=>window.emitSyntheticBoundary({account}),{...state.account,status:'signed_out',workspaceKey:'signed-out',generation:2});
    assert.equal(await page.locator('#sidebar-more-menu').isVisible(),false);
    assert.deepEqual(errors,[]);
  });
}

test('Mac Notes opens with an unfocused writer and individually framed cards',async t=>{
  const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false});
  await page.locator('[data-capture-ready]').waitFor({state:'attached'});
  const editor=page.getByRole('textbox',{name:'New record',exact:true});
  assert.equal(await editor.isVisible(),false);
  assert.equal(await page.locator('.feed-heading [data-mac-compose]').count(),0);
  assert.equal(await page.locator('[data-capture-save]').isEnabled(),false);
  const cards=page.getByRole('region',{name:'Saved notes'}).locator('.records-list > .record');
  await cards.nth(1).waitFor();
  for(const colorScheme of ['light','dark']){
    await page.emulateMedia({colorScheme});
    const surfaces=await cards.evaluateAll(notes=>notes.map(note=>{
      const css=getComputedStyle(note),bounds=note.getBoundingClientRect();
      return {closedBorder:[css.borderTopWidth,css.borderRightWidth,css.borderBottomWidth,css.borderLeftWidth].every(width=>width==='1px'),
        radius:parseFloat(css.borderTopLeftRadius),paper:css.backgroundColor,canvas:getComputedStyle(note.closest('[data-mac-notes]')).backgroundColor,
        top:bounds.top,bottom:bounds.bottom};
    }));
    assert.equal(surfaces.length,2);
    assert.ok(surfaces.every(card=>card.closedBorder&&card.radius>=12&&card.paper!==card.canvas),colorScheme);
    assert.ok(surfaces[1].top-surfaces[0].bottom>=10,colorScheme);
  }
  const composer=await page.getByRole('button',{name:'Write a note',exact:true}).boundingBox(),firstCard=await cards.first().boundingBox();
  assert.ok(composer.y+composer.height<=firstCard.y);
  assert.deepEqual(errors,[]);
});

test('WebKit keeps collapsed draft highlighting off search counts and card timestamps',async t=>{
  const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:true});
  await page.emulateMedia({reducedMotion:'reduce'});
  const editor=page.getByRole('textbox',{name:'New record',exact:true});
  await editor.fill('A synthetic draft. #Walks');
  const tags=()=>page.evaluate(()=>Array.from(CSS.highlights.get('tormie-capture-tags')||[],range=>range.toString()));
  assert.deepEqual(await tags(),['#Walks']);
  await page.locator('.mac-composer-close').click();
  await editor.waitFor({state:'hidden'});
  // A hidden Range can paint unrelated text without changing its computed
  // styles. Compare pixels with the draft highlight switched off and on.
  const unaffected=async locator=>{
    const before=await locator.screenshot();
    await page.evaluate(()=>{
      window.draftTags=CSS.highlights.get('tormie-capture-tags');
      CSS.highlights.delete('tormie-capture-tags');
    });
    const after=await locator.screenshot();
    await page.evaluate(()=>{
      if(window.draftTags)CSS.highlights.set('tormie-capture-tags',window.draftTags);
      delete window.draftTags;
    });
    assert.ok(before.equals(after),'The draft must not tint text outside its editor');
  };
  const search=page.getByRole('searchbox',{name:'Search Notes'});
  await search.fill('Synthetic');await search.press('Enter');
  await page.waitForFunction(()=>CSS.highlights.get('tormie-notes-search')?.size);
  await unaffected(page.locator('.desktop-search-context strong'));
  await search.press('Escape');
  await unaffected(page.locator('#saved-notes .card-record-time').first());
  await page.locator('[data-capture-rest]').click();
  assert.deepEqual(await tags(),['#Walks']);
  assert.equal(await editor.innerText(),'A synthetic draft. #Walks');
  assert.deepEqual(errors,[]);
});

test('Mac Notes uses one card frame in the feed, search, tags, editing and local archive',async t=>{
  const {page,state,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false,
    searchPage:({route,params,state})=>{
      const tag=params.get('tag'),query=params.get('q')||'';
      return route.fulfill({json:{records:state.records.filter(note=>note.text.includes(query)&&
        (!tag||note.tags?.includes(tag))),tag_scope:tag,next_cursor:null}});
    }});
  await page.setViewportSize({width:1450,height:1050});
  state.records[0].text='A synthetic shared card with #Layout';
  state.records[0].tags=['#Layout'];
  state.records[0].meta={transcript:{text:'Synthetic transcript uses the note typography.'}};
  state.recordsRevision='card-template';
  await page.evaluate(value=>window.emitSyntheticState(value),state);

  const saved=page.getByRole('region',{name:'Saved notes',exact:true});
  const card=saved.locator('.note-card[data-record="note"]');
  await card.getByText('A synthetic shared card with',{exact:false}).first().waitFor();
  const frame=card=>card.evaluate(node=>{
    const style=getComputedStyle(node),header=node.querySelector('.card-record-header'),time=header.querySelector('time');
    return {
      width:node.getBoundingClientRect().width,padding:style.padding,radius:style.borderRadius,
      borders:[style.borderTopWidth,style.borderRightWidth,style.borderBottomWidth,style.borderLeftWidth],
      headerHeight:header.getBoundingClientRect().height,headerGap:getComputedStyle(header).marginBottom,
      timeSize:getComputedStyle(time).fontSize,listGap:getComputedStyle(node.closest('[data-note-card-list]')).gap,
    };
  });
  const typography=part=>part.evaluate(node=>{
    const style=getComputedStyle(node);
    return {size:style.fontSize,leading:style.lineHeight};
  });
  const measure=await frame(card);
  const text=await typography(card.locator('.record-body > p'));
  assert.equal(measure.width,768);
  assert.equal(measure.listGap,'12px');
  assert.deepEqual(await typography(card.locator('.voice-transcript')),text);

  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  const tag=card.getByRole('button',{name:'Filter by #Layout',exact:true});
  const contrast=locator=>locator.evaluate(node=>{
    const style=getComputedStyle(node);
    // color-mix() serializes as color(srgb …) with unit fractions in WebKit.
    // Paint over the real menu surface so translucent focus colors count too.
    const context=document.createElement('canvas').getContext('2d');
    const luminance=value=>{
      context.fillStyle=value;
      context.fillRect(0,0,1,1);
      return Array.from(context.getImageData(0,0,1,1).data).slice(0,3)
        .map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
        .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
    };
    if(node.matches('[role=menuitem]'))luminance(getComputedStyle(node.closest('[role=menu]')).backgroundColor);
    const background=luminance(style.backgroundColor),foreground=luminance(style.color);
    return {dark:background<foreground,ratio:(foreground+.05)/(background+.05)};
  });
  await card.getByRole('button',{name:'Note actions',exact:true}).click();
  const menu=page.getByRole('menu',{name:'Note actions',exact:true});
  await menu.waitFor();
  // The compact Mac menu omits the web footer. Check its focused action.
  assert.equal(await menu.locator('.card-menu-meta').count(),0);
  await page.keyboard.press('ArrowDown');
  const selected=menu.locator('[role=menuitem]:focus-visible');
  for(const element of [tag,menu,selected]){
    const {dark,ratio}=await contrast(element);
    assert.ok(dark&&ratio>=4.5,'Dark Mac controls keep readable text on a dark surface');
  }
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});

  const search=page.getByRole('searchbox',{name:'Search Notes',exact:true});
  await search.fill('synthetic shared card');
  await search.press('Enter');
  await saved.locator('[data-record="ordinary"]').waitFor({state:'detached'});
  assert.deepEqual(await frame(card),measure);
  assert.deepEqual(await typography(card.locator('.record-body > p')),text);

  await page.getByRole('button',{name:'Clear search',exact:true}).click();
  await saved.locator('[data-record="ordinary"]').waitFor();
  await card.getByRole('button',{name:'Filter by #Layout',exact:true}).click();
  await saved.locator('[data-record="ordinary"]').waitFor({state:'detached'});
  assert.deepEqual(await frame(card),measure);

  await card.locator('.record-body > p').dblclick({position:{x:47,y:8}});
  const editor=card.getByRole('textbox',{name:'Edit note',exact:true});
  await editor.waitFor();
  assert.deepEqual(await frame(card),measure);
  assert.deepEqual(await typography(editor),text);
  await card.getByRole('button',{name:'Cancel editing',exact:true}).click();
  assert.deepEqual(await frame(card),measure);

  await page.locator('#sidebar-more-toggle').click();
  await page.getByRole('menuitem',{name:'Local notes',exact:true}).click();
  const local=page.getByRole('region',{name:'Local originals',exact:true}).locator('.note-card[data-record="note"]');
  await local.waitFor();
  assert.deepEqual(await frame(local),measure);
  assert.deepEqual(await typography(local.locator('.record-body > p')),text);
  assert.deepEqual(errors,[]);
});

test('Mac sidebar destinations follow dark appearance and ignore the legacy board capability',async t=>{
  const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false,
    capabilities:{shared_library:true,spaces_panel:true,note_places:true}});
  await page.setViewportSize({width:1160,height:720});
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  const responses={
    'library/search':{entities:[{name:'Synthetic field guide',id:'guide',type:'book'}],entries:[],next_cursor:null},
    places:{places:[],unlocated:[]},
  };
  for(const [path,json] of Object.entries(responses))await page.route('**/api/shared/'+path,route=>route.fulfill({json}));
  for(const [route,selector] of [['library','.library-entity'],['places','.places-query'],['library','.library-entity']]){
    if(route==='places'){
      await page.locator('#sidebar-more-toggle').click();
      await page.getByRole('menuitem',{name:'Places',exact:true}).click();
    }else await page.locator('#sidebar-nav-library').click();
    const surface=page.locator(selector).first();
    await surface.waitFor();
    assert.equal(await surface.evaluate(node=>getComputedStyle(node).colorScheme),'dark',route);
    assert.equal(await surface.evaluate(node=>getComputedStyle(node).backgroundColor==='rgb(255, 255, 255)'),false,route);
  }
  assert.equal(await page.locator('.library-destinations summary,.desktop-panels,[data-library-action=projects]').count(),0);
  assert.ok(await page.getByRole('button',{name:'Library settings'}).isVisible());
  assert.deepEqual(errors,[]);
});

test('native account capture keeps the full toolbar reachable in a compact window',async t=>{
  const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false});
  await page.setViewportSize({width:380,height:280});
  const capture=page.getByRole('region',{name:'Capture a note'});
  const editor=capture.getByRole('textbox',{name:'New record',exact:true});
  await page.getByRole('button',{name:'Write a note',exact:true}).waitFor();
  await page.keyboard.press('Meta+n');
  await editor.waitFor();
  assert.equal(await editor.evaluate(node=>node===document.activeElement),true);
  await editor.fill('A synthetic draft that stays in place.');
  const toolbar=capture.getByRole('group',{name:'Note tools'});
  const names=['Add a tag','Bold','Bulleted list','Numbered list','Code block','Add files','Record voice','Photo','Record video','Add location'];
  const more=toolbar.getByLabel('More tools',{exact:true});
  await more.click();
  for(const name of names){
    const tool=toolbar.getByRole('button',{name,exact:true});
    assert.equal(await tool.isVisible(),true,name);
    const bounds=await tool.boundingBox();
    assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=380&&bounds.y+bounds.height<=280,name);
  }
  await more.click();
  const saveBounds=await capture.getByRole('button',{name:'Save',exact:true}).boundingBox();
  const firstToolBounds=await toolbar.getByRole('button',{name:'Add a tag',exact:true}).boundingBox();
  assert.ok(Math.abs(saveBounds.y-firstToolBounds.y)<2,'Save shares the toolbar row at the minimum window width');
  await toolbar.getByRole('button',{name:'Add a tag',exact:true}).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await toolbar.getByRole('button',{name:'Bold',exact:true}).evaluate(element=>element===document.activeElement),true);
  assert.equal(await editor.innerText(),'A synthetic draft that stays in place.');
  assert.equal(await capture.getByRole('button',{name:'Save',exact:true}).isEnabled(),true);
  await page.getByRole('button',{name:'Close editor',exact:true}).click();
  await editor.waitFor({state:'hidden'});
  await page.locator('[data-capture-rest]').click();
  assert.equal(await editor.innerText(),'A synthetic draft that stays in place.');
  assert.deepEqual(errors,[]);
});

test('the Mac editor cross discards the active recording and preserves the typed draft', async t => {
  const {page,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:true});
  const capture=page.getByRole('region',{name:'Capture a note'});
  const editor=capture.getByRole('textbox',{name:'New record',exact:true});
  await editor.fill('Synthetic draft beside the microphone.');
  const close=page.getByRole('button',{name:'Close editor',exact:true});
  assert.equal(await close.getAttribute('title'),'Keep draft and close');
  await page.evaluate(()=>{
    window.syntheticMicrophoneStops=0;
    Object.defineProperty(navigator,'mediaDevices',{value:{
      getUserMedia:async()=>({getTracks:()=>[{stop(){window.syntheticMicrophoneStops++;}}]}),
    }});
    window.MediaRecorder=class {
      state='inactive';
      mimeType='audio/webm';
      start(){this.state='recording';}
      stop(){
        this.state='inactive';
        queueMicrotask(()=>{
          this.ondataavailable({data:new Blob(['Synthetic original bytes'])});
          this.onstop();
        });
      }
    };
  });
  await capture.getByRole('button',{name:'Record voice',exact:true}).click();
  await capture.getByRole('button',{name:'Finish recording',exact:true}).waitFor();
  assert.equal(await close.getAttribute('title'),'Cancel recording');
  await close.click();
  await editor.waitFor({state:'hidden'});
  await page.locator('[data-capture-rest]').click();
  assert.equal(await editor.innerText(),'Synthetic draft beside the microphone.');
  assert.equal(await capture.locator('.capture-audio-draft').count(),0);
  assert.ok(await page.evaluate(()=>window.syntheticMicrophoneStops)>0);
  assert.deepEqual(errors,[]);
});

test('Mac draft recovery stays usable above the writer',async t=>{
  const {page,state,drafts,errors}=await fixture(t,webkit,{signedIn:true,desktop:true,native:true,openCapture:false});
  const {origin,userId,workspaceKey}=state.account;
  const text='Synthetic previous draft.';
  const draftKey=JSON.stringify(['tormie-workspace-draft-v1',origin,userId,'desktop-capture-v1:previous',workspaceKey]);
  drafts.set(draftKey,{key:'synthetic-previous',text,revision:1});
  for(let index=0;index<3;index++){
    const key=JSON.stringify(['tormie-workspace-draft-v1',origin,userId,'desktop-capture-v1:example-'+index,workspaceKey]);
    drafts.set(key,{key:'synthetic-example-'+index,text:'Synthetic other draft '+index,revision:1});
  }
  const editor=page.getByRole('textbox',{name:'New record',exact:true});
  await page.getByRole('button',{name:'Write a note',exact:true}).click();
  await editor.waitFor();
  await page.locator('#sidebar-more-toggle').click();
  await page.getByRole('menuitem',{name:'Other drafts',exact:true}).click();
  await page.getByRole('button',{name:'Find other drafts',exact:true}).click();
  const rows=page.locator('.desktop-draft-items article');
  await rows.nth(3).waitFor();
  const bottomAction=rows.last().getByRole('button',{name:'Recover this draft',exact:true});
  await bottomAction.scrollIntoViewIfNeeded();
  assert.equal(await bottomAction.evaluate(button=>{
    const {left,top,width,height}=button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(left+width/2,top+height/2));
  }),true);
  await rows.filter({hasText:text}).getByRole('button',{name:'Recover this draft',exact:true}).click();
  await editor.waitFor();
  assert.equal(await editor.innerText(),text);
  assert.equal(await editor.evaluate(node=>node===document.activeElement),true);
  assert.equal(drafts.get(draftKey).text,text);
  assert.deepEqual(errors,[]);
});
