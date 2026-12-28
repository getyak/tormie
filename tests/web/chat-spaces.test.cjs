const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');
const {chromium,webkit}=require('playwright');

test('Chat delivers two Spaces, replies to one, and opens its latest revision in Library',async t=>{
  const {configuration}=await import('../../server/config.mjs');
  const {createApplication}=await import('../../server/http.mjs');
  const {createPreviewServer,closePreviewServer}=await import('../../scripts/serve.mjs');
  const {grantSyntheticProcessing}=await import('../helpers/privacy.mjs');
  const dir=mkdtempSync(join(tmpdir(),'tormie-chat-spaces-'));
  const chart={title:'Reading by month',format:'html',content:`<style>body{margin:0;background:#ebf0e6;color:#234b3c;padding:24px 32px;font:18px system-ui}h1{font:32px Georgia;margin:0 0 16px}div{padding:5px 12px;background:#b9d6b8;margin:6px 0;border-radius:5px}</style>
    <h1>Books finished</h1><div style="width:42%">Jan · 3</div><div style="width:95%">Feb · 7</div><div style="width:56%">Mar · 4</div>
    <script>document.body.textContent='Untrusted script'</script>`};
  const doc={title:'Book club plan',format:'blocks',content:JSON.stringify([
    {type:'heading',text:'Next book club'},{type:'text',text:'Synthetic reading group · Saturday'},
    {type:'check',text:'Choose a passage'},{type:'check',text:'Bring two questions'}])};
  let step=0,chartID,selected;
  const invoke=(name,args)=>({content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  const fetchImpl=async(url,options)=>{
    assert.equal(new URL(url).hostname,'model.example.invalid');
    const body=JSON.parse(options.body),last=body.messages.findLast(m=>m.role==='tool');
    const result=last&&JSON.parse(last.content).result;
    if(step===1)chartID=result.id;
    if(step===3)selected=body.messages[0].content;
    const message=[
      ()=>invoke('tormie_page_create',chart),
      ()=>invoke('tormie_page_create',doc),
      ()=>({content:'Here are your reading chart and the plan for Saturday.'}),
      ()=>invoke('tormie_page_read',{id:chartID}),
      ()=>invoke('tormie_page_update',{id:result.id,expected_revision:result.revision,find:'width:56%">Mar · 4',replacement:'width:85%">Mar · 6',pinned:true}),
      ()=>invoke('tormie_page_monthly',{id:chartID,month_day:1,timezone:'Asia/Singapore',hour:9,minute:0,prompt:'Add new reading counts.'}),
      ()=>({content:'March now shows six books. I pinned the chart and prepared a monthly update.'})
    ][step++]();
    return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
  };
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:dir,TORMIE_AI_PROVIDER:'deepseek',
    DEEPSEEK_API_KEY:'synthetic-key',DEEPSEEK_BASE_URL:'https://model.example.invalid'}),fetchImpl,startBackgroundWork:false});
  const server=createPreviewServer({application:app});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  t.after(async()=>{await browser?.close();await closePreviewServer(server,app);rmSync(dir,{recursive:true,force:true});});
  const user=app.store.createUser('synthetic@example.invalid','synthetic-password');
  grantSyntheticProcessing(app,user);
  app.library.pages.access(user.id,'edit');
  const writer=app.agents.create(user.id,{name:'Synthetic writer'},'synthetic-writer');
  app.runs.start();
  const {token}=app.store.issueSession(user.id);
  browser=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch();
  const context=await browser.newContext();
  await context.addCookies([{name:'tormie_session',value:token,url:origin}]);
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  const shot=async label=>{if(process.env.SPACE_PROOF)await page.screenshot({path:join(process.env.SPACE_PROOF,label+'.png')});};
  page.setDefaultTimeout(10000);
  try{
    await page.goto(origin+'/?view=library');
    assert.equal(new URL(page.url()).origin,origin);
    assert.match(await page.title(),/Tormie/);
    await page.locator('#sidebar-nav-conversation').click();
    const input=page.locator('.account-conversation textarea[name=message]:visible').last();
    const ask=async text=>{await input.fill(text);await input.press('Enter');};
    await ask('Create a reading chart and a book club plan from my synthetic example.');
    const web=page.locator('.chat-space').filter({hasText:chart.title});
    const plan=page.locator('.chat-space').filter({hasText:doc.title});
    await web.first().frameLocator('iframe').getByText('Mar · 4').waitFor();
    await plan.frameLocator('iframe').getByText('Choose a passage').waitFor();
    assert.equal(await web.frameLocator('iframe').locator('script').count(),0);
    assert.equal(app.store.db.prepare('SELECT count(*) n FROM library_page_views').get().n,0);
    await shot('chat');
    await page.setViewportSize({width:390,height:844});
    await plan.scrollIntoViewIfNeeded();
    assert.ok(await plan.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
    await shot('narrow');
    await page.setViewportSize({width:1280,height:800});
    await web.getByRole('button',{name:'Reply to '+chart.title}).click();
    await page.locator('.conversation-reply-context').getByText(/Reading by month/).waitFor();
    await ask('Change March to six, pin this and refresh monthly.');
    await web.nth(1).frameLocator('iframe').getByText('Mar · 6').waitFor();
    assert.ok(selected.includes('explicitly selected Space id is '+chartID));
    assert.equal(app.library.pages.get(user.id,chartID).pinned,1);
    await web.nth(1).getByText('Review monthly updates').click();
    const task=page.locator('[data-agent-inspector] article').filter({hasText:'Monthly · Reading by month'});
    await task.getByText(/Monthly on day 1/).waitFor();
    await task.getByText(/new Web and Mac text notes/).waitFor();
    await task.getByText('Add new reading counts.').waitFor();
    await shot('monthly-review');
    await task.getByRole('button',{name:'Enable task'}).click();
    await task.getByRole('button',{name:'Pause task'}).waitFor();
    await page.reload();
    if(!await page.locator('.account-conversation:visible').count())await page.locator('#sidebar-nav-conversation').click();
    await web.first().scrollIntoViewIfNeeded();
    await web.first().frameLocator('iframe').getByText('Mar · 4').waitFor();
    await web.first().locator('.chat-space-open').click();
    await page.frameLocator('.pg > iframe').getByText('Mar · 6').waitFor();
    await page.locator('[data-page=pin][aria-pressed=true]').waitFor();
    await shot('reader');
    await page.locator('[data-page=list]').click();
    const rows=page.locator('.space-card [data-page=open]');
    await rows.nth(1).waitFor();
    assert.match(await rows.first().innerText(),/Reading by month/);
    await rows.nth(1).click();
    await page.locator('.pg article').getByText('Bring two questions').waitFor();
    await page.locator('[data-page=list]').click();
    await rows.nth(1).waitFor();
    // Opening an unpinned book club cannot displace the pinned chart.
    assert.match(await rows.first().innerText(),/Reading by month/);
    await rows.nth(1).frameLocator('iframe').getByText('Choose a passage').waitFor();
    await rows.first().frameLocator('iframe').getByText('Mar · 6').waitFor();
    await shot('gallery');
    await page.locator('.library-tools .space-menu summary').click();
    await page.locator('[data-page=access]').click();
    const access=page.getByLabel('Synthetic writer access',{exact:true});
    assert.equal(await access.inputValue(),'off');
    await access.selectOption('create');
    await page.locator('.pg-access select[data-mode=create]').waitFor();
    assert.equal(app.library.pages.access(user.id,undefined,writer.id),'create');
    assert.equal(await page.getByLabel('Tormie Agent access',{exact:true}).inputValue(),'edit');
    assert.deepEqual(errors,[]);
  }catch(error){
    await shot('failure');
    console.log({step,errors,body:(await page.locator('body').innerText()).slice(-650)});
    throw error;
  }
});
