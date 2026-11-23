import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

for(const engine of [chromium,webkit]) {
  test(`${engine.name()}: Return exits loose lists and nested lists at the end of a note`,async t=>{
    const {page,errors}=await fixture(t,engine);
    const editor=page.getByRole('textbox',{name:'New record',exact:true});
    const toggle=page.getByRole('button',{name:'Markdown source',exact:true});
    const source=page.getByRole('textbox',{name:'New record Markdown source',exact:true});
    const examples=[
      ['- First\n\n- **Last** details',2],
      ['1. First\n\n2. Last',2],
      ['- First\n\n- `Last`',2,'code'],
      ['- First\n\n- [Last](https://example.invalid/)',2,'.vditor-ir__link'],
      ['- Parent\n  - Last child',2],
      ['- [x] Parent\n  - [ ] Last child',2],
    ];
    for(const [markdown,count,inline] of examples){
      await toggle.click();
      await source.fill(markdown);
      await toggle.click();
      await editor.focus();
      const originalItems=await editor.locator('li').allTextContents();
      await editor.locator('li').last().evaluate((item,selector)=>{
        const block=selector?item.querySelector(selector):item.lastElementChild?.matches('p')?item.lastElementChild:item;
        const text=[...block.childNodes]
          .findLast(node=>node.nodeType===Node.TEXT_NODE&&node.textContent.trim());
        getSelection().collapse(text,text.length);
      },inline);
      await page.keyboard.press('Enter');
      assert.equal(await editor.locator('li').count(),count+1);
      await page.keyboard.press('Enter');
      assert.equal(await editor.locator('li').count(),count);
      await page.keyboard.insertText('A new paragraph.');
      assert.equal(await editor.locator(':scope > p').last().innerText(),'A new paragraph.');
      assert.deepEqual(await editor.locator('li').allTextContents(),originalItems);
      await toggle.click();
      assert.match(await source.inputValue(),/\n\nA new paragraph\.\n?$/);
      await toggle.click();
    }
    assert.deepEqual(errors,[]);
  });

  test(`${engine.name()}: a workspace generation boundary retires sidebar focus and its drawer opener`,async t=>{
    const {page,state,errors,mutations}=await fixture(t,engine);
    await page.addInitScript(()=>{
      const SyntheticSource=window.EventSource;
      window.EventSource=class extends SyntheticSource {
        addEventListener(name,listener) {
          super.addEventListener(name,listener);
          if(name==='workspace_changed')window.emitSyntheticBoundary=next=>listener({data:JSON.stringify(next)});
        }
      };
    });
    await page.reload();await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();
    await page.setViewportSize({width:640,height:600});
    await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();
    await page.locator('.sidebar [data-action="profile"][data-id="one"]').focus();
    state.account.generation++;
    await page.evaluate(next=>window.emitSyntheticBoundary(next),state);
    assert.equal(await page.locator('.shell').count(),0);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();
    assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'closed');
    assert.equal(await page.locator('.sidebar [data-action="profile"][data-id="one"]').evaluate(node=>node===document.activeElement),false);
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('button',{name:'Toggle sidebar',exact:true}).evaluate(node=>node===document.activeElement),false);
    assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);
  });

  test(`${engine.name()}: resting rail uses stable runtime portraits after rename and reorder`,async t=>{
    const {page,state,errors,mutations}=await fixture(t,engine);
    const people=[1,5,2,3].map(index=>({id:`synthetic-agent-${index}`,name:`Synthetic ${index}`,kind:({1:'pi',5:'codex',2:'claude',3:'pi'})[index],enabled:true,tags:[]}));
    state.agents=people;state.runs=[];state.threads=[];
    await page.evaluate(next=>window.emitSyntheticState(next),state);
    await page.getByRole('separator',{name:'Resize sidebar',exact:true}).focus();await page.keyboard.press('Home');
    await page.mouse.move(700,300);await page.emulateMedia({reducedMotion:'reduce'});
    const avatars=people.slice(0,3).map(person=>page.locator(`.sidebar [data-id="${person.id}"] .agent-nav-avatar`));
    const signatures=await Promise.all(avatars.map(avatar=>avatar.evaluate(n=>[n.innerHTML,getComputedStyle(n).backgroundColor,getComputedStyle(n).color])));
    assert.deepEqual(await Promise.all(avatars.map(avatar=>avatar.locator('img').getAttribute('src'))),['/assets/agents/pi.png','/assets/agents/codex.png','/assets/agents/claude.png']);
    assert.equal(await page.locator(`.sidebar [data-id="${people[3].id}"]`).isVisible(),false);
    state.agents=[...people].reverse().map(person=>({...person,name:'Renamed '+person.name}));
    await page.evaluate(next=>window.emitSyntheticState(next),state);
    for(const [index,avatar] of avatars.entries())assert.deepEqual(await avatar.evaluate(n=>[n.innerHTML,getComputedStyle(n).backgroundColor,getComputedStyle(n).color]),signatures[index]);
    assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);
  });

  test(`${engine.name()}: an actual outside click dismisses the narrow drawer once`,async t=>{
    const {page,errors,mutations}=await fixture(t,engine);
    await page.setViewportSize({width:640,height:600});
    await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();
    assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'open');
    await page.mouse.click(590,250);
    assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'closed');
    assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);
  });

  test(`${engine.name()}: dialog Escape leaves the drawer for a second independent Escape`,async t=>{
    const {page,errors,mutations}=await fixture(t,engine);
    await page.setViewportSize({width:640,height:600});
    await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();
    await page.getByRole('button',{name:'Add an Agent',exact:true}).click();
    assert.equal(await page.getByRole('dialog').count(),1);
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(),0);
    assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'open');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'closed');
    assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);
  });

  test(`${engine.name()}: sync preserves separator, navigation and Agent keyboard focus and resolves the drawer opener`,async t=>{
    const {page,state,errors,mutations}=await fixture(t,engine);
    await page.waitForLoadState('networkidle');
    const sync=async label=>{state.runs[1].text=label;await page.evaluate(next=>window.emitSyntheticState(next),state);};
    const separator=page.getByRole('separator',{name:'Resize sidebar',exact:true});
    await separator.focus();await page.keyboard.press('End');await sync('Synthetic separator refresh.');
    assert.equal(await separator.evaluate(node=>node.id?node.id===document.activeElement?.id:node===document.activeElement),true,await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,400)));
    await page.keyboard.press('ArrowLeft');assert.equal(await separator.getAttribute('aria-valuenow'),'350');
    await page.keyboard.press('Home');await page.mouse.move(700,300);
    const navigation=page.locator('.nav [data-page="records"]');await navigation.focus();
    await sync('Synthetic navigation refresh.');
    assert.equal(await navigation.evaluate(node=>node.id?node.id===document.activeElement?.id:node===document.activeElement),true);
    const contact=page.locator('.sidebar [data-action="profile"][data-id="one"]');await contact.focus();
    state.agents[0].name='Renamed synthetic Pi';state.agents.reverse();await sync('Synthetic renamed and reordered Agent refresh.');
    assert.equal(await contact.evaluate(node=>node.id?node.id===document.activeElement?.id:node===document.activeElement),true);
    await page.waitForTimeout(300);assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'peek');
    const remainingFocus=[];
    for(const action of ['add-agent','account']) {
      const control=page.locator(action==='account'?'#sidebar-account':`.sidebar [data-action="${action}"]`);
      await control.focus();await sync(`Synthetic ${action} refresh.`);await page.waitForTimeout(300);
      remainingFocus.push([action,await control.evaluate(node=>node.id?node.id===document.activeElement?.id:node===document.activeElement),await page.locator('.shell').getAttribute('data-sidebar-state')]);
    }
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:640,height:600});
    const opener=page.getByRole('button',{name:'Toggle sidebar',exact:true});
    await opener.focus();await page.keyboard.press('Enter');await sync('Synthetic open drawer refresh.');
    assert.equal(await page.locator('.nav [data-page="records"]').evaluate(node=>node.id?node.id===document.activeElement?.id:node===document.activeElement),true);
    await page.keyboard.press('Escape');
    assert.equal(await opener.evaluate(node=>node.id?node.id===document.activeElement?.id:node===document.activeElement),true);
    await sync('Synthetic opener refresh.');assert.equal(await opener.evaluate(node=>node.id?node.id===document.activeElement?.id:node===document.activeElement),true);
    await page.keyboard.press('Enter');
    const scrim=page.getByRole('button',{name:'Close sidebar',exact:true});
    await scrim.focus();await sync('Synthetic focused drawer scrim refresh.');
    remainingFocus.push(['scrim',await scrim.evaluate(node=>node.id?node.id===document.activeElement?.id:node===document.activeElement),await page.locator('.shell').getAttribute('data-sidebar-state')]);
    assert.deepEqual(remainingFocus,[['add-agent',true,'peek'],['account',true,'peek'],['scrim',true,'open']]);
    await page.keyboard.press('Escape');assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'closed');
    assert.equal(await opener.evaluate(node=>node.id?node.id===document.activeElement?.id:node===document.activeElement),true);
    assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);
  });

  test(`${engine.name()}: full Mac writing grows naturally and keeps raw selection during sync and resizing`,async t=>{
    const {page,state,errors,mutations}=await fixture(t,engine);
    const editor=page.getByRole('textbox',{name:'New record',exact:true});
    await editor.focus();
    assert.deepEqual(await page.locator('.capture').evaluate(node=>{
      const style=getComputedStyle(node);
      return [style.borderTopColor,style.boxShadow];
    }),['rgb(124, 148, 120)','none']);
    const empty=await page.locator('.capture').boundingBox();
    const text=Array.from({length:44},(_,i)=>`Synthetic paragraph ${i}. 你好 🦦 — an original thought with room to grow.`).join('\n\n');
    await editor.fill(text);
    await page.waitForFunction(()=>document.querySelector('.capture').getBoundingClientRect().height>1400);
    const tall=await page.locator('.capture').boundingBox();assert.ok(tall.height>empty.height+1000);
    assert.equal(await editor.evaluate(node=>getComputedStyle(node).overflowY),'visible');
    const footer=await page.locator('.capture-footer').boundingBox();assert.ok(footer.y>=44&&footer.y+footer.height<=820);
    await page.getByRole('button',{name:'Markdown source',exact:true}).click();
    const source=page.getByRole('textbox',{name:'New record Markdown source',exact:true});
    const exact=await source.inputValue();assert.match(exact,/Synthetic paragraph 43/);
    await source.evaluate(node=>{node.focus({preventScroll:true});node.setSelectionRange(55,88,'backward');window.retainedRaw=node;document.querySelector('.capture-dock').scrollTop=500;});
    state.runs[1].text='Synthetic progress without a writing change.';
    await page.evaluate(next=>window.emitSyntheticState(next),state);
    await page.setViewportSize({width:1500,height:820});
    assert.equal(await source.inputValue(),exact);
    assert.deepEqual(await source.evaluate(node=>[node===window.retainedRaw,node===document.activeElement,node.selectionStart,node.selectionEnd,node.selectionDirection]),[true,true,55,88,'backward']);
    const wide=await page.locator('.capture').boundingBox();assert.ok(wide.width>1000,'available Mac width is used');
    await page.setViewportSize({width:900,height:600});
    const narrow=await page.locator('.capture').boundingBox();assert.ok(wide.width>narrow.width+400);
    await source.fill('Synthetic short draft.');
    await page.waitForFunction(()=>document.querySelector('.capture').getBoundingClientRect().height<300);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    state.records.find(item=>item.id==='ordinary').text=text;state.recordsRevision='long-saved-original';
    await page.evaluate(next=>window.emitSyntheticState(next),state);
    await page.waitForFunction(()=>document.querySelector('[data-record="ordinary"] .record-body').getBoundingClientRect().height>1400);
    assert.equal(await page.locator('[data-record="ordinary"] .record-body').evaluate(node=>node.classList.contains('clamped')),false,'saved originals open completely by default');
    await page.getByRole('button',{name:'Show less',exact:true}).click();
    assert.equal(await page.locator('[data-record="ordinary"] .record-body').evaluate(node=>node.classList.contains('clamped')),true,'collapsing a note remains deliberate');
    assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);
  });

  test(`${engine.name()}: sidebar drag retains the actual writer and defers sync, then rail preview leaves the content still`,async t=>{
    const {page,state,errors,mutations}=await fixture(t,engine);
    const editor=page.getByRole('textbox',{name:'New record',exact:true});await editor.fill('Synthetic draft with exact selection.');
    await editor.evaluate(node=>{window.retainedLive=node;const range=document.createRange();range.setStart(node.firstChild.firstChild||node.firstChild,3);range.collapse(true);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);});
    const selection=await editor.evaluate(()=>getSelection().anchorOffset);
    const separator=page.getByRole('separator',{name:'Resize sidebar',exact:true}),box=await separator.boundingBox();
    await page.mouse.move(box.x+box.width/2,box.y+100);await page.mouse.down();await page.mouse.move(320,box.y+100,{steps:8});
    assert.equal(await page.locator('.shell').getAttribute('data-sidebar-dragging'),'true');
    state.runs[1].text='Synthetic sync during drag.';await page.evaluate(next=>window.emitSyntheticState(next),state);
    assert.equal(await editor.evaluate(node=>node===window.retainedLive&&node===document.activeElement),true);
    await page.mouse.up();await page.waitForFunction(()=>!document.querySelector('.shell').dataset.sidebarDragging);
    await page.waitForTimeout(60);
    assert.equal(await editor.evaluate(node=>node===window.retainedLive&&node===document.activeElement),true);
    assert.equal(await editor.evaluate(()=>getSelection().anchorOffset),selection);
    assert.equal(await editor.innerText(),'Synthetic draft with exact selection.');
    assert.ok(Number(await separator.getAttribute('aria-valuenow'))>=315);
    const next=await separator.boundingBox();await page.mouse.move(next.x+next.width/2,next.y+100);await page.mouse.down();await page.mouse.move(140,next.y+100,{steps:8});await page.mouse.up();
    await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarState==='rail');
    const preference=await page.evaluate(()=>JSON.parse(localStorage.getItem('tormie.macos.sidebar.v1')));assert.deepEqual(Object.keys(preference).sort(),['collapsed','width']);assert.equal(preference.collapsed,true);
    const bounds=await page.locator('.workspace').boundingBox();
    await page.mouse.move(25,200);await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarState==='peek');
    assert.deepEqual(await page.locator('.workspace').boundingBox(),bounds);
    await page.mouse.move(700,300);await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarState==='rail');
    await page.locator('.nav [data-page="records"]').focus();await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarState==='peek');
    await page.keyboard.press('Escape');await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarState==='rail');
    await page.reload();await editor.waitFor();assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'),'rail');
    await page.setViewportSize({width:640,height:600});await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarMode==='drawer');
    await page.getByRole('button',{name:'Toggle sidebar',exact:true}).click();await page.getByRole('button',{name:'Open Settings',exact:true}).waitFor();
    await page.keyboard.press('Escape');await page.waitForFunction(()=>document.querySelector('.shell').dataset.sidebarState==='closed');
    assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);
  });
}
