'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {join}=require('node:path');
const {workspace}=require('./helpers/workspace.cjs');

async function fixture(t,{viewport={width:1410,height:920},hasTouch=false}={}){
 const f=await workspace(t,{count:1,timezoneId:'America/Los_Angeles',viewport,hasTouch});
 const {page,context,records}=f;
 await page.clock.setFixedTime(new Date('2026-12-22T20:00:00Z'));
 const base=records[0];
 records.length=0;
 const add=(day,text,assets=[],hour=8)=>records.push({...base,id:randomUUID(),text,assets,captured_at:new Date(Date.UTC(2026,11,day,hour+8)).toISOString()});
 for(const [day,photo,text] of [[3,'light','早上七点半，阳光刚好照到门槛。'],[9,'river','早上沿着鸭川往北走。过河的石头比记忆里小。'],[17,'cafe','街角那家绿门的小店，今天终于开着。']]){
  const id=randomUUID();
  add(day,text,[{id,filename:photo+'.webp',mime_type:'image/webp'}]);
  await context.route('**/api/v1/assets/'+id+'**',route=>route.fulfill({path:join(__dirname,'../../apps/website/public/assets/photo-essay',photo+'.webp'),contentType:'image/webp'}));
 }
 add(4,'想把这几天的散步路线画下来，做成一张折页。');
 add(5,'书店二楼靠窗的位置，能看见对面屋顶上的猫。');
 add(6,'桥下有人在练萨克斯。',[{id:randomUUID(),mime_type:'audio/mp4',duration_seconds:18}]);
 add(8,'翻到去年写的那句「想在京都住一个冬天」。');
 add(9,'在桥下坐了一会儿。骑车的人从背后过，车铃响了两声。',[],10);
 add(9,'咖啡店的老板说，冬天的苍鹭经常停在同一块石头上。',[],14);
 add(9,'今天拍了十七张，想留下的只有早晨那一张。',[],20);
 add(10,'下次出门只带一支定焦镜头。');
 add(14,'终于找到了小时候听的那张唱片。');
 add(15,'把采访开头那段笑声留下来。',[{id:randomUUID(),mime_type:'audio/mp4',duration_seconds:42}]);
 add(16,'试印的第一版到了，纸比想象中薄。');
 add(20,'书的最后一页，留给那天录下来的风声。');
 add(21,'封面选门口的光，还是鸭川的石头？');
 add(22,'翻完这个月的照片，想做一本关于散步的小书。');
 add(0,'Synthetic November entry');
 for(let i=0;i<55;i++)add(8,'Synthetic '+i,[],11);
 records.push({...base,id:randomUUID(),captured_at:'2026-03-09T06:45:00Z',text:'DST <img src=x onerror=alert(1)>'});
 const reads=[];
 await context.route('**/api/v1/config',r=>r.fulfill({json:{auth:{providers:{email:true}},capabilities:{desktop_application:true,shared_workspace:true,ai:true,agent_note_search:true,scoped_note_research_sessions:true,note_research_scope:true}}}));
 await context.route('**/api/v1/records/month-counts?*',route=>{
  const days=new URL(route.request().url()).searchParams.get('days').split(',').map(Number);
  const counts=days.slice(0,-1).map((start,i)=>records.filter(note=>Date.parse(note.captured_at)/1000>=start&&Date.parse(note.captured_at)/1000<days[i+1]).length);
  return route.fulfill({json:{counts}});
 });
 await context.route('**/api/v1/records?*',route=>{
  const params=new URL(route.request().url()).searchParams;
  const from=params.get('captured_from'),before=params.get('captured_before'),sort=params.get('sort'),cursor=Number(params.get('cursor')),limit=Number(params.get('limit'));
  reads.push(Object.fromEntries(params));
  const found=records.filter(r=>(!from||r.captured_at>=from)&&(!before||r.captured_at<before)).sort((a,b)=>a.captured_at.localeCompare(b.captured_at));
  if(sort!=='oldest')found.reverse();
  return route.fulfill({json:{records:found.slice(cursor,cursor+limit),total:found.length,next_cursor:cursor+limit<found.length?String(cursor+limit):null,sort_scope:sort,capture_scope:{from,before}}});
 });
 await page.reload();await page.locator('#saved-notes [data-record]').first().waitFor();
 const root=page.locator('[data-desktop-calendar]');
 const cell=key=>root.locator('.cal-grid [data-day="'+key+'"]');
 return {...f,root,cell,reads};
}

test('Calendar is a full desktop page with month previews, scoped reading and a separate Notes selection',async t=>{
 const {page,root,cell,reads,calls}=await fixture(t);
 const nav=page.locator('#sidebar-nav-calendar-page');
 const shot=async name=>{
  if(!process.env.CALENDAR_SCREENSHOTS)return;
  await page.mouse.move(8,8);
  await page.evaluate(()=>Promise.all(Array.from(document.querySelectorAll('.desktop-calendar img')).filter(img=>img.offsetWidth).map(img=>img.decode())));
  await page.screenshot({path:join(process.env.CALENDAR_SCREENSHOTS,name+'.png')});
 };
 await page.locator('.month-grid [data-action-key="2026-12-22"]').click();
 await page.locator('[data-filter-date]').first().waitFor();
 await page.locator('.month-title strong').click();
 await cell('2026-12-22').locator('.cal-copy').waitFor();
 // Cached text can paint before the full month has been read.
 await root.locator('.cal-month img').nth(2).waitFor({state:'attached'});
 assert.equal(await nav.getAttribute('aria-current'),'page');
 assert.equal(await page.locator('dialog[open]').count(),0);
 assert.equal(await root.locator('.cal-month img').count(),3);
 assert.equal(await root.locator('.cal-month .cal-voice').first().textContent(),'0:18');
 assert.equal(await cell('2026-12-01').isDisabled(),true);
 assert.equal(await cell('2026-12-08').locator('.cal-count').textContent(),'56');
 assert.equal(reads.some(r=>r.captured_from==='2026-12-09T08:00:00.000Z'&&!r.cursor),true);
 assert.equal(await page.locator('.note-month').isVisible(),false);
 await shot('month');
 await cell('2026-12-09').click();
 await root.locator('.cal-entry').nth(3).waitFor();
 assert.match(await root.locator('.cal-text').first().innerText(),/鸭川/);
 assert.match(await root.locator('.cal-text').last().innerText(),/十七张/);
 await shot('day');
 await page.locator('.month-title [data-action-key=previous]').click();
 await page.locator('.month-grid [data-action-key="2026-11-30"][data-level="1"]').waitFor();
 assert.equal(await page.locator('.month-grid [data-action-key="2026-11-29"]').isDisabled(),true);
 assert.equal(await root.locator('.cal-entry').count(),4);
 await page.locator('.month-title [data-action-key=next]').click();
 await page.locator('.month-grid [data-action-key="2026-12-09"][data-level="3"][aria-pressed=true]').waitFor();
 await root.locator('[data-cal=ask]').click();
 await root.locator('input').fill('What did I photograph?');
 assert.equal(calls.filter(c=>c.method==='POST'&&c.endpoint.includes('messages')).length,0);
 await root.locator('[data-cal=prev]').click();
 await root.locator('[data-cal=more]').click();
 await root.locator('.cal-entry').nth(55).waitFor();
 await root.locator('[data-cal=next]').click();
 await root.locator('input').waitFor();
 assert.equal(await root.locator('input').inputValue(),'What did I photograph?');
 await page.locator('#sidebar-nav-records').click();
 assert.equal(await root.isVisible(),false);
 assert.match(await page.locator('[data-filter-date]').first().textContent(),/2026-12-22/);
 await nav.click();await root.locator('[data-cal=month]').click();
 await root.locator('[data-cal=year]').click();
 await root.locator('.cal-heat').nth(11).waitFor();
 assert.equal(await root.locator('.cal-heat button').count(),365);
 assert.equal(await page.locator('.note-month').isVisible(),false);
 await root.locator('.cal-summary').filter({hasText:/^\d+ notes/}).waitFor();
 assert.equal(await cell('2026-12-08').getAttribute('data-level'),'5');
 await page.locator('#sidebar-more-toggle').click();
 assert.equal(await page.getByRole('menuitem',{name:/Calendar/}).count(),0);
 await page.locator('[data-customize-sidebar]').click();
 const calendarPin=page.locator('[data-pin="calendar-page"]');
 await calendarPin.click();
 assert.equal(await nav.isVisible(),false);
 await page.locator('[data-sidebar-back]').click();
 await page.getByRole('menuitem',{name:'Calendar',exact:true}).click();
 await root.locator('.cal-year').waitFor();
 await page.locator('#sidebar-more-toggle').click();
 await page.locator('[data-customize-sidebar]').click();
 await calendarPin.click();
 await page.keyboard.press('Escape');
 assert.equal(await nav.isVisible(),true);
 await shot('year');
 await cell('2026-03-08').click();
 await root.locator('.cal-entry').waitFor();
 assert.equal(await root.locator('.cal-entry img').count(),0);
 assert.ok(reads.some(r=>r.captured_from==='2026-03-08T08:00:00.000Z'&&r.captured_before==='2026-03-09T07:00:00.000Z'));
 await root.locator('[data-cal=back]').click();
 // Let the year finish replacing local counts before WebKit scrolls the last row into view.
 await root.locator('.cal-summary').filter({hasText:/^\d+ notes/}).waitFor();
 await root.locator('[data-cal=month-11]').click();
 await cell('2026-12-22').locator('.cal-copy').waitFor();
 await page.setViewportSize({width:390,height:844});
 // The CSS container can show the agenda before the resize handler collapses the sidebar.
 await page.locator('.shell[data-sidebar-mode="drawer"]').waitFor();
 await root.locator('.cal-agenda [data-day="2026-12-22"]').waitFor();
 assert.ok(await root.evaluate(el=>el.scrollWidth<=el.clientWidth));
 await shot('narrow');
 await root.locator('.cal-agenda [data-day="2026-12-09"]').click();
 await root.locator('.cal-entry').nth(3).waitFor();
});

test('Year fits a standard desktop window and distinguishes busy days without duplicating the picker',async t=>{
 const {page,context,root,cell}=await fixture(t);
 await page.setViewportSize({width:1112,height:1016});
 await context.route('**/api/v1/records/month-counts?*',route=>{
  const days=new URL(route.request().url()).searchParams.get('days').split(',');
  return route.fulfill({json:{counts:days.slice(1).map((_,i)=>[0,1,3,6,12,24][i]||0)}});
 });
 await page.locator('#sidebar-nav-calendar-page').click();
 await root.locator('[data-cal=year]').click();
 await root.locator('.cal-summary').filter({hasText:/^552 notes/}).waitFor();
 assert.deepEqual(await root.locator('.cal-heat').first().locator('button').evaluateAll(buttons=>buttons.slice(0,6).map(b=>b.dataset.level)),['0','1','2','3','4','5']);
 assert.match(await cell('2026-01-04').getAttribute('aria-label'),/6 notes/);
 assert.equal(await root.locator('.cal-year').evaluate(grid=>new Set([...grid.children].map(section=>section.offsetTop)).size),3);
 assert.equal(await root.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.scrollHeight<=el.clientHeight),true);
 assert.equal(await page.locator('.note-month').isVisible(),false);
 await root.locator('[data-cal=month-8]').click();
 assert.equal(await root.locator('h1').innerText(),'September 2026');
});

test('Calendar rejects unconfirmed date scopes and allows retry without losing the month',async t=>{
 const {page,context,root,cell}=await fixture(t);
 await context.route('**/api/v1/records?*',route=>new URL(route.request().url()).searchParams.has('captured_from')?route.fulfill({json:{records:[{text:'Out of scope',id:'bad'}]}}):route.fallback(),{times:1});
 await page.locator('#sidebar-nav-calendar-page').click();
 await root.locator('[data-cal=retry]').waitFor();
 assert.doesNotMatch(await root.innerText(),/Out of scope/);
 await root.locator('[data-cal=retry]').click();
 await cell('2026-12-09').locator('img').waitFor();
 await context.route('**/api/v1/records/month-counts?*',route=>route.fulfill({status:503,json:{}}));
 await root.locator('[data-cal=year]').click();
 await root.locator('[data-cal=retry]').waitFor();
 assert.match(await root.locator('.cal-summary').textContent(),/On this device/);
 assert.equal(await root.locator('.cal-heat').count(),12);
 assert.equal(await cell('2026-12-08').getAttribute('data-level'),'5');
 assert.match(await cell('2026-12-08').getAttribute('aria-label'),/56 notes/);
 assert.doesNotMatch(await cell('2026-01-01').getAttribute('aria-label'),/0 notes/);
});

test('Calendar only starts research on explicit submission and carries the local day into the request',async t=>{
 const {mkdtemp,rm}=require('node:fs/promises');
 const {tmpdir}=require('node:os');
 const {chromium,webkit}=require('playwright');
 const {createPreviewServer,closePreviewServer}=await import('../../scripts/serve.mjs');
 const {createApplication}=await import('../../server/http.mjs');
 const {configuration}=await import('../../server/config.mjs');
 const {grantSyntheticProcessing}=await import('../helpers/privacy.mjs');
 const directory=await mkdtemp(join(tmpdir(),'calendar-research-'));
 const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none',TORMIE_DEFAULT_TORMIE_NOTE_ACCESS:'true'});
 Object.assign(config.ai,{enabled:true,key:'synthetic-key',model:'synthetic',base_url:'https://provider.invalid/v1'});
 const app=createApplication({config,fetchImpl:async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'Synthetic reply'}}]})});
 const server=createPreviewServer({application:app});
 const browser=await (process.env.TORMIE_TEST_BROWSER==='webkit'?webkit:chromium).launch();
 t.after(async()=>{await browser.close();server.closeAllConnections();await closePreviewServer(server,app);await rm(directory,{recursive:true,force:true});});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const user=app.store.createUser('calendar@example.invalid','synthetic-password').id;
 grantSyntheticProcessing(app,user);
 app.onboarding.save(user,{expected_version:app.onboarding.get(user).version,status:'skipped',step:'finish'},randomUUID());
 app.store.createRecord(user,{text:'Synthetic river walk'},randomUUID());
 const page=await browser.newPage({timezoneId:'Asia/Tokyo',serviceWorkers:'block'});
 await page.context().addCookies([{name:'tormie_session',value:app.store.issueSession(user).token,url:origin}]);
 const messages=[];
 page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/v1/messages')messages.push(r.postDataJSON());});
 page.setDefaultTimeout(10000);
 await page.goto(origin);
 await page.locator('#sidebar-nav-calendar-page').click();
 const root=page.locator('[data-desktop-calendar]');
 await root.locator('.cal-month button[aria-current]').click();
 await root.locator('[data-cal=original-0]').click();
 await page.locator('[data-record-text]').filter({hasText:'Synthetic river walk'}).waitFor();
 await page.keyboard.press('Escape');
 await root.locator('[data-cal=ask]').click();
 const q='Where did I walk?';
 await root.locator('input').fill(q);
 assert.equal(messages.length,0);
 const [captured_from,captured_before]=await page.evaluate(()=>{
  const now=new Date();
  return [0,1].map(delta=>new Date(now.getFullYear(),now.getMonth(),now.getDate()+delta).toISOString());
 });
 const sent=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/v1/messages');
 await root.locator('[type=submit]').click();
 assert.equal((await sent).ok(),true);
 assert.equal(messages.length,1);
 assert.deepEqual(messages[0].note_research_scope,{mode:'question',q,sort:'oldest',captured_from,captured_before});
 assert.equal(messages[0].note_research_session,true);
});

test('Calendar reopens encrypted month, day and pagination before refresh and keeps them on service failure',async t=>{
 const {page,context,root,cell,records}=await fixture(t);
 const nav=page.locator('#sidebar-nav-calendar-page');
 await nav.click();
 await cell('2026-12-03').locator('img').waitFor();
 await cell('2026-12-08').click();
 await root.locator('[data-cal=more]').click();
 await root.locator('.cal-entry').nth(55).waitFor();
 await root.locator('[data-cal=next]:enabled').waitFor();
 await root.locator('[data-cal=month]').click();
 await cell('2026-12-03').locator('img').waitFor();
 let release;
 const pending=new Promise(resolve=>{release=resolve;});
 t.after(()=>release());
 const reject=async route=>{await pending;await route.fulfill({status:503,json:{}}).catch(()=>{});};
 await context.route('**/api/v1/records/month-counts?*',reject);
 await context.route('**/api/v1/records?*',route=>new URL(route.request().url()).searchParams.has('captured_from')?reject(route):route.fallback());
 await page.reload();
 await nav.click();
 await cell('2026-12-03').locator('img').waitFor();
 assert.equal(await cell('2026-12-08').locator('.cal-count').textContent(),'56');
 assert.equal(await root.locator('[data-cal=retry]').count(),0);
 await cell('2026-12-08').click();
 await root.locator('[data-cal=more]').click();
 await root.locator('.cal-entry').nth(55).waitFor();
 await root.locator('[data-cal=next]:enabled').waitFor();
 release();
 await root.locator('[data-cal=retry]').waitFor();
 assert.equal(await root.locator('.cal-entry').count(),56);
 assert.match(await root.locator('.cal-summary').innerText(),/On this device/);
 await context.unroute('**/api/v1/records/month-counts?*',reject);
 records.splice(records.findIndex(n=>n.text==='Synthetic 1'),1);
 await root.locator('[data-cal=month]').click();
 await cell('2026-12-08').locator('.cal-count').filter({hasText:'55'}).waitFor();
});

test('Mac calendar indexes visible originals by capture time across DST and rejects stale cursors',async()=>{
 const {localCalendar}=await import('../../apps/macos-prototype/local-calendar.mjs');
 const note=(id,stamp,fields={})=>({id,text:id,captured_at:stamp,user_id:'a',...fields});
 const records=[note('later','2026-03-09T06:59:59Z',{pinned:true}),note('first','2026-03-08T08:00:00Z'),
  note('next','2026-03-09T07:00:00Z'),note('previous','2026-03-08T07:59:59Z'),
  ...[{remoteDeleted:true},{deleted_at:'now'},{user_id:'b'},{ }].map((fields,i)=>note('hidden'+i,'2026-03-08T09:00:00Z',fields))];
 const store={recordsRevision:'r1',data:{records,owner:{id:'a'},cardState:{deleted:{hidden3:true}},cloudSync:{ready:false}}};
 const days=Array.from({length:32},(_,i)=>Date.UTC(2026,2,i+1,i<8?8:7)/1000);
 const month=()=>localCalendar(store,new URLSearchParams({days:days.join(','),previews:'1'}),{},'oldest');
 assert.deepEqual(month().counts.slice(6,9),[1,2,1]);
 assert.deepEqual(month().previews.map(n=>n.id),['previous','first','next']);
 assert.equal(month().partial,true);
 const scope={from:'2026-03-08T08:00:00.000Z',before:'2026-03-09T07:00:00.000Z'};
 const read=(range,sort='oldest',cursor='')=>localCalendar(store,new URLSearchParams({limit:1,cursor}),range,sort);
 const page=read(scope);
 assert.equal(page.records[0].id,'first');
 assert.equal(read(scope,'oldest',page.next_cursor).records[0].id,'later');
 assert.equal(read({before:scope.from},'newest').records[0].id,'previous');
 assert.equal(read({from:scope.before}).records[0].id,'next');
 store.recordsRevision='r2';store.data.cardState.deleted.first=true;store.data.cloudSync.ready=true;
 assert.throws(()=>read(scope,'oldest',page.next_cursor),{status:409});
 assert.equal(month().partial,false);
 assert.equal(month().counts[7],1);
});

test('the collapsed rail Calendar icon opens the full Calendar page',async t=>{
 const {page,root}=await fixture(t);
 await page.locator('#sidebar-toggle').click();
 await page.locator('.shell[data-sidebar-state=rail]').waitFor();
 const nav=page.locator('#sidebar-nav-calendar-page');
 assert.equal(await nav.isVisible(),true);
 await nav.click();
 await page.locator('.shell[data-sidebar-state=rail]').waitFor();
 assert.equal(await root.isVisible(),true);
 assert.equal(await nav.getAttribute('aria-current'),'page');
 await root.locator('.cal-month').waitFor();
});

test('Browser calendar pages are scoped to the current owner, expire on a Notes mutation and reject late writes',async t=>{
 const {page,user}=await fixture(t);
 const result=await page.evaluate(async userId=>{
  const {openingCache,browserCalendarCache}=await import('./web-opening.mjs');
  const owner={origin:location.origin,userId};
  const opening=openingCache(userId,new Date(Date.now()+60000).toISOString());
  const read=()=>browserCalendarCache(owner,'synthetic-scope');
  const old=read();
  await old.write({text:'Synthetic saved note'});
  const before=await read().read();
  const other=browserCalendarCache({...owner,userId:crypto.randomUUID()},'synthetic-scope');
  opening.invalidate();
  await old.write({text:'Stale note'});
  return [before,other,await old.read(),await read().read()];
 },user.id);
 assert.deepEqual(result,[{text:'Synthetic saved note'},null,null,null]);
});

test('calendar day uses one lazy custom player and retires it when leaving the day',async t=>{
 const {page,root,cell}=await fixture(t);
 await page.locator('#sidebar-nav-calendar-page').click();
 await cell('2026-12-06').locator('.cal-voice').waitFor();
 await cell('2026-12-06').click();
 await root.locator('.voice-play').waitFor();
 assert.equal(await root.locator('audio[controls],audio[src],.cal-voice').count(),0);
 assert.equal(await root.locator('.voice-time').textContent(),'0:00 / 0:18');
 await root.locator('.voice-speed').click();
 assert.equal(await root.locator('audio').evaluate(n=>n.playbackRate),1.25);
 await root.locator('.cal-crumb [data-cal=month]').click();
 await cell('2026-12-06').waitFor();
 assert.equal(await root.locator('.voice-player').count(),0);
});
test('Calendar month and year grids keep 44px touch cells on narrow and tablet screens', async t => {
 for (const width of [320, 820, 1024, 1440]) {
  const { page, root } = await fixture(t, { viewport: { width, height: 1180 }, hasTouch: true });
  const calendarNav = page.locator('#sidebar-nav-calendar-page');
  if (!(await calendarNav.isVisible())) { await page.locator('#sidebar-toggle').click(); await page.waitForTimeout(300); }
  await calendarNav.click();
  await root.locator('.cal-month [data-day="2026-12-09"]').waitFor();
  await page.waitForTimeout(200);
  const gridSmall = selector => root.locator(selector).evaluateAll(nodes => nodes.filter(node => {
   const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
   return !node.disabled && rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  }).map(node => {
   const rect = node.getBoundingClientRect();
   return { label: (node.getAttribute('aria-label') || node.textContent || '').trim().slice(0, 26), width: Math.round(rect.width), height: Math.round(rect.height) };
  }).filter(item => item.width < 44 || item.height < 44));
  assert.deepEqual(await gridSmall('.cal-month button'), [], 'month buttons are 44px at ' + width);
  assert.equal(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, 'calendar has no horizontal overflow at ' + width);
  await root.locator('[data-cal=year]').click();
  await root.locator('.cal-year .cal-heat').first().waitFor();
  await page.waitForTimeout(250);
  assert.deepEqual(await gridSmall('.cal-year button'), [], 'year buttons are 44px at ' + width);
  assert.equal(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, 'calendar year has no horizontal overflow at ' + width);
 }
});
test('narrow phone sidebar month keeps 44px day targets and closes from the topbar', async t => {
 const { page } = await fixture(t, { viewport: { width: 320, height: 844 }, hasTouch: true });
 await page.locator('#sidebar-toggle').click();
 const sidebar = page.locator('#workspace-sidebar');
 await sidebar.locator('.month-grid button').first().waitFor();
 const small = await sidebar.locator('.month-grid button').evaluateAll(nodes => nodes.filter(node => {
  const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
  return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
 }).map(node => {
  const rect = node.getBoundingClientRect();
  return { label: (node.getAttribute('aria-label') || node.textContent || '').trim().slice(0, 26), width: Math.round(rect.width), height: Math.round(rect.height) };
 }).filter(item => item.width < 44 || item.height < 44));
 assert.deepEqual(small, [], 'sidebar month day buttons are 44px at 320');
 assert.equal(await sidebar.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, 'sidebar has no horizontal overflow at 320');
 await page.locator('#sidebar-toggle').click();
 assert.equal(await page.evaluate(() => document.querySelector('.shell').dataset.sidebarState), 'closed', 'topbar toggle closes the full-width drawer');
});
test('Day view opens the day in Notes with that date filter applied', async t => {
 const { page, root } = await fixture(t);
 await page.locator('#sidebar-nav-calendar-page').click();
 await root.locator('.cal-month [data-day="2026-12-22"]').waitFor();
 await root.locator('.cal-month [data-day="2026-12-22"]').click();
 const openNotes = root.locator('[data-cal="open-notes"]');
 await openNotes.waitFor();
 assert.equal((await openNotes.innerText()).trim(), 'Open Notes');
 await openNotes.click();
 await page.locator('#sidebar-nav-records[aria-current="page"]').waitFor();
 const chip = page.locator('[data-clear-active-date]');
 await chip.waitFor();
 assert.equal((await chip.innerText()).trim(), '2026-12-22');
 await page.waitForTimeout(300);
 const cards = await page.locator('.note-card').evaluateAll(nodes => nodes.filter(node => node.getClientRects().length).map(node => node.innerText));
 assert.equal(cards.length, 1, 'only that day’s saved note is shown');
 assert.match(cards[0], /翻完这个月的照片/);
});

test('Calendar day selection survives switching to Notes and back', async t => {
 const { page, root } = await fixture(t);
 await page.locator('#sidebar-nav-calendar-page').click();
 await root.locator('.cal-month [data-day="2026-12-22"]').waitFor();
 await root.locator('.cal-month [data-day="2026-12-22"]').click();
 await root.locator('.cal-entry').first().waitFor();
 const entries = await root.locator('.cal-entry').count();
 assert.ok(entries > 0);
 assert.match(await root.innerText(), /翻完这个月的照片/);
 await page.locator('#sidebar-nav-records').click();
 await page.waitForTimeout(300);
 await page.locator('#sidebar-nav-calendar-page').click();
 await root.locator('.cal-entry').first().waitFor();
 assert.equal(await root.locator('.cal-entry').count(), entries);
 assert.match(await root.innerText(), /翻完这个月的照片/, 'day selection is restored after returning from Notes');
});
