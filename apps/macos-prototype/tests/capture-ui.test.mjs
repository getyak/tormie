import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createCaptureEditor } from '../web/capture-editor.mjs';
import { markdown } from '../web/markdown.mjs';

// Execute the real client event handlers in a DOM-free harness. No browser, account
// session, model, or archive is involved in this delayed-input boundary check.
function surface(search = '') {
  const events = new Map(); const elements = []; const frames = []; const historyWrites = [];
  const root = { clears: 0, replaceChildren() { this.clears++; for (const element of elements) element.isConnected=false; } };
  const overlay = { replaceChildren() {} }; const toast = { textContent:'' }; const save={disabled:true,clicks:0,click(){this.clicks++;}};
  const document = { documentElement:{classList:{toggle(){}}}, addEventListener(name,fn){events.set(name,fn);},
    querySelector(selector){return selector==='#app'?root:selector==='#overlay'?overlay:selector==='#toast'?toast:save;}, querySelectorAll(){return [];} };
  const window = { addEventListener(){} };
  const context = vm.createContext({document,window,createCaptureEditor,crypto:{randomUUID},location:{search,pathname:'/',hash:''},history:{replaceState(...args){historyWrites.push(args[2]);}},URLSearchParams,Map,Set,structuredClone,markdown,icon:()=>'',console,setTimeout,clearTimeout,requestAnimationFrame:fn=>frames.push(fn)});
  let source=readFileSync(new URL('../web/app.mjs',import.meta.url),'utf8').replace(/^import .+;\n/gm,'');
  source=source.slice(0,source.lastIndexOf('\nrender();\ntry { const bootstrap'));
  vm.runInContext(source,context);
  const get=code=>vm.runInContext(code,context);
  return {get,events,root,frames,save,historyWrites,input(value){const element={id:'capture',value,isConnected:true,matches:selector=>selector==='input,textarea'};elements.push(element);return element;}};
}
function owner(key,generation=1){return {workspaceKey:key,account:{workspaceKey:key,generation,status:'signed_in'},host:{},records:[],agents:[],threads:[],runs:[]};}

test('an account transition immediately hides an active composition and ignores its late text events',()=>{
  const f=surface();const app=f.get('app');app.state=owner('account:a');app.capture='Earlier A draft';
  const input=f.input('Unfinished A composition');f.events.get('compositionstart')({target:input});
  f.get('resetWorkspace')(owner('account:b',2).account);
  assert.ok(f.root.clears>0);assert.equal(input.isConnected,false);assert.equal(f.get('composing'),false);
  f.events.get('compositionend')({target:input});f.events.get('input')({target:input});
  assert.equal(app.capture,'');assert.equal(app.state.workspaceKey,'account:b');
  assert.equal(f.get('draftOwners').get('account:a').capture,'Unfinished A composition');
});

test('ordinary composition defers rendering and retains the committed draft for its same owner',()=>{
  const f=surface();const app=f.get('app');app.state=owner('account:a');const input=f.input('一段还没有写完的想法');
  f.events.get('compositionstart')({target:input});f.get('render')();
  assert.equal(f.get('deferredRender'),true);assert.equal(f.root.clears,0);
  f.events.get('compositionend')({target:input});assert.equal(app.capture,input.value);assert.equal(f.get('composing'),false);assert.equal(f.frames.length,1);
});

test('ordinary notes with incomplete Markdown headings render safely without interpreting raw HTML',()=>{
  for(const text of ['# ','## \t','###\t','A note\n\n# \n\nStill writing.','# A title\n\n## \t\n<script>original</script>']){
    const original=text;const html=markdown(text);assert.equal(text,original);assert.equal(typeof html,'string');assert.ok(!html.includes('<script>'));
  }
});

test('note presentation preserves authored soft line breaks',()=>{ assert.equal(markdown('First line\nSecond line',{preserveLineBreaks:true}),'<p>First line<br>Second line</p>'); });

test('quote presentation remains distinct and does not execute original markup',()=>{
  assert.equal(markdown('> A quiet thought\n> **Keep it**'),'<blockquote><p>A quiet thought <strong>Keep it</strong></p></blockquote>');
  assert.ok(!markdown('> <script>original</script>').includes('<script>'));
  assert.ok(markdown('>'.repeat(2000)+' An unfinished quote').includes('An unfinished quote'));
});

test('saved Markdown supports nested lists, tasks, links, escaped tables and literal code safely',()=>{
  const source='## A heading\n\n- Parent\n  - Child\n\n- [ ] Read\n- [x] Write\n\n~~Earlier~~ [Reference](https://example.com)\n\n| Key | Value |\n| --- | --- |\n| a\\|b | **Good** |\n\n```js\nconst example = "**literal**";\n```';
  const result=markdown(source);
  assert.match(result,/<li><p>Parent<\/p><ul>/); assert.match(result,/<li>Child<\/li>/);
  assert.match(result,/type="checkbox" disabled/); assert.match(result,/ checked/);
  assert.match(result,/<s>Earlier<\/s>/); assert.match(result,/href="https:\/\/example.com"/); assert.match(result,/noopener noreferrer/);
  assert.match(result,/<td>a\|b<\/td>/); assert.match(result,/<code class="language-js">/); assert.match(result,/\*\*literal\*\*/);
  const unsafe=markdown('[Go](javascript:alert(1))\n\n<script>attack()</script>\n\n![Private image](https://example.com/pixel.png)');
  assert.ok(!unsafe.includes('href="javascript:')); assert.ok(!unsafe.includes('<script>')); assert.ok(!unsafe.includes('<img'));
  assert.equal(source.includes('- [x] Write'),true);
});

test('a delayed save acknowledgement retains text written after submission',async()=>{
  const f=surface(); const app=f.get('app'); app.state=owner('account:a'); app.capture='Submitted thought';
  f.get("render=()=>{}; refreshView=async()=>{}; toast=()=>{};");
  let resolve; let payload;
  f.get('api=(path,input)=>globalThis.pendingSave(path,input)');
  f.get('globalThis').pendingSave=(path,input)=>{payload=input;return new Promise(done=>{resolve=done;});};
  const control={dataset:{action:'save-record'}};
  const pending=f.events.get('click')({target:{isConnected:true,closest:()=>control}});
  app.capture='Submitted thought and a newer idea';
  resolve({state:owner('account:a'),recordId:'new'}); await pending;
  assert.equal(payload.text,'Submitted thought');
  assert.equal(app.capture,'Submitted thought and a newer idea');
});


test('capture shortcut saves once, prevents an extra newline, and ignores retired or composing editors',()=>{
  const f=surface();f.get('app').state=owner('account:a');const input=f.input('A draft');let prevented=0;
  const key={target:input,key:'Enter',metaKey:true,preventDefault(){prevented++;}};
  f.events.get('keydown')(key);assert.equal(f.save.clicks,1);assert.equal(prevented,1);
  f.events.get('compositionstart')({target:input});f.events.get('keydown')({...key,isComposing:true});assert.equal(f.save.clicks,1);
  f.get('resetWorkspace')(owner('account:b',2).account);f.events.get('keydown')(key);assert.equal(f.save.clicks,1);
});


test('editing a resource prevents native form navigation even when a named id field shadows form.id',async()=>{
 const f=surface();let submitted;let prevented=0;
 f.get('globalThis').captureForm=form=>{submitted=form;};
 f.get('submitCapabilityForm=async form=>captureForm(form)');
 const form={id:{value:'resource-id'},isConnected:true,getAttribute:name=>name==='id'?'cap-skill-form':null};
 await f.events.get('submit')({target:form,preventDefault(){prevented++;}});
 assert.equal(prevented,1);assert.equal(submitted,form);
 form.isConnected=false;submitted=null;
 await f.events.get('submit')({target:form,preventDefault(){prevented++;}});
 assert.equal(prevented,2);assert.equal(submitted,null);
});


test('clean abilities rebase on accepted revisions while dirty conflicts require explicit reload',async()=>{
 const f=surface(),app=f.get('app');app.state=owner('account:a');
 app.state.library={skills:[],connections:[]};
 const agent={id:'a',revision:1,capabilities:{skills:[],connections:[]},abilities:{skills:[],connections:[],appliedRevision:1}};app.state.agents=[agent];
 const first=f.get('abilityDraft')(agent.id);assert.equal(first.expectedRevision,1);
 agent.revision=2;const second=f.get('abilityDraft')(agent.id);assert.equal(second.expectedRevision,2);assert.notEqual(second,first);
 second.dirty=true;agent.revision=3;
 assert.equal(f.get('abilityDraft')(agent.id),second);assert.equal(f.get('capabilityViewState')(agent.id).agents[0].abilities.conflict,true);
 f.get('render=()=>{}');await f.get('handleCapabilityAction')({dataset:{capAction:'reload-abilities',agentId:agent.id}});
 assert.equal(f.get('abilityDraft')(agent.id).expectedRevision,3);assert.equal(f.get('abilityDraft')(agent.id).dirty,false);
});


test('a preview search is consumed from the address so a reload cannot silently reuse the test filter',()=>{
 const f=surface('?native=1&q=capability-demo');
 assert.equal(f.get('initialSearch'),'capability-demo');
 assert.deepEqual(f.historyWrites,['/?native=1']);
});

test('returning to Notes clears a filter and ignores its delayed result without touching the capture draft',async()=>{
 const f=surface(),app=f.get('app');app.state=owner('account:a');app.state.recordsRevision='same';app.capture='An unsaved thought';app.search='capability-demo';app.reviewMode=true;app.searchResult=[];
 f.get('render=()=>{}');let done;
 f.get('globalThis').fetchPage=()=>new Promise(resolve=>{done=resolve;});f.get('api=()=>fetchPage()');
 const pending=f.get('searchRecords')();
 const nav={dataset:{action:'nav',page:'records'}};
 await f.events.get('click')({target:{isConnected:true,closest:selector=>selector==='[data-action]'?nav:null}});
 done({revision:'same',records:[{id:'filtered'}],nextOffset:null});await pending;
 assert.equal(app.search,'');assert.equal(app.searchResult,null);assert.equal(app.reviewMode,false);assert.equal(app.capture,'An unsaved thought');
});

test('a filtered list identifies itself and offers a clear path back to the full account feed',()=>{
 const f=surface(),app=f.get('app');app.state=owner('account:a');app.state.account.status='demo';app.state.recordsTotal=5024;
 app.state.records=[{id:'normal',text:'An ordinary note.',version:1,createdAt:'2026-11-09T10:00:00Z'},{id:'match',text:'capability-demo synthetic note.',version:1,createdAt:'2026-11-09T11:00:00Z'}];
 app.search='capability-demo';let html=f.get('recordsPane')();
 assert.match(html,/<h1>Search results<\/h1>/);assert.match(html,/aria-label="Show all notes"/);assert.ok(!html.includes('An ordinary note.'));
 f.get('clearRecordFilter')();html=f.get('recordsPane')();
 assert.match(html,/<h1>All notes<\/h1>/);assert.ok(html.includes('An ordinary note.'));assert.match(html,/2 of 5,024 notes/);
});
