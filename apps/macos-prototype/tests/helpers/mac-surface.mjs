import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {chromium} from 'playwright';

export async function fixture(t, engine = chromium, options = {}) {
  const browser=await engine.launch({headless:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1200,height:820}}),errors=[],mutations=[];
  const advertisedDesktop=options.desktop||options.localNotes;
  const accountDesktop=advertisedDesktop||options.native;
  page.setDefaultNavigationTimeout(30000);
  page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(options.timeout||6000);
  const account=options.signedIn?{status:'signed_in',workspaceKey:'synthetic:work',generation:1,userId:'11111111-1111-4111-8111-111111111111',origin:'https://synthetic.example.invalid',email:'qa@example.invalid',syncStatus:'synced'}:{status:'local_archive',workspaceKey:options.native?'demo':'synthetic:work',generation:1};
  if(advertisedDesktop||options.capabilities)account.capabilities={...(advertisedDesktop?{desktop_application:true}:{}),...options.capabilities};
  Object.assign(account,options.account);
  const drafts=new Map(),writes=[];
  const old='Synthetic original before the edit.';
  const long='# A useful result\n\nA source-linked interpretation.\n\n## What to try\n\n'+('A small, reversible next step with a source you can reopen.\n\n'.repeat(7));
  const state={account,workspaceKey:account.workspaceKey,recordsRevision:'initial',recordsTotal:2,preferences:{replyLanguage:'auto'},host:{connected:true},harnesses:[],library:{skills:[],connections:[]},agents:[{id:'one',name:'Pi',kind:'pi',enabled:true,revision:1,tags:[]},{id:'two',name:'Review companion',kind:'pi',enabled:true,revision:1,tags:[]}],records:[{id:'note',version:2,text:'Synthetic current version.',createdAt:'2026-11-10T01:00:00Z',synthetic:true},{id:'ordinary',version:1,text:'An ordinary synthetic note.',createdAt:'2026-11-10T00:00:00Z',synthetic:true}],threads:[{id:'earlier',agentId:'one',agentRevision:1,recordId:'note',recordVersion:1,sourceLayer:'derived_transcript',originalText:old,messages:[{id:'answer',role:'assistant',runId:'completed',text:long,at:'2026-11-10T02:00:00Z'}]},{id:'second',agentId:'two',agentRevision:1,recordId:'note',recordVersion:2,originalText:'Synthetic current version.',messages:[{id:'pending',role:'assistant',runId:'working',text:'',at:'2026-11-10T02:01:00Z'}]}],runs:[{id:'completed',agentId:'one',agentRevision:1,threadId:'earlier',recordId:'note',recordVersion:1,status:'completed',text:long,activity:[],artifacts:[]},{id:'working',agentId:'two',agentRevision:1,threadId:'second',recordId:'note',recordVersion:2,status:'running',text:'',activity:[{label:'Reading selected sources',status:'running'}],artifacts:[]}]};
  state.records[0].versions=[{version:1,text:old},{version:2,text:state.records[0].text}];
  await page.addInitScript(()=>{
    window.EventSource=class {
      constructor(){this.listeners=new Map();window.emitSyntheticState=state=>this.listeners.get('state')?.({data:JSON.stringify(state)});window.emitSyntheticBoundary=state=>this.listeners.get('workspace_changed')?.({data:JSON.stringify(state)});}
      addEventListener(name,listener){this.listeners.set(name,listener);}
      close(){}
    };
  });
  if(options.initScript)await page.addInitScript(options.initScript);
  await page.route('http://localhost:57963/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=='GET'&&path!=='/api/records/view')mutations.push(path);
    if(path==='/api/client-drafts' && new URL(req.url()).searchParams.has('keys'))return route.fulfill({json:{keys:[...drafts.keys()]}});
    if(path==='/api/client-drafts'){const key=new URL(req.url()).searchParams.get('key');if(req.method()==='PUT'){drafts.set(key,req.postDataJSON().value);return route.fulfill({json:{saved:true}});}if(req.method()==='DELETE'){const options=req.postData()?req.postDataJSON():{};if(Object.hasOwn(options,'expectedKey')&&drafts.has(key)&&(drafts.get(key)?.key??null)!==options.expectedKey)return route.fulfill({json:{removed:false,changed:true}});drafts.delete(key);return route.fulfill({json:{removed:true}});}return route.fulfill({json:{value:drafts.get(key)||null}});}
    if(req.method()==='PATCH'&&/^\/api\/records\/[^/]+$/.test(path)){const payload=req.postDataJSON();writes.push({path,payload});if(options.edit)return options.edit({route,payload,state});const record=state.records.find(item=>path.endsWith('/'+item.id));if(!record||record.version!==payload.expectedVersion)return route.fulfill({status:409,json:{error:'This record changed. Review the current version before editing.'}});record.versions||=[];record.versions.push({version:record.version,text:record.text});record.text=payload.text;record.version++;state.recordsRevision='edited-'+record.version;return route.fulfill({json:state});}
    if(path==='/api/account/status')return route.fulfill({json:{account}});
    if(path==='/api/account/sync'&&options.sync)return options.sync({route,state});
    if(/^\/api\/threads\/[^/]+\/draft$/.test(path)&&req.method()==='POST'){
      const draft=req.postDataJSON();
      if(options.saveReply)return options.saveReply(route,draft);
      return route.fulfill({json:{revision:draft.expectedRevision+1}});
    }
    if(path==='/api/local-calendar'){
      const days=new URL(req.url()).searchParams.get('days');
      return route.fulfill({json:{counts:Array(days.split(',').length-1).fill(0),partial:false}});
    }
    if(path==='/api/state')return route.fulfill({json:state});
    if(path==='/api/records/note/card'){const selectedVersion=Number(new URL(req.url()).searchParams.get('version')),current=state.records.find(record=>record.id==='note'),snapshot=current.versions.find(record=>record.version===selectedVersion);return snapshot?route.fulfill({json:{record:{...current,...snapshot},latestVersion:current.version}}):route.fulfill({status:404,json:{error:'Synthetic version unavailable'}});}
    if(path==='/api/records/search'){
      const params=new URL(req.url()).searchParams;
      const id=params.get('id');
      if(id){const record=state.records.find(note=>note.id===id);return route.fulfill(record?{json:{record}}:{status:404,json:{error:'No note'}});}
      const {searchRecords}=await import('../../../web/mac-note-search-model.mjs');
      const {compareRecordOrder}=await import('../../../web/record-order.mjs');
      return route.fulfill({json:{sort_scope:params.get('sort')||'newest',revision:state.recordsRevision,records:searchRecords(state.records,{query:params.get('q'),tag:params.get('tag'),kind:params.get('kind'),cutoff:params.has('cutoff')?Number(params.get('cutoff')):null,from:params.get('captured_from')||'',before:params.get('captured_before')||''}).sort((a,b)=>compareRecordOrder(a,b,params.get('sort')||'newest')),next_offset:null}});
    }
    if(path==='/api/shared/conversation-agents')return route.fulfill({json:{agents:[]}});
    if(path==='/api/shared/tags')return route.fulfill({json:{tags:[]}});
    if(path==='/api/shared/record-work')return route.fulfill({json:{work:[]}});
    if(path==='/api/shared/records'&&accountDesktop){
      const params=new URL(req.url()).searchParams;
      if(options.searchPage)return options.searchPage({route,params,state});
      return route.fulfill({json:{records:state.records,tag_scope:params.get('tag')||null,next_cursor:null}});
    }
    if(path.startsWith('/api/shared/records/')&&accountDesktop){
      const record=state.records.find(note=>path.endsWith('/'+note.id));
      return route.fulfill(record?{json:{record}}:{status:404,json:{error:'No note'}});
    }
    if(path==='/api/records/page'){
      const params=new URL(req.url()).searchParams,query=params.get('q')||'',from=params.get('captured_from'),before=params.get('captured_before');
      const records=state.records.filter(note=>note.text.toLowerCase().includes(query.toLowerCase())&&
        (!from||Date.parse(note.createdAt)>=Date.parse(from))&&(!before||Date.parse(note.createdAt)<Date.parse(before)));
      return route.fulfill({json:{revision:state.recordsRevision,records,nextOffset:null,capture_scope:{from,before}}});
    }
    if(path==='/api/events')return route.fulfill({contentType:'text/event-stream',body:': synthetic\n\n'});
    if(path==='/api/records/view'){const input=req.postDataJSON(),found=input.review?state.records.filter(note=>note.syncState==='conflict'||note.pendingEdit?.status==='conflict'):state.records,limit=input.review?Math.max(60,input.searchLimit||0):found.length;return route.fulfill({json:{revision:state.recordsRevision,records:found.slice(0,limit),earlier:[],nextOffset:limit<found.length?limit:null}});}
    let file;
    if(path.startsWith('/vendor/vditor/'))file=new URL('../../../../node_modules/vditor/'+path.slice(15),import.meta.url);
    else if(path.startsWith('/assets/agents/'))file=new URL('../../../website/public'+path,import.meta.url);
    else if(/^\/assets\/plugins\/(github|linear|notion|gmail|context7|deepwiki|skill-(journal|enrich|audio|polish|clarity|writer))\.png$/.test(path))file=new URL('../../../ios/Resources/ConnectApps/'+path.split('/').at(-1),import.meta.url);
    else if(path.startsWith('/design/assets/tormie/'))file=new URL('../../../..'+path,import.meta.url);
    else if(path.startsWith('/vendor/markdown-it/'))file=new URL('../../../../node_modules/markdown-it/'+path.slice(20),import.meta.url);
    else {
      file=new URL('../../web/'+(path==='/'?'index.html':path.slice(1)),import.meta.url);
      if(/^\/[a-z0-9-]+\.(?:mjs|css)$/.test(path)) {
        try {await readFile(file);} catch {file=new URL('../../../web/'+path.slice(1),import.meta.url);}
      }
    }
    try{const bytes=await readFile(file),extension=extname(file.pathname);return route.fulfill({body:bytes,contentType:['.js','.mjs'].includes(extension)?'text/javascript':extension==='.css'?'text/css':extension==='.webp'?'image/webp':extension==='.png'?'image/png':'text/html'});}catch{return route.fulfill({status:404});}
  });
  await page.goto('http://localhost:57963/'+(options.native?'?native=1':''));
  if(accountDesktop&&account.status!=='signed_out'){
    await page.locator('.common-desktop-root .feed-heading').waitFor();
    if(account.status==='local_archive'){
      await page.locator('[data-record="note"]').first().waitFor();
      await page.locator('[data-note-replies]').evaluate(input=>{
        input.checked=true;
        input.dispatchEvent(new Event('change',{bubbles:true}));
      });
    }
    if(options.localNotes){
      await page.locator('#sidebar-more-toggle').click();
      await page.getByRole('menuitem',{name:'Local notes',exact:true}).click();
      await page.locator('.mac-notes-heading').waitFor();
    }else if(options.openCapture!==false)await page.locator('[data-capture-rest]').click();
  }
  else if(account.status==='signed_out') await page.locator('.journal-login').waitFor();
  else await page.getByRole('textbox',{name:'New record',exact:true}).waitFor();
  await page.waitForFunction(()=>typeof window.emitSyntheticState==='function');
  return {page,errors,mutations,old,state,drafts,writes};
}

