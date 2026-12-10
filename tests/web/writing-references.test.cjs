const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {join}=require('node:path');
const {chromium}=require('playwright');

async function fixture(t){
 const server=createServer(async(req,res)=>{if(req.url==='/')return res.end('<!doctype html><html lang="en"><title>Synthetic references</title><body></body></html>');try{res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(join(__dirname,'../../apps/web',req.url)));}catch{res.writeHead(404).end();}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch();
 const page=await browser.newPage();
 page.setDefaultTimeout(1500);
 t.after(async()=>{await browser.close();await new Promise(resolve=>server.close(resolve));});
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.evaluate(async()=>{
  window.calls=[];window.draftText='';
  const {createWritingReferences}=await import('/writing-references.mjs');
  const root=document.createElement('div');
  root.id='references';
  document.body.append(root);
  window.references=createWritingReferences({
   root,
   request:async(path,options={})=>{
    calls.push({path,...options});
    if(path==='/writing/references'){
     if(window.holdSearch)return new Promise(resolve=>{window.releaseSearch=()=>resolve(window.heldResult);});
     if(window.badOrigin)throw Object.assign(Error('Open connections from the configured Tormie service.'),{status:400,code:'invalid_origin'});
     if(window.failure)throw Object.assign(Error('This Agent has no granted repository documentation tool.'),{status:409,code:'reference_tool_unavailable'});
     if(window.tooLong)throw Object.assign(Error('The draft is too large to read here.'),{status:400,code:'invalid_reference_draft'});
     if(window.sourceDown)throw Object.assign(Error('This database uses WAL and its folder is not writable. Switch it to rollback journal mode or let this service write beside it.'),{status:409,code:'sql_source_unavailable'});
     if(window.empty)return {repository:'modelcontextprotocol/registry',agent_id:'tormie',available:true,leads:[],sources:[],skills:[],skills_unavailable:[],receipts:[]};
     if(window.unread)return {repository:'modelcontextprotocol/registry',agent_id:'tormie',available:true,leads:[{title:'Registry schema',why:'The draft asks how a server declares its tools.'}],sources:[],skills:[{id:'used-1',version:1,name:'Synthetic used'}],skills_unavailable:[],skills_not_read:[{id:'unread-1',version:2,name:'Synthetic unread'}],receipts:[]};
    }
    if(path==='/writing/references')return {repository:'modelcontextprotocol/registry',agent_id:'tormie',available:true,
     leads:[{title:'Registry schema',why:'The draft asks how a server declares its tools.',source_url:'https://deepwiki.com/modelcontextprotocol/registry',source_label:'modelcontextprotocol/registry on DeepWiki'}],
     sources:[{label:'modelcontextprotocol/registry on DeepWiki',url:'https://deepwiki.com/modelcontextprotocol/registry'},{label:'modelcontextprotocol/registry on GitHub',url:'https://github.com/modelcontextprotocol/registry'}],
     skills:[],
     receipts:[{call_id:'call-1',connection_id:'connection-1',connection:'DeepWiki',tool:'read_wiki_contents',arguments:{repoName:'modelcontextprotocol/registry'},status:'complete',result_hash:'synthetic-hash'}]};
    if(path==='/agents/tormie/connections/connection-1/calls/call-1')return {call:{id:'call-1',name:'read_wiki_contents',arguments:{repoName:'modelcontextprotocol/registry'},status:'complete',generation:1,schema_hash:'synthetic-schema',grant_revision:2},result:{content:[{type:'text',text:'Synthetic registry material.'}]}};
    throw Error('Unexpected route '+path);
   },
   getDraft:()=>window.draftText,
  });
 });
 return page;
}

test('a repository search shows the leads, the source link and the opened receipt',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{window.draftText='How should a server declare its tools?';});
 assert.equal(await page.locator('.writing-references').isVisible(),false,'results stay closed until a search runs');
 await page.locator('[data-writing-references-repository]').fill('modelcontextprotocol/registry');
 await page.locator('[data-writing-references-repository]').press('Enter');
 await page.getByText('Registry schema',{exact:true}).waitFor();
 const body=await page.evaluate(()=>calls.find(call=>call.path==='/writing/references').body);
 assert.deepEqual(body,{repository:'modelcontextprotocol/registry',draft:'How should a server declare its tools?'});
 const lead=page.locator('.writing-reference-lead');
 assert.equal(await lead.locator('p').textContent(),'The draft asks how a server declares its tools.');
 const leadLink=lead.locator('a');
 assert.equal(await leadLink.getAttribute('href'),'https://deepwiki.com/modelcontextprotocol/registry');
 assert.equal(await leadLink.getAttribute('target'),'_blank');
 assert.equal(await leadLink.getAttribute('rel'),'noopener noreferrer');
 assert.equal(await page.locator('.writing-references-sources a[href="https://github.com/modelcontextprotocol/registry"]').count(),1);
 await page.getByRole('button',{name:'View receipt',exact:true}).click();
 const receipt=page.locator('.writing-references-receipt');
 await receipt.waitFor();
 assert.equal(await receipt.getByText('DeepWiki',{exact:true}).count(),1);
 assert.equal(await receipt.getByText('read_wiki_contents',{exact:true}).count(),1);
 assert.equal(await receipt.getByText('complete',{exact:true}).count(),1);
 assert.match(await receipt.locator('pre').first().textContent(),/repoName/);
 assert.match(await receipt.locator('pre').last().textContent(),/Synthetic registry material/);
 assert.equal(await page.evaluate(()=>calls.some(call=>call.path==='/agents/tormie/connections/connection-1/calls/call-1')),true);
});

test('a pasted GitHub link is read as owner/name and a link to another host is refused',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{window.draftText='How should a server declare its tools?';});
 for(const [pasted,expected] of [['https://github.com/modelcontextprotocol/registry','modelcontextprotocol/registry'],['https://github.com/modelcontextprotocol/registry.git','modelcontextprotocol/registry'],['github.com/modelcontextprotocol/registry/tree/main','modelcontextprotocol/registry'],['git@github.com:modelcontextprotocol/registry.git','modelcontextprotocol/registry'],['modelcontextprotocol/registry/','modelcontextprotocol/registry']]){
  await page.locator('[data-writing-references-repository]').fill(pasted);
  await page.locator('[data-writing-references-find]').click();
  await page.getByText('Registry schema',{exact:true}).waitFor();
  const body=await page.evaluate(()=>calls.filter(call=>call.path==='/writing/references').at(-1).body);
  assert.equal(body.repository,expected,pasted);
  assert.equal(await page.locator('[data-writing-references-repository]').inputValue(),expected,pasted);
 }
 const before=await page.evaluate(()=>calls.length);
 await page.locator('[data-writing-references-repository]').fill('https://example.com/modelcontextprotocol/registry');
 await page.locator('[data-writing-references-find]').click();
 await page.locator('[data-writing-references-status]').filter({hasText:'owner/name'}).waitFor();
 assert.equal(await page.evaluate(()=>calls.length),before,'a link to another host sends nothing');
});

test('a refused search says what actually went wrong',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{window.draftText='How should a server declare its tools?';window.tooLong=true;});
 await page.locator('[data-writing-references-repository]').fill('modelcontextprotocol/registry');
 await page.locator('[data-writing-references-find]').click();
 await page.locator('[data-writing-references-status]').filter({hasText:'too long to read here'}).waitFor();
 assert.equal(await page.locator('.writing-references').isVisible(),false);
 // A source that cannot be read keeps its own reason instead of tool advice.
 await page.evaluate(()=>{window.tooLong=false;window.sourceDown=true;});
 await page.locator('[data-writing-references-find]').click();
 await page.locator('[data-writing-references-status]').filter({hasText:'uses WAL and its folder is not writable'}).waitFor();
});

test('the panel names a Skill the search did not read',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{window.draftText='How should a server declare its tools?';window.unread=true;});
 await page.locator('[data-writing-references-repository]').fill('modelcontextprotocol/registry');
 await page.locator('[data-writing-references-find]').click();
 await page.getByText('Skills not read',{exact:true}).waitFor();
 assert.equal(await page.locator('.writing-references-unread li').textContent(),'Synthetic unread · version 2 — one search reads a bounded number of Skills');
 assert.equal(await page.locator('.writing-references-skills li').textContent(),'Synthetic used · version 1');
});

test('closing the panel while a search runs keeps it closed when the result arrives',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{window.draftText='How should a server declare its tools?';window.holdSearch=true;window.heldResult={repository:'modelcontextprotocol/registry',agent_id:'tormie',available:true,leads:[{title:'Registry schema',why:'The draft asks how a server declares its tools.'}],sources:[],skills:[],skills_unavailable:[],receipts:[]};});
 await page.locator('[data-writing-references-repository]').fill('modelcontextprotocol/registry');
 await page.locator('[data-writing-references-find]').click();
 await page.locator('.writing-references').waitFor();
 await page.locator('[data-writing-references-close]').click();
 assert.equal(await page.locator('.writing-references').isVisible(),false,'the panel closes at once');
 await page.evaluate(()=>window.releaseSearch());
 await page.locator('[data-writing-references-status]').filter({hasText:'Here are a few angles for your draft.'}).waitFor();
 assert.equal(await page.locator('.writing-references').isVisible(),false,'a late result does not reopen a closed panel');
});

test('a search refused for its origin says so instead of blaming the repository',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{window.draftText='How should a server declare its tools?';window.badOrigin=true;});
 await page.locator('[data-writing-references-repository]').fill('modelcontextprotocol/registry');
 await page.locator('[data-writing-references-find]').click();
 await page.locator('[data-writing-references-status]').filter({hasText:'Open Tormie on its HTTPS address'}).waitFor();
 assert.equal(await page.locator('.writing-references').isVisible(),false);
});

test('a search with nothing to show closes the panel and keeps the reason visible',async t=>{
 for(const mode of ['failure','empty']){
  const page=await fixture(t);
  await page.evaluate(mode=>{window.draftText='How should a server declare its tools?';window[mode]=true;},mode);
  await page.locator('[data-writing-references-repository]').fill('modelcontextprotocol/registry');
  await page.locator('[data-writing-references-find]').click();
  await page.locator('[data-writing-references-status]').filter({hasText:mode==='failure'?'Choose one in Connections & Skills':'did not offer a usable lead'}).waitFor();
  assert.equal(await page.locator('.writing-references').isVisible(),false,mode+' leaves no empty panel');
  assert.equal(await page.locator('[data-writing-references-repository]').inputValue(),'modelcontextprotocol/registry');
 }
});

test('resetting the composer discards outstanding results but keeps the repository',async t=>{
 const page=await fixture(t);
 await page.evaluate(()=>{
  window.draftText='First draft';
  window.holdSearch=true;
  window.heldResult={available:true,leads:[{title:'Old lead',why:'Belongs to a saved draft'}]};
 });
 const field=page.locator('[data-writing-references-repository]');
 await field.fill('modelcontextprotocol/registry');
 await field.press('Enter');
 await page.waitForFunction(()=>!!window.releaseSearch);
 await page.evaluate(async()=>{
  references.reset();
  window.draftText='Second draft';
  window.releaseSearch();
 });
 assert.equal(await field.inputValue(),'modelcontextprotocol/registry');
 assert.equal(await page.locator('.writing-references').isVisible(),false);
 assert.equal(await page.getByText('Old lead',{exact:true}).count(),0);
 assert.equal(await page.locator('[data-writing-references-status]').textContent(),'');
});
